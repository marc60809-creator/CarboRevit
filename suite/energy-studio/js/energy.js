// Energy model: derive thermal zones from IFC geometry and edit them.
// Coordinates of the energy model are EnergyPlus world coordinates (metres):
//   E+ X = three.x,  E+ Y = -three.z,  E+ Z = three.y
export const toThree = ([x, y, z]) => [x, z, -y];

const CELL = 0.25; // raster resolution (m)

// ---------------------------------------------------------------- slicing
function sliceSegments(elements, h) {
  const segs = [];
  for (const el of elements) {
    if (el.hidden || (el.role !== 'enclosure' && el.role !== 'glazing')) continue;
    if (!(el.bbox.min.y < h && el.bbox.max.y > h)) continue;
    const p = el.positions, ix = el.indices;
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
      const pts = [];
      const edge = (i, j) => {
        const di = p[i + 1] - h, dj = p[j + 1] - h;
        if ((di < 0 && dj >= 0) || (di >= 0 && dj < 0)) {
          const s = di / (di - dj);
          const x = p[i] + s * (p[j] - p[i]);
          const z = p[i + 2] + s * (p[j + 2] - p[i + 2]);
          pts.push(x, -z);
        }
      };
      edge(a, b); edge(b, c); edge(c, a);
      if (pts.length === 4) segs.push(pts);
    }
  }
  return segs;
}

function makeGrid(bbox) {
  const m = 4;
  const x0 = bbox.min.x - m, y0 = -bbox.max.z - m;
  const nx = Math.ceil((bbox.max.x - bbox.min.x + 2 * m) / CELL);
  const ny = Math.ceil((bbox.max.z - bbox.min.z + 2 * m) / CELL);
  return { x0, y0, nx, ny, data: new Uint8Array(nx * ny) };
}

function rasterize(grid, segs) {
  const { x0, y0, nx, ny, data } = grid;
  for (const [ax, ay, bx, by] of segs) {
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.ceil(len / (CELL * 0.5)) + 1;
    for (let s = 0; s <= n; s++) {
      const f = s / n;
      const i = Math.floor((ax + f * (bx - ax) - x0) / CELL);
      const j = Math.floor((ay + f * (by - ay) - y0) / CELL);
      if (i >= 0 && j >= 0 && i < nx && j < ny) data[j * nx + i] = 1;
    }
  }
}

// separable square max (dilate) / min (erode) filter
function morph(grid, src, r, isMax) {
  const { nx, ny } = grid;
  const tmp = new Uint8Array(src.length), out = new Uint8Array(src.length);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let v = isMax ? 0 : 1;
    for (let k = -r; k <= r; k++) {
      const ii = i + k;
      const s = ii < 0 || ii >= nx ? (isMax ? 0 : 0) : src[j * nx + ii];
      if (isMax ? s : !s) { v = isMax ? 1 : 0; break; }
    }
    tmp[j * nx + i] = v;
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let v = isMax ? 0 : 1;
    for (let k = -r; k <= r; k++) {
      const jj = j + k;
      const s = jj < 0 || jj >= ny ? 0 : tmp[jj * nx + i];
      if (isMax ? s : !s) { v = isMax ? 1 : 0; break; }
    }
    out[j * nx + i] = v;
  }
  return out;
}

// cells not connected to the border through free cells
function fillInterior(grid, occ) {
  const { nx, ny } = grid;
  const outside = new Uint8Array(occ.length);
  const q = new Int32Array(occ.length);
  let qh = 0, qt = 0;
  const push = (k) => { if (!occ[k] && !outside[k]) { outside[k] = 1; q[qt++] = k; } };
  for (let i = 0; i < nx; i++) { push(i); push((ny - 1) * nx + i); }
  for (let j = 0; j < ny; j++) { push(j * nx); push(j * nx + nx - 1); }
  while (qh < qt) {
    const k = q[qh++], i = k % nx, j = (k / nx) | 0;
    if (i > 0) push(k - 1); if (i < nx - 1) push(k + 1);
    if (j > 0) push(k - nx); if (j < ny - 1) push(k + nx);
  }
  const inside = new Uint8Array(occ.length);
  for (let k = 0; k < occ.length; k++) inside[k] = outside[k] ? 0 : 1;
  return inside;
}

function largestComponent(grid, mask) {
  const { nx } = grid;
  const label = new Int32Array(mask.length);
  const q = new Int32Array(mask.length);
  let best = 0, bestSize = 0, cur = 0;
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s]) continue;
    cur++; let qh = 0, qt = 0; q[qt++] = s; label[s] = cur;
    while (qh < qt) {
      const k = q[qh++], i = k % nx;
      for (const n of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) {
        if (n >= 0 && n < mask.length && mask[n] && !label[n]) { label[n] = cur; q[qt++] = n; }
      }
    }
    if (qt > bestSize) { bestSize = qt; best = cur; }
  }
  const out = new Uint8Array(mask.length);
  for (let k = 0; k < mask.length; k++) out[k] = label[k] === best ? 1 : 0;
  return { mask: out, cells: bestSize };
}

