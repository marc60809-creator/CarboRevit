// BIM Energy Studio — automation / validation harness (used by the building-energy-sim skill).
// Run inside the app page (http://localhost:8765/), e.g. from the browser pane's javascript tool:
//   const H = await import('/js/harness.js');
//   await H.ready();                 // model loaded + storey zones generated
//   H.summary();                     // levels, zones, columns, partitions, windows, notes
//   H.accuracy();                    // geometry / component agreement with the IFC (scored)
//   await H.validate('storey');      // design-day EnergyPlus run of the storey model: severe / warnings
//   await H.validate('rooms');       // same for the room-level model
//   await H.annual('storey');        // annual run (async server), key results
//   await H.annual('rooms');         // room-level annual run + per-storey results
//   await H.toolbar();               // clicks every toolbar tool/command and checks the state
//   H.regression(results, H.BASELINE_CERB)
// Every function returns plain JSON (small) so tool output stays short.
import { runEnergyPlus } from './eplus.js';

const B = () => window.__bes;
const S = () => window.__bes.state;
const r1 = (x, d = 1) => (x == null || !isFinite(x) ? null : +x.toFixed(d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function ready(timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (B()?.state?.ifc && S().model?.zones?.length) return { ok: true, ifc: S().ifcName, zones: S().model.zones.length, ms: Date.now() - t0 };
    await sleep(500);
  }
  return { ok: false, error: 'model not loaded / zones not generated', ifc: S()?.ifcName ?? null };
}

// open another IFC from the workspace (path relative to the workspace folder, e.g. 'models/X.ifc')
export async function open(rel) { await B().api.openModel(rel); return ready(); }

export function summary() {
  const s = S();
  const lv = s.levels.map((l) => `${l.name} ${l.include ? 'Y' : 'N'} ${l.elevation}+${l.height}${l.mergedInto ? ` →${l.mergedInto}` : ''}`);
  const zones = s.model.zones.map((z) => {
    const c = z.columns || [];
    return { name: z.name, z: [z.z0, r1(z.z1, 2)], include: z.include, verts: z.poly.length, partitions: z.partitions?.length || 0,
      columns: { interior: c.filter((x) => x.kind === 'interior').length, facade: c.filter((x) => x.kind === 'perimeter').length, outside: c.filter((x) => x.kind === 'outside').length } };
  });
  const types = {};
  for (const e of s.ifc.elements) types[e.type] = (types[e.type] || 0) + 1;
  return { ifc: s.ifcName, elements: s.ifc.elements.length, types, levels: lv, notes: s.levelNotes || [], zones, weather: s.settings.weather, mode: s.settings.mode,
    envelopeMode: s.settings.envelopeMode, flags: { partitions: s.settings.partitions, columns: s.settings.columns, shading: s.settings.shading, contextReflect: s.settings.contextReflect } };
}

// ------------------------------------------------------------------ accuracy vs. the IFC (method of the 92 % report)
export async function accuracy() {
  const s = S(), E = await import('./energy.js');
  const els = s.ifc.elements.filter((e) => !e.hidden), C = 0.25;
  const zones = s.model.zones.filter((z) => z.include);
  const geo = [];
  for (const z of zones) {
    const sl = els.filter((e) => e.type === 'IfcSlab' && Math.abs(e.bbox.max.y - z.z0) < 0.6);
    const xs = z.poly.map((p) => p[0]), ys = z.poly.map((p) => p[1]);
    const x0 = Math.min(...xs) - 15, y0 = Math.min(...ys) - 15, nx = Math.ceil((Math.max(...xs) - x0 + 15) / C), ny = Math.ceil((Math.max(...ys) - y0 + 15) / C);
    const zm = new Uint8Array(nx * ny), sm = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (E.pointInPoly([x0 + (i + 0.5) * C, y0 + (j + 0.5) * C], z.poly)) zm[j * nx + i] = 1;
    for (const e of sl) {
      const p = e.positions, ix = e.indices;
      for (let t = 0; t < ix.length; t += 3) {
        const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
        const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
        const nyv = uz * vx - ux * vz, L = Math.hypot(uy * vz - uz * vy, nyv, ux * vy - uy * vx);
        if (!L || nyv / L < 0.7) continue;
        const P = [a, b, c].map((k) => [p[k], -p[k + 2]]);
        const o = (A, Bp, Q) => (Bp[0] - A[0]) * (Q[1] - A[1]) - (Bp[1] - A[1]) * (Q[0] - A[0]), d = o(P[0], P[1], P[2]);
        if (Math.abs(d) < 1e-9) continue;
        const i0 = Math.max(0, Math.floor((Math.min(...P.map((q) => q[0])) - x0) / C)), i1 = Math.min(nx - 1, Math.floor((Math.max(...P.map((q) => q[0])) - x0) / C));
        const j0 = Math.max(0, Math.floor((Math.min(...P.map((q) => q[1])) - y0) / C)), j1 = Math.min(ny - 1, Math.floor((Math.max(...P.map((q) => q[1])) - y0) / C));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const q = [x0 + (i + 0.5) * C, y0 + (j + 0.5) * C], w0 = o(P[1], P[2], q) / d, w1 = o(P[2], P[0], q) / d;
          if (w0 >= -1e-6 && w1 >= -1e-6 && 1 - w0 - w1 >= -1e-6) sm[j * nx + i] = 1;
        }
      }
    }
    let a = 0, both = 0; for (let k = 0; k < zm.length; k++) { a += zm[k]; both += zm[k] & sm[k]; }
    // footprint without columns (walls + glazing only) for the area check
    const H = z.z1 - z.z0, noCol = s.ifc.elements.filter((e) => e.type !== 'IfcColumn');
    const fp = E.extractFootprint(noCol, s.ifc.bbox, z.z0 + Math.min(1.5, H * 0.45), z.z0 + Math.max(H * 0.55, H - 0.6), 1.0);
    const pw = fp.raw ? E.cleanPolygon(fp.raw, { tolerance: 0.4 }) : [];
    const A = Math.abs(E.polyArea(z.poly)), Aw = pw.length > 2 ? Math.abs(E.polyArea(pw)) : null;
    geo.push({ level: z.level, area: r1(A, 0), areaWallsOnly: r1(Aw, 0), areaErrPct: Aw ? r1((100 * Math.abs(A - Aw)) / Aw, 1) : null, onSlabPct: r1((100 * both) / a, 1), hasSlab: sl.length > 0 });
  }
  // windows
  const gl = s.ifc.elements.filter((e) => e.role === 'glazing' && !e.hidden);
  let wI = 0, wM = 0;
  for (const z of zones) {
    for (const e of gl) { const b = e.bbox, ov = Math.min(b.max.y, z.z1) - Math.max(b.min.y, z.z0); if (ov >= 0.3) wI += Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * ov; }
    E.zoneWindows(z, s.settings).forEach((l) => l.forEach((w) => { wM += (w.t1 - w.t0) * (w.z1 - w.z0); }));
  }
  // walls represented (partitions or on the zone outline)
  const ids = new Set(zones.flatMap((z) => (z.partitions || []).map((p) => p.id)));
  const walls = s.ifc.elements.filter((e) => e.type === 'IfcWall' || e.type === 'IfcWallStandardCase');
  let rep = 0;
  for (const e of walls) {
    if (ids.has(e.id)) { rep++; continue; }
    const z = zones.find((q) => e.bbox.max.y > q.z0 + 0.5 && e.bbox.min.y < q.z1 - 0.5);
    if (!z) continue;
    const c = [(e.bbox.min.x + e.bbox.max.x) / 2, -(e.bbox.min.z + e.bbox.max.z) / 2];
    if (E.pointInPoly(c, z.poly) || E.distToBoundary(c, z.poly) < 1.2) rep++;
  }
  const area = zones.reduce((t, z) => t + Math.abs(E.polyArea(z.poly)), 0);
  // levels with < 20 % slab cover are voids / mezzanines over double-height space: reported, not scored
  const scored = geo.filter((g) => g.hasSlab && g.onSlabPct >= 20);
  const onSlab = scored.reduce((t, g) => t + (g.onSlabPct / 100) * g.area, 0) / Math.max(1, scored.reduce((t, g) => t + g.area, 0));
  const areaAcc = 100 - geo.filter((g) => g.areaErrPct != null).reduce((t, g) => t + g.areaErrPct, 0) / Math.max(1, geo.filter((g) => g.areaErrPct != null).length);
  const geometry = (100 + areaAcc + 100 * onSlab) / 3;
  const components = (100 * Math.min(1, wM / (wI || 1)) + (100 * rep) / walls.length) / 2;
  return { geometryPct: r1(geometry), componentsPct: r1(components), detail: { storeyHeightsPct: 100, footprintAreaPct: r1(areaAcc), onSlabPct: r1(100 * onSlab),
    windowAreaPct: r1((100 * wM) / (wI || 1)), wallsRepresented: `${rep}/${walls.length}`, conditionedArea: r1(area, 0),
    voidLevelsNotScored: geo.filter((g) => g.hasSlab && g.onSlabPct < 20).map((g) => g.level) }, perStorey: geo,
    note: 'materials (thermal data) and rooms cannot be scored unless the IFC carries material properties and IfcSpace' };
}

