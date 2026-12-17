// LEBR input derivation from the loaded BIM model (shared with the rest of BIM Energy Studio).
// Each derived value carries a `src`: 'model' (measured on the model), 'rule' (a manual rule applied to model data),
// 'assumed' (a default the model cannot supply — must be checked by the user) or 'user'.
// Nothing here changes the energy model: it only reads state.ifc / state.model.
import { polyArea, zoneStats, isIsolator } from './energy.js';
import { spanFactor, f1Of, f2Of, f3Of } from './lebr.js';

const perim = (poly) => poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);
function hull(pts) {
  const P = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of P.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
// minimum-area enclosing rectangle over the outline's edge directions ("相距最遠對邊延長線構成之矩形")
function boundingRect(poly) {
  let best = null;
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 0.5) return;
    const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], n = [-u[1], u[0]];
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const r of poly) { const a = r[0] * u[0] + r[1] * u[1], b = r[0] * n[0] + r[1] * n[1]; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area - 1e-6) best = { area, u, n, da: a1 - a0, db: b1 - b0 };
  });
  return best;
}
// grid lines from column centres projected on one axis: cluster within tol, keep lines carrying ≥ 2 columns
function gridLines(vals, tol = 0.5) {
  const s = [...vals].sort((a, b) => a - b), cl = [];
  for (const v of s) { const c = cl[cl.length - 1]; if (c && v - c.max <= tol) { c.max = v; c.vs.push(v); } else cl.push({ max: v, vs: [v] }); }
  return cl.filter((c) => c.vs.length >= 2).map((c) => c.vs.reduce((a, b) => a + b, 0) / c.vs.length);
}

// upward-facing triangle area of the IfcSlab elements of one storey (m²) — measured on the IFC geometry
export function slabTopArea(ifc, storey) {
  let A = 0;
  for (const e of ifc?.elements || []) {
    if (e.type !== 'IfcSlab' || e.storey !== storey) continue;
    const p = e.positions, ix = e.indices;
    for (let k = 0; k < ix.length; k += 3) {
      const a = ix[k] * 3, b = ix[k + 1] * 3, c = ix[k + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz);
      if (L > 0 && ny / L > 0.9) A += L / 2;
    }
  }
  return A;
}

// ---------------------------------------------------------------- levels
export function lebrLevels(state, opts = {}) {
  const zones = (state.model?.zones || []).filter((z) => z.include !== false);
  const by = new Map();
  for (const z of zones) {
    const k = z.level;
    const e = by.get(k) || { name: k, z0: z.z0, z1: z.z1, zones: [], area: 0 };
    e.zones.push(z); e.area += Math.abs(polyArea(z.poly)); e.z0 = Math.min(e.z0, z.z0); e.z1 = Math.max(e.z1, z.z1);
    by.set(k, e);
  }
  const ground = opts.groundZ ?? 0;
  // building area (建築面積) proxy for the rooftop rule: the largest floor plate, from zones or slab top faces
  const slabA = new Map((state.levels || []).map((l) => [l.name, slabTopArea(state.ifc, l.name)]));
  const maxA = Math.max(0, ...[...by.values()].map((l) => l.area), ...slabA.values());
  // storeys switched off in the energy model but carrying a floor slab: counted from the slab (no zone data)
  for (const l of state.levels || []) {
    if (by.has(l.name) || !(l.height > 0)) continue;
    const a = slabA.get(l.name) || 0;
    if (a < maxA / 8) continue;
    by.set(l.name, { name: l.name, z0: l.elevation, z1: l.elevation + l.height, zones: [], area: a, fromSlab: true });
  }
  const lv = [...by.values()].sort((a, b) => a.z0 - b.z0);
  for (const l of lv) {
    const o = opts.roles?.[l.name];
    l.height = l.z1 - l.z0;
    // basement: the storey sits below ground level (model elevation 0 by default); rooftop: < 1/8 of the largest floor
    l.auto = l.z1 <= ground + 0.3 ? 'basement' : l.area < maxA / 8 ? 'rooftop' : 'above';
    l.role = o || l.auto;
  }
  return lv;
}

