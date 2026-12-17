// Materials, layered constructions, assignment to surfaces, U-value / thermal-mass calculation,
// IDF generation for the layered envelope and a steady-state envelope load evaluation.
import { edgeFrame, zoneWindows, computeBoundaries, polyArea, orientationOf, partitionSummary } from './energy.js';

// ------------------------------------------------------------------ library defaults
// k [W/m·K], rho [kg/m3], cp [J/kg·K], sa = solar absorptance of an exposed face. noMass: R [m2·K/W]
export const DEFAULT_MATERIALS = {
  rc: { name: '鋼筋混凝土 RC', k: 1.4, rho: 2300, cp: 880, sa: 0.65 },
  alc: { name: '輕質混凝土 ALC', k: 0.17, rho: 600, cp: 1000, sa: 0.6 },
  brick: { name: '紅磚 Red brick', k: 0.62, rho: 1650, cp: 840, sa: 0.7 },
  mortar: { name: '水泥砂漿 Cement mortar', k: 1.5, rho: 2000, cp: 840, sa: 0.6 },
  tile: { name: '磁磚 Ceramic tile', k: 1.3, rho: 2300, cp: 840, sa: 0.6 },
  granite: { name: '花崗石 Granite', k: 2.9, rho: 2650, cp: 840, sa: 0.6 },
  insbrick: { name: '隔熱磚 Insulating roof tile', k: 0.3, rho: 1000, cp: 840, sa: 0.6 },
  membrane: { name: '瀝青防水層 Bitumen membrane', k: 0.17, rho: 1100, cp: 1000, sa: 0.9 },
  gypsum: { name: '石膏板 Gypsum board', k: 0.17, rho: 800, cp: 1090, sa: 0.4 },
  casi: { name: '矽酸鈣板 Calcium silicate board', k: 0.18, rho: 1000, cp: 1000, sa: 0.4 },
  xps: { name: '擠出型聚苯乙烯 XPS', k: 0.03, rho: 35, cp: 1400, sa: 0.6 },
  eps: { name: '保麗龍 EPS', k: 0.037, rho: 20, cp: 1400, sa: 0.6 },
  pu: { name: 'PU 發泡 PU foam', k: 0.025, rho: 35, cp: 1400, sa: 0.6 },
  rockwool: { name: '岩棉 Rock wool', k: 0.04, rho: 100, cp: 840, sa: 0.6 },
  glasswool: { name: '玻璃棉 Glass wool', k: 0.04, rho: 24, cp: 840, sa: 0.6 },
  wood: { name: '木材 Timber', k: 0.13, rho: 500, cp: 1600, sa: 0.6 },
  steel: { name: '鋼板 Steel sheet', k: 50, rho: 7800, cp: 450, sa: 0.5 },
  alu: { name: '鋁板 Aluminium panel', k: 160, rho: 2700, cp: 880, sa: 0.4 },
  spandrel: { name: '玻璃（不透光板）Spandrel glass', k: 1.0, rho: 2500, cp: 840, sa: 0.7 },
  air_wall: { name: '牆內空氣層 Wall air gap', noMass: true, R: 0.18, sa: 0.6 },
  air_ceil: { name: '天花空氣層 Ceiling plenum', noMass: true, R: 0.16, sa: 0.6 },
  cavity: { name: '輕隔間立柱空腔 Stud cavity', noMass: true, R: 0.18, sa: 0.6 },
};
export const DEFAULT_GLAZING = {
  single_clear: { name: '單層清玻璃 6mm Single clear', U: 5.8, shgc: 0.82, vt: 0.88, rvi: 0.08 },
  single_tint: { name: '單層色板玻璃 8mm Single tinted', U: 5.6, shgc: 0.55, vt: 0.5, rvi: 0.06 },
  single_refl: { name: '單層反射玻璃 8mm Single reflective', U: 5.4, shgc: 0.35, vt: 0.3, rvi: 0.30 },
  double_clear: { name: '雙層清玻璃 6+12A+6 Double clear', U: 2.8, shgc: 0.7, vt: 0.78, rvi: 0.14 },
  double_lowe: { name: '雙層 Low-E 6+12A+6', U: 1.8, shgc: 0.4, vt: 0.65, rvi: 0.11 },
  double_lowe_ar: { name: '雙層 Low-E 氬氣 Double Low-E argon', U: 1.4, shgc: 0.38, vt: 0.62, rvi: 0.12 },
  triple_lowe: { name: '三層 Low-E Triple Low-E', U: 0.9, shgc: 0.35, vt: 0.55, rvi: 0.14 },
};
const L = (m, mm) => ({ m, t: mm / 1000 });
export const DEFAULT_CONSTRUCTIONS = {
  ew_rc_tile: { name: 'RC 150 外貼磁磚 RC wall, tiled', cat: 'extWall', layers: [L('tile', 10), L('mortar', 20), L('rc', 150), L('mortar', 15)] },
  ew_rc_ins: { name: 'RC 150 + 內側 XPS 25 + 石膏板 RC + inner insulation', cat: 'extWall', layers: [L('tile', 10), L('mortar', 20), L('rc', 150), L('xps', 25), L('gypsum', 12)] },
  ew_brick: { name: '1B 磚牆 200 Brick wall', cat: 'extWall', layers: [L('mortar', 20), L('brick', 200), L('mortar', 15)] },
  ew_alc: { name: 'ALC 150 輕質牆 ALC wall', cat: 'extWall', layers: [L('mortar', 10), L('alc', 150), L('mortar', 10)] },
  ew_spandrel: { name: '帷幕牆不透光板 Curtain-wall spandrel', cat: 'extWall', layers: [L('spandrel', 8), L('air_wall', 0), L('rockwool', 50), L('steel', 1.5)] },
  rf_basic: { name: 'RC 屋頂 + 隔熱磚 Roof, insulating tiles', cat: 'roof', layers: [L('insbrick', 30), L('mortar', 30), L('membrane', 5), L('rc', 150)] },
  rf_xps50: { name: 'RC 屋頂 + XPS 50 Roof + XPS 50', cat: 'roof', layers: [L('insbrick', 30), L('mortar', 30), L('xps', 50), L('membrane', 5), L('rc', 150)] },
  rf_pu75: { name: 'RC 屋頂 + PU 75 Roof + PU 75', cat: 'roof', layers: [L('tile', 10), L('mortar', 30), L('pu', 75), L('membrane', 5), L('rc', 150)] },
  gf_rc: { name: 'RC 地坪 + 磁磚 Slab on grade', cat: 'groundFloor', layers: [L('rc', 150), L('mortar', 30), L('tile', 10)] },
  ef_rc_xps: { name: 'RC 外露樓板 + XPS 25 Exposed floor', cat: 'exposedFloor', layers: [L('mortar', 15), L('xps', 25), L('rc', 150), L('mortar', 30), L('tile', 10)] },
  if_rc_ceil: { name: 'RC 樓板 + 輕鋼架天花 Floor + ceiling', cat: 'intFloor', layers: [L('casi', 9), L('air_ceil', 0), L('rc', 150), L('mortar', 30), L('tile', 10)] },
  if_rc: { name: 'RC 樓板 Bare RC floor', cat: 'intFloor', layers: [L('rc', 150), L('mortar', 30), L('tile', 10)] },
  pt_gyp: { name: '輕隔間 石膏板 2+2 Gypsum stud', cat: 'partitionLight', layers: [L('gypsum', 12.5), L('gypsum', 12.5), L('cavity', 0), L('gypsum', 12.5), L('gypsum', 12.5)] },
  pt_brick: { name: '1/2B 磚牆 Half-brick partition', cat: 'partitionBrick', layers: [L('mortar', 15), L('brick', 100), L('mortar', 15)] },
  pt_rc: { name: 'RC 150 隔間牆 RC partition', cat: 'partitionConcrete', layers: [L('mortar', 10), L('rc', 150), L('mortar', 10)] },
};
export const CATEGORIES = {
  extWall: { label: 'Exterior walls', Rsi: 0.13, Rse: 0.04 },
  window: { label: 'Windows', glazing: true },
  roof: { label: 'Roofs', Rsi: 0.10, Rse: 0.04 },
  groundFloor: { label: 'Ground floors', Rsi: 0.17, Rse: 0.04 },
  exposedFloor: { label: 'Exposed floors', Rsi: 0.17, Rse: 0.04 },
  intFloor: { label: 'Interior floors / ceilings', Rsi: 0.17, Rse: 0.17 },
  partitionLight: { label: 'Partitions — light', Rsi: 0.13, Rse: 0.13 },
  partitionBrick: { label: 'Partitions — brick', Rsi: 0.13, Rse: 0.13 },
  partitionConcrete: { label: 'Partitions — RC', Rsi: 0.13, Rse: 0.13 },
};
export const DEFAULT_ASSIGN = {
  extWall: 'ew_rc_tile', window: 'double_lowe', roof: 'rf_xps50', groundFloor: 'gf_rc', exposedFloor: 'ef_rc_xps',
  intFloor: 'if_rc_ceil', partitionLight: 'pt_gyp', partitionBrick: 'pt_brick', partitionConcrete: 'pt_rc',
};
export const PART_CAT = { light: 'partitionLight', brick: 'partitionBrick', concrete: 'partitionConcrete' };