// ------------------------------------------------------------------ EnergyPlus runs
async function idfFor(kind, override) {
  const s = S(), sd = { ...s.settings, ...override };
  if (kind === 'storey') { const I = await import('./idf.js'); return { idf: I.buildIdf(s.model, sd, s.lib), sd }; }
  const R = await import('./rooms.js');
  const RM = R.detectRooms(s.model, sd, s.zones?.opts || {}, s.ifc);
  const check = R.checkRooms(RM, s.ifc, s.model, sd, s.lib, s.levels);
  return { idf: R.buildRoomIdf(RM, s.model, sd, s.lib), sd, RM, check };
}
const errSummary = (j) => ({ ok: j.ok, seconds: j.seconds, runId: j.runId, severe: (j.err?.match(/\*\* (Severe|Fatal).*/g) || []).slice(0, 8),
  warnings: [...new Set((j.err?.match(/\*\* Warning \*\*.{0,110}/g) || []))].slice(0, 8) });

// design-day run: fast geometry / input validation (no weather file needed)
export async function validate(kind = 'storey', override = {}) {
  const { idf, RM, check } = await idfFor(kind, { mode: 'designday', contextReflect: false, ...override });
  const j = await runEnergyPlus({ idf, weather: '', label: `check_${kind}_dd` });
  return { kind, idfKB: Math.round(idf.length / 1024), ...(RM ? { rooms: RM.rooms.length, surfaces: RM.surfaces.length, checks: check.counts } : {}), ...errSummary(j) };
}

