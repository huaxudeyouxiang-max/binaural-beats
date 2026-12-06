// 声音引擎：WebAudio 负责双耳节拍、噪音、自然声无缝循环和呼吸提示；
// 长音频（轻音乐、冥想引导、数学课）用 InnerAudioContext 流式播放。
// 页面只调用 sync(state, playing, opts)，引擎按状态差异增删声音。
const D = require("./data.js");
const loader = require("./loader.js");

// 载波层：按 载波/2 的谐波排开，每层左耳 f、右耳 f+拍频；同一只耳朵里各层相差至少 载波/2，不会产生单耳拍
const CARRIER_RATIOS = [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7];
const LAYER_BASE = { white: 0.10, pink: 0.16, brown: 0.22, wind: 0.5 };
const LOOP_XFADE = 1.2;

let ctx = null, outBus = null, master = null, bgMaster = null, breathBus = null;
const oscL = [], oscR = [], cGains = [], layerGains = {}, layerOn = {};
const nature = {};          // key -> { on, seq, bus, looper, inner }
const buffers = {};         // key -> AudioBuffer 或 Promise
const music = { key: null, inner: null };
const guide = { key: null, inner: null, ended: false, playing: false };
let suspendTimer = null;
let curMaster = 1;
let duck = 1;            // 呼吸练习期间背景声、音乐压低的系数
const hooks = { onGuideEnded: null, onLoading: null, onError: null };
const loading = {};

function volToGain(v) { return Math.pow(v / 100, 1.4) * 0.6; }
function masterToGain(v) { return Math.pow(v / 100, 1.6) * 1.25; }
function norm(k) { return D.GAIN[k] || 1; }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function now() { return ctx ? ctx.currentTime : 0; }

function setP(p, v, tc) {
  if (!p) { return; }
  try { p.setTargetAtTime(v, now(), tc == null ? 0.1 : tc); } catch (e) { try { p.value = v; } catch (e2) {} }
}
function ramp(p, v, sec) {
  if (!p) { return; }
  const t = now();
  try {
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.linearRampToValueAtTime(v, t + sec);
  } catch (e) { try { p.value = v; } catch (e2) {} }
}
function mkGain(v, dest) {
  const g = ctx.createGain();
  g.gain.value = v;
  g.connect(dest);
  return g;
}
function setLoading(key, on) {
  loading[key] = on;
  if (hooks.onLoading) { hooks.onLoading(Object.keys(loading).filter(function (k) { return loading[k]; })); }
}

