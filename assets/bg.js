// SealMind background: flowing particles that react to the mouse.
// Tuned for smooth scrolling: fewer particles, 1x resolution, strokes batched by colour.
(() => {
  const c = document.getElementById('bg');
  if (!c) return;
  const x = c.getContext('2d', { alpha: true });
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, t = 0, run = true;
  let mx = -9999, my = -9999;
  const COLS = [[60, 242, 192], [143, 125, 255]];
  const LV = [.14, .28, .42, .55];
  const styles = COLS.map(([r, g, b]) => LV.map(a => `rgba(${r},${g},${b},${a})`));
  let parts = [];
  const buckets = Array.from({ length: 8 }, () => []);

  function newP(any) {
    return { x: Math.random() * W, y: Math.random() * H, life: any ? Math.random() * 300 : 300, v: .6 + Math.random() * 1.1, hue: Math.random() < .68 ? 0 : 1 };
  }
  function init() {
    const n = Math.round(Math.min(W < 700 ? 320 : 750, W * H / 2200));
    parts = Array.from({ length: n }, () => newP(true));
    x.clearRect(0, 0, W, H);
  }
  function field(px, py) {
    const s = .0019;
    return Math.sin(px * s + t * .004) * 1.6 + Math.cos(py * s * 1.3 - t * .003) * 1.6 + Math.sin((px + py) * s * .6 + t * .002) * 1.2;
  }
  function draw() {
    x.globalCompositeOperation = 'destination-out';
    x.fillStyle = 'rgba(0,0,0,.08)';
    x.fillRect(0, 0, W, H);
    x.globalCompositeOperation = 'source-over';
    for (const b of buckets) b.length = 0;
    for (const p of parts) {
      const a = field(p.x, p.y);
      let vx = Math.cos(a) * p.v, vy = Math.sin(a) * p.v;
      const dx = p.x - mx, dy = p.y - my, d2 = dx * dx + dy * dy;
      if (d2 < 22000) { const f = (1 - d2 / 22000) * 3.2; const d = Math.sqrt(d2) || 1; vx += dx / d * f; vy += dy / d * f; }
      const ox = p.x, oy = p.y;
      p.x += vx; p.y += vy; p.life--;
      if (p.life < 0 || p.x < -10 || p.x > W + 10 || p.y < -10 || p.y > H + 10) { Object.assign(p, newP(false)); continue; }
      const lv = Math.min(3, Math.floor(Math.min(1, p.life / 60) * 4));
      buckets[p.hue * 4 + lv].push(ox, oy, p.x, p.y);
    }
    x.lineWidth = 1.2;
    for (let i = 0; i < 8; i++) {
      const b = buckets[i]; if (!b.length) continue;
      x.strokeStyle = styles[i >> 2][i & 3];
      x.beginPath();
      for (let k = 0; k < b.length; k += 4) { x.moveTo(b[k], b[k + 1]); x.lineTo(b[k + 2], b[k + 3]); }
      x.stroke();
    }
  }
  function size() {
    W = innerWidth; H = innerHeight;
    c.width = W; c.height = H;
    init();
  }
  function frame() {
    if (!run) return;
    t++;
    draw();
    requestAnimationFrame(frame);
  }
  let rz;
  addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(size, 150); });
  addEventListener('pointermove', e => { mx = e.clientX; my = e.clientY; }, { passive: true });
  addEventListener('pointerleave', () => { mx = my = -9999; });
  document.addEventListener('visibilitychange', () => { const was = run; run = !document.hidden; if (run && !was && !reduce) requestAnimationFrame(frame); });
  size();
  if (reduce) { for (let i = 0; i < 60; i++) { t++; draw(); } } else frame();
})();
