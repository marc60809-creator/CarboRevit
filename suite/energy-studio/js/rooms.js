// Room-level thermal zones.
//  1. detectRooms: every storey footprint is split into enclosed spaces bounded by the IFC interior partitions.
//     All storeys share one rectilinear grid (aligned with the building), so rooms on adjacent storeys can be
//     intersected exactly: every floor / ceiling piece is paired with the room on the other side of the slab.
//  2. checkRooms: slab detection (IfcSlab coverage, thickness, materials) and model validation.
//  3. buildRoomIdf: EnergyPlus model with one zone per room, interzone walls + slabs, daylighting controls.
//  4. parseEso / analyseRooms: results per room, per storey and per slab, from the EnergyPlus ESO output.
import { pointInPoly, edgeFrame, zoneWindows, sanitizeRects, orientationOf, polyArea, columnStrips, splitWall, settleOpenings } from './energy.js';
import { obj, surface, idfPreamble, constructions, partitionConstructions, columnConstructions } from './idf.js';
import { layeredIdf, surfaceCons, consName, glzConsName, PART_CAT, consProps } from './materials.js';
import { contextShadingSurfaces } from './sitetools.js';

export const ROOM_DEFAULTS = { cell: 0.6, minRoom: 8, gap: 0.3, reach: 1.5, split: true, splitArea: 150, depth: 5, voidAir: true, daylight: true, dimming: true, lux: 500 };

// ------------------------------------------------------------------ geometry helpers
function dominantAngle(zones) {
  const edges = [];
  for (const z of zones) z.poly.forEach((_, k) => {
    const f = edgeFrame(z.poly, k);
    const a = ((((Math.atan2(f.u[1], f.u[0]) * 180) / Math.PI) % 90) + 90) % 90;
    edges.push([a, f.L]);
  });
  const bins = new Float64Array(90);
  for (const [a, L] of edges) bins[Math.round(a) % 90] += L;
  let best = 0;
  for (let i = 1; i < 90; i++) if (bins[i] > bins[best]) best = i;
  let sw = 0, sa = 0;
  for (const [a, L] of edges) { const d = ((((a - best + 45) % 90) + 90) % 90) - 45; if (Math.abs(d) < 1.5) { sa += d * L; sw += L; } }
  return ((best + (sw ? sa / sw : 0)) * Math.PI) / 180;
}
function makeFrame(th) {
  const c = Math.cos(th), s = Math.sin(th);
  return { th, toL: ([x, y]) => [x * c + y * s, -x * s + y * c], toW: ([a, b]) => [a * c - b * s, a * s + b * c] };
}
function gridLines(vals, cell) {
  // lines closer than `tol` (footprints of different storeys a few cm apart) collapse to their mean: no sliver cells
  const v = vals.slice().sort((a, b) => a - b), tol = 0.2;
  const L = [];
  let grp = [];
  for (const x of v) {
    if (grp.length && x - grp[0] > tol) { L.push(grp.reduce((a, b) => a + b, 0) / grp.length); grp = []; }
    grp.push(x);
  }
  if (grp.length) L.push(grp.reduce((a, b) => a + b, 0) / grp.length);
  const out = [];
  for (let i = 0; i < L.length; i++) {
    out.push(L[i]);
    if (i + 1 < L.length) { const g = L[i + 1] - L[i]; const k = Math.ceil(g / cell - 1e-9); for (let j = 1; j < k; j++) out.push(L[i] + (g * j) / k); }
  }
  return out;
}
const lowerIdx = (arr, v) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; } return lo; };
function orient(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
function segX(p1, p2, q1, q2) {
  const d1 = orient(q1, q2, p1), d2 = orient(q1, q2, p2), d3 = orient(p1, p2, q1), d4 = orient(p1, p2, q2);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}
function segDist([px, py], [ax, ay], [bx, by]) {
  const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L2));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}
