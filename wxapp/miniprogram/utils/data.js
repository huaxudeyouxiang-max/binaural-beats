// 场景、声音、响度等静态数据（与网页版 binaural-beats.html 保持一致）

const NONE_L = { white: false, pink: false, brown: false, wind: false };
const NONE_N = { waves: false, stream: false, birds: false, forestrain: false, heavyrain: false, thunder: false, crickets: false, fireplace: false, library: false, studyroom: false, classroom: false };
function L(o) { return Object.assign({}, NONE_L, o); }
function N(o) { return Object.assign({}, NONE_N, o); }

// 音量为响度归一化之后的档位；带人声的模式背景压低，保证人声高出背景约 20 dB
const MODES = [
  { name: "深度睡眠", cat: "sleep", desc: "1 Hz 慢波，雨打芭蕉、大雨加棕噪音，沉入深睡",
    beat: 1, carrier: 180, volume: 16, timerMin: 60, bgVol: 30, musicVol: 30, music: null,
    carrierVols: [72,55,35,15,0,0,0,0,0,0], layers: L({ brown: true }), nature: N({ forestrain: true, heavyrain: true }) },
  { name: "失眠缓解", cat: "sleep", desc: "2 Hz 慢波，钢琴伴虫鸣，让停不下来的脑子安静",
    beat: 2, carrier: 180, volume: 16, timerMin: 45, bgVol: 22, musicVol: 34, music: "sleeping",
    carrierVols: [72,58,42,22,10,0,0,0,0,0], layers: L({ brown: true }), nature: N({ crickets: true }) },
  { name: "海浪入眠", cat: "sleep", desc: "3 Hz 慢波，海浪伴粉红噪音与钢琴，随浪声入眠",
    beat: 3, carrier: 175, volume: 15, timerMin: 45, bgVol: 26, musicVol: 24, music: "reverie",
    carrierVols: [68,58,46,30,16,6,0,0,0,0], layers: L({ pink: true }), nature: N({ waves: true }) },
  { name: "午休小憩", cat: "relax", desc: "4 Hz Theta，海浪配钢琴，30 分钟醒来不发沉",
    beat: 4, carrier: 200, volume: 18, timerMin: 30, bgVol: 30, musicVol: 26, music: "sleeping",
    carrierVols: [62,56,48,36,22,12,4,0,0,0], layers: L({}), nature: N({ waves: true }) },
  { name: "冥想放松", cat: "relax", desc: "6 Hz Theta，海浪与鸟鸣铺底，静坐放空",
    beat: 6, carrier: 190, volume: 18, timerMin: 20, bgVol: 32, musicVol: 28, music: null,
    carrierVols: [56,52,48,38,28,18,10,4,0,0], layers: L({}), nature: N({ waves: true, birds: true }) },
  { name: "睡前阅读", cat: "relax", desc: "8 Hz Alpha，翻书声、炉火和吉他，放松而清醒",
    beat: 8, carrier: 200, volume: 19, timerMin: 45, bgVol: 34, musicVol: 26, music: "forestwalk",
    carrierVols: [52,50,48,42,32,22,15,9,4,0], layers: L({}), nature: N({ library: true, fireplace: true }) },
  { name: "看书自习", cat: "focus", desc: "12 Hz Alpha，粉红噪音隔开杂音，陪你读完一章",
    beat: 12, carrier: 200, volume: 20, timerMin: 45, bgVol: 26, musicVol: 26, music: "cleansoul",
    carrierVols: [46,48,50,46,40,30,22,15,9,4], layers: L({ pink: true }), nature: N({ library: true }) },
  { name: "学习记忆", cat: "focus", desc: "10 Hz Alpha，自习室环境声，适合背诵复习",
    beat: 10, carrier: 210, volume: 20, timerMin: 30, bgVol: 36, musicVol: 22, music: null,
    carrierVols: [48,50,50,46,38,28,20,12,6,0], layers: L({}), nature: N({ studyroom: true }) },
  { name: "专注工作", cat: "focus", desc: "16 Hz Beta，轻音乐加棕噪音，持续输出不分心",
    beat: 16, carrier: 220, volume: 22, timerMin: 45, bgVol: 28, musicVol: 32, music: "wallpaper",
    carrierVols: [40,44,48,50,46,40,32,24,16,10], layers: L({ brown: true }), nature: N({ studyroom: true }) },
  { name: "深度工作", cat: "focus", desc: "20 Hz Beta，电子氛围乐，60 分钟长时攻坚",
    beat: 20, carrier: 220, volume: 22, timerMin: 60, bgVol: 26, musicVol: 32, music: "floating",
    carrierVols: [36,40,46,50,50,46,42,36,28,20], layers: L({ brown: true }), nature: N({}) },
  { name: "早晨唤醒", cat: "focus", desc: "24 Hz Beta，鸟鸣与吉他，15 分钟温和开机",
    beat: 24, carrier: 220, volume: 20, timerMin: 15, bgVol: 34, musicVol: 28, music: "forestwalk",
    carrierVols: [34,40,46,50,50,46,40,32,24,16], layers: L({}), nature: N({ birds: true }) },
  { name: "提神警觉", cat: "focus", desc: "32 Hz Gamma 短时提神，10 分钟后自动停止",
    beat: 32, carrier: 240, volume: 22, timerMin: 10, bgVol: 20, musicVol: 20, music: null,
    carrierVols: [30,36,42,48,50,50,46,40,34,28], layers: L({}), nature: N({}) },
  { name: "睡眠引导", cat: "meditate", also: "sleep", guide: "guide_sleep", mins: 21, desc: "身体扫描人声引导，2 Hz 慢波伴细雨入睡",
    beat: 2, carrier: 170, volume: 12, timerMin: 50, bgVol: 14, musicVol: 0, music: null, guideVol: 85,
    carrierVols: [72,58,42,20,8,0,0,0,0,0], layers: L({ brown: true }), nature: N({ forestrain: true, heavyrain: true }) },
  { name: "正念专注", cat: "meditate", also: "focus", guide: "guide_focus", mins: 11, desc: "11 分钟正念练习，10 Hz Alpha 伴溪流",
    beat: 10, carrier: 200, volume: 14, timerMin: 15, bgVol: 16, musicVol: 0, music: null, guideVol: 80,
    carrierVols: [46,48,50,46,40,30,22,15,9,4], layers: L({}), nature: N({ stream: true }) },
  { name: "疲劳缓解", cat: "meditate", also: "relax", guide: "guide_fatigue", mins: 23, desc: "23 分钟放松练习，5 Hz Theta 伴海浪",
    beat: 5, carrier: 190, volume: 13, timerMin: 26, bgVol: 16, musicVol: 0, music: null, guideVol: 80,
    carrierVols: [62,56,48,34,20,10,4,0,0,0], layers: L({}), nature: N({ waves: true }) },
  { name: "降低焦虑", cat: "meditate", guide: "guide_anxiety", mins: 15, desc: "15 分钟慈心练习，8 Hz Alpha 伴雨声",
    beat: 8, carrier: 200, volume: 13, timerMin: 18, bgVol: 16, musicVol: 0, music: null, guideVol: 80,
    carrierVols: [56,52,48,40,28,18,10,4,0,0], layers: L({}), nature: N({ forestrain: true }) }
];