export function defaultLibrary() {
  return JSON.parse(JSON.stringify({ materials: DEFAULT_MATERIALS, glazing: DEFAULT_GLAZING, constructions: DEFAULT_CONSTRUCTIONS, assign: DEFAULT_ASSIGN }));
}
export function loadLibrary() {
  const lib = defaultLibrary();
  try {
    const s = JSON.parse(localStorage.getItem('bes.materials') || 'null');
    if (s) for (const k of ['materials', 'glazing', 'constructions', 'assign']) Object.assign(lib[k], s[k] || {});
  } catch {}
  return lib;
}
export function saveLibrary(lib) { try { localStorage.setItem('bes.materials', JSON.stringify(lib)); } catch {} }

// ------------------------------------------------------------------ calculations
export function layerR(lib, l) {
  const m = lib.materials[l.m];
  if (!m) return 0;
  return m.noMass ? m.R : l.t / m.k;
}
export function consProps(lib, consId) {
  const c = lib.constructions[consId];
  if (!c) return null;
  const cat = CATEGORIES[c.cat] || CATEGORIES.extWall;
  let R = 0, C = 0, mass = 0, T = 0;
  for (const l of c.layers) {
    const m = lib.materials[l.m];
    if (!m) continue;
    R += layerR(lib, l);
    if (!m.noMass) { C += (m.rho * m.cp * l.t) / 1000; mass += m.rho * l.t; T += l.t; }
  }
  const Rt = R + cat.Rsi + cat.Rse;
  const outer = lib.materials[c.layers[0]?.m];
  return { R, Rt, U: 1 / Rt, C, mass, T, sa: outer?.sa ?? 0.6 };
}
// typical visible reflectance (Rvi) defaults fill in libraries saved before the field existed
export function glazingProps(lib, id) { const g = lib.glazing[id]; return g ? { rvi: DEFAULT_GLAZING[id]?.rvi ?? 0.1, ...g } : null; }

