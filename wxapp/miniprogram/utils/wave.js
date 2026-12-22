// 柔和光波（Soft Glowing Wave）：几组细光带横向流动、慢速呼吸起伏，不闪烁。
// 后台播放器拿不到音频频谱，所以按播放状态、拍频、音量驱动：
// 停止时几乎平静；播放时振幅缓慢升起，约 9 秒一次呼吸式明暗；拍频越高流动略快（有上限）。
//
// 画布铺满整个顶部区域，光带按锚点元素定位：
//   bands: [{ anchor: "#player", amp: 51, strands: 4, fill: true },
//           { anchor: "#heroTitle", amp: 13, strands: 3, alpha: .6, gap: "#titleText", lag: 1.6 }]
// gap：这个元素所在的横向区间留空（文字两侧才有光），边缘渐隐。

const CYAN = [141, 227, 220];
const LAVENDER = [182, 166, 242];
const STRANDS = [
  { amp: 1.0, ph: 0.0, w: 1.3, a: 0.55 },
  { amp: 0.78, ph: 1.7, w: 1.0, a: 0.42 },
  { amp: 0.6, ph: 3.1, w: 0.9, a: 0.32 },
  { amp: 0.42, ph: 4.4, w: 0.8, a: 0.24 }
];

function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + Math.max(0, a).toFixed(3) + ")"; }
function mix(a, b, u) { return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * u)); }