function traceBoundary(grid, mask) {
  const { nx, ny, x0, y0 } = grid;
  const at = (i, j) => (i >= 0 && j >= 0 && i < nx && j < ny ? mask[j * nx + i] : 0);
  const out = new Map(); // "i,j" -> [[i2,j2],...]
  const add = (a, b, c, d) => { const k = a + ',' + b; if (!out.has(k)) out.set(k, []); out.get(k).push([c, d]); };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!mask[j * nx + i]) continue;
    if (!at(i, j - 1)) add(i, j, i + 1, j);
    if (!at(i + 1, j)) add(i + 1, j, i + 1, j + 1);
    if (!at(i, j + 1)) add(i + 1, j + 1, i, j + 1);
    if (!at(i - 1, j)) add(i, j + 1, i, j);
  }
  let bestLoop = [];
  while (out.size) {
    const startKey = out.keys().next().value;
    let [ci, cj] = startKey.split(',').map(Number);
    const loop = [];
    let guard = 0;
    while (guard++ < 1e6) {
      const k = ci + ',' + cj;
      const list = out.get(k);
      if (!list || !list.length) break;
      const [ni, nj] = list.pop();
      if (!list.length) out.delete(k);
      loop.push([x0 + ci * CELL, y0 + cj * CELL]);
      ci = ni; cj = nj;
    }
    if (loop.length > bestLoop.length) bestLoop = loop;
  }
  return bestLoop;
}

// ---------------------------------------------------------------- polygon utils
export function polyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}
function removeCollinear(poly, eps = 1e-6) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[(i - 1 + poly.length) % poly.length], b = poly[i], c = poly[(i + 1) % poly.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > eps) out.push(b);
  }
  return out;
}
function dpOpen(pts, tol) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
  const L = Math.hypot(bx - ax, by - ay) || 1e-9;
  let dmax = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax <= tol) return [pts[0], pts[pts.length - 1]];
  const l = dpOpen(pts.slice(0, idx + 1), tol), r = dpOpen(pts.slice(idx), tol);
  return l.slice(0, -1).concat(r);
}
function dpClosed(poly, tol) {
  // split at two far-apart points
  let i0 = 0, i1 = 0, dmax = -1;
  for (let i = 0; i < poly.length; i++) {
    const d = Math.hypot(poly[i][0] - poly[0][0], poly[i][1] - poly[0][1]);
    if (d > dmax) { dmax = d; i1 = i; }
  }
  const a = dpOpen(poly.slice(i0, i1 + 1), tol);
  const b = dpOpen(poly.slice(i1).concat([poly[0]]), tol);
  return a.slice(0, -1).concat(b.slice(0, -1));
}
function visvalingam(poly, minArea) {
  const p = poly.slice();
  const tri = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  while (p.length > 4) {
    let best = -1, bestA = Infinity;
    for (let i = 0; i < p.length; i++) {
      const A = tri(p[(i - 1 + p.length) % p.length], p[i], p[(i + 1) % p.length]);
      if (A < bestA) { bestA = A; best = i; }
    }
    if (bestA >= minArea) break;
    p.splice(best, 1);
  }
  return p;
}
function orthogonalize(poly, angTolDeg = 12) {
  const n = poly.length;
  // dominant direction (mod 90°), length weighted
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % n];
    const L = Math.hypot(x2 - x1, y2 - y1), a = Math.atan2(y2 - y1, x2 - x1);
    sx += L * Math.cos(4 * a); sy += L * Math.sin(4 * a);
  }
  const theta = Math.atan2(sy, sx) / 4;
  const tol = (angTolDeg * Math.PI) / 180;
  let lines = [];
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % n];
    let a = Math.atan2(y2 - y1, x2 - x1);
    const rel = a - theta;
    const snapped = Math.round(rel / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(rel - snapped) < tol) a = theta + snapped;
    lines.push({ px: (x1 + x2) / 2, py: (y1 + y2) / 2, a, L: Math.hypot(x2 - x1, y2 - y1), v: poly[(i + 1) % n] });
  }
  // merge consecutive lines with the same direction
  const sameDir = (A, B) => {
    let d = Math.abs(A.a - B.a) % (2 * Math.PI);
    return Math.min(d, 2 * Math.PI - d) < 1e-3;
  };
  const join = (A, B) => {
    const L = A.L + B.L;
    return { px: (A.px * A.L + B.px * B.L) / L, py: (A.py * A.L + B.py * B.L) / L, a: A.a, L, v: B.v };
  };
  const res = [];
  for (const ln of lines) {
    if (res.length && sameDir(res[res.length - 1], ln)) res[res.length - 1] = join(res[res.length - 1], ln);
    else res.push(ln);
  }
  if (res.length > 1 && sameDir(res[0], res[res.length - 1])) res[0] = join(res.pop(), res[0]);
  lines = res;
  // corners = intersections of consecutive lines
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const A = lines[i], B = lines[(i + 1) % lines.length];
    const d1x = Math.cos(A.a), d1y = Math.sin(A.a), d2x = Math.cos(B.a), d2y = Math.sin(B.a);
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-6) { out.push(A.v); continue; }
    const t = ((B.px - A.px) * d2y - (B.py - A.py) * d2x) / den;
    out.push([A.px + t * d1x, A.py + t * d1y]);
  }
  return out;
}