// effective construction id for a surface
export function surfaceCons(lib, zone, kind, k) {
  const o = zone.cons || {};
  if (kind === 'wall') return o.wall?.[k] || lib.assign.extWall;
  if (kind === 'window') return o.win?.[k] || lib.assign.window;
  if (kind === 'roof') return o.roof || lib.assign.roof;
  if (kind === 'groundFloor') return o.floor || lib.assign.groundFloor;
  if (kind === 'exposedFloor') return o.floor || lib.assign.exposedFloor;
  return lib.assign[kind];
}

// ------------------------------------------------------------------ IDF objects for the layered envelope
const f4 = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(4));
const ascii = (s) => String(s).replace(/[^A-Za-z0-9_]/g, '_');
export const consName = (id) => 'C_' + ascii(id);
export const glzConsName = (id) => 'W_' + ascii(id);

// Split a layer list at half its thickness (InternalMass for partitions whose both faces are in the zone)
function halfLayers(lib, layers) {
  const thick = (l) => (lib.materials[l.m]?.noMass ? 0 : l.t);
  const total = layers.reduce((a, l) => a + thick(l), 0);
  const out = [];
  let acc = 0;
  for (const l of layers) {
    const m = lib.materials[l.m];
    if (m?.noMass) { if (acc < total / 2) out.push({ ...l, half: true }); continue; }
    if (acc + l.t <= total / 2 + 1e-9) { out.push(l); acc += l.t; continue; }
    const rest = total / 2 - acc;
    if (rest > 0.001) out.push({ m: l.m, t: rest });
    break;
  }
  return out;
}