const CATS = [
  { key: "sleep", label: "睡眠", sub: "Delta 慢波，配合定时自动停止" },
  { key: "relax", label: "放松", sub: "Theta / Alpha 频段，慢下来" },
  { key: "focus", label: "专注", sub: "Beta / Alpha 频段，选一个就开始" },
  { key: "meditate", label: "冥想", sub: "中文人声引导，配合对应的双耳节拍" }
];

const PRESETS = [
  { hz: 1, band: "Delta", name: "深睡", vols: [72,55,35,15,0,0,0,0,0,0] },
  { hz: 2, band: "Delta", name: "沉睡", vols: [72,58,42,22,10,0,0,0,0,0] },
  { hz: 3, band: "Delta", name: "入梦", vols: [68,58,46,30,16,6,0,0,0,0] },
  { hz: 4, band: "Theta", name: "困倦", vols: [62,56,48,36,22,12,4,0,0,0] },
  { hz: 6, band: "Theta", name: "梦境", vols: [56,52,48,38,28,18,10,4,0,0] },
  { hz: 8, band: "Alpha", name: "放松", vols: [52,50,48,42,32,22,15,9,4,0] },
  { hz: 12, band: "Alpha", name: "清醒", vols: [46,48,50,46,40,30,22,15,9,4] },
  { hz: 16, band: "Beta", name: "专注", vols: [40,44,48,50,46,40,32,24,16,10] },
  { hz: 24, band: "Beta", name: "活跃", vols: [34,40,46,50,50,46,40,32,24,16] },
  { hz: 32, band: "Gamma", name: "警觉", vols: [30,36,42,48,50,50,46,40,34,28] }
];

