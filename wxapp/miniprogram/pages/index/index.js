const D = require("../../utils/data.js");
const engine = require("../../utils/engine.js");
const loader = require("../../utils/loader.js");
const Wave = require("../../utils/wave.js");

const TIMER_OPTS = [0, 15, 30, 45, 60, 90];
const CFG_KEY = "bw-cfgs";
const LAST_KEY = "bw-last";
const HINT_KEY = "bw-headphone-hint";
const ASK_CATS = { sleep: true, meditate: true };   // 这两类点播放会先询问呼吸调节
const BREATH_DUCK = 0.35;
const BREATH_MINS = [2, 3, 5, 8, 10];               // 与 breathTimes、tools/render_breath.py 一致                          // 呼吸时背景声与音乐压到原来的 35%

function clone(o) { return JSON.parse(JSON.stringify(o)); }
function pad(n) { return (n < 10 ? "0" : "") + n; }
function fmtLeft(ms) { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + pad(s % 60); }

function defaultState() {
  const m = D.MODES[0];
  return {
    masterVol: 80, beatOn: true, beat: m.beat, carrier: m.carrier, volume: m.volume, timerMin: m.timerMin,
    bgOn: true, bgVol: m.bgVol, musicOn: true, musicVol: m.musicVol, music: m.music,
    guide: null, guideOn: true, guideVol: 80,
    carrierVols: m.carrierVols.slice(), layers: clone(m.layers), nature: clone(m.nature),
    breathKey: "478", breathMin: 3, breathVoiceOn: true, breathVol: 70, breathOn: false
  };
}