// extra: { cons: [ids], reversed: [ids], halved: [ids] } for the room-level model (interzone partition walls)
export function layeredIdf(lib, model, s, obj, extra = {}) {
  const zones = model.zones.filter((z) => z.include);
  const usedCons = new Set(), usedGlz = new Set(), reversed = new Set(), halved = new Set();
  for (const z of zones) {
    z.poly.forEach((_, k) => { usedCons.add(surfaceCons(lib, z, 'wall', k)); usedGlz.add(surfaceCons(lib, z, 'window', k)); });
    usedCons.add(surfaceCons(lib, z, 'roof')); usedCons.add(surfaceCons(lib, z, 'groundFloor')); usedCons.add(surfaceCons(lib, z, 'exposedFloor'));
    usedCons.add(lib.assign.intFloor); reversed.add(lib.assign.intFloor);
    if (s.partitions) for (const cls of Object.keys(partitionSummary(z))) halved.add(lib.assign[PART_CAT[cls]]);
  }
  for (const id of extra.cons || []) usedCons.add(id);
  for (const id of extra.reversed || []) { usedCons.add(id); reversed.add(id); }
  for (const id of extra.halved || []) halved.add(id);
  const out = ['\n! ===== Layered constructions (Materials panel) =====\n'];
  const matUsed = new Map(); // key -> {id, t}
  const allLayerSets = [];
  const addLayers = (layers) => layers.map((l) => {
    const m = lib.materials[l.m];
    if (!m) return null;
    if (m.noMass) {
      const key = `M_${ascii(l.m)}${l.half ? '_half' : ''}`;
      matUsed.set(key, { noMass: true, R: l.half ? m.R / 2 : m.R, name: m.name, sa: m.sa });
      return key;
    }
    const key = `M_${ascii(l.m)}_${Math.round(l.t * 10000)}`;
    matUsed.set(key, { ...m, t: l.t });
    return key;
  }).filter(Boolean);
  const consObjs = [];
  for (const id of usedCons) {
    const c = lib.constructions[id];
    if (!c) continue;
    const names = addLayers(c.layers);
    consObjs.push(`! ${c.name}  (U = ${consProps(lib, id).U.toFixed(3)} W/m2-K)\n` + obj('Construction', [consName(id), ...names]));
    if (reversed.has(id)) consObjs.push(obj('Construction', [consName(id) + '_R', ...names.slice().reverse()]));
  }
  for (const id of halved) {
    const c = lib.constructions[id];
    if (!c) continue;
    const names = addLayers(halfLayers(lib, c.layers));
    if (names.length) consObjs.push(`! ${c.name} — half thickness for InternalMass\n` + obj('Construction', [consName(id) + '_H', ...names]));
  }
  for (const [key, m] of matUsed) {
    if (m.noMass) out.push(obj('Material:NoMass', [key, 'MediumRough', +m.R.toFixed(4), 0.9, m.sa, m.sa]));
    else out.push(obj('Material', [key, 'MediumRough', +m.t.toFixed(4), m.k, m.rho, m.cp, 0.9, m.sa, m.sa]));
  }
  for (const id of usedGlz) {
    const g = lib.glazing[id];
    if (!g) continue;
    out.push(`! ${g.name}\n` + obj('WindowMaterial:SimpleGlazingSystem', ['G_' + ascii(id), g.U, g.shgc, g.vt]));
    out.push(obj('Construction', [glzConsName(id), 'G_' + ascii(id)]));
  }
  return out.join('\n') + '\n' + consObjs.join('\n');
}

// ------------------------------------------------------------------ steady-state envelope evaluation
// Peak clear-sky irradiance on surfaces for ~25°N in summer [W/m2] (screening values)
const I_PEAK = { N: 140, E: 620, S: 250, W: 620, H: 950 };

