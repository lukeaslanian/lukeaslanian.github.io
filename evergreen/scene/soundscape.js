export async function mountSoundscape(forest, opts = {}) {
  const base = new URL(opts.base ?? '.', import.meta.url);
  const res = await fetch(new URL('birds/manifest.json', base));
  if (!res.ok) throw new Error(`birds: HTTP ${res.status}`);
  const manifest = await res.json();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  const volume = opts.volume ?? 0.8;
  const master = ctx.createGain();
  master.gain.value = volume;
  master.connect(ctx.destination);
  const buffers = {};
  await Promise.all(Object.entries(manifest.species).map(async ([species, m]) => {
    try {
      const r = await fetch(new URL(`birds/${m.file}`, base));
      buffers[species] = await ctx.decodeAudioData(await r.arrayBuffer());
    } catch (e) { }
  }));
  let bellBuf = null;
  try {
    const r = await fetch(new URL('sounds/bell.m4a', base));
    if (r.ok) bellBuf = await ctx.decodeAudioData(await r.arrayBuffer());
  } catch (e) { bellBuf = null; }
  let enabled = opts.enabled ?? true;
  const resume = () => { if (enabled && ctx.state !== 'running') ctx.resume(); };
  addEventListener('pointerdown', resume, true);
  addEventListener('keydown', resume, true);
  resume();
  const AHEAD = 1.5;
  let until = null;
  const play = (s, delay) => {
    const m = manifest.species[s.species];
    const buf = buffers[s.species];
    if (!m || !buf || !m.clips.length) return;
    let pool = m.clips.filter((c) => c.call === s.call);
    if (!pool.length) pool = m.clips;
    const clip = pool[s.pick % pool.length];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.96 + ((s.voice * 37 + s.pick) % 9) * 0.01;
    const d = Math.max(1, s.dist);
    const air = ctx.createBiquadFilter();
    air.type = 'lowpass';
    air.frequency.value = Math.max(2500, 16000 / (1 + d / 25));
    const gain = ctx.createGain();
    gain.gain.value = Math.min(1, 6 / (d + 4)) * (s.seen ? 1 : 0.85);
    src.connect(air);
    air.connect(gain);
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = s.pan * 0.8;
      gain.connect(pan);
      pan.connect(master);
    } else {
      gain.connect(master);
    }
    src.start(ctx.currentTime + Math.max(0, delay), clip.s, clip.d);
  };
  let rung = 0;
  const ring = (b, delay) => {
    if (!bellBuf) return;
    const d = Math.max(1, b.dist);
    if (d > 70) return;
    const src = ctx.createBufferSource();
    src.buffer = bellBuf;
    src.playbackRate.value = b.pitch;
    const air = ctx.createBiquadFilter();
    air.type = 'lowpass';
    air.frequency.value = Math.max(3000, 18000 / (1 + d / 30));
    const gain = ctx.createGain();
    gain.gain.value = 0.5 * Math.min(1, 5 / (d + 3));
    src.connect(air);
    air.connect(gain);
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = b.pan * 0.85;
      gain.connect(pan);
      pan.connect(master);
    } else {
      gain.connect(master);
    }
    src.start(ctx.currentTime + Math.max(0, delay));
    rung++;
  };
  const tick = () => {
    if (!enabled || ctx.state !== 'running' || document.hidden) { until = null; return; }
    const now = forest.time();
    if (until === null || until < now) until = now;
    const end = now + AHEAD;
    if (end <= until) return;
    let songs = [];
    try { songs = JSON.parse(forest.view.songs(until, end)); } catch (e) { songs = []; }
    for (const s of songs) play(s, s.t - now);
    let bells = [];
    try { bells = forest.view.bells ? JSON.parse(forest.view.bells(until, end)) : []; } catch (e) { bells = []; }
    for (const b of bells) ring(b, b.t - now);
    until = end;
  };
  const noise = ctx.createBuffer(2, ctx.sampleRate * 3, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = noise.getChannelData(ch);
    let brown = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      brown = (brown + 0.02 * w) / 1.02;
      d[i] = w * 0.6 + brown * 3.0;
    }
  }
  const bed = (type, freq, q, panned = false) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    src.loopStart = Math.random();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(f);
    f.connect(gain);
    let pan = null;
    if (panned && ctx.createStereoPanner) {
      pan = ctx.createStereoPanner();
      gain.connect(pan);
      pan.connect(master);
    } else {
      gain.connect(master);
    }
    src.start(0, Math.random() * 2);
    return { f, gain, pan };
  };
  const wind = bed('lowpass', 380, 0.6);
  const leaves = bed('bandpass', 2600, 0.7);
  const rain = bed('bandpass', 3200, 0.45);
  const rainLow = bed('lowpass', 900, 0.5);
  const drip = (when, near) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1800 + Math.random() * 3800;
    f.Q.value = 6;
    const gain = ctx.createGain();
    const t = ctx.currentTime + when;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.35 * near, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0005, t + 0.05);
    src.connect(f);
    f.connect(gain);
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() * 1.6 - 0.8;
      gain.connect(pan);
      pan.connect(master);
    } else {
      gain.connect(master);
    }
    src.start(t, Math.random() * 2.5, 0.06);
  };
  let weather = [0, 0, 0, 0];
  const weatherTick = () => {
    if (!enabled || ctx.state !== 'running' || document.hidden) return;
    try { weather = Array.from(forest.view.weather(forest.time())); } catch (e) { weather = [0, 0, 0, 0]; }
    const [wet, gust, breeze = 0, snow = 0] = weather;
    const now = ctx.currentTime;
    const hush = 1 - 0.35 * snow;
    wind.gain.gain.setTargetAtTime((0.06 + 0.42 * gust + 0.16 * breeze + 0.12 * wet) * hush, now, 0.6);
    wind.f.frequency.setTargetAtTime((300 + 900 * gust + 300 * breeze + 200 * wet) * hush, now, 0.8);
    leaves.gain.gain.setTargetAtTime((0.008 + 0.09 * gust + 0.04 * breeze + 0.03 * wet) * hush, now, 0.5);
    rain.gain.gain.setTargetAtTime(0.3 * wet, now, 1.2);
    rainLow.gain.gain.setTargetAtTime(0.18 * wet, now, 1.2);
    const n = Math.floor(wet * 10 + Math.random());
    for (let i = 0; i < n; i++) drip(Math.random() * 0.25, 0.4 + 0.6 * Math.random());
  };
  const tyres = [];
  let heard = [];
  const bikeTick = () => {
    if (!enabled || ctx.state !== 'running' || document.hidden) return;
    let p = [];
    try { p = Array.from(forest.view.passing(forest.time())); } catch (e) { p = []; }
    const now = ctx.currentTime;
    heard = [];
    for (let i = 0; i * 4 < p.length; i++) {
      const [dist, pan, closing, kind] = p.slice(i * 4, i * 4 + 4);
      if (!tyres[i]) tyres[i] = bed('bandpass', 1600, 1.4, true);
      const t = tyres[i];
      if (dist < 0 || dist > 40) { t.gain.gain.setTargetAtTime(0, now, 0.3); continue; }
      const loud = 0.08 / (1 + (dist / 6) ** 2);
      const base = kind === 0 ? 900 : kind === 1 ? 1500 : 1900;
      const doppler = 343 / Math.max(300, 343 - closing);
      t.gain.gain.setTargetAtTime(loud, now, 0.12);
      t.f.frequency.setTargetAtTime(base * doppler * (1 + 0.15 * Math.min(1, 6 / dist)), now, 0.12);
      if (t.pan) t.pan.pan.setTargetAtTime(pan * 0.9, now, 0.12);
      if (loud > 0.005) heard.push(+dist.toFixed(1));
    }
  };
  let beat = 0;
  const timer = setInterval(() => {
    tick();
    bikeTick();
    if ((beat++ & 1) === 0) weatherTick();
  }, 125);
  return {
    get enabled() { return enabled; },
    get state() { return ctx.state; },
    get loaded() { return Object.keys(buffers).length; },
    get bell() { return !!bellBuf; },
    get rung() { return rung; },
    bellsIn(secs) { const t = forest.time(); return forest.view.bells ? JSON.parse(forest.view.bells(t, t + secs)).length : 0; },
    set(on) {
      enabled = !!on;
      master.gain.setTargetAtTime(enabled ? volume : 0, ctx.currentTime, 0.15);
      if (enabled) resume();
    },
    peek(secs) { const t = forest.time(); return JSON.parse(forest.view.songs(t, t + secs)); },
    get weather() { return weather; },
    get bikes() { return heard; },
    stop() { clearInterval(timer); ctx.close(); },
  };
}