// greedy decomposition of a keyed cell grid into rectangles of equal key (key < 0 = empty)
function rects(G, keyAt) {
  const { nx, ny } = G, used = new Uint8Array(nx * ny), out = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i, k = keyAt(c);
    if (used[c] || k == null) continue;
    let i1 = i;
    while (i1 + 1 < nx && !used[j * nx + i1 + 1] && keyAt(j * nx + i1 + 1) === k) i1++;
    let j1 = j;
    grow: while (j1 + 1 < ny) {
      for (let ii = i; ii <= i1; ii++) { const cc = (j1 + 1) * nx + ii; if (used[cc] || keyAt(cc) !== k) break grow; }
      j1++;
    }
    for (let jj = j; jj <= j1; jj++) for (let ii = i; ii <= i1; ii++) used[jj * nx + ii] = 1;
    out.push({ i0: i, i1, j0: j, j1, key: k });
  }
  return out;
}
// one polygon per connected region of equal key (simple outline, no holes / pinch points), else rectangles.
// Returns [{key, corners: [[x,y]...] world CCW, area}]
function regions(G, keyAt) {
  const { nx, ny, A, B } = G, seen = new Uint8Array(nx * ny), out = [];
  for (let s0 = 0; s0 < nx * ny; s0++) {
    const k = keyAt(s0);
    if (seen[s0] || k == null) continue;
    const cells = [s0]; seen[s0] = 1;
    for (let h = 0; h < cells.length; h++) {
      const c = cells[h], i = c % nx, j = (c / nx) | 0;
      for (const nc of [i + 1 < nx ? c + 1 : -1, i > 0 ? c - 1 : -1, j + 1 < ny ? c + nx : -1, j > 0 ? c - nx : -1])
        if (nc >= 0 && !seen[nc] && keyAt(nc) === k) { seen[nc] = 1; cells.push(nc); }
    }
    const inR = new Set(cells), at = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && inR.has(j * nx + i);
    const nextOf = new Map();
    let bad = false;
    const add = (a, b, c, d) => { const key = a * 100000 + b; if (nextOf.has(key)) bad = true; nextOf.set(key, [c, d]); };
    for (const c of cells) {
      const i = c % nx, j = (c / nx) | 0;
      if (!at(i, j - 1)) add(i, j, i + 1, j);
      if (!at(i + 1, j)) add(i + 1, j, i + 1, j + 1);
      if (!at(i, j + 1)) add(i + 1, j + 1, i, j + 1);
      if (!at(i - 1, j)) add(i, j + 1, i, j);
    }
    let loop = [];
    if (!bad) {
      const [startKey] = nextOf.keys();
      let ci = Math.floor(startKey / 100000), cj = startKey % 100000, guard = 0;
      do { loop.push([ci, cj]); const nx2 = nextOf.get(ci * 100000 + cj); [ci, cj] = nx2; } while ((ci !== loop[0][0] || cj !== loop[0][1]) && guard++ < 1e6);
      if (loop.length !== nextOf.size) bad = true; // more than one loop -> hole
    }
    const area = cells.reduce((a, c) => a + G.cellArea(c), 0);
    if (!bad) {
      const pts = loop.filter((p, t) => { const a = loop[(t - 1 + loop.length) % loop.length], b = loop[(t + 1) % loop.length]; return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0; });
      out.push({ key: k, corners: pts.map(([i, j]) => G.toW([A[i], B[j]])), area, cells });
    } else {
      for (const r of rects(G, (c) => (inR.has(c) ? k : null))) out.push({ key: k, corners: rectWorld(G, r), area: rectArea(G, r), cells: rectCells(G, r) });
    }
  }
  return out;
}
const rectCells = (G, r) => { const o = []; for (let j = r.j0; j <= r.j1; j++) for (let i = r.i0; i <= r.i1; i++) o.push(j * G.nx + i); return o; };
const rectArea = (G, r) => (G.A[r.i1 + 1] - G.A[r.i0]) * (G.B[r.j1 + 1] - G.B[r.j0]);
function rectWorld(G, r) {
  const a0 = G.A[r.i0], a1 = G.A[r.i1 + 1], b0 = G.B[r.j0], b1 = G.B[r.j1 + 1];
  return [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(G.toW); // counter-clockwise seen from above
}
const r3 = (v) => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------------ 1. room detection
export function detectRooms(model, settings, opts = {}, ifc = null) {
  const o = { ...ROOM_DEFAULTS, ...opts };
  const zones = model.zones.filter((z) => z.include).slice().sort((a, b) => a.z0 - b.z0);
  if (!zones.length) return null;
  const F = makeFrame(dominantAngle(zones));
  // grid lines: footprint vertices + axis-aligned partition centre lines, subdivided to <= cell size
  const av = [], bv = [];
  for (const z of zones) for (const p of z.poly) { const [a, b] = F.toL(p); av.push(a); bv.push(b); }
  const amin = Math.min(...av), amax = Math.max(...av), bmin = Math.min(...bv), bmax = Math.max(...bv);
  for (const z of zones) for (const p of z.partitions || []) {
    const a = F.toL(p.p0), b = F.toL(p.p1), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.3) continue;
    if (Math.abs(b[1] - a[1]) < 0.035 * L) { const y = (a[1] + b[1]) / 2; if (y > bmin && y < bmax) bv.push(y); }
    else if (Math.abs(b[0] - a[0]) < 0.035 * L) { const x = (a[0] + b[0]) / 2; if (x > amin && x < amax) av.push(x); }
  }
  const A = gridLines(av, o.cell), B = gridLines(bv, o.cell);
  const nx = A.length - 1, ny = B.length - 1;
  const ca = Array.from({ length: nx }, (_, i) => (A[i] + A[i + 1]) / 2), cb = Array.from({ length: ny }, (_, j) => (B[j] + B[j + 1]) / 2);
  const G = { ...F, A, B, ca, cb, nx, ny, cellArea: (c) => (A[(c % nx) + 1] - A[c % nx]) * (B[((c / nx) | 0) + 1] - B[(c / nx) | 0]) };

  const storeys = [], rooms = [], log = [];
  zones.forEach((z, si) => {
    const polyL = z.poly.map(F.toL);
    const inside = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      const y = cb[j], xs = [];
      for (let k = 0; k < polyL.length; k++) {
        const [a1, b1] = polyL[k], [a2, b2] = polyL[(k + 1) % polyL.length];
        if ((b1 > y) !== (b2 > y)) xs.push(a1 + ((y - b1) * (a2 - a1)) / (b2 - b1));
      }
      xs.sort((p, q) => p - q);
      for (let t = 0; t + 1 < xs.length; t += 2) for (let i = lowerIdx(ca, xs[t]); i < nx && ca[i] < xs[t + 1]; i++) inside[j * nx + i] = 1;
    }
    // partitions block the connection between neighbouring cells (doors are ignored: a room is the space between walls).
    // Partition ends usually stop at a column, the inner face of the facade or another wall: each end is extended
    // along the wall axis to the nearest such obstacle (up to o.reach m) so that rooms close.
    const hMid = (z.z0 + z.z1) / 2;
    const colRects = (ifc?.elements || []).filter((el) => el.type === 'IfcColumn' && !el.hidden && el.bbox.min.y < hMid && el.bbox.max.y > hMid
      && el.bbox.max.x - el.bbox.min.x < 2 && el.bbox.max.z - el.bbox.min.z < 2)
      .map((el) => { const b = el.bbox; return [[b.min.x, -b.max.z], [b.max.x, -b.max.z], [b.max.x, -b.min.z], [b.min.x, -b.min.z]].map(F.toL); })
      .filter((r) => pointInPoly(r.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]), polyL));
    const raw = (z.partitions || []).map((p) => ({ a: F.toL(p.p0), b: F.toL(p.p1), part: p }));
    const targets = [];
    polyL.forEach((p, k) => targets.push([p, polyL[(k + 1) % polyL.length], -1]));
    raw.forEach((r, k) => targets.push([r.a, r.b, k]));
    colRects.forEach((r) => r.forEach((p, k) => targets.push([p, r[(k + 1) % 4], -2])));
    const reachFrom = (e, d, self) => {
      let best = Infinity;
      for (const [p, q, id] of targets) {
        if (id === self) continue;
        const ex = q[0] - p[0], ey = q[1] - p[1], den = d[0] * ey - d[1] * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((p[0] - e[0]) * ey - (p[1] - e[1]) * ex) / den, u = ((p[0] - e[0]) * d[1] - (p[1] - e[1]) * d[0]) / den;
        if (t > -0.05 && t < best && u >= -0.02 && u <= 1.02) best = t;
      }
      return best;
    };
    const segs = raw.map((r, k) => {
      const { a, b } = r, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      const ta = reachFrom(a, [-ux, -uy], k), tb = reachFrom(b, [ux, uy], k);
      const ea = ta <= o.reach ? Math.max(0, ta) + 0.08 : o.gap, eb = tb <= o.reach ? Math.max(0, tb) + 0.08 : o.gap;
      return { p: [a[0] - ux * ea, a[1] - uy * ea], q: [b[0] + ux * eb, b[1] + uy * eb], a, b, ux, uy, part: r.part };
    });
    const blockers = [...segs.map((s) => [s.p, s.q]), ...colRects.flatMap((r) => r.map((p, k) => [p, r[(k + 1) % 4]]))];
    const bH = new Uint8Array(nx * ny), bV = new Uint8Array(nx * ny);
    for (const [P, Q] of blockers) {
      const i0 = Math.max(0, lowerIdx(ca, Math.min(P[0], Q[0])) - 1), i1 = Math.min(nx - 1, lowerIdx(ca, Math.max(P[0], Q[0])));
      const j0 = Math.max(0, lowerIdx(cb, Math.min(P[1], Q[1])) - 1), j1 = Math.min(ny - 1, lowerIdx(cb, Math.max(P[1], Q[1])));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if (i + 1 < nx && segX([ca[i], cb[j]], [ca[i + 1], cb[j]], P, Q)) bH[j * nx + i] = 1;
        if (j + 1 < ny && segX([ca[i], cb[j]], [ca[i], cb[j + 1]], P, Q)) bV[j * nx + i] = 1;
      }
    }
    // connected spaces
    const lab = new Int32Array(nx * ny).fill(-1);
    const area = [];
    const q = new Int32Array(nx * ny);
    let n = 0;
    for (let s0 = 0; s0 < nx * ny; s0++) {
      if (!inside[s0] || lab[s0] >= 0) continue;
      let qh = 0, qt = 0, A0 = 0; q[qt++] = s0; lab[s0] = n;
      while (qh < qt) {
        const c = q[qh++], i = c % nx, j = (c / nx) | 0;
        A0 += G.cellArea(c);
        const tryN = (nc, blocked) => { if (!blocked && inside[nc] && lab[nc] < 0) { lab[nc] = n; q[qt++] = nc; } };
        if (i + 1 < nx) tryN(c + 1, bH[c]);
        if (i > 0) tryN(c - 1, bH[c - 1]);
        if (j + 1 < ny) tryN(c + nx, bV[c]);
        if (j > 0) tryN(c - nx, bV[c - nx]);
      }
      area.push(A0); n++;
    }
    // shared boundary length between spaces (for merging small ones into a neighbour)
    const shared = new Map();
    const addS = (l1, l2, len) => { if (l1 === l2 || l1 < 0 || l2 < 0) return; const k = l1 < l2 ? l1 * 100000 + l2 : l2 * 100000 + l1; shared.set(k, (shared.get(k) || 0) + len); };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      if (i + 1 < nx) addS(lab[c], lab[c + 1], B[j + 1] - B[j]);
      if (j + 1 < ny) addS(lab[c], lab[c + nx], A[i + 1] - A[i]);
    }
    const parent = Array.from({ length: n }, (_, i) => i), rootA = area.slice();
    const find = (x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
    let merged = 0;
    for (let pass = 0; pass < 50; pass++) {
      let changed = false;
      const order = [...new Set(Array.from({ length: n }, (_, i) => find(i)))].sort((x, y) => rootA[x] - rootA[y]);
      for (const r of order) {
        if (find(r) !== r || rootA[r] >= o.minRoom) continue;
        const nb = new Map();
        for (const [k, len] of shared) {
          const a = find(Math.floor(k / 100000)), b = find(k % 100000);
          if (a === b) continue;
          if (a === r) nb.set(b, (nb.get(b) || 0) + len); else if (b === r) nb.set(a, (nb.get(a) || 0) + len);
        }
        if (!nb.size) continue;
        const [to] = [...nb].sort((x, y) => y[1] - x[1])[0];
        parent[r] = to; rootA[to] += rootA[r]; merged++; changed = true;
      }
      if (!changed) break;
    }
    const fin = new Int32Array(nx * ny).fill(-1);
    for (let c = 0; c < nx * ny; c++) if (lab[c] >= 0) fin[c] = find(lab[c]);
    // open-plan spaces: perimeter zones (depth o.depth from the facade, one per orientation) + core, as in
    // ASHRAE 90.1 App. G / the Taiwan code's 5 m perimeter zone. Parts of one space are separated by air walls.
    const kindOf = new Map(), origOf = new Map();
    let next = n, split = 0;
    if (o.split) {
      const frames = z.poly.map((_, k) => edgeFrame(z.poly, k));
      for (const l of [...new Set(fin)].filter((x) => x >= 0 && rootA[x] > o.splitArea)) {
        const cls = new Map();
        for (let c = 0; c < nx * ny; c++) {
          if (fin[c] !== l) continue;
          const q = [ca[c % nx], cb[(c / nx) | 0]];
          // within the perimeter depth of several facades (corners): the longest facade wins, which keeps the
          // perimeter/core boundaries straight (no stair-stepped diagonals)
          let bk = -1;
          polyL.forEach((p, k) => { if (segDist(q, p, polyL[(k + 1) % polyL.length]) < o.depth && (bk < 0 || frames[k].L > frames[bk].L)) bk = k; });
          cls.set(c, bk >= 0 ? 'P' + orientationOf(frames[bk].n, settings.northAxis) : 'C');
        }
        const comp = new Map(), parts = [];
        for (const [c0, k0] of cls) {
          if (comp.has(c0)) continue;
          const lb = next++, cells = [c0]; comp.set(c0, lb);
          for (let h = 0; h < cells.length; h++) {
            const c = cells[h], i = c % nx, j = (c / nx) | 0;
            for (const nc of [i + 1 < nx ? c + 1 : -1, i > 0 ? c - 1 : -1, j + 1 < ny ? c + nx : -1, j > 0 ? c - nx : -1]) {
              if (nc >= 0 && cls.get(nc) === k0 && !comp.has(nc)) { comp.set(nc, lb); cells.push(nc); }
            }
          }
          parts.push({ lb, k0, cells, area: cells.reduce((a, c) => a + G.cellArea(c), 0) });
        }
        // slivers (corners, notches) join the neighbouring part they touch most
        for (const p of parts.sort((a, b) => a.area - b.area)) {
          if (p.area >= Math.max(o.minRoom, 4) || parts.length < 2) continue;
          const cnt = new Map();
          for (const c of p.cells) { const i = c % nx, j = (c / nx) | 0; for (const nc of [i + 1 < nx ? c + 1 : -1, i > 0 ? c - 1 : -1, j + 1 < ny ? c + nx : -1, j > 0 ? c - nx : -1]) { const t = comp.get(nc); if (t != null && t !== p.lb) cnt.set(t, (cnt.get(t) || 0) + 1); } }
          if (!cnt.size) continue;
          const to = [...cnt].sort((a, b) => b[1] - a[1])[0][0], tp = parts.find((x) => x.lb === to);
          for (const c of p.cells) comp.set(c, to);
          tp.cells.push(...p.cells); tp.area += p.area; p.cells = []; p.area = 0;
        }
        const live = parts.filter((p) => p.cells.length);
        if (live.length < 2) continue;
        for (const p of live) { for (const c of p.cells) fin[c] = p.lb; kindOf.set(p.lb, p.k0); origOf.set(p.lb, l); }
        split++;
      }
    }
    // final room labels, ordered by position (north-west first)
    const roots = [...new Set(fin)].filter((x) => x >= 0);
    const cen = new Map(roots.map((r) => [r, [0, 0, 0]]));
    for (let c = 0; c < nx * ny; c++) if (fin[c] >= 0) { const w = G.cellArea(c), e = cen.get(fin[c]); e[0] += ca[c % nx] * w; e[1] += cb[(c / nx) | 0] * w; e[2] += w; }
    roots.sort((x, y) => {
      const p = cen.get(x), qq = cen.get(y);
      return (Math.round(qq[1] / qq[2] / 4) - Math.round(p[1] / p[2] / 4)) || (p[0] / p[2] - qq[0] / qq[2]); // 4 m bands north -> south, then west -> east
    });
    const idOf = new Map(roots.map((r, k) => [r, rooms.length + k]));
    const L = new Int32Array(nx * ny).fill(-1);
    for (let c = 0; c < nx * ny; c++) if (fin[c] >= 0) L[c] = idOf.get(fin[c]);
    const st = { si, zone: z, name: z.name, level: z.level, z0: z.z0, z1: z.z1, lab: L, rooms: [], segs, merged, polyArea: Math.abs(polyArea(z.poly)) };
    roots.forEach((r, k) => {
      const e = cen.get(r), id = rooms.length;
      const room = { id, name: `${z.name}_R${String(k + 1).padStart(2, '0')}`, storey: si, level: z.level, z0: z.z0, z1: z.z1, area: e[2], cL: [e[0] / e[2], e[1] / e[2]],
        kind: kindOf.get(r) || 'room', orig: origOf.has(r) ? `${si}:${origOf.get(r)}` : null };
      // daylight reference point: room cell nearest to the centroid
      let best = -1, bd = Infinity;
      for (let c = 0; c < nx * ny; c++) if (L[c] === id) { const d = Math.hypot(ca[c % nx] - room.cL[0], cb[(c / nx) | 0] - room.cL[1]); if (d < bd) { bd = d; best = c; } }
      room.ref = F.toW([ca[best % nx], cb[(best / nx) | 0]]).map(r3);
      room.centroid = F.toW(room.cL).map(r3);
      rooms.push(room); st.rooms.push(id);
    });
    storeys.push(st);
    log.push(`${z.level}: ${roots.length} zones (${segs.length} partitions, ${merged} small spaces merged, ${split} open-plan spaces split)`);
  });
  const RM = { G, storeys, rooms, opts: o, log, settingsHash: null };
  buildSurfaces(RM, model, settings);
  return RM;
}