// Clean up polygon: simplify, orthogonalise, CCW, round
export function cleanPolygon(raw, opts = {}) {
  const tol = opts.tolerance ?? 0.35;
  let p = removeCollinear(raw);
  if (p.length < 3) return [];
  p = dpClosed(p, tol);
  p = visvalingam(p, opts.minArea ?? 1.5);
  if (opts.orthogonal !== false) p = orthogonalize(p);
  p = visvalingam(p, 0.05);
  p = removeCollinear(p, 1e-3);
  if (polyArea(p) < 0) p.reverse();
  return p.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
}

// Footprint of the building enclosure between two heights
export function extractFootprint(elements, bbox, hLow, hHigh, closeRadius = 1.0) {
  const r = Math.max(1, Math.round(closeRadius / CELL));
  let inter = null, grid = null;
  for (const h of [hLow, hHigh]) {
    grid = makeGrid(bbox);
    rasterize(grid, sliceSegments(elements, h));
    const dil = morph(grid, grid.data, r, true);
    const inside = morph(grid, fillInterior(grid, dil), r, false);
    if (!inter) inter = inside; else for (let k = 0; k < inter.length; k++) inter[k] &= inside[k];
  }
  const { mask, cells } = largestComponent(grid, inter);
  const area = cells * CELL * CELL;
  if (area < 10) return { poly: [], area: 0 };
  const filled = fillInterior(grid, mask.map((v) => v)); // fills holes
  // fillInterior treats mask as walls -> region inside walls + walls themselves
  return { raw: traceBoundary(grid, filled), area };
}

// ---------------------------------------------------------------- model generation
export function safeName(s) { return String(s).replace(/[^A-Za-z0-9_\-]/g, '_').replace(/_+/g, '_') || 'Z'; }

// A level with no slab at its elevation, crossed by the walls of the storey below, is not a separate storey:
// it is merged into the storey below, whose height then runs to the top of those walls (e.g. a rooftop
// structure whose walls rise from R1F through the R2F datum). Returns notes for the log.
export function refineLevels(levels, ifc) {
  const notes = [];
  const els = (ifc?.elements || []).filter((e) => !e.hidden);
  const slabs = els.filter((e) => e.type === 'IfcSlab' || e.type === 'IfcRoof');
  const walls = els.filter((e) => e.type === 'IfcWall' || e.type === 'IfcWallStandardCase' || e.type === 'IfcCurtainWall');
  for (let i = 0; i + 1 < levels.length; i++) {
    const lv = levels[i], up = levels[i + 1];
    if (up.mergedInto) continue;
    const zUp = up.elevation;
    if (slabs.some((e) => Math.abs(e.bbox.max.y - zUp) < 0.4 || (e.bbox.min.y < zUp - 0.05 && e.bbox.max.y > zUp + 0.05))) continue;
    const through = walls.filter((e) => e.bbox.min.y < lv.elevation + 0.5 && e.bbox.min.y > lv.elevation - 0.5 && e.bbox.max.y > zUp + 0.5);
    if (!through.length) continue;
    const top = Math.max(...through.map((e) => e.bbox.max.y));
    const next = levels.slice(i + 2).find((l) => l.elevation > zUp + 0.05);
    const h = +((next ? Math.min(top, next.elevation) : top) - lv.elevation).toFixed(3);
    if (h <= lv.height + 0.05) continue;
    notes.push(`${up.name}: no slab at ${zUp.toFixed(2)} m; walls of ${lv.name} continue to ${top.toFixed(2)} m, so ${lv.name} now spans ${lv.elevation.toFixed(2)}–${(lv.elevation + h).toFixed(2)} m`);
    lv.height = h; lv.include = lv.include || h >= 2.2; lv.extendedTo = +(lv.elevation + h).toFixed(3);
    up.include = false; up.mergedInto = lv.name;
  }
  return notes;
}

export function defaultLevels(storeys) {
  return storeys.map((s, i) => {
    const next = storeys[i + 1];
    const height = next ? +(next.elevation - s.elevation).toFixed(3) : 0;
    return { name: s.name, elevation: +s.elevation.toFixed(3), height, include: !!next && height >= 2.2 };
  });
}