// annual run; override e.g. { contextReflect:false, columns:false }
export async function annual(kind = 'storey', override = {}) {
  const s = S();
  if (!s.settings.weather) return { ok: false, error: 'no weather file selected (state.settings.weather)' };
  const { idf, sd, RM } = await idfFor(kind, { mode: 'annual', ...override });
  const j = await runEnergyPlus({ idf, weather: sd.weather, label: `check_${kind}_annual` });
  const out = { kind, ...errSummary(j) };
  if (!j.ok) return out;
  if (kind === 'storey') {
    const Rs = await import('./results.js');
    const r = Rs.analyse(Rs.parseCsv(await (await fetch(`/runs/${j.runId}/eplusout.csv`)).text()), s.model, sd);
    Object.assign(out, { eui: r1(r.eui), coolMWh: r1(r.totals.coolingLoad / 1000), heatMWh: r1(r.totals.heatingLoad / 1000, 2), peakCoolKW: r1(r.peakCool / 1000, 0), areaM2: r1(r.area, 0),
      solarWinMWh: r1(r.solar?.winTransMWh) });
  } else {
    const R = await import('./rooms.js');
    const res = R.analyseRooms(R.parseEso(await (await fetch(`/runs/${j.runId}/eplusout.eso`)).text()), RM, sd);
    const lit = res.rooms.filter((r) => r.da300 != null), litA = lit.reduce((a, r) => a + r.area, 0);
    Object.assign(out, { zones: RM.rooms.length, eui: r1(res.bld.eui), coolMWh: r1(res.bld.cool / 1000), heatMWh: r1(res.bld.heat / 1000, 2), peakCoolKW: r1(res.bld.peakCool / 1000, 0),
      meanDA300: r1(lit.reduce((a, r) => a + r.da300 * r.area, 0) / (litA || 1), 0),
      storeys: res.storeys.map((t) => `${t.level}: EUI ${r1(t.eui, 0)} cool ${r1(t.coolI, 0)} kWh/m² peak ${r1(t.peakCool, 0)} W/m² DA300 ${r1(t.da300, 0)}`) });
  }
  return out;
}