// ------------------------------------------------------------------ surfaces of the room model
function buildSurfaces(RM, model, s) {
  const { G, storeys, rooms } = RM, { A, B, nx, ny } = G;
  const surf = []; // {name, room, kind: 'extWall'|'intWall'|'floor'|'ceiling'|'roof'|'ground'|'expFloor', verts, area, other, cls, k, wins, storey}
  const cnt = rooms.map(() => ({ W: 0, I: 0, F: 0, C: 0 }));
  const nm = (r, t) => `${rooms[r].name}_${t}${++cnt[r][t]}`;
  for (const r of rooms) Object.assign(r, { extWall: 0, winArea: 0, intWall: 0, floorArea: 0, ceilArea: 0, nExt: 0, orient: {} });
  const unmatched = storeys.map(() => 0), winFoot = storeys.map(() => 0), winPlaced = storeys.map(() => 0);
  // ---- walls
  for (const st of storeys) {
    const z = st.zone, L = st.lab, H = z.z1 - z.z0;
    const frames = z.poly.map((_, k) => edgeFrame(z.poly, k));
    const zw = zoneWindows(z, s);
    zw.forEach((list) => list.forEach((w) => { winFoot[st.si] += (w.t1 - w.t0) * (w.z1 - w.z0); }));
    const runs = new Map();
    const add = (key, t0, t1) => { if (!runs.has(key)) runs.set(key, []); runs.get(key).push([t0, t1]); };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = j * nx + i, r = L[c];
      if (r < 0) continue;
      const nb = (ii, jj) => (ii < 0 || jj < 0 || ii >= nx || jj >= ny ? -1 : L[jj * nx + ii]);
      for (const [d, ii, jj, line, t0, t1] of [
        ['E', i + 1, j, i + 1, B[j], B[j + 1]], ['W', i - 1, j, i, B[j], B[j + 1]],
        ['N', i, j + 1, j + 1, A[i], A[i + 1]], ['S', i, j - 1, j, A[i], A[i + 1]]]) {
        const o2 = nb(ii, jj);
        if (o2 === r || (o2 >= 0 && o2 < r)) continue;
        add(`${d}|${line}|${r}|${o2}`, t0, t1);
      }
    }
    for (const [key, list] of runs) {
      const [d, lineS, rS, oS] = key.split('|'), line = +lineS, r = +rS, other = +oS;
      list.sort((p, q) => p[0] - q[0]);
      const merged = [];
      for (const iv of list) { const m = merged[merged.length - 1]; if (m && iv[0] - m[1] < 1e-6) m[1] = Math.max(m[1], iv[1]); else merged.push([...iv]); }
      for (const [t0, t1] of merged) {
        let p, q, n;
        if (d === 'E') { p = [A[line], t0]; q = [A[line], t1]; n = [1, 0]; }
        else if (d === 'W') { p = [A[line], t1]; q = [A[line], t0]; n = [-1, 0]; }
        else if (d === 'N') { p = [t1, B[line]]; q = [t0, B[line]]; n = [0, 1]; }
        else { p = [t0, B[line]]; q = [t1, B[line]]; n = [0, -1]; }
        const P = G.toW(p), Q = G.toW(q), N = [G.toW(n)[0] - G.toW([0, 0])[0], G.toW(n)[1] - G.toW([0, 0])[1]];
        const len = t1 - t0, area = len * H;
        const verts = [[P[0], P[1], z.z1], [P[0], P[1], z.z0], [Q[0], Q[1], z.z0], [Q[0], Q[1], z.z1]].map((v) => v.map(r3));
        if (other < 0) {
          // exterior: find the footprint edge it lies on, clip that edge's windows to this piece
          let k = -1;
          frames.forEach((f, kk) => {
            if (f.n[0] * N[0] + f.n[1] * N[1] < 0.99) return;
            const dp = (P[0] - f.p0[0]) * f.n[0] + (P[1] - f.p0[1]) * f.n[1], dq = (Q[0] - f.p0[0]) * f.n[0] + (Q[1] - f.p0[1]) * f.n[1];
            if (Math.abs(dp) < 0.25 && Math.abs(dq) < 0.25) k = kk;
          });
          let wins = [];
          if (k >= 0) {
            const f = frames[k], ts = (P[0] - f.p0[0]) * f.u[0] + (P[1] - f.p0[1]) * f.u[1];
            const raw = zw[k].map((w) => ({ t0: Math.max(w.t0, ts) - ts, t1: Math.min(w.t1, ts + len) - ts, z0: w.z0, z1: w.z1 })).filter((w) => w.t1 - w.t0 > 0.05);
            wins = sanitizeRects(raw, len, z.z0, z.z1);
          } else unmatched[st.si] += len;
          const wa = wins.reduce((a, w) => a + (w.t1 - w.t0) * (w.z1 - w.z0), 0);
          winPlaced[st.si] += wa;
          const name = nm(r, 'W');
          surf.push({ name, room: r, kind: 'extWall', verts, area, k: k >= 0 ? k : 0, onFoot: k >= 0, wins, storey: st.si, u: [(Q[0] - P[0]) / len, (Q[1] - P[1]) / len], P, len, n: N });
          const R = rooms[r]; R.extWall += area; R.winArea += wa; R.nExt++;
          const ori = orientationOf(N, s.northAxis); R.orient[ori] = (R.orient[ori] || 0) + area;
        } else {
          // interzone wall: class of the partition it follows
          const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
          let cls = 'light', bd = 0.7, virt = true;
          const air = rooms[r].orig != null && rooms[r].orig === rooms[other].orig;
          if (air) { cls = 'air'; virt = false; bd = -1; }
          for (const sg of st.segs) {
            const dd = segDist(mid, sg.a, sg.b), par = Math.abs((q[0] - p[0]) * sg.uy - (q[1] - p[1]) * sg.ux) / len;
            if (dd < bd && par < 0.25) { bd = dd; cls = sg.part.cls; virt = false; }
          }
          const nA = nm(r, 'I'), nB = nm(other, 'I');
          surf.push({ name: nA, room: r, kind: 'intWall', verts, area, other: nB, otherRoom: other, cls, virt, storey: st.si });
          surf.push({ name: nB, room: other, kind: 'intWall', verts: verts.slice().reverse(), area, other: nA, otherRoom: r, cls, virt, storey: st.si, rev: true });
          rooms[r].intWall += area; rooms[other].intWall += area;
        }
      }
    }
    // partitions that do not separate two rooms stay inside one room -> internal mass
    for (const sg of st.segs) {
      const p = sg.part, mid = [(sg.a[0] + sg.b[0]) / 2, (sg.a[1] + sg.b[1]) / 2], off = p.t / 2 + 0.3;
      const at = ([a, b]) => { const i = lowerIdx(A, a) - 1, j = lowerIdx(B, b) - 1; return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : L[j * nx + i]; };
      const r1 = at([mid[0] - sg.uy * off, mid[1] + sg.ux * off]), r2 = at([mid[0] + sg.uy * off, mid[1] - sg.ux * off]);
      if (r1 >= 0 && r1 === r2) { const R = rooms[r1]; (R.mass ||= {}); R.mass[p.cls] = (R.mass[p.cls] || 0) + p.area; }
    }
  }
  // ---- floors, ceilings, roofs
  const groundZ = s.groundZ ?? Math.min(...storeys.map((t) => t.z0));
  const boundary = []; // per slab level: {lower, upper, z, interzone, roof, exposed, ground}
  for (let si = 0; si <= storeys.length; si++) {
    const lo = storeys[si - 1], up = storeys[si];
    const adj = lo && up && Math.abs(lo.z1 - up.z0) < 0.05;
    const bnd = { lower: lo?.si ?? null, upper: up?.si ?? null, adj, z: up ? up.z0 : lo.z1, interzone: 0, roof: 0, exposed: 0, ground: 0, pairs: [] };
    const pushFloor = (st, r, pc, kind, other = null, otherName = null) => {
      const verts = pc.corners.slice().reverse().map(([x, y]) => [r3(x), r3(y), st.z0]);
      const name = nm(r, 'F'), area = pc.area;
      surf.push({ name, room: r, kind, verts, area, other: otherName, otherRoom: other, storey: st.si, slab: si, cells: pc.cells });
      rooms[r].floorArea += area; rooms[r].floorKind = { ...(rooms[r].floorKind || {}), [kind]: ((rooms[r].floorKind || {})[kind] || 0) + area };
      return name;
    };
    const pushCeil = (st, r, pc, kind, other = null, otherName = null) => {
      const verts = pc.corners.map(([x, y]) => [r3(x), r3(y), st.z1]);
      const name = nm(r, 'C'), area = pc.area;
      surf.push({ name, room: r, kind, verts, area, other: otherName, otherRoom: other, storey: st.si, slab: si, cells: pc.cells });
      rooms[r].ceilArea += area;
      return name;
    };
    // roofs, exposed and ground floors stay rectangles (convex: they take part in the shadow calculation);
    // interzone slabs (no sun, no shadow casting) are one polygon per region
    const roofPieces = (st, keyAt, k) => rects(G, (c) => (keyAt(c) === k ? k : null)).map((rc) => ({ corners: rectWorld(G, rc), area: rectArea(G, rc), cells: rectCells(G, rc) }));
    if (adj) {
      const K = 1 << 20;
      const keyAt = (c) => (lo.lab[c] < 0 && up.lab[c] < 0 ? null : (lo.lab[c] + 1) * K + (up.lab[c] + 1));
      const roofKeys = new Set(), expKeys = new Set();
      for (const pc of regions(G, keyAt)) {
        const rl = Math.floor(pc.key / K) - 1, ru = (pc.key % K) - 1;
        if (rl >= 0 && ru >= 0) {
          const cName = `${rooms[rl].name}_C${cnt[rl].C + 1}`, fName = `${rooms[ru].name}_F${cnt[ru].F + 1}`;
          pushCeil(lo, rl, pc, 'ceiling', ru, fName); pushFloor(up, ru, pc, 'floor', rl, cName);
          bnd.interzone += pc.area;
        } else if (rl >= 0) roofKeys.add(pc.key);
        else expKeys.add(pc.key);
      }
      for (const k of roofKeys) for (const pc of roofPieces(lo, keyAt, k)) { pushCeil(lo, Math.floor(k / K) - 1, pc, 'roof'); bnd.roof += pc.area; }
      for (const k of expKeys) for (const pc of roofPieces(up, keyAt, k)) { pushFloor(up, (k % K) - 1, pc, 'expFloor'); bnd.exposed += pc.area; }
    } else {
      if (lo) {
        const keyAt = (c) => (lo.lab[c] < 0 ? null : lo.lab[c]);
        for (const k of new Set(lo.lab)) if (k >= 0) for (const pc of roofPieces(lo, keyAt, k)) { pushCeil(lo, k, pc, 'roof'); bnd.roof += pc.area; }
      }
      if (up) {
        const kind = up.z0 <= groundZ + 1.0 ? 'ground' : 'expFloor';
        const keyAt = (c) => (up.lab[c] < 0 ? null : up.lab[c]);
        for (const k of new Set(up.lab)) if (k >= 0) for (const pc of roofPieces(up, keyAt, k)) { pushFloor(up, k, pc, kind); bnd[kind === 'ground' ? 'ground' : 'exposed'] += pc.area; }
      }
    }
    boundary.push(bnd);
  }
  RM.surfaces = surf;
  RM.boundary = boundary;
  for (const st of storeys) { st.unmatched = unmatched[st.si]; st.winFoot = winFoot[st.si]; st.winPlaced = winPlaced[st.si]; }
  for (const r of rooms) { r.wwr = r.extWall ? r.winArea / r.extWall : 0; r.interior = r.nExt === 0; r.daylit = r.winArea > 0.5; }
}