export function generateEnergyModel(ifc, levels, opts) {
  const zones = [];
  const log = [];
  for (const lv of levels) {
    if (!lv.include || lv.height <= 0) continue;
    const z0 = lv.elevation, z1 = lv.elevation + lv.height;
    const hLow = z0 + Math.min(1.5, lv.height * 0.45);
    const hHigh = z0 + Math.max(lv.height * 0.55, lv.height - 0.6);
    const fp = extractFootprint(ifc.elements, ifc.bbox, hLow, hHigh, opts.closeRadius);
    if (!fp.raw || fp.raw.length < 3) { log.push(`${lv.name}: no enclosure found, skipped`); continue; }
    const poly = cleanPolygon(fp.raw, { tolerance: opts.tolerance, orthogonal: opts.orthogonal });
    if (poly.length < 3 || polyArea(poly) < 10) { log.push(`${lv.name}: footprint too small, skipped`); continue; }
    zones.push({ name: '', level: lv.name, z0, z1, poly, include: true, windows: [], lv });
  }
  // drop levels that enclose only a small core (e.g. seismic-isolation or mechanical levels)
  const maxA = Math.max(0, ...zones.map((z) => Math.abs(polyArea(z.poly))));
  for (let i = zones.length - 1; i >= 0; i--) {
    const z = zones[i], A = Math.abs(polyArea(z.poly));
    if (A < 0.1 * maxA && !z.lv.forced) {
      log.push(`${z.level}: enclosed area ${A.toFixed(0)} m² < 10% of largest floor — skipped (tick the level again to force it)`);
      z.lv.include = false;
      zones.splice(i, 1);
    }
  }
  zones.forEach((z, i) => { z.name = 'Z' + String(i + 1).padStart(2, '0') + '_' + safeName(z.level); delete z.lv; });
  // unify near-identical stacked footprints so floors/ceilings pair as interzone surfaces
  if (opts.unify) {
    for (let i = 1; i < zones.length; i++) {
      const a = zones[i - 1].poly, b = zones[i].poly;
      if (a.length === b.length) {
        // try all rotations
        for (let s = 0; s < a.length; s++) {
          let ok = true;
          for (let k = 0; k < a.length && ok; k++) {
            const pa = a[k], pb = b[(k + s) % b.length];
            if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) > opts.unifyTol) ok = false;
          }
          if (ok) { zones[i].poly = a.map((p) => [...p]); break; }
        }
      }
    }
  }
  for (const z of zones) { assignWindows(ifc, z); assignColumns(ifc, z); }
  let nPart = 0;
  for (const z of zones) { assignPartitions(ifc, z); nPart += z.partitions.length; }
  const shading = opts.shading ? buildShading(ifc) : [];
  log.push(`${zones.length} zones generated, ${shading.length} shading surfaces`);
  log.push(`${nPart} interior partition walls detected`);
  return { zones, shading, log };
}

// ---------------------------------------------------------------- interior partitions
// Partition classes -> EnergyPlus internal-mass material (half thickness, both faces exposed)
export const PARTITION_CLASSES = {
  concrete: { label: 'RC / concrete', k: 1.95, rho: 2240, cp: 900, color: 0x8c8c99 },
  brick: { label: 'Brick', k: 0.72, rho: 1920, cp: 840, color: 0xb07a5a },
  light: { label: 'Light partition (gypsum)', k: 0.16, rho: 800, cp: 1090, color: 0xc9bfe8 },
};
const kwClass = (s) => {
  const n = (s || '').toLowerCase();
  if (/石膏|立柱|輕隔間|輕質|gypsum|drywall|plasterboard|stud/.test(n)) return 'light';
  if (/磚|brick|block|砌/.test(n)) return 'brick';
  if (/混凝土|鋼筋|\brc\b|concrete/.test(n)) return 'concrete';
  return null;
};
// 1) thickest IFC material layer, 2) any material / type-name keyword, 3) wall thickness
export function classifyPartition(el, t) {
  const mats = el.materials || [];
  const thick = mats.filter((m) => m.t > 0).sort((a, b) => b.t - a.t)[0];
  return (thick && kwClass(thick.name)) || kwClass(mats.map((m) => m.name).join(' ') + ' ' + el.name + ' ' + el.objectType)
    || (t >= 0.15 ? 'concrete' : t >= 0.09 ? 'brick' : 'light');
}

// Wall geometry in plan (E+ XY): principal axis, length, thickness, one-side face area. Cached per element.
function wallGeometry(el) {
  if (el._wallGeom !== undefined) return el._wallGeom;
  const p = el.positions, ix = el.indices, n = p.length / 3;
  let mx = 0, my = 0;
  for (let i = 0; i < p.length; i += 3) { mx += p[i]; my += -p[i + 2]; }
  mx /= n; my /= n;
  let cxx = 0, cyy = 0, cxy = 0;
  for (let i = 0; i < p.length; i += 3) { const dx = p[i] - mx, dy = -p[i + 2] - my; cxx += dx * dx; cyy += dy * dy; cxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const u = [Math.cos(th), Math.sin(th)], nn = [-Math.sin(th), Math.cos(th)];
  let t0 = Infinity, t1 = -Infinity, s0 = Infinity, s1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const dx = p[i] - mx, dy = -p[i + 2] - my;
    const t = dx * u[0] + dy * u[1], s = dx * nn[0] + dy * nn[1];
    if (t < t0) t0 = t; if (t > t1) t1 = t; if (s < s0) s0 = s; if (s > s1) s1 = s;
  }
  const L = t1 - t0, T = s1 - s0;
  if (!(L > 0.3) || T > 0.6 || T > L) { el._wallGeom = null; return null; }
  // area of faces whose normal is (anti)parallel to the wall normal: both large faces, openings excluded
  const n3 = [nn[0], 0, -nn[1]];
  let face = 0;
  for (let k = 0; k < ix.length; k += 3) {
    const a = ix[k] * 3, b = ix[k + 1] * 3, c = ix[k + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const len = Math.hypot(cx, cy, cz);
    if (!len) continue;
    if (Math.abs((cx * n3[0] + cy * n3[1] + cz * n3[2]) / len) > 0.8) face += len / 2;
  }
  const sm = (s0 + s1) / 2;
  const cx0 = mx + nn[0] * sm, cy0 = my + nn[1] * sm;
  el._wallGeom = {
    p0: [cx0 + u[0] * t0, cy0 + u[1] * t0], p1: [cx0 + u[0] * t1, cy0 + u[1] * t1],
    L, T, oneSide: face / 2, y0: el.bbox.min.y, y1: el.bbox.max.y,
  };
  return el._wallGeom;
}

export function pointInPoly([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function distToBoundary([x, y], poly) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / L2));
    d = Math.min(d, Math.hypot(x - (ax + t * vx), y - (ay + t * vy)));
  }
  return d;
}