function create(selector, bands) {
  const w = { running: false, energy: 0.15, t: 0, last: 0, input: { playing: false, beat: 2, vol: 80 }, bands: [] };

  wx.createSelectorQuery().select(selector).fields({ node: true, size: true }).exec((res) => {
    const r = res && res[0];
    if (!r || !r.node) { return; }
    let dpr = 2;
    try { dpr = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()).pixelRatio || 2; } catch (e) {}
    dpr = Math.min(dpr, 2);   // 光带本来就是虚的，2 倍够用，省电
    const canvas = r.node;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    w.canvas = canvas; w.ctx = ctx; w.W = r.width; w.H = r.height;
    measure();
    if (w.running) { w.running = false; start(); }
  });

  // 量锚点位置（相对画布）；标题换了要重新量留空宽度
  function measure() {
    if (!w.canvas) { return; }
    const q = wx.createSelectorQuery();
    q.select(selector).boundingClientRect();
    bands.forEach((b) => { q.select(b.anchor).boundingClientRect(); q.select(b.gap || b.anchor).boundingClientRect(); });
    q.exec((res) => {
      const c = res && res[0];
      if (!c) { return; }
      w.bands = bands.map((b, i) => {
        const a = res[1 + i * 2], g = b.gap ? res[2 + i * 2] : null;
        if (!a) { return null; }
        return Object.assign({}, b, {
          cy: a.top + a.height / 2 - c.top,
          gapL: g ? g.left - c.left - 14 : 0, gapR: g ? g.right - c.left + 14 : 0
        });
      }).filter(Boolean);
    });
  }

  function ys(t, s, flow, amp, cy, ph) {
    const W = w.W, pts = [];
    for (let x = 0; x <= W + 1; x += 5) {
      const u = x / W;
      const env = Math.pow(Math.sin(Math.PI * u), 1.6);   // 两端收细，像一条光带
      const y = Math.sin(u * 7.2 + t * flow + s.ph + ph) * 0.6
        + Math.sin(u * 3.1 - t * flow * 0.63 + s.ph * 1.9 + ph) * 0.3
        + Math.sin(u * 13.0 + t * flow * 1.37 + s.ph * 0.5) * 0.1;
      pts.push(x, cy + y * amp * s.amp * env);
    }
    return pts;
  }
  function path(ctx, pts, back) {
    if (!back) { ctx.moveTo(pts[0], pts[1]); }
    if (back) { for (let i = pts.length - 2; i >= 0; i -= 2) { ctx.lineTo(pts[i], pts[i + 1]); } }
    else { for (let i = 2; i < pts.length; i += 2) { ctx.lineTo(pts[i], pts[i + 1]); } }
  }
  // 横向渐变：两端透明；有留空区间时中间也透明，边缘 22px 渐隐
  function grad(ctx, a, b) {
    const W = w.W, g = ctx.createLinearGradient(0, 0, W, 0);
    const stop = (x, alpha) => { const u = Math.max(0, Math.min(1, x / W)); g.addColorStop(u, rgba(mix(CYAN, LAVENDER, u), alpha)); };
    stop(0, 0);
    if (b && b.gapR > b.gapL) {
      const f = 22;
      stop(Math.min(W * 0.12, b.gapL - f), a);
      stop(Math.max(0, b.gapL - f), a); stop(Math.max(0, b.gapL), 0);
      stop(Math.min(W, b.gapR), 0); stop(Math.min(W, b.gapR + f), a);
      stop(Math.max(W * 0.88, b.gapR + f), a);
    } else {
      stop(W * 0.25, a); stop(W * 0.75, a);
    }
    stop(W, 0);
    return g;
  }

  function draw(now) {
    if (!w.running) { return; }
    w.raf = w.canvas.requestAnimationFrame(draw);
    const dt = w.last ? Math.min(0.1, (now - w.last) / 1000) : 0.016;
    if (w.last && now - w.last < 30) { return; }   // 约 30 帧/秒
    w.last = now;
    w.t += dt;
    const inp = w.input;
    const target = inp.playing ? 0.5 + 0.5 * Math.min(1, inp.vol / 100) : 0.14;
    w.energy += (target - w.energy) * Math.min(1, dt * 0.7);   // 1~2 秒缓慢升降
    const flow = 0.45 + 0.35 * Math.min(1, Math.log2(1 + inp.beat) / 5.3);

    const ctx = w.ctx;
    ctx.clearRect(0, 0, w.W, w.H);
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    w.bands.forEach((b) => {
      // lag：这组光带的呼吸稍晚一点，上下两组像一口气依次传过去
      const breath = 0.72 + 0.28 * Math.sin((w.t - (b.lag || 0)) * 2 * Math.PI / 9);
      const glow = (0.55 + 0.45 * breath) * (b.alpha || 1);
      const amp = b.amp * w.energy * breath;
      const n = b.strands || STRANDS.length;
      if (b.style === "mist") { drawMist(ctx, b, flow, amp, glow, breath); return; }
      const lines = STRANDS.slice(0, n).map((s) => ys(w.t, s, flow * (b.speed || 1), amp, b.cy, b.lag || 0));
      if (b.fill && n > 1) {
        // 前两条之间填一层薄雾，形成半透明光带
        ctx.beginPath(); path(ctx, lines[0]); path(ctx, lines[1], true); ctx.closePath();
        ctx.fillStyle = grad(ctx, 0.07 * glow * (0.4 + w.energy), b); ctx.fill();
      }
      STRANDS.slice(0, n).forEach((s, i) => {
        const a = s.a * glow * (0.35 + 0.65 * w.energy);
        [[9, 0.05], [3.5, 0.13], [s.w, 1]].forEach((p) => {
          ctx.beginPath(); path(ctx, lines[i]);
          ctx.lineWidth = p[0]; ctx.strokeStyle = grad(ctx, a * p[1], b); ctx.stroke();
        });
      });
    });
  }

  // 柔光雾带：没有描边，一条有厚度的半透明光雾，中心亮边缘虚，厚薄随时间缓慢变化
  function mistEdges(b, flow, amp, thick) {
    const W = w.W, top = [], bot = [];
    const c = ys(w.t, STRANDS[0], flow * (b.speed || 1), amp, b.cy, b.lag || 0);
    for (let i = 0; i < c.length; i += 2) {
      const u = c[i] / W;
      const env = Math.pow(Math.sin(Math.PI * u), 0.8);
      const h = thick * env * (0.55 + 0.45 * Math.sin(u * 5.3 - w.t * 0.5 + (b.lag || 0)))
        * (0.8 + 0.2 * Math.sin(u * 11 + w.t * 0.8));
      top.push(c[i], c[i + 1] - h / 2); bot.push(c[i], c[i + 1] + h / 2);
    }
    return [top, bot];
  }
  function drawMist(ctx, b, flow, amp, glow, breath) {
    const e = 0.35 + 0.65 * w.energy;
    // 由宽到窄叠三层，叠出柔和的光晕和亮芯
    if (!b.noMist) [[b.thick || 22, 0.1], [(b.thick || 22) * 0.55, 0.12], [(b.thick || 22) * 0.25, 0.16]].forEach((L) => {
      const ed = mistEdges(b, flow, amp, L[0]);
      ctx.beginPath(); path(ctx, ed[0]); path(ctx, ed[1], true); ctx.closePath();
      ctx.fillStyle = grad(ctx, L[1] * glow * e, b); ctx.fill();
    });
    // 浮光粒子：沿雾带两侧慢慢向外漂，柔和明灭
    if (!b.dots) {
      b.dots = [];
      for (let i = 0; i < (b.dotCount || 18); i++) {
        b.dots.push({ side: i % 2, p: Math.random(), dy: (Math.random() - 0.5) * 1.4, r: 0.8 + Math.random() * 1.6,
          sp: 0.015 + Math.random() * 0.02, tw: 4 + Math.random() * 4, ph: Math.random() * 6.3 });
        // 大小不一：少数大光斑做景深，多数小光点
        const d = b.dots[b.dots.length - 1];
        d.r = Math.random() < 0.2 ? 2.4 + Math.random() * 2 : 0.9 + Math.random() * 1.5;
        d.dy = (Math.random() * 2 - 1);
      }
    }
    const W = w.W, f = 22;
    const L0 = W * 0.02, L1 = b.gapR > b.gapL ? b.gapL - f : W * 0.46;
    const R0 = b.gapR > b.gapL ? b.gapR + f : W * 0.54, R1 = W * 0.98;
    b.dots.forEach((d) => {
      d.p = (d.p + d.sp * (0.4 + w.energy) / 30) % 1;
      // 从文字旁向屏幕外侧漂
      const x = d.side ? R0 + (R1 - R0) * d.p : L1 - (L1 - L0) * d.p;
      const fade = Math.min(1, Math.sin(Math.PI * d.p) * 2.5);   // 只在两头渐入渐出，中间整段都亮
      const tw = 0.55 + 0.45 * Math.sin(w.t * 2 * Math.PI / d.tw + d.ph);
      const y = b.cy + d.dy * (b.spread || (b.thick || 22) * 0.5) + Math.sin(w.t * 0.6 + d.ph) * 3 * w.energy;
      const a = (d.r > 2.4 ? 0.45 : 0.8) * fade * tw * glow * e;
      if (a < 0.01) { return; }
      const rr = d.r * (2.5 + breath);
      const col = mix(CYAN, LAVENDER, x / W);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
      g.addColorStop(0, rgba([255, 255, 255], a));
      g.addColorStop(0.3, rgba(col, a * 0.6));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
    });
  }

  function start() {
    if (w.running) { return; }
    w.running = true;
    if (!w.canvas) { return; }   // 画布就绪后自动开始
    w.last = 0;
    w.raf = w.canvas.requestAnimationFrame(draw);
  }
  function stop() {
    w.running = false;
    if (w.canvas && w.raf) { try { w.canvas.cancelAnimationFrame(w.raf); } catch (e) {} }
    w.raf = null;
  }
  function set(input) { Object.assign(w.input, input); }

  return { start, stop, set, measure };
}

module.exports = { create };