// ------------------------------------------------------------------ 2. slab detection + validation
const slabTop = (el) => el.bbox.max.y;
function slabThickness(el) {
  const t = (el.materials || []).reduce((a, m) => a + (m.t > 0 ? m.t : 0), 0);
  return t > 0.02 ? { t, src: 'layers' } : { t: el.bbox.max.y - el.bbox.min.y, src: 'geometry' };
}
// cells covered (in plan) by the upward faces of a slab
function coverSlab(G, el, cover, id) {
  const p = el.positions, ix = el.indices, { ca, cb, nx, ny } = G;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nyv = uz * vx - ux * vz, len = Math.hypot(uy * vz - uz * vy, nyv, ux * vy - uy * vx);
    if (!len || nyv / len < 0.7) continue;
    const P = [a, b, c].map((k) => G.toL([p[k], -p[k + 2]]));
    const i0 = Math.max(0, lowerIdx(ca, Math.min(...P.map((q) => q[0])))), i1 = Math.min(nx - 1, lowerIdx(ca, Math.max(...P.map((q) => q[0]))));
    const j0 = Math.max(0, lowerIdx(cb, Math.min(...P.map((q) => q[1])))), j1 = Math.min(ny - 1, lowerIdx(cb, Math.max(...P.map((q) => q[1]))));
    const d = orient(P[0], P[1], P[2]);
    if (Math.abs(d) < 1e-9) continue;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const q = [ca[i], cb[j]];
      const w0 = orient(P[1], P[2], q) / d, w1 = orient(P[2], P[0], q) / d, w2 = 1 - w0 - w1;
      if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) cover[j * nx + i] = id;
    }
  }
}
export function checkRooms(RM, ifc, model, s, lib, levels = []) {
  const { G, storeys, rooms, surfaces } = RM, { nx, ny } = G;
  const issues = [];
  const add = (sev, zh, en) => issues.push({ sev, zh, en });
  const lay = s.envelopeMode !== 'simple' && lib;
  const slabs = (ifc?.elements || []).filter((el) => el.type === 'IfcSlab' && !el.hidden);
  const consInfo = (kind) => {
    if (lay) {
      const id = kind === 'ground' ? lib.assign.groundFloor : kind === 'roof' ? lib.assign.roof : kind === 'expFloor' ? lib.assign.exposedFloor : lib.assign.intFloor;
      const c = lib.constructions[id], pr = consProps(lib, id);
      return { name: c?.name || id, T: pr?.T ?? null, U: pr?.U ?? null, layers: (c?.layers || []).map((l) => `${lib.materials[l.m]?.name || l.m} ${Math.round(l.t * 1000)}`).join(' / ') };
    }
    const U = kind === 'ground' ? s.constructions.groundU : kind === 'roof' || kind === 'expFloor' ? s.constructions.roofU : 1 / (0.17 + 0.15 / 1.95 + 0.17);
    return { name: { ground: 'GroundFloor', roof: 'Roof', expFloor: 'ExtFloor', floor: 'IntFloor' }[kind], T: 0.15, U, layers: 'Concrete 150' + (kind === 'floor' ? '' : ' + insulation (R from U)') };
  };
  const slabRows = [], thick = new Map();
  const levelRow = (label, z, cellsOf, kind, si, bIdx) => {
    const cover = new Int32Array(nx * ny).fill(-1);
    const near = slabs.filter((el) => Math.abs(slabTop(el) - z) < 0.6 || (el.bbox.min.y < z && el.bbox.max.y > z - 0.05));
    near.forEach((el, k) => coverSlab(G, el, cover, k));
    let need = 0, covered = 0, outside = 0;
    for (let c = 0; c < nx * ny; c++) {
      const w = G.cellArea(c), inRoom = cellsOf(c);
      if (inRoom) { need += w; if (cover[c] >= 0) covered += w; } else if (cover[c] >= 0) outside += w;
    }
    const used = new Set(); for (let c = 0; c < nx * ny; c++) if (cover[c] >= 0 && cellsOf(c)) used.add(cover[c]);
    // slab coverage of every floor / ceiling piece at this level (used to model voids as open air boundaries)
    for (const x of surfaces) if (x.slab === bIdx && x.cells && Math.abs(x.verts[0][2] - z) < 0.05) { let a = 0, b = 0; for (const c of x.cells) { const w = G.cellArea(c); a += w; if (cover[c] >= 0) b += w; } x.slabCov = a ? b / a : 0; }
    const list = [...used].map((k) => near[k]);
    const th = list.map(slabThickness);
    const mats = [...new Set(list.flatMap((el) => (el.materials || []).map((m) => `${m.name}${m.t > 0 ? ' ' + Math.round(m.t * 1000) + 'mm' : ''}`)))];
    const cons = consInfo(kind);
    const tIfc = th.length ? th.reduce((a, x) => a + x.t, 0) / th.length : null;
    const row = { label, z, kind, si, need, covered, outside, cov: need ? covered / need : 0, n: list.length, slabs: list.map((el, i) => ({ id: el.id, name: el.name, t: th[i].t, src: th[i].src, top: slabTop(el) })),
      tIfc, tMin: th.length ? Math.min(...th.map((x) => x.t)) : null, tMax: th.length ? Math.max(...th.map((x) => x.t)) : null, mats, cons };
    slabRows.push(row);
    const tag = `${label} (z = ${z.toFixed(2)} m)`;
    if (!list.length) add('error', `${tag}：找不到 IfcSlab 樓板，模型仍以 ${cons.name} 計算。`, `${tag}: no IfcSlab detected; the model still uses ${cons.name}.`);
    else if (row.cov < 0.9) add('warn', `${tag}：樓板僅覆蓋 ${(row.cov * 100).toFixed(0)}% 熱區面積（缺 ${(need - covered).toFixed(0)} m²，可能為挑空、梯廳或漏建樓板）。`, `${tag}: slabs cover only ${(row.cov * 100).toFixed(0)}% of the zone area (${(need - covered).toFixed(0)} m² uncovered: void, stair hall or missing slab).`);
    if (tIfc && cons.T && Math.abs(tIfc - cons.T) > 0.05 && Math.abs(tIfc - cons.T) / cons.T > 0.25) {
      const k = `${Math.round(tIfc * 1000)}|${cons.name}|${Math.round(cons.T * 1000)}`;
      if (!thick.has(k)) thick.set(k, []);
      thick.get(k).push(label.split(' ')[0]);
    }
    return row;
  };
  RM.boundary.forEach((bnd, bIdx) => {
    const lo = bnd.lower != null ? storeys[bnd.lower] : null, up = bnd.upper != null ? storeys[bnd.upper] : null;
    if (up) levelRow(`${up.level} ${bnd.ground ? 'ground floor' : 'floor'}`, up.z0, (c) => up.lab[c] >= 0 || (bnd.adj && lo.lab[c] >= 0), bnd.ground ? 'ground' : bnd.adj ? 'floor' : 'expFloor', up.si, bIdx);
    else if (lo) levelRow(`${lo.level} roof`, lo.z1, (c) => lo.lab[c] >= 0, 'roof', lo.si, bIdx);
    if (lo && up && !bnd.adj) levelRow(`${lo.level} roof`, lo.z1, (c) => lo.lab[c] >= 0, 'roof', lo.si, bIdx);
    if (lo && up && !bnd.adj) add('warn', `${lo.level} 與 ${up.level} 之間有未建模樓層（${lo.z1.toFixed(2)}–${up.z0.toFixed(2)} m）：${lo.level} 頂板視為屋頂、${up.level} 底板視為外露樓板。`,
      `Unmodelled storey between ${lo.level} and ${up.level} (${lo.z1.toFixed(2)}–${up.z0.toFixed(2)} m): the ${lo.level} ceiling is treated as roof and the ${up.level} floor as exposed to outdoors.`);
    if (lo && up && bnd.adj && (bnd.roof > 1 || bnd.exposed > 1)) add('info', `${lo.level}/${up.level} 樓板：${bnd.interzone.toFixed(0)} m² 熱區間傳熱、${bnd.roof.toFixed(0)} m² 屋頂、${bnd.exposed.toFixed(0)} m² 外露樓板。`,
      `${lo.level}/${up.level} slab: ${bnd.interzone.toFixed(0)} m² interzone, ${bnd.roof.toFixed(0)} m² roof, ${bnd.exposed.toFixed(0)} m² exposed floor.`);
  });
  for (const [k, lv] of thick) {
    const [t, name, T] = k.split('|'), list = [...new Set(lv)].join(', ');
    add('warn', `樓板厚度不符（${list}）：IFC 樓板 ${t} mm，模型構造「${name}」結構層 ${T} mm，請於材料面板調整。`, `Slab thickness mismatch (${list}): IFC slabs are ${t} mm but the model construction "${name}" has ${T} mm of mass layers; adjust it in the Materials panel.`);
  }
  // storeys excluded from the model
  for (const lv of levels) if (!lv.include && lv.height > 0) add('info', `樓層 ${lv.name}（${lv.elevation} m）未納入模型，沒有熱區。`, `Level ${lv.name} (${lv.elevation} m) is not included: it has no thermal zones.`);
  // storey-level model: adiabatic floors / ceilings lose the slab heat transfer
  for (const z of model.zones.filter((zz) => zz.include)) {
    if (z.bc?.floor === 'Adiabatic') add('warn', `樓層模型：${z.name} 底板設為絕熱（上下層平面不一致），樓板傳熱被忽略；房間模型已逐片配對。`, `Storey model: the floor of ${z.name} is adiabatic (footprints differ), so slab heat transfer is ignored; the room model pairs it piece by piece.`);
    if (z.bc?.ceiling === 'Adiabatic') add('warn', `樓層模型：${z.name} 頂板設為絕熱，樓板傳熱被忽略；房間模型已逐片配對。`, `Storey model: the ceiling of ${z.name} is adiabatic, so slab heat transfer is ignored; the room model pairs it piece by piece.`);
  }
  // surfaces & zones
  const byName = new Map(surfaces.map((x) => [x.name, x]));
  let badPair = 0;
  for (const x of surfaces) if (x.other) { const o = byName.get(x.other); if (!o || o.other !== x.name || Math.abs(o.area - x.area) > 1e-3) badPair++; }
  if (badPair) add('error', `${badPair} 個熱區間表面沒有正確的對應面。`, `${badPair} interzone surfaces have no matching partner surface.`);
  else add('ok', `全部 ${surfaces.filter((x) => x.other).length} 個熱區間表面（牆與樓板）皆成對且面積相符。`, `All ${surfaces.filter((x) => x.other).length} interzone surfaces (walls and slabs) are paired with equal areas.`);
  for (const r of rooms) {
    if (Math.abs(r.floorArea - r.area) > 0.01 * r.area + 0.01) add('error', `${r.name}：地板面積 ${r.floorArea.toFixed(1)} m² 與房間面積 ${r.area.toFixed(1)} m² 不符。`, `${r.name}: floor surfaces ${r.floorArea.toFixed(1)} m² do not match the room area ${r.area.toFixed(1)} m².`);
    if (Math.abs(r.ceilArea - r.area) > 0.01 * r.area + 0.01) add('error', `${r.name}：天花／屋頂面積與房間面積不符。`, `${r.name}: ceiling/roof surfaces do not match the room area.`);
    if (!r.nExt && !r.intWall) add('error', `${r.name}：沒有牆面。`, `${r.name}: has no walls.`);
  }
  const nSplit = new Set(rooms.filter((r) => r.orig).map((r) => r.orig)).size;
  if (nSplit) add('info', `${nSplit} 個開放空間（> ${RM.opts.splitArea} m²）依 ${RM.opts.depth} m 周邊區劃分為各方位周邊區與核心區，區間以空氣牆相隔。`, `${nSplit} open-plan spaces (> ${RM.opts.splitArea} m²) were split into ${RM.opts.depth} m perimeter zones by orientation plus a core, separated by air walls.`);
  const openA = surfaces.filter((x) => x.kind === 'floor' && x.slabCov != null && x.slabCov < 0.5).reduce((a, x) => a + x.area, 0);
  if (openA > 1) add(RM.opts.voidAir !== false ? 'info' : 'warn', RM.opts.voidAir !== false ? `熱區間樓板中 ${openA.toFixed(0)} m² 在 IFC 中沒有樓板（挑空／夾層），以空氣邊界（開放）模擬。` : `熱區間樓板中 ${openA.toFixed(0)} m² 在 IFC 中沒有樓板，但仍以實心樓板模擬。`,
    RM.opts.voidAir !== false ? `${openA.toFixed(0)} m² of interzone floor has no IFC slab (void / double-height space) and is modelled as an open air boundary.` : `${openA.toFixed(0)} m² of interzone floor has no IFC slab but is still modelled as a solid slab.`);
  const virt = surfaces.filter((x) => x.kind === 'intWall' && x.virt && !x.rev);
  if (virt.length) add('info', `${virt.length} 段熱區間牆沒有對應的 IFC 隔間牆（合併小空間產生），以輕隔間計算。`, `${virt.length} interzone wall pieces have no matching IFC partition (from merged small spaces) and use the light partition.`);
  for (const st of storeys) {
    const roomA = st.rooms.reduce((a, id) => a + rooms[id].area, 0);
    if (Math.abs(roomA - st.polyArea) > 0.03 * st.polyArea) add('warn', `${st.level}：房間總面積 ${roomA.toFixed(0)} m² 與樓層外框 ${st.polyArea.toFixed(0)} m² 相差超過 3%。`, `${st.level}: rooms total ${roomA.toFixed(0)} m² vs. storey footprint ${st.polyArea.toFixed(0)} m² (more than 3% apart).`);
    if (st.unmatched > 0.5) add('warn', `${st.level}：${st.unmatched.toFixed(1)} m 外牆不在外框邊上（斜邊網格化），該段無法放置窗戶。`, `${st.level}: ${st.unmatched.toFixed(1)} m of exterior wall is not on a footprint edge (stair-stepped diagonal), so no windows can be placed there.`);
    if (st.winFoot - st.winPlaced > 0.5) add('warn', `${st.level}：${(st.winFoot - st.winPlaced).toFixed(1)} m² 窗戶未能分配到房間外牆。`, `${st.level}: ${(st.winFoot - st.winPlaced).toFixed(1)} m² of windows could not be placed on room walls.`);
    if (st.rooms.length === 1 && !(st.segs.length)) add('info', `${st.level}：未偵測到隔間牆，整層為單一熱區。`, `${st.level}: no interior partitions detected; the storey is one zone.`);
    const interior = st.rooms.filter((id) => rooms[id].interior).length;
    if (interior) add('info', `${st.level}：${interior} 個房間沒有外牆（內部空間，無自然採光）。`, `${st.level}: ${interior} rooms have no exterior wall (interior spaces, no daylight).`);
  }
  const order = { error: 0, warn: 1, info: 2, ok: 3 };
  issues.sort((a, b) => order[a.sev] - order[b.sev]);
  return { issues, slabRows, counts: Object.fromEntries(['error', 'warn', 'info', 'ok'].map((k) => [k, issues.filter((i) => i.sev === k).length])) };
}