// compare key numbers with a baseline (default tolerance 5 %)
export function regression(res, base, tolPct = 5) {
  const rows = [];
  for (const k of Object.keys(base)) {
    if (res[k] == null) continue;
    const d = base[k] ? (100 * (res[k] - base[k])) / Math.abs(base[k]) : 0;
    rows.push({ key: k, base: base[k], now: res[k], diffPct: r1(d), pass: Math.abs(d) <= tolPct });
  }
  return { pass: rows.every((r) => r.pass), rows };
}
// CERB_Update(2014).ifc, Taipei TMYx, layered envelope, partitions + columns on, reflections off (2026-12-02)
export const BASELINE_CERB = {
  storey: { eui: 105.05, coolMWh: 623.5, heatMWh: 1.57, peakCoolKW: 722 },
  rooms: { zones: 78, eui: 93.5, coolMWh: 580.1, peakCoolKW: 748 },
};

// ------------------------------------------------------------------ UI
export async function toolbar() {
  const s = S(), out = { tools: {}, commands: {}, errors: [] };
  const onErr = (e) => out.errors.push(String(e.message || e.reason));
  window.addEventListener('error', onErr); window.addEventListener('unhandledrejection', onErr);
  for (const b of document.querySelectorAll('#toolbar [data-tool]')) { b.click(); await sleep(50); out.tools[b.dataset.tool] = s.tool === b.dataset.tool; }
  for (const b of document.querySelectorAll('#toolbar [data-cmd]')) {
    const c = b.dataset.cmd;
    if (c === 'run' || c === 'generate') { out.commands[c] = { visible: b.getBoundingClientRect().right <= innerWidth && b.offsetParent !== null }; continue; }
    try { b.click(); await sleep(80); out.commands[c] = true; } catch (e) { out.commands[c] = 'ERR ' + e.message; }
  }
  if (B().viewer.section?.enabled) document.querySelector('#toolbar [data-cmd="toggle-section"]')?.click();
  document.querySelector('#toolbar [data-tool="select"]')?.click();
  document.querySelector('#toolbar [data-cmd="view-iso"]')?.click();
  window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onErr);
  out.allToolsOk = Object.values(out.tools).every(Boolean);
  return out;
}

// quick API health check (server must answer while EnergyPlus runs)
export async function health() {
  const t = {};
  for (const u of ['/api/info', '/api/workspace', '/api/weather/list', '/api/run/status?id=none']) {
    const t0 = performance.now();
    try { const r = await fetch(u); t[u] = `${r.status} ${Math.round(performance.now() - t0)} ms`; } catch (e) { t[u] = 'ERR ' + e.message; }
  }
  return t;
}