// ---------- 初始化 ----------
function makeNoise(type, seconds) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let i, w, last = 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  if (type === "white") {
    for (i = 0; i < len; i++) { d[i] = Math.random() * 2 - 1; }
  } else if (type === "pink") {
    for (i = 0; i < len; i++) {
      w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else {
    for (i = 0; i < len; i++) { w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
  }
  return buf;
}

function loopSrc(buf, dest) {
  const s = ctx.createBufferSource();
  s.buffer = buf; s.loop = true; s.connect(dest); s.start();
  return s;
}

function buildBackground() {
  const white = makeNoise("white", 2.5), pink = makeNoise("pink", 2.5), brown = makeNoise("brown", 2.5);
  layerGains.white = mkGain(0, bgMaster); loopSrc(white, layerGains.white);
  layerGains.pink = mkGain(0, bgMaster); loopSrc(pink, layerGains.pink);
  layerGains.brown = mkGain(0, bgMaster); loopSrc(brown, layerGains.brown);
  // 风声：粉红噪音过带通，中心频率与音量各由一个极慢的 LFO 推动
  layerGains.wind = mkGain(0, bgMaster);
  try {
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.Q.value = 0.9; bp.frequency.value = 520;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lfoG = mkGain(300, bp.frequency); lfo.connect(lfoG); lfo.start();
    const gust = ctx.createGain(); gust.gain.value = 0.7;
    const gLfo = ctx.createOscillator(); gLfo.frequency.value = 0.11;
    const gG = mkGain(0.3, gust.gain); gLfo.connect(gG); gLfo.start();
    loopSrc(pink, bp); bp.connect(gust); gust.connect(layerGains.wind);
  } catch (e) {
    loopSrc(pink, layerGains.wind);
  }
}

function ensure(st) {
  if (ctx) {
    try { if (ctx.state === "suspended") { ctx.resume(); } } catch (e) {}
    return true;
  }
  if (!wx.createWebAudioContext) { return false; }
  ctx = wx.createWebAudioContext();
  let dest = ctx.destination;
  try {
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -10; lim.knee.value = 10; lim.ratio.value = 6;
    lim.attack.value = 0.005; lim.release.value = 0.25;
    lim.connect(ctx.destination);
    dest = lim;
  } catch (e) {}
  outBus = mkGain(masterToGain(st.masterVol), dest);
  master = mkGain(0, outBus);
  for (let i = 0; i < 10; i++) {
    const m = ctx.createChannelMerger(2);
    const l = ctx.createOscillator(), r = ctx.createOscillator();
    l.type = "sine"; r.type = "sine";
    l.frequency.value = st.carrier * CARRIER_RATIOS[i];
    r.frequency.value = st.carrier * CARRIER_RATIOS[i] + st.beat;
    l.connect(m, 0, 0);
    r.connect(m, 0, 1);
    const g = mkGain(layerGainVal(st, i), master);
    m.connect(g);
    l.start(); r.start();
    oscL.push(l); oscR.push(r); cGains.push(g);
  }
  bgMaster = mkGain(0, outBus);
  breathBus = mkGain(1, outBus);
  buildBackground();
  return true;
}

function layerGainVal(st, i) { return st.carrierVols[i] / 100 * 0.22 / Math.sqrt(CARRIER_RATIOS[i]); }

// ---------- 解码与无缝循环 ----------
function decode(ab) {
  return new Promise(function (resolve, reject) {
    try { ctx.decodeAudioData(ab, resolve, reject); } catch (e) { reject(e); }
  });
}

function getBuffer(key) {
  const c = buffers[key];
  if (c) { return c.then ? c : Promise.resolve(c); }
  const p = loader.readArrayBuffer(D.FILES[key]).then(decode).then(function (buf) {
    if (!buf || !buf.length) { throw new Error("empty"); }
    buffers[key] = buf;
    return buf;
  }, function (err) { delete buffers[key]; throw err; });
  buffers[key] = p;
  return p;
}

function getLoopBuffer(key) {
  return getBuffer(key).then(function (buf) {
    if (buf.__trimmed) { return buf; }
    const t = makeSeamless(trimBuffer(buf));
    t.__trimmed = true;
    buffers[key] = t;
    return t;
  });
}

// 去掉首尾的淡入淡出/静音，否则交叉淡化时两头都是轻声，会听出凹陷
function trimBuffer(buf) {
  try {
    const SR = buf.sampleRate, LEN = buf.length, CH = buf.numberOfChannels;
    if (!CH || LEN < SR) { return buf; }
    const ch0 = buf.getChannelData(0);
    const win = Math.max(1, Math.floor(SR * 0.02));
    const n = Math.floor(LEN / win);
    if (n < 20) { return buf; }
    const rms = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < win; j++) { const v = ch0[i * win + j]; s += v * v; }
      rms[i] = Math.sqrt(s / win);
    }
    const sorted = Array.prototype.slice.call(rms).sort(function (a, b) { return a - b; });
    const med = sorted[Math.floor(n / 2)] || 0;
    if (med <= 0) { return buf; }
    const thr = med * 0.22;
    let first = 0, last = n - 1;
    while (first < n && rms[first] < thr) { first++; }
    while (last > first && rms[last] < thr) { last--; }
    if (first >= last) { return buf; }
    const from = Math.max(0, first * win - Math.floor(SR * 0.05));
    const to = Math.min(LEN, (last + 1) * win + Math.floor(SR * 0.05));
    if (to - from < SR * 3 || to - from > LEN * 0.98) { return buf; }
    const out = ctx.createBuffer(CH, to - from, SR);
    for (let c = 0; c < CH; c++) { out.getChannelData(c).set(buf.getChannelData(c).subarray(from, to)); }
    return out;
  } catch (e) { return buf; }
}