// IFC walls standing inside the zone footprint (not on its perimeter) -> zone.partitions
export function assignPartitions(ifc, zone) {
  const H = zone.z1 - zone.z0;
  const out = [];
  for (const el of ifc.elements) {
    if (el.hidden || (el.type !== 'IfcWall' && el.type !== 'IfcWallStandardCase')) continue;
    if (el.bbox.max.y <= zone.z0 || el.bbox.min.y >= zone.z1) continue;
    const g = wallGeometry(el);
    if (!g) continue;
    const zb = Math.max(g.y0, zone.z0), zt = Math.min(g.y1, zone.z1);
    const overlap = zt - zb;
    if (overlap < Math.min(1.0, 0.4 * H)) continue;
    const mid = [(g.p0[0] + g.p1[0]) / 2, (g.p0[1] + g.p1[1]) / 2];
    if (!pointInPoly(mid, zone.poly) || distToBoundary(mid, zone.poly) < Math.max(0.4, g.T)) continue;
    // both ends must be inside (or just touching) the footprint
    const endOk = (q) => pointInPoly(q, zone.poly) || distToBoundary(q, zone.poly) < 0.5;
    if (!endOk(g.p0) || !endOk(g.p1)) continue;
    const frac = overlap / Math.max(1e-6, g.y1 - g.y0);
    let area = g.oneSide * frac;
    const gross = g.L * overlap;
    if (!(area > 0.05 * gross)) area = gross; // degenerate mesh: fall back to gross area
    area = Math.min(area, gross * 1.05);
    out.push({
      id: el.id, name: el.name, cls: classifyPartition(el, g.T),
      materials: [...new Set((el.materials || []).map((m) => m.name).filter(Boolean))].join(' / '),
      p0: g.p0.map((c) => +c.toFixed(3)), p1: g.p1.map((c) => +c.toFixed(3)), t: +g.T.toFixed(3),
      z0: +zb.toFixed(3), z1: +zt.toFixed(3), length: +g.L.toFixed(2), area: +area.toFixed(2),
    });
  }
  zone.partitions = out;
  return out;
}

export function partitionSummary(zone) {
  const by = {};
  for (const p of zone.partitions || []) {
    const b = (by[p.cls] ||= { n: 0, area: 0, length: 0, tA: 0 });
    b.n++; b.area += p.area; b.length += p.length; b.tA += p.t * p.area;
  }
  return by;
}

export function edgeFrame(poly, k) {
  const [x1, y1] = poly[k], [x2, y2] = poly[(k + 1) % poly.length];
  const L = Math.hypot(x2 - x1, y2 - y1) || 1e-9;
  const ux = (x2 - x1) / L, uy = (y2 - y1) / L;
  return { p0: [x1, y1], p1: [x2, y2], L, u: [ux, uy], n: [uy, -ux] }; // n = outward for CCW polygon
}

// Project IFC glazing onto the zone facades
export function assignWindows(ifc, zone, maxDist = 1.6) {
  const poly = zone.poly;
  const frames = poly.map((_, k) => edgeFrame(poly, k));
  const perEdge = poly.map(() => []);
  for (const el of ifc.elements) {
    if (el.role !== 'glazing' || el.hidden) continue;
    const zmin = Math.max(el.bbox.min.y, zone.z0), zmax = Math.min(el.bbox.max.y, zone.z1);
    if (zmax - zmin < 0.3) continue;
    const cx = (el.bbox.min.x + el.bbox.max.x) / 2, cy = -(el.bbox.min.z + el.bbox.max.z) / 2;
    let best = -1, bestD = maxDist;
    frames.forEach((f, k) => {
      const dx = cx - f.p0[0], dy = cy - f.p0[1];
      const t = dx * f.u[0] + dy * f.u[1], d = dx * f.n[0] + dy * f.n[1];
      if (t > -0.3 && t < f.L + 0.3 && Math.abs(d) < bestD) { bestD = Math.abs(d); best = k; }
    });
    if (best < 0) continue;
    const f = frames[best];
    let t0 = Infinity, t1 = -Infinity;
    const p = el.positions;
    for (let i = 0; i < p.length; i += 3) {
      const t = (p[i] - f.p0[0]) * f.u[0] + (-p[i + 2] - f.p0[1]) * f.u[1];
      if (t < t0) t0 = t; if (t > t1) t1 = t;
    }
    perEdge[best].push({ t0, t1, z0: zmin, z1: zmax });
  }
  zone.windows = perEdge.map((rects, k) => sanitizeRects(mergeRects(rects), frames[k].L, zone.z0, zone.z1));
}

