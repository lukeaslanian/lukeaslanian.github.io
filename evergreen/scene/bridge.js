export async function mountScene(canvas, opts = {}) {
  const base = new URL(opts.base ?? '.', import.meta.url);
  const V = new URL(import.meta.url).search;
  const glue = await import(new URL(`evergreen_scene_wasm.js${V}`, base).href);
  const res = await fetch(new URL(`evergreen_scene_wasm_bg.wasm${V}`, base));
  if (!res.ok) throw new Error(`scene wasm: HTTP ${res.status}`);
  await glue.default({ module_or_path: await res.arrayBuffer() });
  const view = new glue.SceneView();
  const ctx = canvas.getContext('2d', { alpha: false });
  const maxDpr = opts.maxDpr ?? 2;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stats = { frames: 0, renderMs: 0, last: 0 };
  let w = 0, h = 0, dpr = 1, raf = 0, running = true, dirty = true;
  const t0 = performance.now();
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    w = r.width;
    h = r.height;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    dirty = true;
    schedule();
  };
  const frame = (now) => {
    raf = 0;
    if (!running) return;
    if (w > 0 && h > 0 && (dirty || !reduced.matches)) {
      const t = reduced.matches ? 4 : (now - t0) / 1000;
      const s = performance.now();
      try {
        view.render(ctx, w, h, dpr, t);
        const ms = performance.now() - s;
        stats.frames += 1;
        stats.renderMs += ms;
        stats.last = ms;
        dirty = false;
      } catch (e) {
        stats.error = String(e && e.message || e);
      }
    }
    if (!reduced.matches) schedule();
  };
  function schedule() {
    if (!raf && running && !document.hidden) raf = requestAnimationFrame(frame);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  document.addEventListener('visibilitychange', schedule);
  reduced.addEventListener?.('change', () => { dirty = true; schedule(); });
  resize();
  const api = {
    view,
    stats,
    setInput(input) {
      view.set_input(typeof input === 'string' ? input : JSON.stringify(input));
      api.changed();
    },
    changed() { dirty = true; schedule(); },
    pause() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; },
    resume() { running = true; dirty = true; schedule(); },
    destroy() { api.pause(); ro.disconnect(); document.removeEventListener('visibilitychange', schedule); view.free(); },
  };
  opts.onReady?.(api);
  return api;
}
