// The theme switcher and the seasonal easter egg (tap the name).
(() => {
  const root = document.documentElement;
  const set = (t) => {
    root.dataset.theme = t;
    root.classList.toggle('dark', t === 'dark');
    try { localStorage.setItem('theme', t); } catch (e) {}
    // The phone browser's own bar, in the page's color.
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.body).backgroundColor);
    document.querySelectorAll('.themes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === t)));
  };
  const names = { matcha: 'Matcha', lavender: 'Lavender', dark: 'Dark' };
  const box = document.querySelector('.themes');
  if (box) for (const t of Object.keys(names)) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.t = t; b.title = names[t]; b.setAttribute('aria-label', `${names[t]} theme`);
    b.addEventListener('click', () => set(t));
    box.append(b);
  }
  set(root.dataset.theme || 'matcha');

  // The season, by the month: snow, blossoms, fireflies or leaves.
  const name = document.querySelector('h1');
  if (!name) return;
  name.title = 'Psst: tap me';
  name.tabIndex = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let running = false;
  const go = () => {
    if (running || still) return;
    running = true;
    const m = new Date().getMonth();
    const kind = m === 11 || m <= 1 ? 'snow' : m <= 4 ? 'blossom' : m <= 7 ? 'firefly' : 'leaf';
    const c = document.createElement('canvas');
    c.id = 'season';
    document.body.append(c);
    const g = c.getContext('2d');
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = innerWidth, H = innerHeight;
    c.width = W * dpr; c.height = H * dpr; g.scale(dpr, dpr);
    const colors = { snow: ['#ffffff', '#f1f4ff'], blossom: ['#f7c6d9', '#fbdbe6', '#f2b3cb'],
      firefly: ['#f6f3a0', '#e9f7b0'], leaf: ['#d9822b', '#c0392b', '#e1a730', '#a8512a'] }[kind];
    const n = kind === 'firefly' ? 40 : 90;
    const ps = Array.from({ length: n }, () => ({
      x: Math.random() * W, y: kind === 'firefly' ? H * (0.3 + Math.random() * 0.7) : -20 - Math.random() * H,
      r: kind === 'snow' ? 1.5 + Math.random() * 3 : 4 + Math.random() * 5,
      vy: kind === 'firefly' ? 0 : (kind === 'snow' ? 30 : 45) + Math.random() * 50,
      sway: Math.random() * 6.28, spin: Math.random() * 6.28, c: colors[(Math.random() * colors.length) | 0],
    }));
    const t0 = performance.now(), life = 9000;
    const frame = (now) => {
      const t = now - t0, dt = 1 / 60;
      const fade = Math.min(1, t / 600, (life - t) / 1200);
      g.clearRect(0, 0, W, H);
      for (const p of ps) {
        p.sway += dt * 1.6; p.spin += dt * 2;
        p.y += p.vy * dt; p.x += Math.sin(p.sway) * (kind === 'firefly' ? 0.6 : 0.8);
        if (kind === 'firefly') p.y += Math.cos(p.sway * 0.7) * 0.4;
        g.globalAlpha = Math.max(0, fade) * (kind === 'firefly' ? 0.5 + 0.5 * Math.sin(p.spin * 2) : 0.9);
        g.fillStyle = p.c;
        g.save(); g.translate(p.x, p.y); g.rotate(p.spin);
        g.beginPath();
        if (kind === 'snow' || kind === 'firefly') {
          if (kind === 'firefly') { g.shadowColor = p.c; g.shadowBlur = 12; }
          g.arc(0, 0, p.r, 0, 6.283);
        } else if (kind === 'blossom') {
          g.ellipse(0, 0, p.r, p.r * 0.6, 0, 0, 6.283);
        } else {
          g.moveTo(0, -p.r); g.quadraticCurveTo(p.r, 0, 0, p.r); g.quadraticCurveTo(-p.r, 0, 0, -p.r);
        }
        g.fill(); g.restore();
      }
      if (t < life) requestAnimationFrame(frame); else { c.remove(); running = false; }
    };
    requestAnimationFrame(frame);
  };
  name.addEventListener('click', go);
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
})();