// 把结尾 X 秒与开头 X 秒做等功率交叉淡化后「烘」进一个新缓冲区，
// 再交给 BufferSource 的原生 loop 循环：不依赖定时调度（小程序里预约起播不可靠），接缝也无凹陷。
function makeSeamless(buf) {
  if (buf.__seamless) { return buf; }
  try {
    const SR = buf.sampleRate, LEN = buf.length, CH = buf.numberOfChannels;
    const X = Math.min(Math.floor(SR * LOOP_XFADE), Math.floor(LEN / 4));
    if (X < SR * 0.1) { buf.__seamless = true; return buf; }
    const N = LEN - X;
    const out = ctx.createBuffer(CH, N, SR);
    for (let c = 0; c < CH; c++) {
      const src = buf.getChannelData(c), dst = out.getChannelData(c);
      dst.set(src.subarray(X, LEN));
      // 输出的最后 X 个样本 = 原尾巴淡出 + 原开头淡入，循环回到 out[0]=原 src[X] 时正好接上
      for (let i = 0; i < X; i++) {
        const t = i / X;
        const fin = Math.sin(t * Math.PI / 2), fout = Math.cos(t * Math.PI / 2);
        dst[N - X + i] = src[LEN - X + i] * fout + src[i] * fin;
      }
    }
    out.__seamless = true;
    return out;
  } catch (e) { return buf; }
}

function createLooper(buffer, bus) {
  let src = null, g = null;
  return {
    start: function () {
      if (src) { return; }
      g = ctx.createGain();
      g.gain.value = 0;
      g.connect(bus);
      src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(g);
      src.start();
      ramp(g.gain, 1, 0.8);
    },
    stop: function () {
      if (!src) { return; }
      const s = src, gg = g;
      src = null; g = null;
      ramp(gg.gain, 0, 0.2);
      setTimeout(function () {
        try { s.stop(); } catch (e) {}
        try { s.disconnect(); } catch (e) {}
        try { gg.disconnect(); } catch (e) {}
      }, 300);
    }
  };
}

// ---------- InnerAudioContext 封装 ----------
function makeInner(file, loop, volume, onEnded) {
  const a = wx.createInnerAudioContext();
  a.loop = loop;
  a.volume = clamp01(volume);
  a.obeyMuteSwitch = false;
  if (onEnded) { a.onEnded(onEnded); }
  // 流式播放中链接过期会报错：换新链接从原位置接着放
  a.__retry = 0;
  a.onError(function (err) {
    if (a.__dead) { return; }
    if (a.__retry < 3 && !loader.cachedPath(file)) {
      a.__retry++;
      let pos = 0;
      try { pos = a.currentTime || 0; } catch (e) {}
      loader.remoteUrl(file, true).then(function (url) {
        if (a.__dead) { return; }
        a.src = url;
        try { a.startTime = pos; } catch (e) {}
        if (!a.__paused) { a.play(); }
      }, function () {});
      return;
    }
    if (hooks.onError) { hooks.onError(file, err); }
  });
  loader.streamUrl(file).then(function (url) {
    if (a.__dead) { return; }
    a.src = url;
    if (!a.__paused) { a.play(); }
  }, function (err) { if (hooks.onError) { hooks.onError(file, err); } });
  loader.cacheInBackground(file);
  return a;
}
function killInner(a) {
  if (!a) { return; }
  a.__dead = true;
  try { a.stop(); } catch (e) {}
  try { a.destroy(); } catch (e) {}
}

// ---------- 自然声 ----------
function natureGain(st, k) { return st.bgVol / 100 * 0.9 * norm(k) * duck; }