function mergeRects(rects) {
  const r = rects.map((x) => ({ ...x }));
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
      const a = r[i], b = r[j], g = 0.06;
      if (a.t0 <= b.t1 + g && b.t0 <= a.t1 + g && a.z0 <= b.z1 + g && b.z0 <= a.z1 + g) {
        r[i] = { t0: Math.min(a.t0, b.t0), t1: Math.max(a.t1, b.t1), z0: Math.min(a.z0, b.z0), z1: Math.max(a.z1, b.z1) };
        r.splice(j, 1); changed = true; break outer;
      }
    }
  }
  return r;
}
export function sanitizeRects(rects, L, z0, z1) {
  const m = 0.05;
  return mergeRects(rects.map((w) => ({
    t0: Math.max(m, w.t0), t1: Math.min(L - m, w.t1), z0: Math.max(z0 + m, w.z0), z1: Math.min(z1 - m, w.z1),
  }))).filter((w) => w.t1 - w.t0 > 0.1 && w.z1 - w.z0 > 0.1)
    .map((w) => ({ t0: +w.t0.toFixed(3), t1: +w.t1.toFixed(3), z0: +w.z0.toFixed(3), z1: +w.z1.toFixed(3) }));
}

function buildShading(ifc) {
  const out = [];
  for (const el of ifc.elements) {
    if (el.role !== 'shading' || el.hidden) continue;
    const b = el.bbox;
    const X0 = b.min.x, X1 = b.max.x, Y0 = -b.max.z, Y1 = -b.min.z, Z0 = b.min.y, Z1 = b.max.y;
    const dx = X1 - X0, dy = Y1 - Y0, dz = Z1 - Z0;
    let verts;
    if (dz <= dx && dz <= dy) { const z = (Z0 + Z1) / 2; verts = [[X0, Y0, z], [X1, Y0, z], [X1, Y1, z], [X0, Y1, z]]; }
    else if (dx <= dy) { const x = (X0 + X1) / 2; verts = [[x, Y0, Z1], [x, Y0, Z0], [x, Y1, Z0], [x, Y1, Z1]]; }
    else { const y = (Y0 + Y1) / 2; verts = [[X0, y, Z1], [X0, y, Z0], [X1, y, Z0], [X1, y, Z1]]; }
    if (Math.max(dx, dy, dz) < 0.1) continue;
    out.push({ name: 'Shade_' + el.id, verts: verts.map((v) => v.map((c) => +c.toFixed(3))) });
  }
  return out;
}

// ---------------------------------------------------------------- windows for export/display
export function zoneWindows(zone, settings) {
  const H = zone.z1 - zone.z0;
  return zone.poly.map((_, k) => {
    const f = edgeFrame(zone.poly, k);
    if (settings.glazingMode === 'wwr') {
      const wwr = Math.min(0.95, Math.max(0, settings.wwr[orientationOf(f.n, settings.northAxis)] / 100));
      if (wwr <= 0 || f.L < 0.5) return [];
      const w = f.L - 0.1;
      const h = Math.min(H - 0.1, (wwr * f.L * H) / w);
      const zc = zone.z0 + H / 2;
      return [{ t0: 0.05, t1: f.L - 0.05, z0: zc - h / 2, z1: zc + h / 2 }];
    }
    return sanitizeRects(zone.windows[k] || [], f.L, zone.z0, zone.z1);
  });
}

// outward normal (E+ XY) -> N/E/S/W considering building north axis (deg, clockwise)
export function orientationOf(n, northAxis = 0) {
  let az = (Math.atan2(n[0], n[1]) * 180) / Math.PI + northAxis; // azimuth from north, clockwise
  az = ((az % 360) + 360) % 360;
  return az >= 315 || az < 45 ? 'N' : az < 135 ? 'E' : az < 225 ? 'S' : 'W';
}

// ---------------------------------------------------------------- boundary conditions
// For each zone: floor & ceiling boundary types; computed from the stacking of included zones.
export function computeBoundaries(zones, settings) {
  const inc = zones.filter((z) => z.include);
  const groundZ = settings.groundZ ?? Math.min(...inc.map((z) => z.z0));
  const samePoly = (a, b) => a.length === b.length && a.every((p, i) => Math.abs(p[0] - b[i][0]) < 1e-3 && Math.abs(p[1] - b[i][1]) < 1e-3);
  for (const z of zones) {
    z.bc = { floor: 'Ground', ceiling: 'Outdoors' };
    if (!z.include) continue;
    const below = inc.filter((o) => o !== z && Math.abs(o.z1 - z.z0) < 0.05);
    const above = inc.filter((o) => o !== z && Math.abs(o.z0 - z.z1) < 0.05);
    const A = Math.abs(polyArea(z.poly));
    if (below.length) {
      const b = below[0];
      if (samePoly(b.poly, z.poly)) z.bc.floor = { surface: b.name + '_Ceiling' };
      else z.bc.floor = Math.abs(polyArea(b.poly)) * 2 < A ? 'OutdoorsFloor' : 'Adiabatic';
    } else z.bc.floor = z.z0 <= groundZ + 1.0 ? 'Ground' : 'OutdoorsFloor';
    if (above.length) {
      const a = above[0];
      if (samePoly(a.poly, z.poly)) z.bc.ceiling = { surface: a.name + '_Floor' };
      else z.bc.ceiling = Math.abs(polyArea(a.poly)) * 2 < A ? 'Outdoors' : 'Adiabatic';
    } else z.bc.ceiling = 'Outdoors';
  }
}