// ------------------------------------------------------------------ 3. EnergyPlus model (one zone per room)
export function buildRoomIdf(RM, model, s, lib) {
  const { storeys, rooms, surfaces } = RM, o = RM.opts;
  const out = [];
  idfPreamble(s, out);
  const lay = s.envelopeMode !== 'simple' && lib;
  const zonesUsed = storeys.map((st) => st.zone);
  const wallCls = new Set(surfaces.filter((x) => x.kind === 'intWall' && x.cls !== 'air').map((x) => x.cls));
  const massCls = new Set(rooms.flatMap((r) => (s.partitions ? Object.keys(r.mass || {}) : [])));
  if (lay) {
    out.push(layeredIdf(lib, { zones: zonesUsed }, { ...s, partitions: false }, obj, {
      reversed: [...wallCls].map((c) => lib.assign[PART_CAT[c]]), halved: [...massCls].map((c) => lib.assign[PART_CAT[c]]),
    }));
  } else {
    out.push(constructions(s));
    out.push(obj('Material', ['RW_Gyp25', 'Smooth', 0.025, 0.16, 800, 1090, 0.9, 0.5, 0.5]));
    out.push(obj('Material:NoMass', ['RW_Cavity', 'Rough', 0.18, 0.9, 0.7, 0.7]));
    out.push(obj('Material', ['RW_Brick120', 'MediumRough', 0.12, 0.72, 1920, 840, 0.9, 0.6, 0.6]));
    out.push(obj('Construction', ['IntWall_light', 'RW_Gyp25', 'RW_Cavity', 'RW_Gyp25']));
    out.push(obj('Construction', ['IntWall_brick', 'RW_Brick120']));
    out.push(obj('Construction', ['IntWall_concrete', 'Concrete150']));
    if (massCls.size) out.push(partitionConstructions(zonesUsed.map((z) => ({ partitions: (z.partitions || []).filter((p) => massCls.has(p.cls)) }))));
  }
  // air wall between the perimeter / core parts of one open-plan space: very low resistance, no mass
  out.push(obj('Material:NoMass', ['AirWall_Layer', 'Smooth', 0.05, 0.9, 0.7, 0.7]));
  out.push(obj('Construction', ['AirWall', 'AirWall_Layer']));
  const Z = (r) => storeys[rooms[r].storey].zone;
  const CN = {
    wall: (r, k) => (lay ? consName(surfaceCons(lib, Z(r), 'wall', k)) : 'ExtWall'),
    win: (r, k) => (lay ? glzConsName(surfaceCons(lib, Z(r), 'window', k)) : 'Window'),
    roof: (r) => (lay ? consName(surfaceCons(lib, Z(r), 'roof')) : 'Roof'),
    ground: (r) => (lay ? consName(surfaceCons(lib, Z(r), 'groundFloor')) : 'GroundFloor'),
    exposed: (r) => (lay ? consName(surfaceCons(lib, Z(r), 'exposedFloor')) : 'ExtFloor'),
    intFloor: () => (lay ? consName(lib.assign.intFloor) : 'IntFloor'),
    intCeil: () => (lay ? consName(lib.assign.intFloor) + '_R' : 'IntFloor'),
    iw: (cls, rev) => (cls === 'air' ? 'AirWall' : lay ? consName(lib.assign[PART_CAT[cls]]) + (rev ? '_R' : '') : `IntWall_${cls}`),
    mass: (cls) => (lay ? consName(lib.assign[PART_CAT[cls]]) + '_H' : `Partition_${cls}`),
  };
  out.push(obj('ThermostatSetpoint:DualSetpoint', ['DualSP', 'Sch_HeatSP', 'Sch_CoolSP']));
  // interzone floor pieces without an IFC slab above them (voids, double-height spaces) are open to the room below
  const isOpen = (x) => o.voidAir !== false && x.slabCov != null && x.slabCov < 0.5;
  const byRoom = rooms.map(() => []);
  for (const x of surfaces) byRoom[x.room].push(x);
  // concrete columns: interior ones become thermal mass of the room they stand in; outdoor ones shade
  const COL = columnConstructions(lib, s, lay);
  const colMass = rooms.map(() => new Map()), outdoorCols = new Map();
  const { G } = RM;
  if (s.columns !== false) for (const st of storeys) for (const c of st.zone.columns || []) {
    if (c.kind === 'outside') { outdoorCols.set(c.id, c); continue; }
    if (c.kind !== 'interior') continue;
    const [a, b] = G.toL([(c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2]);
    const i = lowerIdx(G.A, a) - 1, j = lowerIdx(G.B, b) - 1;
    const rid = i >= 0 && j >= 0 && i < G.nx && j < G.ny ? st.lab[j * G.nx + i] : -1;
    if (rid < 0) continue;
    const t = Math.round(c.half * 100), m = colMass[rid];
    if (!m.has(t)) m.set(t, { a: 0, n: 0 });
    m.get(t).a += c.area; m.get(t).n++;
  }
  for (const r of rooms) {
    const N = r.name;
    out.push(`\n! ===== Room ${N} (${r.level}, ${r.area.toFixed(1)} m2) =====\n`);
    out.push(obj('Zone', [N, 0, 0, 0, 0, 1, 1, 'autocalculate', 'autocalculate', 'autocalculate', '', '', 'Yes']));
    for (const x of byRoom[r.id]) {
      const v = x.verts;
      if (x.kind === 'extWall') {
        // concrete columns in the facade: opaque RC subsurfaces (type Door) of this wall, windows beside them
        const zc = Z(r.id);
        const P = (t, zz) => [r3(x.P[0] + x.u[0] * t), r3(x.P[1] + x.u[1] * t), r3(zz)];
        const z0 = x.verts[1][2], z1 = x.verts[0][2];
        const pieces = s.columns === false ? [{ t0: 0, t1: x.len, kind: 'wall', wins: x.wins }]
          : settleOpenings(splitWall(x.len, x.wins, columnStrips(zc.columns, x.P, x.u, x.n, x.len)).map((p) => ({ ...p, name: p.kind })), x.len, z1 - z0);
        let nc = 0, j = 0;
        x.pieceNames = [x.name];
        out.push(surface(x.name, 'Wall', pieces.wallCol ? COL.strip(zc, x.k, pieces.wallCol) : CN.wall(r.id, x.k), N, 'Outdoors', '', 'SunExposed', 'WindExposed', v));
        for (const pc of pieces) {
          if (pc.kind === 'col') {
            const pn = `${x.name}_Col${++nc}`;
            x.pieceNames.push(pn);
            out.push(obj('FenestrationSurface:Detailed', [pn, 'Door', COL.strip(zc, x.k, pc.depth), x.name, '', 'autocalculate', '', 1, 4,
              ...P(Math.max(pc.t0, 0.002), z1 - 0.002), ...P(Math.max(pc.t0, 0.002), z0 + 0.002), ...P(Math.min(pc.t1, x.len - 0.002), z0 + 0.002), ...P(Math.min(pc.t1, x.len - 0.002), z1 - 0.002)])); // 2 mm inside the wall edges
          }
          for (const w of pc.wins) out.push(obj('FenestrationSurface:Detailed', [`${x.name}_Win${++j}`, 'Window', CN.win(r.id, x.k), x.name, '', 'autocalculate', '', 1, 4,
            ...P(w.t0, w.z1), ...P(w.t0, w.z0), ...P(w.t1, w.z0), ...P(w.t1, w.z1)]));
        }
      } else if (x.kind === 'intWall') out.push(surface(x.name, 'Wall', CN.iw(x.cls, x.rev), N, 'Surface', x.other, 'NoSun', 'NoWind', v));
      else if (x.kind === 'floor') out.push(surface(x.name, 'Floor', isOpen(x) ? 'AirWall' : CN.intFloor(), N, 'Surface', x.other, 'NoSun', 'NoWind', v));
      else if (x.kind === 'ceiling') out.push(surface(x.name, 'Ceiling', isOpen(x) ? 'AirWall' : CN.intCeil(), N, 'Surface', x.other, 'NoSun', 'NoWind', v));
      // partial models (one storey cut out of a taller building): s.adiabaticRoof / s.adiabaticGround
      else if (x.kind === 'roof' && s.adiabaticRoof) out.push(surface(x.name, 'Ceiling', CN.intCeil(), N, 'Adiabatic', '', 'NoSun', 'NoWind', v));
      else if (x.kind === 'roof') out.push(surface(x.name, 'Roof', CN.roof(r.id), N, 'Outdoors', '', 'SunExposed', 'WindExposed', v));
      else if (x.kind === 'ground' && s.adiabaticGround) out.push(surface(x.name, 'Floor', CN.intFloor(), N, 'Adiabatic', '', 'NoSun', 'NoWind', v));
      else if (x.kind === 'ground') out.push(surface(x.name, 'Floor', CN.ground(r.id), N, 'Ground', '', 'NoSun', 'NoWind', v));
      else if (x.kind === 'expFloor') out.push(surface(x.name, 'Floor', CN.exposed(r.id), N, 'Outdoors', '', 'NoSun', 'WindExposed', v));
    }
    if (s.partitions) for (const [cls, a] of Object.entries(r.mass || {})) out.push(obj('InternalMass', [`${N}_Mass_${cls}`, CN.mass(cls), N, '', +(2 * a).toFixed(2)]));
    for (const [t, b] of colMass[r.id]) out.push(obj('InternalMass', [`${N}_Columns_${t * 10}mm`, COL.mass(t / 100), N, '', +b.a.toFixed(2)]));
    r.columns = [...colMass[r.id].values()].reduce((a, b) => a + b.n, 0);
    out.push(obj('People', [`${N} People`, N, 'Sch_Occ', 'Area/Person', '', '', s.loads.m2PerPerson, 0.3, 'autocalculate', 'Sch_Activity']));
    out.push(obj('Lights', [`${N} Lights`, N, 'Sch_Light', 'Watts/Area', '', s.loads.lpd, '', 0, 0.42, 0.18, 1, 'General']));
    out.push(obj('ElectricEquipment', [`${N} Equip`, N, 'Sch_Equip', 'Watts/Area', '', s.loads.epd, '', 0, 0.5, 0, 'General']));
    out.push(obj('ZoneInfiltration:DesignFlowRate', [`${N} Infil`, N, 'Sch_On', 'AirChanges/Hour', '', '', '', s.loads.ach, 1, 0, 0, 0]));
    if (o.daylight && r.daylit) {
      const [x, y] = r.ref;
      out.push(obj('Daylighting:ReferencePoint', [`${N}_DRP1`, N, x, y, r3(r.z0 + 0.8)]));
      out.push(obj('Daylighting:Controls', [`${N}_Daylight`, N, 'SplitFlux', '', 'Continuous', 0.3, 0.2, '', 1.0, `${N}_DRP1`, 0, 22, '', `${N}_DRP1`, o.dimming ? 1.0 : 0.0, o.lux]));
    }
    out.push(obj('ZoneControl:Thermostat', [`${N} Thermostat`, N, 'Sch_ControlType', 'ThermostatSetpoint:DualSetpoint', 'DualSP']));
    out.push(obj('ZoneHVAC:IdealLoadsAirSystem', [`${N} Ideal Loads`, '', `${N} Supply Inlet`, '', '', 50, 13, 0.0156, 0.0077]));
    out.push(obj('ZoneHVAC:EquipmentList', [`${N} Equipment`, 'SequentialLoad', 'ZoneHVAC:IdealLoadsAirSystem', `${N} Ideal Loads`, 1, 1, '', '']));
    out.push(obj('ZoneHVAC:EquipmentConnections', [N, `${N} Equipment`, `${N} Supply Inlet`, '', `${N} Air Node`, `${N} Return Node`]));
  }
  if (s.shading && model.shading?.length) {
    out.push('\n! ===== Shading devices =====\n');
    for (const sh of model.shading) out.push(obj('Shading:Building:Detailed', [sh.name, '', sh.verts.length, ...sh.verts.flat()]));
  }
  const ctxOn = s.contextShading !== false ? (model.context || []).filter((c) => c.enabled !== false && c.height > 0 && c.poly?.length >= 3) : [];
  ctxOn.forEach((c, i) => { for (const sh of contextShadingSurfaces(c, i)) out.push(obj('Shading:Building:Detailed', [sh.name, '', sh.verts.length, ...sh.verts.flat()])); });
  out.push(COL.idf());
  if (s.shading && outdoorCols.size) for (const c of outdoorCols.values()) {
    const pts = [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1]];
    pts.forEach((p, i) => { const q = pts[(i + 1) % 4]; out.push(obj('Shading:Building:Detailed', [`ColShade_${c.id}_${i + 1}`, '', 4, p[0], p[1], c.z1, p[0], p[1], c.z0, q[0], q[1], c.z0, q[0], q[1], c.z1])); });
  }
  out.push('\n! ===== Outputs (room model) =====\n');
  for (const m of ['DistrictCooling:Facility', 'DistrictHeatingWater:Facility', 'InteriorLights:Electricity', 'InteriorEquipment:Electricity']) out.push(obj('Output:Meter', [m, 'Hourly']));
  out.push(obj('Output:Variable', ['Environment', 'Site Outdoor Air Drybulb Temperature', 'Hourly']));
  if (o.daylight && rooms.some((r) => r.daylit)) out.push(obj('Output:Variable', ['*', 'Daylighting Reference Point 1 Illuminance', 'Hourly']));
  // hourly loads per room: peak loads on hourly averages (the run-period maximum is a single-timestep value)
  for (const v of ['Zone Ideal Loads Supply Air Total Cooling Energy', 'Zone Ideal Loads Supply Air Total Heating Energy']) out.push(obj('Output:Variable', ['*', v, 'Hourly']));
  for (const v of ['Zone Ideal Loads Supply Air Total Cooling Energy', 'Zone Ideal Loads Supply Air Total Heating Energy', 'Zone Ideal Loads Supply Air Total Cooling Rate',
    'Zone Ideal Loads Supply Air Total Heating Rate', 'Zone Lights Electricity Energy', 'Zone Electric Equipment Electricity Energy', 'Zone Mean Air Temperature',
    'Zone Operative Temperature', 'Enclosure Windows Total Transmitted Solar Radiation Energy', 'Surface Inside Face Conduction Heat Transfer Energy', 'Daylighting Lighting Power Multiplier'])
    out.push(obj('Output:Variable', ['*', v, 'RunPeriod']));
  out.push(obj('Output:VariableDictionary', ['IDF']));
  out.push(obj('OutputControl:Table:Style', ['HTML']));
  out.push(obj('Output:Table:SummaryReports', ['AllSummary']));
  out.push(obj('Output:Diagnostics', ['DisplayAdvancedReportVariables']));
  return out.join('\n');
}