function natureStart(k, gv) {
  const n = nature[k] || (nature[k] = { on: false, seq: 0, bus: null, looper: null, inner: null });
  if (n.on) { return; }
  n.on = true;
  const seq = ++n.seq;
  if (D.STREAMED[k]) { n.inner = makeInner(D.FILES[k], true, gv * curMaster); return; }
  if (!n.bus) { n.bus = mkGain(0, outBus); }
  setP(n.bus.gain, gv, 0.15);
  setLoading(k, true);
  getLoopBuffer(k).then(function (buf) {
    setLoading(k, false);
    if (!n.on || seq !== n.seq || n.looper) { return; }
    n.looper = createLooper(buf, n.bus);
    n.looper.start();
  }, function () {
    setLoading(k, false);
    if (!n.on || seq !== n.seq) { return; }
    // 解码失败（个别安卓机不支持某些格式）：退回流式循环
    n.inner = makeInner(D.FILES[k], true, gv * curMaster);
  });
}

function natureStop(k) {
  const n = nature[k];
  if (!n || !n.on) { return; }
  n.on = false; n.seq++;
  setLoading(k, false);
  if (n.bus) { setP(n.bus.gain, 0, 0.2); }
  if (n.looper) { n.looper.stop(); n.looper = null; }
  if (n.inner) { killInner(n.inner); n.inner = null; }
  // 内存控制：不在用的解码数据只保留少量
  const idle = Object.keys(buffers).filter(function (key) { return !(nature[key] && nature[key].on) && key.indexOf("breath_") !== 0; });
  if (idle.length > 3) { idle.slice(0, idle.length - 3).forEach(function (key) { delete buffers[key]; }); }
}

function natureSetGain(k, gv, tc) {
  const n = nature[k];
  if (!n || !n.on) { return; }
  if (n.bus) { setP(n.bus.gain, gv, tc || 0.08); }
  if (n.inner) { n.inner.volume = clamp01(gv * curMaster); }
}

// ---------- 音乐与冥想引导 ----------
function musicVol(st) { return st.musicVol / 100 * norm(st.music) * curMaster * duck; }

function musicPlay(st) {
  if (music.key !== st.music || !music.inner) {
    killInner(music.inner);
    music.key = st.music;
    music.inner = makeInner(D.FILES[st.music], true, musicVol(st));
  } else {
    music.inner.volume = clamp01(musicVol(st));
    if (music.inner.paused !== false || music.inner.__paused) { music.inner.__paused = false; if (music.inner.src) { music.inner.play(); } }
  }
}
function musicStop() {
  if (music.inner) { killInner(music.inner); music.inner = null; music.key = null; }
}

function guideVol(st) { return st.guideVol / 100 * norm(st.guide) * curMaster; }

function guidePlay(st, restart) {
  if (guide.key === st.guide && guide.inner) {
    guide.inner.volume = clamp01(guideVol(st));
    if (guide.ended && !restart) { return; }
    if (guide.ended) { guide.ended = false; try { guide.inner.seek(0); } catch (e) {} }
    if (!guide.playing) {
      guide.inner.__paused = false;
      if (guide.inner.src) { guide.inner.play(); }
      guide.playing = true;
    }
    return;
  }
  killInner(guide.inner);
  guide.key = st.guide;
  guide.ended = false;
  guide.playing = true;
  const key = st.guide;
  guide.inner = makeInner(D.FILES[key], false, guideVol(st), function () {
    if (guide.key !== key) { return; }
    guide.ended = true; guide.playing = false;
    if (hooks.onGuideEnded) { hooks.onGuideEnded(key); }
  });
}
function guidePause() {
  if (guide.inner && guide.playing) {
    guide.inner.__paused = true;
    try { guide.inner.pause(); } catch (e) {}
  }
  guide.playing = false;
}
function guideReset() {
  killInner(guide.inner);
  guide.inner = null; guide.key = null; guide.ended = false; guide.playing = false;
}