// ---------------------------------------------------------------- editing (push/pull)
// Offset edge k of the zone polygon by d metres along its outward normal,
// sliding the two end vertices along the adjacent edges.
export function offsetEdge(poly, k, d) {
  const n = poly.length;
  const f = edgeFrame(poly, k);
  const ox = f.n[0] * d, oy = f.n[1] * d;
  const a0 = [f.p0[0] + ox, f.p0[1] + oy], a1 = [f.p1[0] + ox, f.p1[1] + oy];
  const inter = (p, dir, q, dir2) => {
    const den = dir[0] * dir2[1] - dir[1] * dir2[0];
    if (Math.abs(den) < 1e-6) return null;
    const t = ((q[0] - p[0]) * dir2[1] - (q[1] - p[1]) * dir2[0]) / den;
    return [p[0] + t * dir[0], p[1] + t * dir[1]];
  };
  const prev = edgeFrame(poly, (k - 1 + n) % n), next = edgeFrame(poly, (k + 1) % n);
  const v0 = inter(prev.p0, prev.u, a0, f.u) || a0;
  const v1 = inter(next.p1, next.u, a1, f.u) || a1;
  const out = poly.map((p) => [...p]);
  out[k] = v0.map((c) => Math.round(c * 1000) / 1000);
  out[(k + 1) % n] = v1.map((c) => Math.round(c * 1000) / 1000);
  return out;
}

export function zoneStats(zone, settings) {
  const A = Math.abs(polyArea(zone.poly));
  const H = zone.z1 - zone.z0;
  let wallA = 0, winA = 0;
  const wins = zoneWindows(zone, settings);
  zone.poly.forEach((_, k) => {
    const f = edgeFrame(zone.poly, k);
    wallA += f.L * H;
    for (const w of wins[k]) winA += (w.t1 - w.t0) * (w.z1 - w.z0);
  });
  const partitionArea = (zone.partitions || []).reduce((a, p) => a + p.area, 0);
  let colWallArea = 0;
  if (settings.columns !== false) for (const e of wallPieces(zone, settings)) { if (e.wallCol) colWallArea += e.frame.L * H; else for (const p of e.pieces) if (p.kind === 'col') colWallArea += (p.t1 - p.t0) * H; }
  return { area: A, height: H, volume: A * H, wallArea: wallA, windowArea: winA, wwr: wallA ? winA / wallA : 0, partitionArea, columns: columnSummary(zone), colWallArea };
}