export function evaluateEnvelope(lib, model, s) {
  computeBoundaries(model.zones, s);
  const zones = model.zones.filter((z) => z.include);
  const dTc = s.designDays.coolDB - s.hvac.coolSP, dTh = s.hvac.heatSP - s.designDays.heatDB;
  const rows = {};
  const add = (key, A, U, peakC, extra = {}) => {
    const r = (rows[key] ||= { key, A: 0, UA: 0, peakC: 0, solar: 0, ...extra });
    r.A += A; r.UA += A * U; r.peakC += peakC;
  };
  let volume = 0, floorA = 0;
  const byOrient = { N: { wall: 0, win: 0 }, E: { wall: 0, win: 0 }, S: { wall: 0, win: 0 }, W: { wall: 0, win: 0 } };
  for (const z of zones) {
    const A = Math.abs(polyArea(z.poly)), H = z.z1 - z.z0;
    volume += A * H; floorA += A;
    const wins = zoneWindows(z, s);
    z.poly.forEach((_, k) => {
      const f = edgeFrame(z.poly, k), o = orientationOf(f.n, s.northAxis);
      const winA = wins[k].reduce((a, w) => a + (w.t1 - w.t0) * (w.z1 - w.z0), 0);
      const wallA = Math.max(0, f.L * H - winA);
      const cp = consProps(lib, surfaceCons(lib, z, 'wall', k));
      const g = glazingProps(lib, surfaceCons(lib, z, 'window', k));
      if (cp) add('extWall', wallA, cp.U, wallA * cp.U * (dTc + cp.sa * I_PEAK[o] * 0.04));
      if (g && winA > 0) {
        add('window', winA, g.U, winA * g.U * dTc);
        rows.window.solar += winA * g.shgc * I_PEAK[o];
        rows.window.peakC += winA * g.shgc * I_PEAK[o];
      }
      byOrient[o].wall += wallA; byOrient[o].win += winA;
    });
    if (z.bc.ceiling === 'Outdoors') {
      const cp = consProps(lib, surfaceCons(lib, z, 'roof'));
      if (cp) add('roof', A, cp.U, A * cp.U * (dTc + cp.sa * I_PEAK.H * 0.04));
    }
    if (z.bc.floor === 'Ground') {
      const cp = consProps(lib, surfaceCons(lib, z, 'groundFloor'));
      if (cp) add('groundFloor', A, cp.U, 0); // ground is cooler than indoors in summer: no cooling peak
    } else if (z.bc.floor === 'OutdoorsFloor') {
      const cp = consProps(lib, surfaceCons(lib, z, 'exposedFloor'));
      if (cp) add('exposedFloor', A, cp.U, A * cp.U * dTc);
    }
  }
  // infiltration: 0.335 Wh/(m3·K) x ACH x V
  const UAinf = 0.335 * s.loads.ach * volume;
  rows.infiltration = { key: 'infiltration', A: 0, UA: UAinf, peakC: UAinf * dTc, solar: 0 };
  const list = ['extWall', 'window', 'roof', 'groundFloor', 'exposedFloor', 'infiltration'].filter((k) => rows[k]).map((k) => rows[k]);
  for (const r of list) {
    r.U = r.A ? r.UA / r.A : null;
    // ground floor heat exchange uses the ground temperature, not outdoor air
    const dT = r.key === 'groundFloor' ? Math.max(0, s.hvac.heatSP - Math.min(...s.groundTemps)) : dTh;
    r.heatLoss = r.UA * dT;
  }
  const UAtot = list.reduce((a, r) => a + r.UA, 0);
  const envA = list.reduce((a, r) => a + r.A, 0);
  for (const r of list) r.share = UAtot ? r.UA / UAtot : 0;
  return {
    rows: list, UAtot, envA, floorA, volume, dTc, dTh, byOrient,
    Umean: envA ? (UAtot - UAinf) / envA : 0,
    peakC: list.reduce((a, r) => a + r.peakC, 0), heatLoss: list.reduce((a, r) => a + r.heatLoss, 0),
  };
}