Page({
  data: {
    navTop: 24, navH: 32,
    cats: D.CATS, cat: "sleep", catSub: D.CATS[0].sub,
    modes: [], modeName: D.MODES[0].name,
    title: "", desc: "", bandKey: "delta", bandText: "", beatText: "1.0",
    playing: false, stateText: "已停止", timerLabel: "不限", ringDeg: 0, timerNote: "",
    canSeek: false, dragging: false, dragText: "",
    dockSub: "", loadingText: "",
    st: {},
    natureList: [], noiseList: [], musicGroups: [], presets: [], layerRows: [],
    breathList: [], breathTimes: [2, 3, 5, 8, 10],
    breath: { on: false, label: "吸气", sec: 4, scale: 1, dur: 4, remain: "" },
    showLayers: false, cfgs: [], cfgName: "", guideInfo: "",
    tab: "sound", sheet: { show: false, purpose: "play", ask: true }, sheetNote: "", breathEntry: "",
    tabs: [{ key: "sound", label: "声音", sub: "自然声·噪音" }, { key: "music", label: "轻音乐", sub: "7 首" }, { key: "beat", label: "脑波调频", sub: "双耳节拍" }, { key: "mine", label: "我的配置", sub: "收藏组合" }]
  },

  // ---------- 生命周期 ----------
  onLoad() {
    try {
      const r = wx.getMenuButtonBoundingClientRect();
      this.setData({ navTop: r.top, navH: r.height });
    } catch (e) {}
    this.st = defaultState();
    this.modeName = D.MODES[0].name;
    this.cat = "sleep";
    this.playing = false;
    this.deadline = 0;
    this.br = { active: false };
    try {
      const last = wx.getStorageSync(LAST_KEY);
      if (last && last.st) {
        Object.assign(this.st, last.st);
        this.modeName = last.modeName || null;
        this.cat = last.cat || this.cat;
      }
    } catch (e) {}
    engine.hooks.onGuideEnded = () => {
      if (this.playing && this.st.timerMin && Date.now() >= this.deadline) { this.stop(); }
      this.refresh();
    };
    engine.hooks.onLoading = (keys) => {
      const names = keys.map((k) => { const n = D.NATURE.find((x) => x.key === k); return n ? n.label : ""; }).filter(Boolean);
      this.setData({ loadingText: names.length ? "正在加载 " + names.join("、") : "" });
      this.refresh();
    };
    engine.hooks.onError = () => { this.setData({ loadingText: "有声音加载失败，请检查网络" }); this.refresh(); };
    this._onAppHide = () => { this.saveLast(); };
    this._onAppShow = () => { this.refresh(); };
    wx.onAppHide(this._onAppHide);
    wx.onAppShow(this._onAppShow);
    if (wx.onAudioInterruptionEnd) { wx.onAudioInterruptionEnd(() => { if (this.playing && !this.bg) { engine.resume(); this.out(); } }); }
    this.setData({ cfgs: this.loadCfgs(), breathList: Object.keys(D.BREATHS).map((k) => ({ key: k, name: D.BREATHS[k].short, desc: D.BREATHS[k].desc })) });
    this.refresh();
  },

  onReady() {
    this.wave = Wave.create("#wave", [
      { anchor: "#player", amp: 51, strands: 4, fill: true },
      { anchor: "#heroTitle", style: "mist", noMist: true, amp: 7, spread: 30, dotCount: 48, gap: "#titleText", lag: 1.6, speed: 0.7 }
    ]);
    this.waveSync();
    this.wave.start();
  },
  onShow() { this._hidden = false; this.waveSync(); },
  onHide() { this.saveLast(); this._hidden = true; if (this.wave) { this.wave.stop(); } },

  // 光波跟随播放状态、拍频、总音量；呼吸浮层盖住时暂停绘制
  waveSync() {
    if (!this.wave) { return; }
    this.wave.set({ playing: this.playing, beat: this.st.beat, vol: this.st.masterVol });
    // 标题变了（换场景/进入呼吸）重新量文字宽度，光带避开文字
    if (this._waveTitle !== this.data.title) { this._waveTitle = this.data.title; setTimeout(() => this.wave && this.wave.measure(), 50); }
    if (this.br.active || this._hidden) { this.wave.stop(); } else { this.wave.start(); }
  },

  // ---------- 声音通路 ----------
  // 安卓切后台后不允许再新起后台播放，所以睡眠类场景（有预混音频、参数未改动、不在呼吸中）
  // 从一开始就用后台音频播放器放整段预混，锁屏照常播放；其余情况用实时混音。
  lockMixFor() {
    if (this.customized) { return null; }
    const key = D.LOCK_MIX[this.modeName];
    return key ? D.FILES[key] : null;
  },

  // 呼吸调节法的整段音频（tools/render_breath.py 生成）；关了语音提示或时长不在预设里就没有
  breathFile() {
    if (!this.st.breathVoiceOn || BREATH_MINS.indexOf(this.st.breathMin) < 0 || !D.BREATHS[this.st.breathKey]) { return null; }
    return "breath-" + this.st.breathKey + "-" + this.st.breathMin + ".m4a";
  },
  // 呼吸是否也由后台播放器放（这样锁屏不停，放完自动接场景整段）
  usePrelude() { return this.playing && !!this.lockMixFor() && !!this.breathFile(); },

  // 按当前状态把声音交给合适的通路；opts 透传给实时引擎
  out(opts) {
    if (!this.playing) { this.bgOff(); engine.sync(this.st, false); return; }
    const mix = this.lockMixFor();
    if (mix && this.br.active && this.breathFile()) {
      const pre = this.breathFile();
      if (!this.bg || this.bg.file !== pre) {
        // 播放中途开始呼吸：记住场景整段放到哪，呼吸完从这里接
        const resume = this.bg && this.bg.file === mix ? this.bgPos() : 0;
        engine.sync(this.st, false);
        this.bgOn(pre, 0, 0, { prelude: true, next: mix, nextPos: resume, title: D.BREATHS[this.st.breathKey].name });
      }
      return;
    }
    if (mix && !this.br.active) {
      if (!this.bg || this.bg.file !== mix) {
        const pos = this.bg && this.bg.next === mix ? this.bg.nextPos : 0;
        engine.sync(this.st, false);
        this.bgOn(mix, pos);
      }
      return;
    }
    if (this.bg) {
      // 从预混切回实时混音：人声引导接在预混放到的位置
      const bg = this.bg;
      const pos = this.bgOff();
      engine.sync(this.st, true, this.syncOpts(Object.assign({ fresh: true }, opts || {})));
      const mode = D.MODES.find((m) => m.name === bg.mode);
      if (mode && mode.guide && this.st.guide === mode.guide) { setTimeout(() => engine.guideSeek(pos), 600); }
      return;
    }
    engine.sync(this.st, true, this.syncOpts(opts));
  },

  setupBgm() {
    if (this.bgm) { return this.bgm; }
    const bgm = wx.getBackgroundAudioManager();
    bgm.onEnded(() => {
      if (!this.bg) { return; }
      // 呼吸段放完：直接接场景整段（不走定时器，锁屏时也能接上）
      if (this.bg.prelude) {
        const next = this.bg.next, pos = this.bg.nextPos;
        if (this.br.active) { this.finishBreath(false, true); }
        this.guideFresh = false;
        this.bgOn(next, pos);
        this.refresh();
        return;
      }
      const mode = D.MODES.find((m) => m.name === this.bg.mode);
      // 定时比预混长或不限时：从头再放（人声引导场景只放一遍）
      const left = this.deadline ? this.deadline - Date.now() : Infinity;
      if (mode && !mode.guide && left > 5000) { this.bgOn(this.bg.file, 0); return; }
      this.stop();
    });
    // 在锁屏/通知栏里点了暂停或关闭
    const userStop = () => { if (this.bg && !this._bgQuiet) { this.stop(); } };
    bgm.onStop(userStop);
    // 呼吸光圈以真正出声的时刻为准
    bgm.onPlay(() => {
      if (this.bg && this.bg.prelude && !this.bg.anchored && this.br.active) {
        this.bg.anchored = true;
        this.anchorBreath();
      }
    });
    bgm.onPause(userStop);
    bgm.onError((err) => {
      if (!this.bg) { return; }
      // 多半是临时链接过期：换新链接，从原位置续播（每段最多重试 3 次）
      if ((this.bg.retry || 0) < 3) {
        this.bg.retry = (this.bg.retry || 0) + 1;
        let pos = 0;
        try { pos = bgm.currentTime || 0; } catch (e) {}
        const keep = { prelude: this.bg.prelude, next: this.bg.next, nextPos: this.bg.nextPos, title: this.bg.title, anchored: this.bg.anchored };
        this.bgOn(this.bg.file, pos, this.bg.retry, keep);
        return;
      }
      this.bgOff();
      if (this.playing) { this.customized = true; this.out({ fresh: true }); }
      wx.showToast({ title: "整段音频播放出错，已改用实时播放（锁屏会暂停）", icon: "none", duration: 3000 });
    });
    this.bgm = bgm;
    return bgm;
  },

  bgOn(file, offset, retry, extra) {
    const bgm = this.setupBgm();
    this.bg = Object.assign({ file: file, mode: this.modeName, retry: retry || 0 }, extra || {});
    const title = this.bg.title || this.modeName;
    loader.remoteUrl(file, true).then((url) => {
      if (!this.bg || this.bg.file !== file) { return; }
      // 换源时播放器可能先抛出 stop/pause 事件，这段时间不当作用户操作
      this._bgQuiet = true;
      setTimeout(() => { this._bgQuiet = false; }, 1000);
      bgm.title = title;
      bgm.epname = "脑波静频白噪音";
      bgm.singer = "脑波调频 · " + this.st.beat.toFixed(1) + " Hz";
      bgm.startTime = Math.max(0, Math.floor(offset));
      bgm.src = url;
    }).catch((err) => {
      if (!this.bg || this.bg.file !== file) { return; }
      wx.showToast({ title: "整段音频加载失败，已改用实时播放（锁屏会暂停）", icon: "none", duration: 3000 });
      this.bg = null;
      this.customized = true;
      if (this.playing) { this.out({ fresh: true }); }
    });
  },

  bgPos() {
    try { return this.bgm ? this.bgm.currentTime || 0 : 0; } catch (e) { return 0; }
  },

  // 停掉后台播放器，返回它放到的秒数
  bgOff() {
    if (!this.bg) { return 0; }
    let pos = 0;
    try { pos = this.bgm.currentTime || 0; } catch (e) {}
    this.bg = null;
    this._bgQuiet = true;
    try { this.bgm.stop(); } catch (e) {}
    setTimeout(() => { this._bgQuiet = false; }, 300);
    return pos;
  },

  onUnload() {
    this.saveLast();
    try { wx.offAppHide(this._onAppHide); wx.offAppShow(this._onAppShow); } catch (e) {}
    clearInterval(this.timer); clearInterval(this.brTimer);
    if (this.wave) { this.wave.stop(); }
    engine.destroy();
  },

  onShareAppMessage() {
    return { title: "脑波静频白噪音 · 双耳节拍助眠专注", path: "/pages/index/index" };
  },
  onShareTimeline() {
    return { title: "脑波静频白噪音 · 双耳节拍 + 白噪音，助眠、专注、冥想" };
  },

  saveLast() {
    try { wx.setStorageSync(LAST_KEY, { st: this.st, modeName: this.modeName, cat: this.cat }); } catch (e) {}
  },

  // ---------- 视图刷新 ----------
  refresh() {
    const st = this.st;
    const bd = D.bandOf(st.beat);
    const mode = D.MODES.find((m) => m.name === this.modeName);
    const gs = engine.guideState();
    let title = this.modeName || this.customName || "自定义";
    let desc = mode ? mode.desc : "自定义组合 · " + st.beat.toFixed(1) + " Hz " + bd.name + "，下方调音台可以继续微调。";
    if (this.br.active) { title = D.BREATHS[this.br.key].name; desc = "跟着光圈呼吸：" + D.BREATHS[this.br.key].desc + "。"; }
    let timerLabel = "不限", frac = 0, note = "";
    if (st.timerMin) {
      if (this.playing && this.deadline) {
        const left = this.deadline - Date.now();
        timerLabel = fmtLeft(left);
        frac = 1 - Math.max(0, left) / (st.timerMin * 60000);
        if (left <= 0 && gs.playing) { note = "定时已到，冥想引导结束后停止"; }
      } else { timerLabel = st.timerMin + " 分"; }
    }
    let sub = st.beat.toFixed(1) + " Hz · " + bd.name;
    const dg = this.drag && this.drag.on ? this.drag : null;
    if (dg) { frac = dg.f; }
    if (dg) { sub = "进度 " + fmtLeft(dg.f * dg.T) + " / " + fmtLeft(dg.T); }
    else if (this.playing && st.timerMin) { sub += " · 剩 " + fmtLeft(this.deadline - Date.now()); }
    else if (!this.playing && st.timerMin) { sub += " · 定时 " + st.timerMin + " 分钟"; }

    const catModes = D.MODES.filter((m) => (m.guide ? m.cat === this.cat || m.also === this.cat : m.cat === this.cat || m.also === this.cat))
      .map((m) => {
        const b = D.bandOf(m.beat);
        return { name: m.name, desc: m.desc, band: b.key, meta: m.guide ? (m.mins + " 分钟 · 人声引导") : (m.beat + " Hz · " + b.name + (m.timerMin ? " · " + m.timerMin + " 分" : "")), on: m.name === this.modeName };
      });
    const groups = {};
    D.MUSIC.forEach((m) => { (groups[m.group] = groups[m.group] || []).push({ key: m.key, label: m.label, on: st.music === m.key }); });
    let guideInfo = "";
    if (st.guide) {
      const gm = D.MODES.find((m) => m.guide === st.guide);
      guideInfo = (gm ? gm.name : "") + (gs.ended ? " · 已播完" : gs.playing ? " · 播放中" : " · 待播放");
    }
    this.setData({
      cat: this.cat, catSub: (D.CATS.find((c) => c.key === this.cat) || {}).sub || "",
      catLabel: this.cat === "meditate" ? "冥想引导" : (D.CATS.find((c) => c.key === this.cat) || {}).label,
      modes: catModes, modeName: this.modeName,
      title: title, desc: desc, bandKey: bd.key, bandText: bd.name + " · " + bd.label, beatText: st.beat.toFixed(1),
      playing: this.playing, stateText: this.playing ? "播放中" : "已停止",
      timerLabel: timerLabel, ringDeg: Math.round(360 * Math.max(0, Math.min(1, frac))), timerNote: note,
      canSeek: this.canSeek(), dragging: !!dg, dragText: dg ? fmtLeft((1 - dg.f) * dg.T) : "",
      // 状态文字统一放在底部播放条，避免页面中部出现/消失一行导致卡片跳动
      dockSub: dg ? sub : note || this.data.loadingText || (this.bg ? sub + " · 锁屏可播" : sub),
      st: st,
      natureList: D.NATURE.map((n) => ({ key: n.key, label: n.label, on: !!st.nature[n.key] })),
      noiseList: D.NOISE.map((n) => ({ key: n.key, label: n.label, on: !!st.layers[n.key] })),
      musicGroups: Object.keys(groups).map((g) => ({ name: g, items: groups[g] })),
      presets: D.PRESETS.map((p) => ({ hz: p.hz, name: p.name, band: D.bandOf(p.hz).key, on: Math.abs(st.beat - p.hz) < 0.05 })),
      layerRows: st.carrierVols.map((v, i) => {
        const f = st.carrier * engine.CARRIER_RATIOS[i];
        return { i: i, v: v, label: Math.round(f) + " / " + (Math.round((f + st.beat) * 10) / 10) + " Hz" };
      }),
      guideInfo: guideInfo,
      breathEntry: this.br.active ? "进行中 · " + D.BREATHS[this.br.key].short
        : ASK_CATS[this.askCat()] ? "播放前可选 · " + D.BREATHS[st.breathKey].short + " " + st.breathMin + " 分钟"
        : st.breathOn ? "已开启 · " + D.BREATHS[st.breathKey].short + " " + st.breathMin + " 分钟" : "未开启，点此设置"
    });
    this.waveSync();
  },

  syncOpts(extra) {
    return Object.assign({ holdGuide: !!this.br.active, duck: this.br.active ? BREATH_DUCK : 1 }, extra || {});
  },

  apply(opts) {
    if (this.playing) { this.out(opts); }
    this.refresh();
  },

  manual() { this.modeName = null; this.customName = null; this.markCustom(); },
  // 改了场景参数：睡眠预混不再对应，切回实时混音（锁屏会暂停）
  markCustom() {
    if (this.customized) { return; }
    this.customized = true;
    if (this.bg && this.playing) {
      wx.showToast({ title: "已按你的调整实时播放，锁屏后会暂停", icon: "none", duration: 2500 });
    }
  },

  // ---------- 播放控制 ----------
  // withBreath：先做呼吸调节，背景压低，人声引导在呼吸结束后开始
  play(withBreath) {
    this.playing = true;
    this.playStart = Date.now();
    if (D.LOCK_MIX[this.modeName]) { loader.loadUrls().catch(() => {}); }
    this.guideFresh = true;
    if (withBreath) { this.startBreath(true); }
    if (!wx.getStorageSync(HINT_KEY)) {
      wx.setStorageSync(HINT_KEY, 1);
      wx.showToast({ title: "请戴耳机收听，双耳节拍才有效", icon: "none", duration: 2600 });
    }
    this.out({ fresh: true, restartGuide: !this.br.active });
    if (!this.br.active) { this.guideFresh = false; }
    wx.setKeepScreenOn({ keepScreenOn: true });
    this.startTimer();
    this.refresh();
  },

  stop() {
    this.playing = false;
    this.out();
    clearInterval(this.timer); this.timer = null;
    this.deadline = 0;
    if (this.br.active) { this.finishBreath(false); }
    wx.setKeepScreenOn({ keepScreenOn: false });
    this.refresh();
  },

  onPlayTap() { this.playing ? this.stop() : this.requestPlay(); },

  askCat() {
    const m = D.MODES.find((x) => x.name === this.modeName);
    return m ? (m.guide ? "meditate" : m.cat) : this.cat;
  },

  // 睡眠、冥想：先弹出呼吸调节选项；放松、专注：按呼吸开关直接播放
  requestPlay() {
    if (ASK_CATS[this.askCat()]) { this.openBreathSheet("play"); return; }
    this.play(!!this.st.breathOn);
  },

  startTimer() {
    clearInterval(this.timer); this.timer = null;
    this.deadline = this.st.timerMin ? Date.now() + this.st.timerMin * 60000 : 0;
    this.timer = setInterval(() => this.tick(), 1000);
  },

  tick() {
    if (!this.playing) { return; }
    if (this.deadline && Date.now() >= this.deadline) {
      const gs = engine.guideState();
      if (!gs.playing) { this.stop(); return; }
    }
    this.refresh();
  },

  onTimerTap() {
    wx.showActionSheet({
      itemList: TIMER_OPTS.map((m) => (m ? m + " 分钟后停止" : "不限时")),
      success: (r) => {
        this.st.timerMin = TIMER_OPTS[r.tapIndex];
        if (this.playing) { this.startTimer(); }
        this.refresh();
      }
    });
  },

  // ---------- 场景 ----------
  onCat(e) { this.cat = e.currentTarget.dataset.k; this.refresh(); },

  onMode(e) {
    const m = D.MODES.find((x) => x.name === e.currentTarget.dataset.name);
    if (!m) { return; }
    if (this.playing && this.modeName === m.name) { this.stop(); return; }
    this.pickMode(m);
  },

  applyMode(m) {
    const st = this.st;
    st.beat = m.beat; st.carrier = m.carrier; st.volume = m.volume; st.timerMin = m.timerMin || 0;
    st.bgVol = m.bgVol; st.musicVol = m.musicVol; st.music = m.music || null;
    st.carrierVols = m.carrierVols.slice(); st.layers = clone(m.layers); st.nature = clone(m.nature);
    st.guide = m.guide || null;
    if (typeof m.guideVol === "number") { st.guideVol = m.guideVol; }
    this.modeName = m.name || null;
    this.customName = null;
    this.customized = false;
  },

  pickMode(m) {
    this.applyMode(m);
    if (this.playing) {
      this.guideFresh = true;
      this.out({ restartGuide: !this.br.active });
      if (!this.br.active) { this.guideFresh = false; }
      this.startTimer();
    } else {
      this.requestPlay();
    }
    this.saveLast();
    this.refresh();
  },

  // ---------- 调音台 ----------
  onNature(e) {
    const k = e.currentTarget.dataset.k;
    this.st.nature[k] = !this.st.nature[k];
    if (this.st.nature[k]) { this.st.bgOn = true; }
    this.manual(); this.apply();
  },
  onNoise(e) {
    const k = e.currentTarget.dataset.k;
    this.st.layers[k] = !this.st.layers[k];
    if (this.st.layers[k]) { this.st.bgOn = true; }
    this.manual(); this.apply();
  },
  onMusic(e) {
    const k = e.currentTarget.dataset.k;
    this.st.music = this.st.music === k ? null : k;
    if (this.st.music) { this.st.musicOn = true; if (!this.st.musicVol) { this.st.musicVol = 30; } }
    this.manual(); this.apply();
  },
  onSwitch(e) {
    const k = e.currentTarget.dataset.k;
    this.st[k] = !this.st[k];
    if (k === "breathVoiceOn") { this.updateSheetNote(); this.refresh(); return; }
    this.markCustom();
    this.apply();
  },
  // 滑块：拖动中实时生效，松手后保存
  onSlide(e) {
    const k = e.currentTarget.dataset.k;
    const scale = Number(e.currentTarget.dataset.scale || 1);
    const v = e.detail.value / scale;
    if (this.st[k] === v) { return; }
    this.st[k] = v;
    if (k === "beat" || k === "carrier") { this.manual(); }
    else if (k !== "masterVol" && k !== "breathVol") { this.markCustom(); }
    else if (k === "masterVol" && this.bg && !this._volHint) {
      this._volHint = true;
      wx.showToast({ title: "睡眠整段播放时，请用手机音量键调节", icon: "none", duration: 2500 });
    }
    if (this.playing) { this.out(); }
    if (e.type === "change") { this.refresh(); this.saveLast(); }
    else { this.throttledRefresh(); }
  },
  onLayerSlide(e) {
    const i = Number(e.currentTarget.dataset.i);
    this.st.carrierVols[i] = e.detail.value;
    this.manual();
    if (this.playing) { this.out(); }
    if (e.type === "change") { this.refresh(); } else { this.throttledRefresh(); }
  },
  throttledRefresh() {
    if (this._rt) { return; }
    this._rt = setTimeout(() => { this._rt = null; this.refresh(); }, 120);
  },
  onPreset(e) {
    const hz = Number(e.currentTarget.dataset.hz);
    const p = D.PRESETS.find((x) => x.hz === hz);
    this.st.beat = hz;
    if (p) { this.st.carrierVols = p.vols.slice(); }
    this.manual(); this.apply();
  },
  onTab(e) { this.setData({ tab: e.currentTarget.dataset.k }); },
  toggleLayers() { this.setData({ showLayers: !this.data.showLayers }); },

  // ---------- 进度环拖动 ----------
  // 进度 = 已播时长 / 定时总长；拖动后改定时截止点，并让正在放的音频同步前后跳
  canSeek() { return !!(this.playing && this.st.timerMin && this.deadline && !this.br.active); },

  ringFrac(x, y, prev) {
    const d = this.drag;
    let a = Math.atan2(x - d.cx, d.cy - y);      // 12 点方向为 0，顺时针增大
    if (a < 0) { a += Math.PI * 2; }
    let f = a / (Math.PI * 2);
    // 不允许越过 12 点从头跳到尾（或反过来）
    if (prev != null) {
      if (prev > 0.75 && f < 0.25) { f = 1; }
      else if (prev < 0.25 && f > 0.75) { f = 0; }
    }
    return f;
  },

  onRingStart(e) {
    const t = e.touches && e.touches[0];
    if (!t) { return; }
    const d = { on: false, x: t.clientX, y: t.clientY };
    this.drag = d;
    wx.createSelectorQuery().select("#player").boundingClientRect((r) => {
      if (this.drag !== d || !r) { return; }
      d.cx = r.left + r.width / 2; d.cy = r.top + r.height / 2;
      if (Math.hypot(d.x - d.cx, d.y - d.cy) < 40) { this.drag = null; return; }   // 点在播放键上
      if (!this.canSeek()) {
        this.drag = null;
        if (this.playing) {
          wx.showToast({ title: this.br.active ? "呼吸练习结束后可以调进度" : "设置定时后可以拖动进度", icon: "none" });
        }
        return;
      }
      d.T = this.st.timerMin * 60000;
      d.f = this.ringFrac(d.x, d.y, null);
      d.on = true;
      wx.vibrateShort && wx.vibrateShort({ type: "light" });
      this.refresh();
    }).exec();
  },

  onRingMove(e) {
    const d = this.drag, t = e.touches && e.touches[0];
    if (!t || !d) { return; }
    d.x = t.clientX; d.y = t.clientY;
    if (!d.on) { return; }
    d.f = this.ringFrac(d.x, d.y, d.f);
    if (this._dt) { return; }
    this._dt = setTimeout(() => { this._dt = null; if (this.drag && this.drag.on) { this.refresh(); } }, 40);
  },

  onRingEnd() {
    const d = this.drag;
    this.drag = null;
    if (d && d.on && this.canSeek()) { this.seekTo(d.f); }
    this.refresh();
  },

  seekTo(f) {
    const T = this.st.timerMin * 60000, now = Date.now();
    const delta = (f * T - (T - (this.deadline - now))) / 1000;   // 要前后跳的秒数
    this.deadline = now + (1 - f) * T;
    if (this.bg && !this.bg.prelude) {
      // 整段预混：后台播放器直接跳
      let dur = 0;
      try { dur = this.bgm.duration || 0; } catch (e) {}
      let pos = this.bgPos() + delta;
      pos = Math.max(0, dur > 2 ? Math.min(pos, dur - 2) : pos);
      this._bgQuiet = true;
      setTimeout(() => { this._bgQuiet = false; }, 800);
      try { this.bgm.seek(pos); } catch (e) {}
    } else if (this.st.guide && engine.guideState().key) {
      // 实时混音：人声引导跟着跳（背景声是循环的，不需要跳）
      engine.guideSeek(engine.guidePos() + delta);
    }
    this.tick();
  },

  // ---------- 呼吸调节法 ----------
  onBreathKey(e) { this.st.breathKey = e.currentTarget.dataset.k; this.refresh(); },
  onBreathMin(e) { this.st.breathMin = Number(e.currentTarget.dataset.m); this.refresh(); },

  openBreathSheet(purpose) {
    if (this.br.active) { return; }
    this.setData({ sheet: { show: true, purpose: purpose, ask: purpose === "play" } });
    this.updateSheetNote();
  },
  updateSheetNote() {
    const pre = !!this.lockMixFor() && !!this.breathFile();
    const guide = this.st.guide ? "，冥想引导在呼吸结束后开始" : "";
    this.setData({ sheetNote: pre
      ? "呼吸时只留轻柔底噪和口令，锁屏也不中断，结束后自动接上场景声音" + guide + "。"
      : "呼吸时白噪音与自然声自动调低" + guide + (this.st.breathVoiceOn ? "。" : "；关闭语音提示时锁屏会暂停。") });
  },
  onBreathEntry() { this.openBreathSheet(this.playing ? "now" : "config"); },
  closeSheet() { this.setData({ "sheet.show": false }); },

  // 「不使用」：play → 直接播放；其余 → 关闭呼吸
  onSheetSkip() {
    const p = this.data.sheet.purpose;
    this.closeSheet();
    if (!ASK_CATS[this.askCat()]) { this.st.breathOn = false; }
    if (p === "play") { this.play(false); }
    this.refresh(); this.saveLast();
  },
  // 「使用」：play → 先呼吸再播放；now → 播放中立刻开始；config → 记住开启
  onSheetUse() {
    const p = this.data.sheet.purpose;
    this.closeSheet();
    if (!ASK_CATS[this.askCat()]) { this.st.breathOn = true; }
    if (p === "play") { this.play(true); }
    else if (p === "now" && this.playing) { this.startBreath(false); }
    this.refresh(); this.saveLast();
  },

  startBreath(beforePlay) {
    engine.preloadBreath();
    const key = this.st.breathKey;
    const phases = D.BREATHS[key].phases;
    clearInterval(this.brTimer);
    this.br = { active: true, key: key, idx: 0, endAt: Date.now() + this.st.breathMin * 60000, phaseEnd: Date.now() + phases[0].sec * 1000 };
    if (!beforePlay && this.playing) { this.out(); }
    this.enterPhase(phases[0]);
    this.brTimer = setInterval(() => this.tickBreath(), 250);
    this.refresh();
  },

  // 后台播放器真正出声时，把光圈节奏重新对齐到第一口吸气
  anchorBreath() {
    const b = this.br;
    if (!b.active) { return; }
    const phases = D.BREATHS[b.key].phases;
    b.idx = 0;
    b.endAt = Date.now() + this.st.breathMin * 60000;
    b.phaseEnd = Date.now() + phases[0].sec * 1000;
    this.enterPhase(phases[0]);
  },

  enterPhase(ph) {
    const voice = ph.label === "吸气" ? "inhale" : ph.label === "呼气" ? "exhale" : "hold";
    if (this.st.breathVoiceOn && !this.usePrelude()) { engine.breathVoice(voice, this.st.breathVol, this.st); }
    this.setData({
      "breath.on": true, "breath.label": ph.label, "breath.dur": ph.sec,
      "breath.scale": ph.label === "呼气" ? 0.82 : ph.label === "吸气" ? 1.18 : this.data.breath.scale
    });
    this.updateBreathText();
  },

  updateBreathText() {
    const b = this.br;
    this.setData({
      "breath.sec": Math.max(1, Math.ceil((b.phaseEnd - Date.now()) / 1000)),
      "breath.remain": D.BREATHS[b.key].name + " · 剩余 " + fmtLeft(b.endAt - Date.now())
    });
  },

  tickBreath() {
    const b = this.br;
    if (!b.active) { return; }
    const t = Date.now();
    if (t >= b.endAt) {
      if (this.bg && this.bg.prelude && t < b.endAt + 3000) { return; }
      this.finishBreath(true); return;
    }
    if (t >= b.phaseEnd) {
      const p = D.BREATHS[b.key].phases;
      b.idx++;
      const ph = p[b.idx % p.length];
      b.phaseEnd = t + ph.sec * 1000;
      this.enterPhase(ph);
    } else {
      this.updateBreathText();
    }
  },

  finishBreath(done, silent) {
    clearInterval(this.brTimer); this.brTimer = null;
    this.br = { active: false };
    this.setData({ "breath.on": false });
    // 背景声恢复原音量；人声引导此时开始
    if (this.playing && !silent) {
      setTimeout(() => {
        if (!this.playing || this.br.active) { return; }
        this.out({ restartGuide: !!this.guideFresh });
        this.guideFresh = false;
        this.refresh();
      }, done ? 900 : 0);
    }
    this.refresh();
  },
  onBreathStop() { this.finishBreath(true); },

  // ---------- 我的配置 ----------
  loadCfgs() { try { return wx.getStorageSync(CFG_KEY) || []; } catch (e) { return []; } },
  onCfgInput(e) { this.setData({ cfgName: e.detail.value }); },
  onCfgSave() {
    const name = (this.data.cfgName || "").trim() || ("我的组合 " + (this.data.cfgs.length + 1));
    const s = this.st;
    const cfg = { name: name, beat: s.beat, carrier: s.carrier, volume: s.volume, timerMin: s.timerMin, bgVol: s.bgVol, musicVol: s.musicVol,
      music: s.music, guide: s.guide, guideVol: s.guideVol, carrierVols: s.carrierVols.slice(), layers: clone(s.layers), nature: clone(s.nature) };
    const list = this.loadCfgs().filter((c) => c.name !== name);
    list.unshift(cfg);
    wx.setStorageSync(CFG_KEY, list.slice(0, 30));
    this.setData({ cfgs: list.slice(0, 30), cfgName: "" });
    wx.showToast({ title: "已保存", icon: "success" });
  },
  onCfgApply(e) {
    const c = this.data.cfgs[Number(e.currentTarget.dataset.i)];
    if (!c) { return; }
    this.applyMode(c);
    this.modeName = null;
    this.customName = c.name;
    if (this.playing) { this.out({ restartGuide: !this.br.active }); this.startTimer(); } else { this.requestPlay(); }
    this.refresh();
  },
  onCfgDel(e) {
    const i = Number(e.currentTarget.dataset.i);
    const c = this.data.cfgs[i];
    wx.showModal({
      title: "删除配置", content: "删除「" + c.name + "」？", confirmText: "删除", confirmColor: "#ff6b8f",
      success: (r) => {
        if (!r.confirm) { return; }
        const list = this.loadCfgs().filter((x) => x.name !== c.name);
        wx.setStorageSync(CFG_KEY, list);
        this.setData({ cfgs: list });
      }
    });
  },

  goAbout() { wx.navigateTo({ url: "/pages/about/about" }); },
  noop() {}
});
