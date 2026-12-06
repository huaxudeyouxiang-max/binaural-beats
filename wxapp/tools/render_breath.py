#!/usr/bin/env python3
"""呼吸调节法的整段音频：4 种呼吸方式 × 5 种时长，共 20 段。

锁屏后实时混音会停，所以呼吸也交给后台播放器：先放这段呼吸引导，放完自动接场景的整段预混。
内容 = 每个呼吸阶段开头的语音提示（吸气/屏住/呼气，原录音）+ 很轻的棕噪音垫底（避免整段静音）。
语音音量与实时版一致：提示音量 70%、总音量 80%。

用法：python3 tools/render_breath.py   （在 wxapp 目录下运行，输出到 tools/out）
"""
import json, os, subprocess, sys, tempfile, wave
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from render_lockscreen import AUDIO, OUT, SR, WXAPP, decode, noise, take  # noqa: E402

MINUTES = [2, 3, 5, 8, 10]
VOICE_G = (0.70 ** 1.3) * 1.4 * ((0.80 ** 1.6) * 1.25)   # 与 engine.breathVoice 相同
BED_G = 0.05            # 棕噪音垫底，约 -40 dBFS
FADE_IN, FADE_OUT = 0.2, 2.0   # 开头不淡入太久，第一声「吸气」要完整


def main():
    js = "const D=require(%r);console.log(JSON.stringify(D.BREATHS))" % os.path.join(WXAPP, "miniprogram/utils/data.js")
    breaths = json.loads(subprocess.check_output(["node", "-e", js]))
    os.makedirs(OUT, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        voice = {k: decode(os.path.join(AUDIO, "breath-%s.mp3" % k), tmp) for k in ("inhale", "hold", "exhale")}
        bed = noise("brown")
        for key, b in breaths.items():
            for mins in MINUTES:
                total = int(mins * 60 * SR)
                out = take(bed, 0, total) * BED_G
                t, i = 0.0, 0
                phases = b["phases"]
                while t < mins * 60 - 0.5:
                    ph = phases[i % len(phases)]
                    v = voice["inhale" if ph["label"] == "吸气" else "exhale" if ph["label"] == "呼气" else "hold"]
                    s0 = int(t * SR)
                    seg = v[: max(0, min(len(v), total - s0))]
                    out[s0: s0 + len(seg)] += seg * VOICE_G
                    t += ph["sec"]
                    i += 1
                tt = np.arange(total) / SR
                env = np.clip(np.minimum(tt / FADE_IN, (total / SR - tt) / FADE_OUT), 0, 1)
                out = np.tanh(out * env[:, None] / 0.89) * 0.89
                pcm = os.path.join(tmp, "b.wav")
                with wave.open(pcm, "wb") as w:
                    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
                    w.writeframes((out[:, 0] * 32767).astype("<i2").tobytes())
                dst = os.path.join(OUT, "breath-%s-%d.m4a" % (key, mins))
                subprocess.check_call(["afconvert", "-f", "m4af", "-d", "aach", "-b", "32000", pcm, dst])
                print("%s %d 分 → %s  %.2f MB" % (b["name"], mins, os.path.basename(dst), os.path.getsize(dst) / 1048576))


if __name__ == "__main__":
    sys.exit(main())