// ---------------------------------------------------------------- concrete columns
// Every IfcColumn is modelled as reinforced concrete (the IFC export carries no usable column material).
// Seismic isolation bearings (隔震墊) are IfcColumn objects too but are not columns: excluded.
//   interior  -> InternalMass (all faces exposed, half the smaller plan dimension as penetration depth)
//   perimeter -> the facade strip it occupies becomes an RC wall of the column depth (thermal bridge)
//   outside   -> outdoor obstruction (shading), outside the conditioned volume
export const isIsolator = (el) => /隔震|isolat|bearing/i.test(`${el.name} ${el.objectType}`);
export function assignColumns(ifc, zone) {
  const out = [];
  for (const el of ifc?.elements || []) {
    if (el.type !== 'IfcColumn' || el.hidden || isIsolator(el)) continue;
    const b = el.bbox, z0 = Math.max(b.min.y, zone.z0), z1 = Math.min(b.max.y, zone.z1);
    if (z1 - z0 < 0.5) continue;
    const x0 = b.min.x, x1 = b.max.x, y0 = -b.max.z, y1 = -b.min.z, w = x1 - x0, d = y1 - y0;
    if (w < 0.1 || d < 0.1 || w > 3 || d > 3) continue;
    const round = /圓|round|circ/i.test(`${el.name} ${el.objectType}`);
    const c = [(x0 + x1) / 2, (y0 + y1) / 2];
    // gap between the column and each facade edge (column extent measured along the edge normal)
    let gap = Infinity;
    zone.poly.forEach((_, k) => {
      const f = edgeFrame(zone.poly, k), hn = (Math.abs(f.n[0]) * w + Math.abs(f.n[1]) * d) / 2;
      const t = (c[0] - f.p0[0]) * f.u[0] + (c[1] - f.p0[1]) * f.u[1];
      if (t < -0.3 || t > f.L + 0.3) return;
      gap = Math.min(gap, Math.abs((c[0] - f.p0[0]) * f.n[0] + (c[1] - f.p0[1]) * f.n[1]) - hn);
    });
    const inside = pointInPoly(c, zone.poly);
    const kind = gap <= 0.3 ? 'perimeter' : inside ? 'interior' : 'outside';
    const perim = round ? Math.PI * (w + d) / 2 : 2 * (w + d);
    out.push({ id: el.id, name: el.name, kind, round, x0: +x0.toFixed(3), x1: +x1.toFixed(3), y0: +y0.toFixed(3), y1: +y1.toFixed(3),
      z0: +z0.toFixed(3), z1: +z1.toFixed(3), w: +w.toFixed(3), d: +d.toFixed(3), area: +(perim * (z1 - z0)).toFixed(2),
      half: +(Math.max(0.05, Math.min(w, d) / 2)).toFixed(3) });
  }
  zone.columns = out;
  return out;
}
export function columnSummary(zone) {
  const cs = zone.columns || [];
  const by = (k) => cs.filter((c) => c.kind === k);
  return { interior: by('interior').length, perimeter: by('perimeter').length, outside: by('outside').length,
    massArea: by('interior').reduce((a, c) => a + c.area, 0) };
}
// facade strips occupied by perimeter columns along a wall line p0 + u t (outward normal n, length L)
export function columnStrips(cols, p0, u, n, L) {
  const out = [];
  for (const c of cols || []) {
    if (c.kind !== 'perimeter') continue;
    const pts = [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1]];
    const ts = pts.map(([x, y]) => (x - p0[0]) * u[0] + (y - p0[1]) * u[1]);
    const ns = pts.map(([x, y]) => (x - p0[0]) * n[0] + (y - p0[1]) * n[1]);
    const nMin = Math.min(...ns), nMax = Math.max(...ns);
    if (nMax < -0.3 || nMin > 0.3) continue; // not on this facade line
    const t0 = Math.max(0, Math.min(...ts)), t1 = Math.min(L, Math.max(...ts));
    if (t1 - t0 < 0.1) continue;
    out.push({ t0, t1, depth: Math.min(1.5, Math.max(0.15, nMax - nMin)), id: c.id });
  }
  return out;
}
// split a wall of length L into plain pieces and column pieces; windows stay on the plain pieces
export function splitWall(L, wins, strips) {
  let st = strips.slice().sort((a, b) => a.t0 - b.t0);
  const merged = [];
  for (const s of st) { const m = merged[merged.length - 1]; if (m && s.t0 <= m.t1 + 0.05) { m.t1 = Math.max(m.t1, s.t1); m.depth = Math.max(m.depth, s.depth); } else merged.push({ ...s }); }
  // a window always wins over a column strip (glazing in front of / between columns)
  st = [];
  for (const s of merged) {
    let parts = [[s.t0, s.t1]];
    for (const w of wins) parts = parts.flatMap(([a, b]) => (w.t1 <= a || w.t0 >= b ? [[a, b]] : [[a, Math.max(a, w.t0 - 0.02)], [Math.min(b, w.t1 + 0.02), b]]));
    for (const [a, b] of parts) if (b - a >= 0.15) st.push({ t0: a, t1: b, depth: s.depth });
  }
  const pieces = [];
  let t = 0;
  for (const s of st) {
    if (s.t0 - t > 0.02) pieces.push({ t0: t, t1: s.t0, kind: 'wall' });
    else s.t0 = t; // no sliver gaps: the pieces must tile the whole wall
    pieces.push({ t0: s.t0, t1: s.t1, kind: 'col', depth: s.depth });
    t = s.t1;
  }
  if (L - t > 0.02 || !pieces.length) pieces.push({ t0: t, t1: L, kind: 'wall' });
  else pieces[pieces.length - 1].t1 = L;
  for (const p of pieces) p.wins = p.kind === 'wall' ? wins.filter((w) => w.t0 >= p.t0 - 1e-6 && w.t1 <= p.t1 + 1e-6) : [];
  // windows that straddle a piece boundary (should not happen) go to the piece holding their middle
  for (const w of wins) if (!pieces.some((p) => p.wins.includes(w))) { const mid = (w.t0 + w.t1) / 2; const p = pieces.find((q) => q.kind === 'wall' && mid >= q.t0 && mid <= q.t1); if (p) p.wins.push(w); }
  return pieces;
}
// exterior wall pieces of every facade edge of a storey zone, with their EnergyPlus surface names
export function wallPieces(zone, settings) {
  const wins = zoneWindows(zone, settings);
  return zone.poly.map((_, k) => {
    const f = edgeFrame(zone.poly, k);
    const pieces = settings.columns === false ? [{ t0: 0, t1: f.L, kind: 'wall', wins: wins[k] }] : splitWall(f.L, wins[k], columnStrips(zone.columns, f.p0, f.u, f.n, f.L));
    // plain pieces are parts of the one wall surface of edge k; column pieces are RC subsurfaces of that wall
    let nc = 0;
    for (const p of pieces) p.name = p.kind === 'col' ? `${zone.name}_Col_${k + 1}_${++nc}` : `${zone.name}_Wall_${k + 1}`;
    const settled = settleOpenings(pieces, f.L, zone.z1 - zone.z0);
    return { k, frame: f, pieces: settled, wallCol: settled.wallCol || 0 };
  });
}
// EnergyPlus needs some opaque base wall left around its subsurfaces. A column filling (almost) the whole wall
// makes the wall itself RC (wallCol = depth); if columns + windows would leave < 3% of the wall, columns are dropped.
export function settleOpenings(pieces, L, H) {
  const colLen = pieces.filter((p) => p.kind === 'col').reduce((a, p) => a + p.t1 - p.t0, 0);
  const winA = pieces.reduce((a, p) => a + p.wins.reduce((b, w) => b + (w.t1 - w.t0) * (w.z1 - w.z0), 0), 0);
  if (!colLen) return pieces;
  const wins = pieces.flatMap((p) => p.wins);
  if (colLen >= 0.97 * L && !wins.length) {
    const out = [{ t0: 0, t1: L, kind: 'wall', wins: [], name: pieces[0].name.replace(/_Col_(\d+)_\d+$/, '_Wall_$1') }];
    out.wallCol = Math.max(...pieces.filter((p) => p.kind === 'col').map((p) => p.depth));
    return out;
  }
  if (colLen * H + winA > 0.97 * L * H) return [{ t0: 0, t1: L, kind: 'wall', wins, name: pieces.find((p) => p.kind === 'wall')?.name || pieces[0].name.replace(/_Col_(\d+)_\d+$/, '_Wall_$1') }];
  return pieces;
}