const NATURE = [
  { key: "waves", label: "海浪" }, { key: "stream", label: "溪流" }, { key: "birds", label: "鸟鸣" },
  { key: "forestrain", label: "雨打芭蕉" }, { key: "heavyrain", label: "大雨" }, { key: "thunder", label: "雷雨" },
  { key: "crickets", label: "夏夜虫鸣" }, { key: "fireplace", label: "炉火" }, { key: "library", label: "图书馆" },
  { key: "studyroom", label: "自习室" }, { key: "classroom", label: "数学课" }
];
const NOISE = [
  { key: "white", label: "白噪音" }, { key: "pink", label: "粉红噪音" }, { key: "brown", label: "棕噪音" }, { key: "wind", label: "风声" }
];
const MUSIC = [
  { key: "reverie", label: "Reverie", group: "放松" },
  { key: "sleeping", label: "Sleeping Alone", group: "放松" },
  { key: "forestwalk", label: "Forest Walk", group: "放松" },
  { key: "cleansoul", label: "Clean Soul", group: "工作学习" },
  { key: "wallpaper", label: "Wallpaper", group: "工作学习" },
  { key: "backbay", label: "Backbay Lounge", group: "工作学习" },
  { key: "floating", label: "Floating Cities", group: "工作学习" }
];

const FILES = {
  waves: "ocean-waves.mp3", stream: "forest-stream.mp3", birds: "forest-birds.mp3", forestrain: "banana-rain.m4a",
  thunder: "thunder.m4a", crickets: "crickets.m4a", fireplace: "fireplace.m4a", classroom: "mathclass.m4a",
  heavyrain: "heavy-rain.mp3", library: "library.mp3", studyroom: "studyroom-new.mp3",
  reverie: "reverie.mp3", sleeping: "sleeping-alone.mp3", forestwalk: "forest-walk.mp3", cleansoul: "clean-soul.m4a",
  wallpaper: "wallpaper.m4a", backbay: "backbay-lounge.m4a", floating: "floating-cities.m4a",
  guide_sleep: "guide-sleep.mp3", guide_focus: "guide-focus.mp3", guide_fatigue: "guide-fatigue.mp3", guide_anxiety: "guide-anxiety.mp3",
  lock_deep: "lock-deep-sleep.m4a", lock_insomnia: "lock-insomnia.m4a", lock_guide_sleep: "lock-guide-sleep.m4a", lock_waves_sleep: "lock-waves-sleep.m4a",
  lock_nap: "lock-nap.m4a", lock_relax_meditate: "lock-relax-meditate.m4a", lock_bedtime_reading: "lock-bedtime-reading.m4a", lock_reading: "lock-reading.m4a", lock_memory: "lock-memory.m4a", lock_focus_work: "lock-focus-work.m4a", lock_deep_work: "lock-deep-work.m4a", lock_morning: "lock-morning.m4a", lock_alert: "lock-alert.m4a", lock_mindful: "lock-mindful.m4a", lock_fatigue: "lock-fatigue.m4a", lock_anxiety: "lock-anxiety.m4a",
  breath_inhale: "breath-inhale.mp3", breath_hold: "breath-hold.mp3", breath_exhale: "breath-exhale.mp3"
};

