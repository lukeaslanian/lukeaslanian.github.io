let ready = null;
function start(module) {
  ready = (async () => {
    const glue = await import(new URL(`evergreen_gpu_wasm.js${new URL(import.meta.url).search}`, import.meta.url).href);
    let source = module;
    if (!source) {
      const res = await fetch(new URL(`evergreen_gpu_wasm_bg.wasm${new URL(import.meta.url).search}`, import.meta.url));
      if (!res.ok) throw new Error(`gpu wasm: HTTP ${res.status}`);
      source = await res.arrayBuffer();
    }
    await glue.default({ module_or_path: source });
    return glue;
  })();
  ready.catch(() => {});
}
self.onmessage = async (e) => {
  const m = e.data || {};
  if ('init' in m) { start(m.init || null); return; }
  if (typeof m.order !== 'string') return;
  if (!ready) start(null);
  try {
    const glue = await ready;
    const bytes = glue.sculpt_cast(m.order);
    self.postMessage({ order: m.order, bytes }, [bytes.buffer]);
  } catch (err) {
    self.postMessage({ order: m.order, error: String((err && err.message) || err) });
  }
};
