// Web Worker that runs the existing embodied-carbon tool's engine (vendor/existingCarbonEngine.js, a verbatim copy)
// on an IFC file, in its own memory and its own web-ifc instance — independent of BIM Energy Studio.
// message in : { buffer } (IFC file bytes, transferred) or { url }
// message out: { type:'progress', text } … then { type:'done', result } or { type:'error', message }
import { loadFactors, extractIfc, calculate } from './existingCarbonEngine.js';

// the copied loadFactors() checks window.__LC_FACTORS_CSV (single-file packaging); a worker has no window
globalThis.window ??= globalThis;

self.onmessage = async (e) => {
  const token = { cancelled: false, abort: new AbortController() };
  const progress = (text, sub) => self.postMessage({ type: 'progress', text: sub ? `${text} ${sub}` : text });
  try {
    const factors = await loadFactors(token);
    // the model bytes are passed in (same file the app loaded); a URL is accepted as a fallback
    const buf = e.data.buffer || await (await fetch(e.data.url)).arrayBuffer();
    if (new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(16, buf.byteLength))).indexOf('ISO-10303-21') !== 0) throw new Error('Not an IFC (STEP) file');
    const model = await extractIfc(buf, token, progress);
    const R = await calculate(model, factors, token, progress);
    // keep the message small: per-element rows without geometry
    const rows = R.rows.map((r) => ({
      id: r.id, guid: r.guid, ifcClass: r.ifcClass, name: r.name, typeName: r.typeName, materials: r.materials, storey: r.storey,
      status: r.status, reason: r.reason, factorId: r.factorId, method: r.method, category: r.category, flags: r.flags,
      volumeModel_m3: r.volumeModel_m3, area_m2: r.area_m2, materialVolume_m3: r.materialVolume_m3, mass_kg: r.mass_kg,
      rebar_kg: r.rebar_kg, gwpMaterial: r.gwpMaterial, gwpRebar: r.gwpRebar, gwp: r.gwp, gwpPerKg: r.gwpPerKg,
    }));
    self.postMessage({ type: 'done', result: { total: R.total, totalRebar: R.totalRebar, byCat: R.byCat, counts: R.counts, issues: R.issues, rows, factors } });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message || err) });
  }
};
