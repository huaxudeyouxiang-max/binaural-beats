#!/usr/bin/env python3
"""把各场景离线混成整段音频，供小程序锁屏后用后台音频播放器播放。

混音规则与 miniprogram/utils/engine.js 一致（场景默认音量、总音量 80%）：
  双耳节拍 10 层（左 f、右 f+拍频）× 节拍音量 → 总线
  噪音（同样的棕/粉/白噪音算法）× 背景音量 → 总线
  自然声（去首尾静音 + 交叉淡化无缝循环）× 背景音量 × 0.9 × 响度系数 → 总线
  总线 × 总音量增益；轻音乐、人声引导按 InnerAudioContext 的音量（≤1）直接叠加
文件长度 = 场景定时；开头 3 秒淡入，结尾 20 秒淡出。

用法：python3 tools/render_lockscreen.py   （在 wxapp 目录下运行）
依赖：numpy、macOS 自带 afconvert
"""
import json, math, os, subprocess, sys, tempfile, wave
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
WXAPP = os.path.dirname(HERE)
AUDIO = os.path.join(os.path.dirname(WXAPP), "audio")
OUT = os.path.join(HERE, "out")
SR = 44100
CHUNK = SR * 30
MASTER_VOL = 80
RATIOS = [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7]
LAYER_BASE = {"white": 0.10, "pink": 0.16, "brown": 0.22}
XFADE = 1.2
FADE_IN, FADE_OUT = 3.0, 20.0

# 场景名 → 输出文件名（与 miniprogram/utils/data.js 的 LOCK_MIX 对应）
TARGETS = {
    "深度睡眠": "lock-deep-sleep.m4a", "失眠缓解": "lock-insomnia.m4a", "海浪入眠": "lock-waves-sleep.m4a", "睡眠引导": "lock-guide-sleep.m4a",
    "午休小憩": "lock-nap.m4a",
    "冥想放松": "lock-relax-meditate.m4a",
    "睡前阅读": "lock-bedtime-reading.m4a",
    "看书自习": "lock-reading.m4a",
    "学习记忆": "lock-memory.m4a",
    "专注工作": "lock-focus-work.m4a",
    "深度工作": "lock-deep-work.m4a",
    "早晨唤醒": "lock-morning.m4a",
    "提神警觉": "lock-alert.m4a",
    "正念专注": "lock-mindful.m4a",
    "疲劳缓解": "lock-fatigue.m4a",
    "降低焦虑": "lock-anxiety.m4a",
}


def load_data():
    js = ("const D=require(%r);console.log(JSON.stringify({modes:D.MODES,files:D.FILES,gain:D.GAIN}))"
          % os.path.join(WXAPP, "miniprogram/utils/data.js"))
    return json.loads(subprocess.check_output(["node", "-e", js]))


def decode(path, tmp):
    wav = os.path.join(tmp, os.path.basename(path) + ".wav")
    subprocess.check_call(["afconvert", "-f", "WAVE", "-d", "LEI16@%d" % SR, "-c", "2", path, wav])
    with wave.open(wav) as w:
        a = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
    return a.reshape(-1, 2)


def trim(buf):
    """同 engine.js trimBuffer：去掉首尾低于中位 RMS 22% 的淡入淡出/静音。"""
    win = int(SR * 0.02)
    n = len(buf) // win
    if n < 20:
        return buf
    rms = np.sqrt((buf[: n * win, 0].reshape(n, win) ** 2).mean(axis=1))
    med = np.median(rms)
    if med <= 0:
        return buf
    idx = np.where(rms >= med * 0.22)[0]
    if not len(idx):
        return buf
    a = max(0, idx[0] * win - int(SR * 0.05))
    b = min(len(buf), (idx[-1] + 1) * win + int(SR * 0.05))
    if b - a < SR * 3 or b - a > len(buf) * 0.98:
        return buf
    return buf[a:b]


