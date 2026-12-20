export async function mountGpu(canvas, opts = {}) {
  if (!navigator.gpu) throw new Error('WebGPU is not available');
  const base = new URL(opts.base ?? '.', import.meta.url);
  const V = new URL(import.meta.url).search;
  const glue = await import(new URL(`evergreen_gpu_wasm.js${V}`, base).href);
  const res = await fetch(new URL(`evergreen_gpu_wasm_bg.wasm${V}`, base));
  if (!res.ok) throw new Error(`gpu wasm: HTTP ${res.status}`);
  const wasmModule = opts.castWorker ? await WebAssembly.compile(await res.arrayBuffer()) : null;
  await glue.default({ module_or_path: wasmModule ?? await res.arrayBuffer() });
  const maxDpr = opts.maxDpr ?? 2;
  const size = () => {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    return [Math.max(1, Math.round(r.width * dpr)), Math.max(1, Math.round(r.height * dpr))];
  };
  [canvas.width, canvas.height] = size();
  const view = await glue.GpuView.create(canvas);
  const cast = { worker: null, flight: '', broken: !opts.castWorker };
  const castIn = () => { dirty = true; schedule(); opts.onCast?.(); };
  const castHere = () => setTimeout(() => {
    try { if (view.sculpt_cast_here()) castIn(); } catch (e) { stats.error = String(e && e.message || e); }
  }, 0);
  const castCheck = () => {
    if (!opts.castWorker || cast.flight) return;
    const order = view.cast_order();
    if (!order) return;
    if (cast.broken) { castHere(); return; }
    if (!cast.worker) {
      try {
        cast.worker = new Worker(new URL(`cast-worker.js${V}`, base), { type: 'module' });
        cast.worker.postMessage({ init: wasmModule });
        cast.worker.onmessage = (e) => {
          const { order: done, bytes, error } = e.data || {};
          if (done !== cast.flight) return;
          cast.flight = '';
          if (error || !bytes) { cast.broken = true; stats.castError = error; castCheck(); return; }
          if (view.set_cast(done, bytes)) castIn();
          castCheck();
        };
        cast.worker.onerror = (e) => {
          e.preventDefault?.();
          cast.broken = true; stats.castError = String(e.message || 'worker failed');
          cast.worker?.terminate(); cast.worker = null;
          cast.flight = '';
          castCheck();
        };
      } catch (e) {
        cast.broken = true; stats.castError = String(e && e.message || e);
        castHere();
        return;
      }
    }
    cast.flight = order;
    cast.worker.postMessage({ order });
  };
  view.set_defer_cast(!!opts.castWorker);
  const ceiling = opts.maxPixels ?? 2_100_000;
  const floor = opts.minPixels ?? 350_000;
  const target = opts.targetFps ?? 30;
  const slow = 1000 / (target * 0.93), quick = 1000 / (target * 1.5);
  let budget = ceiling;
  view.set_max_pixels(budget);
  const motionScale = opts.motionScale ?? 0.6;
  let moving = false, stillSince = 0;
  const setMoving = (on, now) => {
    if (on) stillSince = 0;
    if (on === moving) return;
    if (!on) {
      if (!stillSince) { stillSince = now; return; }
      if (now - stillSince < 350) return;
    }
    moving = on;
    stillSince = 0;
    if (!on) pace.even = false;
    view.set_max_pixels(moving ? Math.max(floor, Math.round(budget * motionScale)) : budget);
    pace.last = 0; pace.sum = 0; pace.n = 0;
    dirty = true;
  };
  const pace = { last: 0, sum: 0, n: 0, late: 0, smooth: 0, pinned: false, even: false, checked: 0 };
  const EVEN_FPS = 30, RECHECK_MS = 120_000;
  const adapt = (now) => {
    if (pace.pinned || moving) return;
    if (pace.last) {
      const dt = now - pace.last;
      if (dt < 250) { pace.sum += dt; pace.n += 1; pace.late += dt > 1000 / EVEN_FPS + 6 ? 1 : 0; }
    }
    pace.last = now;
    if (pace.n < 45) return;
    const avg = pace.sum / pace.n, late = pace.late;
    pace.sum = 0; pace.n = 0; pace.late = 0;
    const measured = !pace.even;
    if (measured) { pace.even = avg > 1000 / 52; pace.checked = now; }
    else if (now - pace.checked > RECHECK_MS) pace.even = false;
    if (!measured && pace.even && late > 2 && budget > floor) {
      budget = Math.max(floor, Math.round(budget * 0.88));
      view.set_max_pixels(budget);
      pace.smooth = 0;
    } else if (avg > slow && budget > floor) {
      budget = Math.max(floor, Math.round(budget * 0.75));
      view.set_max_pixels(budget);
      pace.smooth = 0;
    } else if (measured && avg < quick && budget < ceiling && ++pace.smooth >= (pace.even ? 1 : 8)) {
      budget = Math.min(ceiling, Math.round(budget * 1.15));
      view.set_max_pixels(budget);
      pace.smooth = 0;
    }
  };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stats = { frames: 0, renderMs: 0, last: 0 };
  let raf = 0, running = true, dirty = true;
  const t0 = performance.now();
  const maxFps = opts.maxFps ?? 0, idleFps = opts.idleFps ?? 0;
  const hasFocus = opts.focused ?? (() => document.hasFocus());
  let lastDraw = 0, wasFocused = true;
  const frame = (now) => {
    raf = 0;
    if (!running) return;
    setMoving(stepMotion(now) && !pace.pinned && !reduced.matches, now);
    const focused = hasFocus();
    if (focused !== wasFocused) {
      wasFocused = focused; pace.last = 0; pace.sum = 0; pace.n = 0; pace.even = false;
    }
    const fps = focused ? (pace.even && !moving && !pace.pinned ? EVEN_FPS : maxFps) : idleFps;
    if (fps > 0 && !dirty && lastDraw && now - lastDraw < 800 / fps) {
      if (!reduced.matches) schedule();
      return;
    }
    lastDraw = now;
    if (dirty || !reduced.matches) {
      const t = reduced.matches ? 4 : (now - t0) / 1000;
      const s = performance.now();
      let drawn = false;
      try { drawn = view.render(t); } catch (e) { stats.error = String(e && e.message || e); }
      if (drawn) {
        if (!reduced.matches && focused) adapt(now);
        stats.frames += 1;
        stats.renderMs += performance.now() - s;
        dirty = false;
      }
    }
    const w = view.walking();
    if (w !== wasWalking) { wasWalking = w; opts.onWalk?.(w); }
    if (!reduced.matches || dirty || held.size || busy()) schedule();
  };
  const held = new Set();
  const STICK_SPEED = 4;
  let wasWalking = false, lastStep = 0;
  const pace4 = [0, 0, 0, 0];
  const queued = [0, 0, 0, 0, 0];
  const stick = { f: 0, r: 0, id: null };
  const busy = () => held.size > 0 || stick.id !== null || pace4.some((v) => Math.abs(v) > 0.02) ||
    queued.some((q) => Math.abs(q) > 1e-4);
  const queue = (fwd, right, up, turn, tilt) => {
    queued[0] += fwd; queued[1] += right; queued[2] += up; queued[3] += turn; queued[4] += tilt;
    schedule();
  };
  const stepMotion = (now) => {
    if (!busy()) { pace4.fill(0); queued.fill(0); lastStep = 0; return false; }
    const dt = lastStep ? Math.min(0.1, (now - lastStep) / 1000) : 1 / 60;
    lastStep = now;
    const k = (c) => (held.has(c) ? 1 : 0);
    const speed = held.has('Shift') ? 9 : 3.2;
    const want = [
      (k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown')) * speed + stick.f * STICK_SPEED,
      (k('KeyD') - k('KeyA')) * speed + stick.r * STICK_SPEED,
      (k('KeyR') + k('KeyE') - k('KeyF') - k('KeyQ')) * speed,
      (k('ArrowRight') - k('ArrowLeft')) * 1.4,
    ];
    const instant = reduced.matches;
    const gather = instant ? 1 : 1 - Math.exp(-dt * (held.size || stick.id !== null ? 9 : 6));
    const step = [0, 0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      pace4[i] += (want[i] - pace4[i]) * gather;
      if (Math.abs(pace4[i]) < 0.02 && !want[i]) pace4[i] = 0;
      step[i] = pace4[i] * dt;
    }
    const payLook = instant ? 1 : 1 - Math.exp(-dt * 22);
    const payStep = instant ? 1 : 1 - Math.exp(-dt * 9);
    for (let i = 0; i < 5; i++) {
      let take = queued[i] * (i >= 3 ? payLook : payStep);
      if (Math.abs(queued[i] - take) < 1e-4) take = queued[i];
      queued[i] -= take;
      step[i] += take;
    }
    if (step.some((s) => s !== 0)) {
      view.walk((now - t0) / 1000, step[0], step[1], step[2], step[3], step[4]);
      dirty = true;
    }
    return true;
  };
  const MOVES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyF', 'KeyE', 'KeyQ',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const typing = (e) => /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target?.tagName ?? '') || e.target?.isContentEditable;
  const onKey = (e) => {
    if (e.key === 'Shift') { held.add('Shift'); return; }
    if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Escape' && view.walking()) {
      held.clear(); pace4.fill(0); queued.fill(0);
      view.walk_home(reduced.matches ? 0 : 1.6);
      dirty = true;
      schedule();
    } else if (MOVES.has(e.code)) {
      held.add(e.code);
      e.preventDefault();
      schedule();
    }
  };
  const offKey = (e) => { held.delete(e.key === 'Shift' ? 'Shift' : e.code); };
  const letGo = () => held.clear();
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', offKey);
  window.addEventListener('blur', letGo);
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') showStick();
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: 0, at: performance.now() };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (dx || dy) queue(0, 0, 0, dx * 0.0035, -dy * 0.0035);
  });
  const endDrag = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
  canvas.addEventListener('pointerup', (e) => {
    if (drag && e.pointerId === drag.id && drag.moved < 6 && performance.now() - drag.at < 500) {
      const r = canvas.getBoundingClientRect();
      opts.onPick?.((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    }
    endDrag(e);
  });
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const s = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey) queue(-e.deltaY * s * 0.06, 0, 0, 0, 0);
    else queue(-e.deltaY * s * 0.02, e.deltaX * s * 0.02, 0, 0, 0);
  }, { passive: false });
  function schedule() {
    if (!raf && running && !document.hidden) raf = requestAnimationFrame(frame);
  }
  const stickEl = opts.stick ?? null;
  let knob = null;
  function buildStick(host) {
    const ring = document.createElement('div');
    knob = document.createElement('div');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    const chevrons = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    chevrons.setAttribute('d', 'M43 13 50 6 57 13 M43 87 50 94 57 87 M13 43 6 50 13 57 M87 43 94 50 87 57');
    chevrons.setAttribute('fill', 'none');
    chevrons.setAttribute('stroke', 'rgba(255,255,255,.6)');
    chevrons.setAttribute('stroke-width', '3');
    chevrons.setAttribute('stroke-linecap', 'round');
    chevrons.setAttribute('stroke-linejoin', 'round');
    svg.append(chevrons);
    Object.assign(host.style, {
      touchAction: 'none', userSelect: 'none', webkitUserSelect: 'none', webkitTouchCallout: 'none',
      opacity: '0.7', transition: reduced.matches ? '' : 'opacity .2s ease',
    });
    Object.assign(ring.style, {
      position: 'absolute', inset: '0', borderRadius: '50%', boxSizing: 'border-box',
      background: 'radial-gradient(circle, rgba(12,20,16,.18), rgba(12,20,16,.38))',
      border: '1.5px solid rgba(255,255,255,.38)', boxShadow: '0 2px 14px rgba(0,0,0,.25)',
      backdropFilter: 'blur(4px)', webkitBackdropFilter: 'blur(4px)',
    });
    Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    Object.assign(knob.style, {
      position: 'absolute', left: '29%', top: '29%', width: '42%', height: '42%', borderRadius: '50%',
      background: 'radial-gradient(circle at 40% 35%, rgba(255,255,255,.75), rgba(225,235,228,.5))',
      boxShadow: '0 2px 8px rgba(0,0,0,.35)', pointerEvents: 'none',
      transition: reduced.matches ? '' : 'transform .18s ease-out',
    });
    host.setAttribute('aria-hidden', 'true');
    host.replaceChildren(ring, svg, knob);
    let center = [0, 0], reach = 1;
    const aim = (e) => {
      const x = e.clientX - center[0], y = e.clientY - center[1];
      const len = Math.hypot(x, y);
      const k = len > reach ? reach / len : 1;
      knob.style.transform = `translate(${x * k}px, ${y * k}px)`;
      const m = Math.min(1, len / reach), dead = 0.14;
      const s = m <= dead ? 0 : ((m - dead) / (1 - dead)) ** 1.5;
      stick.f = len ? (-y / len) * s : 0;
      stick.r = len ? (x / len) * s : 0;
      schedule();
    };
    host.addEventListener('pointerdown', (e) => {
      if (stick.id !== null) return;
      e.preventDefault();
      const r = host.getBoundingClientRect();
      center = [r.left + r.width / 2, r.top + r.height / 2];
      reach = r.width * 0.34;
      stick.id = e.pointerId;
      try { host.setPointerCapture(e.pointerId); } catch (err) { }
      knob.style.transition = '';
      host.style.opacity = '1';
      aim(e);
    });
    host.addEventListener('pointermove', (e) => { if (e.pointerId === stick.id) aim(e); });
    const release = (e) => {
      if (e.pointerId !== stick.id) return;
      stick.id = null; stick.f = 0; stick.r = 0;
      knob.style.transition = reduced.matches ? '' : 'transform .18s ease-out';
      knob.style.transform = '';
      host.style.opacity = '0.7';
      schedule();
    };
    host.addEventListener('pointerup', release);
    host.addEventListener('pointercancel', release);
    host.addEventListener('lostpointercapture', release);
  }
  function showStick() {
    if (!stickEl || !running) return;
    if (!knob) buildStick(stickEl);
    stickEl.hidden = false;
  }
  if (stickEl && matchMedia('(hover: none) and (pointer: coarse)').matches) showStick();
  const ro = new ResizeObserver(() => {
    const [w, h] = size();
    canvas.width = w;
    canvas.height = h;
    view.resize(w, h);
    pace.even = false;
    dirty = true;
    schedule();
  });
  ro.observe(canvas);
  document.addEventListener('visibilitychange', schedule);
  schedule();
  return {
    view,
    stats,
    get pixels() { return budget; },
    pin(px) {
      pace.pinned = px != null;
      if (px != null) { budget = px; view.set_max_pixels(px); }
    },
    changed() { dirty = true; pace.even = false; castCheck(); schedule(); },
    get castPending() { return opts.castWorker ? view.cast_order() !== '' : false; },
    get even() { return pace.even; },
    time() { return (performance.now() - t0) / 1000; },
    snapshot(t) { view.render(t ?? (performance.now() - t0) / 1000); return canvas.toDataURL('image/png'); },
    home(secs = 1.6) {
      held.clear(); pace4.fill(0); queued.fill(0);
      view.walk_home(reduced.matches ? 0 : secs); dirty = true; schedule();
    },
    nudge(fwd = 0, right = 0, up = 0, turn = 0, tilt = 0) { queue(fwd, right, up, turn, tilt); },
    get moving() { return moving; },
    stop() {
      running = false;
      ro.disconnect();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', offKey);
      window.removeEventListener('blur', letGo);
      cast.worker?.terminate();
      if (stickEl) { stickEl.hidden = true; stickEl.replaceChildren(); }
    },
  };
}