// 各音频的响度归一化系数：背景声与音乐约 -24 dBFS，人声约 -16 dBFS
const GAIN = { waves: 2.79, stream: 2.45, birds: 2.75, forestrain: 3.93, thunder: 1.51, crickets: 2.15, fireplace: 1.58, classroom: 0.5, heavyrain: 0.36, library: 3.85, studyroom: 6.1,
  reverie: 0.44, sleeping: 0.68, forestwalk: 0.41, cleansoul: 1.3, wallpaper: 0.24, backbay: 0.74, floating: 0.72,
  guide_sleep: 1.64, guide_focus: 1.82, guide_fatigue: 1.64, guide_anxiety: 1.86 };

// 锁屏用的整段预混音频（tools/render_lockscreen.py 生成，长度 = 场景定时，含默认音量下的全部声音）
const LOCK_MIX = {
  "深度睡眠": "lock_deep",
  "失眠缓解": "lock_insomnia",
  "海浪入眠": "lock_waves_sleep",
  "睡眠引导": "lock_guide_sleep",
  "午休小憩": "lock_nap",
  "冥想放松": "lock_relax_meditate",
  "睡前阅读": "lock_bedtime_reading",
  "看书自习": "lock_reading",
  "学习记忆": "lock_memory",
  "专注工作": "lock_focus_work",
  "深度工作": "lock_deep_work",
  "早晨唤醒": "lock_morning",
  "提神警觉": "lock_alert",
  "正念专注": "lock_mindful",
  "疲劳缓解": "lock_fatigue",
  "降低焦虑": "lock_anxiety"
};

// 长音频不解码进内存，直接用 InnerAudioContext 流式播放
const STREAMED = { classroom: true };

const BREATHS = {
  "46": { name: "4-6 舒缓呼吸", short: "4-6 舒缓", desc: "放松减压", phases: [{ label: "吸气", sec: 4 }, { label: "呼气", sec: 6 }] },
  "426": { name: "4-2-6 静心呼吸", short: "4-2-6 静心", desc: "安抚焦虑", phases: [{ label: "吸气", sec: 4 }, { label: "屏住", sec: 2 }, { label: "呼气", sec: 6 }] },
  "478": { name: "4-7-8 安眠呼吸", short: "4-7-8 安眠", desc: "助眠入睡", phases: [{ label: "吸气", sec: 4 }, { label: "屏住", sec: 7 }, { label: "呼气", sec: 8 }] },
  "4444": { name: "4-4-4-4 箱式呼吸", short: "4-4-4-4 箱式", desc: "专注稳定", phases: [{ label: "吸气", sec: 4 }, { label: "屏住", sec: 4 }, { label: "呼气", sec: 4 }, { label: "屏住", sec: 4 }] }
};

const BANDS = [
  { key: "delta", name: "Delta", max: 4, label: "深睡" },
  { key: "theta", name: "Theta", max: 8, label: "冥想" },
  { key: "alpha", name: "Alpha", max: 13, label: "放松" },
  { key: "beta", name: "Beta", max: 30, label: "专注" },
  { key: "gamma", name: "Gamma", max: 999, label: "警觉" }
];
function bandOf(hz) {
  for (let i = 0; i < BANDS.length; i++) { if (hz < BANDS[i].max || i === BANDS.length - 1) { return BANDS[i]; } }
  return BANDS[2];
}

module.exports = { LOCK_MIX, MODES, CATS, PRESETS, NATURE, NOISE, MUSIC, FILES, GAIN, STREAMED, BREATHS, BANDS, bandOf, NONE_L, NONE_N };