// ------------------------------------------------------------------ 4. results
// EnergyPlus ESO: data dictionary + hourly / run-period records (run-period rates carry min and max with timestamps)
export function parseEso(text) {
  const dict = new Map(), rp = new Map(), hourly = new Map(), time = [];
  let i = 0, inDict = true, t = -1;
  const n = text.length;
  while (i < n) {
    let e = text.indexOf('\n', i); if (e < 0) e = n;
    const line = text.charCodeAt(e - 1) === 13 ? text.slice(i, e - 1) : text.slice(i, e);
    i = e + 1;
    if (inDict) {
      if (line.startsWith('End of Data Dictionary')) { inDict = false; continue; }
      const m = /^(\d+),(\d+),(.*?)\s*!(\w+)/.exec(line);
      if (!m || +m[1] < 7) continue;
      const body = m[3], freq = m[4];
      const um = /^(.*?)(?: \[(.*?)\])?$/.exec(body);
      const parts = um[1].split(',');
      const key = parts.length > 1 ? parts[0] : '', name = parts.length > 1 ? parts.slice(1).join(',') : parts[0];
      dict.set(+m[1], { key: key.trim(), name: name.trim(), unit: um[2] || '', freq });
      continue;
    }
    if (line.startsWith('End of Data')) break;
    const c = line.indexOf(',');
    if (c < 0) continue;
    const id = +line.slice(0, c);
    if (id === 2) { const p = line.split(','); time.push({ month: +p[2], day: +p[3], hour: +p[5], dayType: p[8] }); t = time.length - 1; continue; }
    if (id < 7) continue;
    const d = dict.get(id);
    if (!d) continue;
    if (d.freq === 'Hourly') {
      let arr = hourly.get(id); if (!arr) { arr = []; hourly.set(id, arr); }
      arr[t] = +line.slice(c + 1);
    } else if (d.freq === 'RunPeriod') {
      const p = line.split(',');
      const rec = { value: +p[1] };
      if (p.length >= 12) Object.assign(rec, { min: +p[2], max: +p[7], maxAt: { month: +p[8], day: +p[9], hour: +p[10] } });
      rp.set(`${d.key.toUpperCase()}|${d.name}`, rec);
    }
  }
  const series = (key, name) => { for (const [id, d] of dict) if (d.freq === 'Hourly' && d.key.toUpperCase() === key.toUpperCase() && d.name === name) return hourly.get(id) || []; return null; };
  const meter = (name) => { for (const [id, d] of dict) if (d.freq === 'Hourly' && (d.name === name || d.key === name)) return hourly.get(id) || []; return null; };
  return { dict, rp, hourly, time, series, meter };
}