def seamless(buf):
    """同 engine.js makeSeamless：尾部与开头等功率交叉淡化后可直接首尾相接。"""
    x = min(int(SR * XFADE), len(buf) // 4)
    out = buf[x:].copy()
    t = (np.arange(x) / x)[:, None]
    out[-x:] = buf[-x:] * np.cos(t * math.pi / 2) + buf[:x] * np.sin(t * math.pi / 2)
    return out


def noise(kind, seconds=30):
    n = int(SR * seconds)
    rng = np.random.default_rng(7)
    w = rng.uniform(-1, 1, n)
    if kind == "white":
        d = w
    elif kind == "brown":
        d = np.empty(n)
        last = 0.0
        for i in range(n):
            last = (last + 0.02 * w[i]) / 1.02
            d[i] = last * 3.5
    else:
        d = np.empty(n)
        b = [0.0] * 7
        for i in range(n):
            wi = w[i]
            b[0] = 0.99886 * b[0] + wi * 0.0555179; b[1] = 0.99332 * b[1] + wi * 0.0750759
            b[2] = 0.96900 * b[2] + wi * 0.1538520; b[3] = 0.86650 * b[3] + wi * 0.3104856
            b[4] = 0.55000 * b[4] + wi * 0.5329522; b[5] = -0.7616 * b[5] - wi * 0.0168980
            d[i] = (sum(b[:6]) + b[6] + wi * 0.5362) * 0.11
            b[6] = wi * 0.115926
    mono = seamless(np.repeat(d[:, None], 2, axis=1).astype(np.float32))
    return mono


def take(loop, start, n):
    """从循环缓冲区里取 [start, start+n) 的样本。"""
    L = len(loop)
    idx = (np.arange(start, start + n) % L)
    return loop[idx]


def render(mode, data, tmp):
    gain, files = data["gain"], data["files"]
    total = int(mode["timerMin"] * 60 * SR)
    master = (MASTER_VOL / 100) ** 1.6 * 1.25
    beat_g = (mode["volume"] / 100) ** 1.4 * 0.6
    bg = mode["bgVol"] / 100

    loops = []  # (循环缓冲, 增益, 是否经过总线)
    for k, on in mode["layers"].items():
        if on:
            loops.append((noise(k), bg * LAYER_BASE[k], True))
    for k, on in mode["nature"].items():
        if on:
            loops.append((seamless(trim(decode(os.path.join(AUDIO, files[k]), tmp))), bg * 0.9 * gain.get(k, 1), True))
    if mode.get("music") and mode["musicVol"]:
        m = decode(os.path.join(AUDIO, files[mode["music"]]), tmp)
        loops.append((seamless(m), min(1.0, mode["musicVol"] / 100 * gain.get(mode["music"], 1) * master), False))
    guide = None
    if mode.get("guide"):
        guide = decode(os.path.join(AUDIO, files[mode["guide"]]), tmp)
        guide_g = min(1.0, mode["guideVol"] / 100 * gain.get(mode["guide"], 1) * master)

    layers = [(mode["carrier"] * r, mode["carrierVols"][i] / 100 * 0.22 / math.sqrt(r)) for i, r in enumerate(RATIOS)]
    pcm = os.path.join(tmp, "mix.wav")
    peak = 0.0
    with wave.open(pcm, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        for s0 in range(0, total, CHUNK):
            n = min(CHUNK, total - s0)
            t = (np.arange(s0, s0 + n) / SR)
            bus = np.zeros((n, 2))
            for f, g in layers:
                if g > 0:
                    bus[:, 0] += g * np.sin(2 * math.pi * f * t)
                    bus[:, 1] += g * np.sin(2 * math.pi * (f + mode["beat"]) * t)
            bus *= beat_g
            out = np.zeros((n, 2))
            for loop, g, via_bus in loops:
                seg = take(loop, s0, n) * g
                if via_bus:
                    bus += seg
                else:
                    out += seg
            out += bus * master
            if guide is not None and s0 < len(guide):
                seg = guide[s0: s0 + n] * guide_g
                out[: len(seg)] += seg
            env = np.ones(n)
            env = np.minimum(env, t / FADE_IN)
            env = np.minimum(env, (total / SR - t) / FADE_OUT)
            out *= np.clip(env, 0, 1)[:, None]
            # 与 engine.js 的限幅器作用类似：-1 dBFS 以上软限幅
            out = np.tanh(out / 0.89) * 0.89
            peak = max(peak, float(np.abs(out).max()))
            w.writeframes((out * 32767).astype("<i2").tobytes())
    return pcm, peak


def main():
    os.makedirs(OUT, exist_ok=True)
    data = load_data()
    modes = {m["name"]: m for m in data["modes"]}
    with tempfile.TemporaryDirectory() as tmp:
        only = sys.argv[1:]  # 可只渲染指定场景：python3 tools/render_lockscreen.py 海浪入眠
        for name, fn in TARGETS.items():
            if only and name not in only:
                continue
            pcm, peak = render(modes[name], data, tmp)
            dst = os.path.join(OUT, fn)
            # HE-AAC 48 kbps 立体声：双耳节拍的载波都在 1.3 kHz 以下，落在核心编码频段
            subprocess.check_call(["afconvert", "-f", "m4af", "-d", "aach", "-b", "48000", pcm, dst])
            print("%s → %s  峰值 %.2f  %.1f MB" % (name, fn, peak, os.path.getsize(dst) / 1048576))


if __name__ == "__main__":
    sys.exit(main())