// ---------- 对外：按状态同步 ----------
function sync(st, playing, opts) {
  opts = opts || {};
  if (!playing) {
    if (!ctx) { return; }
    ramp(master.gain, 0, 1.0);
    Object.keys(layerGains).forEach(function (n) { ramp(layerGains[n].gain, 0, 0.9); layerOn[n] = false; });
    Object.keys(nature).forEach(natureStop);
    if (music.inner) { music.inner.__paused = true; try { music.inner.pause(); } catch (e) {} }
    guidePause();
    clearTimeout(suspendTimer);
    suspendTimer = setTimeout(function () { try { ctx.suspend(); } catch (e) {} }, 1500);
    return;
  }
  clearTimeout(suspendTimer);
  if (!ensure(st)) { return; }
  curMaster = masterToGain(st.masterVol);
  setP(outBus.gain, curMaster, 0.05);
  setP(master.gain, st.beatOn ? volToGain(st.volume) : 0, opts.fresh ? 0.4 : 0.08);
  for (let i = 0; i < 10; i++) {
    const f = st.carrier * CARRIER_RATIOS[i];
    setP(oscL[i].frequency, f, 0.06);
    setP(oscR[i].frequency, f + st.beat, 0.06);
    setP(cGains[i].gain, layerGainVal(st, i), 0.05);
  }
  const newDuck = typeof opts.duck === "number" ? opts.duck : 1;
  const tc = newDuck !== duck ? 0.5 : 0.08;
  duck = newDuck;
  setP(bgMaster.gain, st.bgOn ? st.bgVol / 100 * duck : 0, tc);
  Object.keys(LAYER_BASE).forEach(function (n) {
    const want = !!st.layers[n];
    if (layerOn[n] !== want) { ramp(layerGains[n].gain, want ? LAYER_BASE[n] : 0, 0.9); layerOn[n] = want; }
  });
  Object.keys(st.nature).forEach(function (k) {
    const want = st.nature[k] && st.bgOn;
    if (want) { natureStart(k, natureGain(st, k)); natureSetGain(k, natureGain(st, k), tc); }
    else { natureStop(k); }
  });
  if (st.music && st.musicOn) { musicPlay(st); } else { musicStop(); }
  if (st.guide && st.guideOn && !opts.holdGuide) { guidePlay(st, !!opts.restartGuide); }
  else if (!st.guide) { guideReset(); }
  else { guidePause(); }
}

// 呼吸提示语音（短音频，解码后零延迟播放）
function breathVoice(name, vol, st) {
  if (!ensure(st)) { return; }
  setP(breathBus.gain, Math.pow(vol / 100, 1.3) * 1.4, 0.05);
  getBuffer("breath_" + name).then(function (buf) {
    const s = ctx.createBufferSource();
    s.buffer = buf; s.connect(breathBus); s.start();
  }, function () {
    const a = makeInner(D.FILES["breath_" + name], false, Math.pow(vol / 100, 1.3) * curMaster);
    a.onEnded(function () { killInner(a); });
  });
}
function preloadBreath() {
  ["inhale", "hold", "exhale"].forEach(function (n) { loader.download(D.FILES["breath_" + n]).catch(function () {}); });
}

function guidePos() {
  try { return guide.inner && guide.key ? (guide.inner.currentTime || 0) : 0; } catch (e) { return 0; }
}
function guideSeek(sec) {
  if (!guide.inner) { return; }
  try { guide.inner.seek(Math.max(0, sec)); } catch (e) {}
}

function guideState() { return { key: guide.key, playing: guide.playing, ended: guide.ended }; }

function resume() { try { if (ctx && ctx.state !== "running") { ctx.resume(); } } catch (e) {} }

function destroy() {
  Object.keys(nature).forEach(natureStop);
  musicStop(); guideReset();
  try { if (ctx) { ctx.close(); } } catch (e) {}
  ctx = null;
  oscL.length = 0; oscR.length = 0; cGains.length = 0;
  Object.keys(layerGains).forEach(function (k) { delete layerGains[k]; delete layerOn[k]; });
  Object.keys(nature).forEach(function (k) { delete nature[k]; });
  Object.keys(buffers).forEach(function (k) { delete buffers[k]; });
}

module.exports = { guidePos, guideSeek, sync, breathVoice, preloadBreath, guideState, resume, destroy, hooks, CARRIER_RATIOS };