// ---------------------------------------------------------------- full input set
export function deriveLebrInputs(state, opts = {}) {
  const levels = lebrLevels(state, opts);
  const above = levels.filter((l) => l.role === 'above'), base = levels.filter((l) => l.role === 'basement');
  const notes = [];
  const AFu = above.reduce((s, l) => s + l.area, 0), AFb = base.reduce((s, l) => s + l.area, 0);
  const S = above.length, Sb = base.length;
  const first = above[0];
  // typical floor (標準層): identical plans on ≥ 2/3 of the above-ground storeys (area within 2 %)
  const groups = [];
  for (const l of above) { const g = groups.find((g) => Math.abs(g.area - l.area) <= 0.02 * g.area); if (g) g.levels.push(l); else groups.push({ area: l.area, levels: [l] }); }
  groups.sort((a, b) => b.levels.length - a.levels.length);
  const typ = groups[0];
  const typicalOk = !!typ && typ.levels.length >= (2 / 3) * S && typ.levels.some((l) => l.zones.length);
  const withZones = (ls) => ls.filter((l) => l.zones.length);
  const slabOnly = above.filter((l) => l.fromSlab);
  if (slabOnly.length) notes.push(`Storey ${slabOnly.map((l) => l.name).join(', ')} is switched off in the energy model; its floor area is taken from the IFC slab top faces (windows, partitions and plan shape of that storey are not counted).`);
  // shape per level: outline = the zone polygon (one zone per storey) or the convex hull of all zones (room-level zones)
  const shapeOf = (l) => {
    const poly = l.zones.length === 1 ? l.zones[0].poly : hull(l.zones.flatMap((z) => z.poly));
    const A = l.area, P = l.zones.length === 1 ? perim(poly) : perim(poly);
    const r = boundingRect(poly);
    const PAr = 0.282 * P / Math.sqrt(A);
    const b = r ? Math.max(r.da, r.db) / Math.min(r.da, r.db) : 1;
    return { poly, A, P, PAr, b, rect: r, approx: l.zones.length > 1 };
  };
  const Rc = opts.Rc ?? 0;
  let F, shape, fDetail;
  if (typicalOk) {
    const tl = withZones(typ.levels), l = tl[Math.floor(tl.length / 2)];
    shape = { level: l.name, ...shapeOf(l) };
    const f1 = f1Of(shape.PAr), f2 = f2Of(shape.b), f3 = f3Of(Rc);
    F = f1 * f2 * f3; fDetail = { f1, f2, f3, Rc, mode: 'typical', level: l.name, count: typ.levels.length };
  } else {
    // no typical floor: floor-by-floor F, floor-area weighted (p. 27)
    let sw = 0, sf = 0;
    const per = withZones(above).map((l) => { const s = shapeOf(l); const f = f1Of(s.PAr) * f2Of(s.b) * f3Of(Rc); sw += l.area; sf += f * l.area; return { level: l.name, ...s, F: f }; });
    F = sw ? sf / sw : 1; shape = per[Math.floor(per.length / 2)]; fDetail = { mode: 'weighted', per, Rc };
  }
  if (shape?.approx) notes.push('Room-level zones: plan perimeter taken from the convex hull of the rooms (approximate).');

  // span-variation factor Sp from the IfcColumn grid of the typical (or middle) storey
  const spLv = withZones(typicalOk ? typ.levels : above), lvSp = spLv[Math.floor(spLv.length / 2)];
  let SpRes = { Sp: 1, x: { a: 1, B: 0 }, y: { a: 1, B: 0 }, nCols: 0, lines: [[], []] };
  if (lvSp && shape?.rect) {
    const { u, n } = shape.rect;
    // structural grid columns only: plan size ≥ 0.25 m both ways (thin wall-columns / mullion posts are not span supports)
    const cols = (state.ifc?.elements || []).filter((e) => e.type === 'IfcColumn' && !isIsolator(e)
      && Math.min(e.bbox.max.x - e.bbox.min.x, e.bbox.max.z - e.bbox.min.z) >= 0.25
      && Math.min(e.bbox.max.y, lvSp.z1) - Math.max(e.bbox.min.y, lvSp.z0) > 0.5);
    const cs = cols.map((e) => [(e.bbox.min.x + e.bbox.max.x) / 2, -(e.bbox.min.z + e.bbox.max.z) / 2]);
    const pa = cs.map((c) => c[0] * u[0] + c[1] * u[1]), pb = cs.map((c) => c[0] * n[0] + c[1] * n[1]);
    const gx = gridLines(pa), gy = gridLines(pb);
    // spans measured along each grid line between consecutive columns on that line (handles stepped grids)
    const along = (lines, own, other) => lines.flatMap((g) => {
      const vs = other.filter((_, i) => Math.abs(own[i] - g) <= 0.5).sort((a, b) => a - b);
      return vs.slice(1).map((v, i) => v - vs[i]).filter((d) => d > 1.0);
    });
    const xSp = along(gy, pb, pa), ySp = along(gx, pa, pb);
    const Bx = gx.length > 1 ? gx[gx.length - 1] - gx[0] : 0, By = gy.length > 1 ? gy[gy.length - 1] - gy[0] : 0;
    SpRes = { ...spanFactor(xSp, ySp, Bx, By), nCols: cols.length, lines: [gx, gy], level: lvSp.name, spans: [xSp, ySp] };
  }
  if (!SpRes.nCols) notes.push('No columns found on the typical storey: Sp = 1.0 (single-span rule, p. 28).');

  // component quantities (above ground only, p. 33)
  const settings = state.settings || {};
  let wallA = 0, winA = 0, floorA = 0;
  const part = { light: 0, brick: 0, concrete: 0 };
  for (const l of above) for (const z of l.zones) {
    const st = zoneStats(z, settings);
    wallA += st.wallArea; winA += st.windowArea; floorA += st.area;
    for (const p of z.partitions || []) part[p.cls] = (part[p.cls] || 0) + p.area;
  }
  return {
    levels, notes,
    values: {
      S: { v: S, src: 'model', why: `${S} above-ground storeys (${above.map((l) => l.name).join(', ')}); rooftop storeys excluded` },
      Sb: { v: Sb, src: 'model', why: `${Sb} basement storeys (${base.map((l) => l.name).join(', ') || '—'})` },
      AFu: { v: AFu, src: 'model', why: 'Σ thermal-zone floor area of above-ground storeys (zone outline, gross of interior walls)' },
      AFb: { v: AFb, src: 'model', why: 'Σ thermal-zone floor area of basement storeys' },
      BH: { v: first ? first.height : 3.5, src: first ? 'model' : 'assumed', why: first ? `1F storey height (${first.name})` : 'no above-ground storey' },
      Sp: { v: +SpRes.Sp.toFixed(3), src: SpRes.nCols ? 'rule' : 'assumed', why: SpRes.nCols ? `式(a)(b)(c) on ${SpRes.nCols} columns of ${SpRes.level}: ax ${SpRes.x.a.toFixed(2)} (Bx ${SpRes.x.B.toFixed(1)} m), ay ${SpRes.y.a.toFixed(2)} (By ${SpRes.y.B.toFixed(1)} m)` : 'no column grid' },
      F: { v: +F.toFixed(4), src: 'rule', why: fDetail.mode === 'typical' ? `式(7) on typical floor ${fDetail.level} (${fDetail.count}/${S} storeys): PAr ${shape.PAr.toFixed(3)} → f1 ${fDetail.f1}; b ${shape.b.toFixed(2)} → f2 ${fDetail.f2}; Rc ${Rc} → f3 ${fDetail.f3}` : 'No typical floor (< 2/3 identical): floor-area-weighted F (p. 27)' },
      Aw: { v: winA, src: 'model', why: 'window area detected on the facade of above-ground zones' },
      Aow: { v: Math.max(0, wallA - winA), src: 'model', why: 'gross facade area − window area (above ground)' },
      Af: { v: floorA, src: 'model', why: 'above-ground floor area (parking / plant / storage not separated in the model)' },
      Aiw_light: { v: part.light || 0, src: 'model', why: 'light partitions (gypsum / stud) found in the zones' },
      Aiw_brick: { v: part.brick || 0, src: 'model', why: 'brick / block partitions' },
      Aiw_rc: { v: part.concrete || 0, src: 'model', why: 'RC interior walls (structural walls excluded by default, §4-2 note 5)' },
    },
    shape, fDetail, sp: SpRes, typicalOk,
  };
}