const J2K = 1 / 3.6e6;
export function analyseRooms(eso, RM, s) {
  const { rooms, storeys, surfaces } = RM;
  const get = (k, v) => eso.rp.get(`${k.toUpperCase()}|${v}`);
  const val = (k, v) => get(k, v)?.value ?? 0;
  const { start, end, saturday } = s.schedule;
  const work = new Set(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', ...(saturday ? ['Saturday'] : [])]);
  const occ = eso.time.map((tm) => work.has(tm.dayType) && tm.hour - 1 >= start && tm.hour <= end);
  const nOcc = occ.filter(Boolean).length;
  // daylight series keyed by zone name (the key is the Daylighting:Controls object "<room>_Daylight")
  const dl = new Map();
  for (const [id, d] of eso.dict) if (d.freq === 'Hourly' && d.name === 'Daylighting Reference Point 1 Illuminance') dl.set(d.key.toUpperCase().replace(/_(DAYLIGHT|DRP1)$/, ''), eso.hourly.get(id) || []);
  const surfQ = new Map();
  for (const [k, rec] of eso.rp) if (k.endsWith('|Surface Inside Face Conduction Heat Transfer Energy')) surfQ.set(k.split('|')[0], rec.value * J2K);
  const { coolCOP, heatCOP } = s.hvac;
  const HC = new Map(), HH = new Map();
  for (const [id, d] of eso.dict) if (d.freq === 'Hourly') {
    if (d.name === 'Zone Ideal Loads Supply Air Total Cooling Energy') HC.set(d.key.toUpperCase(), eso.hourly.get(id) || []);
    else if (d.name === 'Zone Ideal Loads Supply Air Total Heating Energy') HH.set(d.key.toUpperCase(), eso.hourly.get(id) || []);
  }
  const hourPeak = (arr) => {
    if (!arr) return null;
    let m = 0, at = -1;
    arr.forEach((v, t) => { if (v > m) { m = v; at = t; } });
    const tm = eso.time[at];
    return { max: m / 3600, maxAt: tm ? { month: tm.month, day: tm.day, hour: tm.hour } : null };
  };
  const R = rooms.map((r) => {
    const N = r.name, IL = `${N} IDEAL LOADS`;
    const cool = val(IL, 'Zone Ideal Loads Supply Air Total Cooling Energy') * J2K, heat = val(IL, 'Zone Ideal Loads Supply Air Total Heating Energy') * J2K;
    const lights = val(N, 'Zone Lights Electricity Energy') * J2K, equip = val(N, 'Zone Electric Equipment Electricity Energy') * J2K;
    const pc = hourPeak(HC.get(IL.toUpperCase())), ph = hourPeak(HH.get(IL.toUpperCase()));
    const tA = get(N, 'Zone Mean Air Temperature'), tO = get(N, 'Zone Operative Temperature');
    const elec = cool / coolCOP + heat / heatCOP + lights + equip;
    const out = { id: r.id, name: N, area: r.area, cool, heat, lights, equip, elec, eui: elec / r.area, coolI: cool / r.area, heatI: heat / r.area,
      peakCool: (pc?.max ?? 0) / r.area, peakCoolAt: pc?.maxAt, peakHeat: (ph?.max ?? 0) / r.area, meanT: tA?.value, maxT: tO?.max ?? tA?.max, minT: tO?.min ?? tA?.min,
      winSolar: val(N, 'Enclosure Windows Total Transmitted Solar Radiation Energy') * J2K, dimming: get(`${N}_DAYLIGHT`, 'Daylighting Lighting Power Multiplier')?.value ?? null };
    const il = dl.get(N.toUpperCase());
    if (il && nOcc) {
      let s3 = 0, s5 = 0, sum = 0;
      il.forEach((v, t) => { if (!occ[t]) return; sum += v; if (v >= 300) s3++; if (v >= 500) s5++; });
      Object.assign(out, { da300: (100 * s3) / nOcc, da500: (100 * s5) / nOcc, lux: sum / nOcc });
    }
    // heat through each kind of surface into the room (net, kWh; + = gain)
    const q = { extWall: 0, intWall: 0, floor: 0, ceiling: 0, roof: 0, ground: 0, expFloor: 0 };
    for (const x of surfaces) if (x.room === r.id) for (const nm of x.pieceNames || [x.name]) q[x.kind] += surfQ.get(nm.toUpperCase()) ?? 0;
    out.q = q;
    return out;
  });
  const S = storeys.map((st) => {
    const rs = st.rooms.map((id) => R[id]), A = rs.reduce((a, r) => a + r.area, 0);
    const sum = (k) => rs.reduce((a, r) => a + r[k], 0);
    const lit = rs.filter((r) => r.da300 != null);
    const litA = lit.reduce((a, r) => a + r.area, 0);
    return { si: st.si, level: st.level, name: st.name, area: A, rooms: rs.length, cool: sum('cool'), heat: sum('heat'), lights: sum('lights'), equip: sum('equip'), elec: sum('elec'),
      eui: sum('elec') / A, coolI: sum('cool') / A, heatI: sum('heat') / A, meanT: rs.reduce((a, r) => a + (r.meanT ?? 0) * r.area, 0) / A, maxT: Math.max(...rs.map((r) => r.maxT ?? -99)),
      peakCool: Math.max(...rs.map((r) => r.peakCool)), da300: litA ? lit.reduce((a, r) => a + r.da300 * r.area, 0) / A : null, litShare: litA / A };
  });
  // slabs: net heat into the rooms below (through their ceilings) and above (through their floors)
  const slabs = RM.boundary.map((b, si) => {
    let down = 0, up = 0, area = 0;
    for (const x of surfaces) if (x.slab === si) {
      const qx = surfQ.get(x.name.toUpperCase()) ?? 0;
      if (x.kind === 'ceiling' || x.kind === 'roof') down += qx; else up += qx;
      if (x.kind === 'floor') area += x.area;
    }
    return { ...b, lowerLevel: b.lower != null ? storeys[b.lower].level : null, upperLevel: b.upper != null ? storeys[b.upper].level : null, intoLower: down, intoUpper: up, pairedArea: area };
  });
  const mc = eso.meter('DistrictCooling:Facility') || [], mh = eso.meter('DistrictHeatingWater:Facility') || [];
  const ml = eso.meter('InteriorLights:Electricity') || [], me = eso.meter('InteriorEquipment:Electricity') || [];
  const monthly = Array.from({ length: 12 }, () => ({ cool: 0, heat: 0, lights: 0, equip: 0 }));
  eso.time.forEach((tm, t) => { const m = monthly[tm.month - 1]; if (!m) return; m.cool += (mc[t] || 0) * J2K; m.heat += (mh[t] || 0) * J2K; m.lights += (ml[t] || 0) * J2K; m.equip += (me[t] || 0) * J2K; });
  const area = R.reduce((a, r) => a + r.area, 0), elec = R.reduce((a, r) => a + r.elec, 0);
  const bld = { area, elec, eui: elec / area, cool: R.reduce((a, r) => a + r.cool, 0), heat: R.reduce((a, r) => a + r.heat, 0),
    peakCool: Math.max(0, ...mc) / 3600, peakHeat: Math.max(0, ...mh) / 3600, monthly, hours: eso.time.length, nOcc };
  return { rooms: R, storeys: S, slabs, bld };
}

// metrics shown on the 3D model (all from the simulation output)
export const ROOM_METRICS = [
  { key: 'da300', zh: '自然採光 DA300', en: 'Daylight autonomy DA300', unit: '%', d: 0, group: 'daylight', reverse: true },
  { key: 'lux', zh: '平均照度', en: 'Mean daylight illuminance', unit: 'lx', d: 0, group: 'daylight', reverse: true },
  { key: 'meanT', zh: '平均室溫', en: 'Mean air temperature', unit: '°C', d: 1, group: 'thermal' },
  { key: 'maxT', zh: '最高操作溫度', en: 'Max operative temperature', unit: '°C', d: 1, group: 'thermal' },
  { key: 'eui', zh: '能源使用強度 EUI', en: 'Energy use intensity (EUI)', unit: 'kWh/m²·yr', d: 0, group: 'eui' },
  { key: 'coolI', zh: '冷房負荷', en: 'Cooling load', unit: 'kWh/m²', d: 0, group: 'loads' },
  { key: 'heatI', zh: '暖房負荷', en: 'Heating load', unit: 'kWh/m²', d: 1, group: 'loads' },
  { key: 'peakCool', zh: '尖峰冷房負荷', en: 'Peak cooling load', unit: 'W/m²', d: 0, group: 'loads' },
  { key: 'elec', zh: '年耗電量', en: 'Annual energy use', unit: 'kWh', d: 0, group: 'energy' },
];

// plan rectangles of every room (for the 3D view): [{room, corners: [[x,y] x4 world CCW], z0, z1}]
export function roomBoxes(RM) {
  const out = [];
  for (const st of RM.storeys) for (const rc of rects(RM.G, (c) => (st.lab[c] < 0 ? null : st.lab[c]))) out.push({ room: rc.key, corners: rectWorld(RM.G, rc), z0: st.z0, z1: st.z1, storey: st.si });
  return out;
}
