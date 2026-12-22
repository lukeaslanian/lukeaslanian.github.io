const V = new URL(import.meta.url).search;
const KEY = 'evergreen:v1';
const MAX_CHECKINS = 400;
const DRAW = { young: 600, old: 3000 };
const $ = (id) => document.getElementById(id);
const still = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(pointer: coarse)').matches;
const fmt = new Intl.NumberFormat();
const trees = (n) => (n === 1 ? '1 tree' : `${fmt.format(n)} trees`);
const state = (window.evergreenWeb = { stage: 'starting', kind: null, forest: null, note: '', example: false });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{0,9}(\.\d{0,2})?$/;
function clean(s) {
  return String(s ?? '').replace(/[$,\s_ ]/g, '');
}
function amount(s) {
  const c = clean(s);
  if (c === '') return '0';
  if (!AMOUNT.test(c) || c === '.') return null;
  if (Number(c) > 100_000_000) return null;
  return c;
}
let storageOk = true;
function load() {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch (e) { storageOk = false; return null; }
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object' || !Array.isArray(s.checkins)) return null;
    const checkins = s.checkins
      .filter((c) => c && DATE.test(c.date) && amount(c.young) !== null && amount(c.old) !== null)
      .map((c) => ({ date: c.date, young: amount(c.young), old: amount(c.old) }))
      .slice(-MAX_CHECKINS);
    const seed = Number.isInteger(s.seed) && s.seed >= 0 && s.seed < 2 ** 32 ? s.seed : newSeed();
    return checkins.length ? { v: 1, seed, checkins } : null;
  } catch (e) {
    return null;
  }
}
function save(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, seed: s.seed, checkins: s.checkins.slice(-MAX_CHECKINS) }));
    return true;
  } catch (e) {
    storageOk = false;
    return false;
  }
}
function forget() {
  try { localStorage.removeItem(KEY); } catch (e) { }
}
function newSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}
function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDate(d);
}
const SOUTH = /^(Australia|Antarctica)\/|^Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Apia|Noumea|Efate)|^America\/(Argentina|Sao_Paulo|Santiago|Montevideo|Asuncion|La_Paz|Lima|Punta_Arenas|Bahia|Recife|Fortaleza|Belem|Cuiaba|Campo_Grande)|^Africa\/(Johannesburg|Maputo|Harare|Windhoek|Gaborone|Lusaka|Maseru|Mbabane|Blantyre|Lubumbashi)|^Indian\/(Mauritius|Reunion|Antananarivo)/;
function latitude() {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { tz = ''; }
  return SOUTH.test(tz) ? -34 : 40;
}
function exampleCheckins() {
  const t = localDate();
  return [
    { date: addDays(t, -430), young: '3000', old: '15000' },
    { date: addDays(t, -250), young: '7500', old: '23000' },
    { date: addDays(t, -100), young: '11400', old: '29500' },
    { date: addDays(t, -12), young: '9600', old: '34200' },
  ];
}
let rules = null;
async function loadRules() {
  if (rules) return rules;
  const glue = await import(`./scene/evergreen_scene_wasm.js${V}`);
  const res = await fetch(new URL(`./scene/evergreen_scene_wasm_bg.wasm${V}`, import.meta.url));
  if (!res.ok) throw new Error(`the forest rules: HTTP ${res.status}`);
  await glue.default({ module_or_path: await res.arrayBuffer() });
  rules = glue;
  return glue;
}
function grow(s) {
  const now = new Date();
  const ask = {
    checkins: s.checkins,
    today: localDate(now),
    minutes: now.getHours() * 60 + now.getMinutes(),
    latitude: latitude(),
    seed: s.seed,
    season: 'live',
    max_young: DRAW.young,
    max_old: DRAW.old,
  };
  return JSON.parse(rules.grow_own(JSON.stringify(ask)));
}
function fill(g) {
  const v = g.view;
  const young = v.young.grown, old = v.old.grown;
  $('kicker').textContent = state.example ? 'An example forest' : 'Evergreen';
  $('stage').textContent = $('wstage').textContent = v.stage_title;
  let line = `${trees(young + old)}: ${fmt.format(young)} young · ${fmt.format(old)} old`;
  if (v.old.dormant) line += ` (${fmt.format(v.old.dormant)} resting through a dip)`;
  if (v.young.growing_fill_milli) line += `. The next young tree is ${Math.floor(v.young.growing_fill_milli / 10)}% grown`;
  $('counts').textContent = line + '.';
  $('drawn').hidden = !g.undrawn;
  $('drawn').textContent = g.undrawn ? `The nearest trees are drawn; ${trees(g.undrawn)} more stand beyond the view.` : '';
  $('wyoung').textContent = fmt.format(young);
  $('wold').textContent = fmt.format(old);
  $('woldsub').textContent = 'trees in the old growth (retirement)' + (v.old.dormant ? ` · ${trees(v.old.dormant)} resting through a dip` : '');
  const ns = v.next_stage;
  const next = ns && ns.title && ns.at_trees > v.total_trees ? ` · ${ns.title} at ${trees(ns.at_trees)}` : '';
  const last = state.saved?.checkins?.at(-1)?.date;
  const when = last && !state.example
    ? `Your numbers from ${new Date(`${last}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}`
    : 'Made-up numbers';
  $('asof').textContent = $('wasof').textContent = `${when} · ${v.rank_title}${next}`;
}
async function mount() {
  try {
    const { mountGpu } = await import(`./scene/gpu-bridge.js${V}`);
    const c = $('gl');
    c.classList.add('on');
    let reveal = null;
    const f = await mountGpu(c, {
      maxFps: 60, idleFps: 20,
      castWorker: true,
      onCast: () => reveal?.(),
      maxPixels: phone ? 900_000 : 2_100_000, minPixels: phone ? 250_000 : 350_000,
      onWalk: (on) => { $('back').hidden = !on; },
      onPick: (u, v) => pick(u, v),
      stick: $('stick'),
    });
    state.forest = f;
    state.kind = 'gpu';
    let shown = null;
    return (scene) => {
      const key = (z, t) => `${z}:${t.slot}:${t.generation}`;
      const same = shown && shown.seed === scene.seed;
      const before = same ? new Set([...shown.young.map((t) => key('y', t)), ...shown.old.map((t) => key('o', t))]) : null;
      f.view.set_input(JSON.stringify(scene));
      if (before) {
        const fresh = [...scene.young.map((t) => key('y', t)), ...scene.old.map((t) => key('o', t))].filter((k) => !before.has(k));
        if (fresh.length && !still.matches) f.view.grow_in(JSON.stringify(fresh), f.time());
      }
      shown = scene;
      f.changed();
      if (!c.classList.contains('shown')) {
        const go = () => { reveal = null; requestAnimationFrame(() => requestAnimationFrame(() => c.classList.add('shown'))); };
        if (f.castPending) { reveal = go; setTimeout(() => reveal?.(), 2500); } else go();
      }
    };
  } catch (e) {
    state.note = `3D: ${e}`;
    $('gl').classList.remove('on');
  }
  try {
    const { mountScene } = await import(`./scene/bridge.js${V}`);
    const c = $('c2');
    c.classList.add('on', 'shown');
    const s = await mountScene(c, {});
    state.kind = '2d';
    $('views').hidden = true;
    $('sound').hidden = true;
    return (scene) => { s.view.set_input(JSON.stringify(scene)); s.changed(); };
  } catch (e) {
    state.note += `; 2D: ${e}`;
    $('c2').classList.remove('on', 'shown');
    state.kind = 'words';
    return null;
  }
}
const zoneName = { y: 'Young woods', o: 'Old growth' };
function pick(u, v) {
  const f = state.forest;
  let t = null;
  try { const j = f.view.pick(u, v, f.time()); t = j ? JSON.parse(j) : null; } catch (e) { t = null; }
  if (!t) { $('tree').hidden = true; return; }
  const how = t.k === 's' ? 'growing in' : t.k === 'r' ? `tree ${t.n}, resting through a dip` : `tree ${t.n}`;
  $('treekick').textContent = `${zoneName[t.z] ?? ''} · ${how}`;
  $('treename').textContent = t.species;
  $('treenote').textContent = t.note;
  $('tree').hidden = false;
}
let show = null;
let mounting = null;
const exampleSet = () => ({ v: 1, seed: 0x5eed_0f, checkins: exampleCheckins() });
function present() {
  const open = !$('setup').hidden;
  const ready = !!state.drawn;
  $('top').hidden = $('bottom').hidden = open || !ready || !show;
  $('words').hidden = open || !ready || !!show;
  if (!open && ready) state.stage = 'ready';
}
async function showForest(s, { example = false, behind = false } = {}) {
  state.example = example;
  state.shownSet = s;
  let g;
  try { g = grow(s); } catch (e) {
    openSetup(state.saved ? 'edit' : 'welcome', 'Those numbers couldn\'t be read. Try them again.');
    return;
  }
  fill(g);
  $('mine').hidden = !example;
  $('edit').hidden = example;
  $('wedit').textContent = example ? 'Grow my own' : 'Update numbers';
  if (!behind) closeSetup();
  if (!mounting) {
    const veil = $('setup').hidden;
    $('veil').hidden = !veil;
    await new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); setTimeout(ok, 150); });
    state.stage = 'mounting';
    mounting = mount().then((m) => { show = m; });
  }
  await mounting;
  if (state.shownSet !== s) return;
  $('veil').classList.add('gone');
  setTimeout(() => { $('veil').hidden = true; }, 900);
  if (show) show(g.scene);
  else $('wwhy').textContent = 'This browser can\'t draw the forest, so here it is in words.';
  state.drawn = true;
  if (!$('setup').hidden) state.stage = 'behind';
  present();
}
function refresh() {
  if (document.hidden || !show || !state.shownSet || !$('setup').hidden) return;
  try {
    const g = grow(state.shownSet);
    fill(g);
    show(g.scene);
  } catch (e) { }
}
setInterval(refresh, 5 * 60 * 1000);
document.addEventListener('visibilitychange', refresh);
function openSetup(step, error = '') {
  const saved = state.saved;
  if (step === 'edit') {
    const last = saved?.checkins?.at(-1);
    $('young').value = last ? Number(last.young).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '';
    $('old').value = last ? Number(last.old).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '';
  }
  setStep(step);
  $('err').textContent = error || (storageOk ? '' : 'This browser isn\'t keeping anything for this page, so the forest will show but won\'t be remembered.');
  $('setup').hidden = false;
  $('tree').hidden = true;
  present();
}
function setStep(step) {
  $('setup').dataset.step = step;
  $('go').textContent = step === 'young' ? 'Next' : step === 'old' ? 'Grow my forest' : 'Save';
  $('setupkick').textContent = step === 'young' ? 'Step 1 of 2' : step === 'old' ? 'Step 2 of 2' : 'Evergreen';
  $('err').textContent = '';
  state.stage = step === 'edit' ? 'editing' : 'setup';
  const field = step === 'old' ? $('old') : step === 'welcome' ? $('begin') : $('young');
  if (!phone) setTimeout(() => field.focus(), 0);
}
function closeSetup() {
  $('setup').hidden = true;
  scrollTo(0, 0);
  present();
}
function madeUp(which) {
  const r = crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  const [lo, hi, step] = which === 'young' ? [3_000, 40_000, 500] : [8_000, 160_000, 1_000];
  return fmt.format(Math.round((lo + r * (hi - lo)) / step) * step);
}
$('begin').addEventListener('click', () => setStep('young'));
$('madeup').addEventListener('click', () => {
  const which = $('setup').dataset.step === 'old' ? 'old' : 'young';
  $(which).value = madeUp(which);
  $('err').textContent = '';
});
$('stepback').addEventListener('click', () => setStep($('setup').dataset.step === 'old' ? 'young' : 'welcome'));
$('plant').addEventListener('submit', (e) => {
  e.preventDefault();
  const step = $('setup').dataset.step;
  const young = amount($('young').value), old = amount($('old').value);
  if (step === 'young') {
    if (young === null) { $('err').textContent = 'Use a plain amount, like 12500 or $12,500.00 (up to $100 million).'; return; }
    if (clean($('young').value) === '') $('young').value = '0';
    setStep('old');
    return;
  }
  if (young === null || old === null) {
    $('err').textContent = 'Use plain amounts, like 12500 or $12,500.00 (up to $100 million each).';
    return;
  }
  if (step === 'old' && young === '0' && old === '0') {
    $('err').textContent = 'With nothing in either, the forest would be bare. Type an amount, or make one up.';
    return;
  }
  const s = state.saved ?? { v: 1, seed: newSeed(), checkins: [] };
  const today = localDate();
  const checkins = s.checkins.filter((c) => c.date !== today);
  checkins.push({ date: today, young, old });
  state.saved = { v: 1, seed: s.seed, checkins: checkins.slice(-MAX_CHECKINS) };
  save(state.saved);
  showForest(state.saved);
});
$('example').addEventListener('click', () => {
  closeSetup();
  if (!state.example) showForest(exampleSet(), { example: true });
});
$('mine').addEventListener('click', () => openSetup(state.saved ? 'edit' : 'young'));
$('edit').addEventListener('click', () => openSetup('edit'));
$('wedit').addEventListener('click', () => openSetup(state.saved ? 'edit' : 'young'));
$('cancel').addEventListener('click', closeSetup);
$('forget').addEventListener('click', () => {
  if (!confirm('Forget your numbers? This clears everything Evergreen keeps in this browser.')) return;
  forget();
  state.saved = null;
  $('young').value = $('old').value = '';
  openSetup('welcome');
  showForest(exampleSet(), { example: true, behind: true });
});
$('views').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]');
  const f = state.forest;
  if (!b || !f) return;
  const now = f.view.set_view(b.dataset.view, f.time(), still.matches ? 0 : 2.8);
  for (const x of $('views').querySelectorAll('[data-view]')) x.classList.toggle('on', x.dataset.view === now);
  $('tree').hidden = true;
  f.changed();
});
$('back').addEventListener('click', () => { state.forest?.home(); $('back').hidden = true; });
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--top-h', `${$('top').offsetHeight}px`);
}).observe($('top'));
$('sound').addEventListener('click', async () => {
  const b = $('sound');
  try {
    if (!state.sound) {
      const { mountSoundscape } = await import(`./scene/soundscape.js${V}`);
      state.sound = await mountSoundscape(state.forest, { enabled: true });
      state.sound.set(true);
    } else {
      state.sound.set(!state.sound.enabled);
    }
    b.textContent = state.sound.enabled ? 'Sound on' : 'Sound off';
    b.classList.toggle('on', state.sound.enabled);
  } catch (e) {
    b.textContent = 'No sound';
    b.disabled = true;
  }
});
async function start() {
  state.saved = load();
  try {
    await loadRules();
  } catch (e) {
    state.stage = 'broken';
    $('words').hidden = false;
    $('wstage').textContent = 'The forest couldn\'t load';
    $('wwhy').textContent = 'This browser couldn\'t run the page. A recent Safari, Chrome, Edge or Firefox can.';
    return;
  }
  if (state.saved) {
    showForest(state.saved);
  } else {
    openSetup('welcome');
    showForest(exampleSet(), { example: true, behind: true });
  }
}
start();
