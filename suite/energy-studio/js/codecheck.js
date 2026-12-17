// 建築物節約能源設計技術規範 — envelope energy-code calculations (Taiwan).
// Tables transcribed from the regulation (表1–表9). Appendices (U-value method, η and Ki tables, Vac)
// are not part of the supplied PDF: the simplifications the code itself allows are used (Ki = 1, Vac = 1),
// η is taken from the glazing SHGC, U from the layered constructions (Materials panel).
import { edgeFrame, zoneWindows, computeBoundaries, polyArea, pointInPoly, distToBoundary } from './energy.js';
import { consProps, glazingProps, surfaceCons } from './materials.js';

// ------------------------------------------------------------------ tables
export const DIR16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const DIR_ZH = { N: '北', NNE: '北北東', NE: '東北', ENE: '東北東', E: '東', ESE: '東南東', SE: '東南', SSE: '南南東', S: '南', SSW: '南南西', SW: '西南', WSW: '西南西', W: '西', WNW: '西北西', NW: '西北', NNW: '北北西', H: '水平面' };
const T_ORDER = ['H', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW', 'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE'];

// 表1 氣候分區 + representative cities (lat, lon for auto-selection)
export const CITIES = {
  taipei: { zh: '臺北市', en: 'Taipei', zone: 'N', lat: 25.04, lon: 121.56 },
  taichung: { zh: '臺中市', en: 'Taichung', zone: 'C', lat: 24.15, lon: 120.67 },
  hualien: { zh: '花蓮市', en: 'Hualien', zone: 'C', lat: 23.98, lon: 121.60 },
  kaohsiung: { zh: '高雄市', en: 'Kaohsiung', zone: 'S', lat: 22.63, lon: 120.30 },
  taitung: { zh: '臺東市', en: 'Taitung', zone: 'S', lat: 22.76, lon: 121.14 },
};
export const ZONE_ZH = { N: '北部氣候區', C: '中部氣候區', S: '南部氣候區' };
const ZI = { N: 0, C: 1, S: 2 };

// 表7.1–7.5: DH [1000Kh/yr] and IHk [kWh/m²yr] per altitude band (<200, 200–400, 400–600, 600–800 m), order T_ORDER
const r = (s) => s.trim().split(/\s+/).map(Number);
export const CLIMATE = {
  taipei: { DH: [13.0, 10.5, 8.1, 6.1], IH: [
    r('745.2 701.2 654.0 593.5'), r('322.1 295.5 267.9 235.4'), r('333.5 307.6 280.4 247.3'), r('340.3 316.3 290.6 258.2'), r('336.8 314.7 290.9 260.1'),
    r('322.0 302.1 280.4 251.9'), r('299.0 281.1 261.5 235.7'), r('271.3 254.9 236.8 213.7'), r('245.7 230.1 212.9 191.8'), r('229.4 214.2 197.4 177.3'),
    r('235.1 219.9 203.2 183.3'), r('251.3 235.6 218.5 198.1'), r('270.6 253.2 234.9 213.1'), r('288.8 269.2 248.9 225.0'), r('303.8 281.9 259.4 233.1'),
    r('313.3 289.2 264.4 235.9'), r('318.6 292.7 266.0 235.3')] },
  taichung: { DH: [14.5, 11.9, 9.1, 6.5], IH: [
    r('1059.8 1018.5 951.9 873.4'), r('487.0 459.1 413.0 367.2'), r('524.0 494.9 449.3 403.3'), r('545.3 517.4 476.0 432.0'), r('539.6 514.4 478.5 437.9'),
    r('505.9 484.9 455.3 419.2'), r('451.6 434.8 411.8 380.4'), r('387.3 374.0 355.3 328.5'), r('330.2 318.6 301.2 277.4'), r('291.7 280.4 263.3 240.8'),
    r('291.9 280.6 263.4 240.8'), r('311.8 300.1 282.1 258.2'), r('340.2 327.2 306.3 279.2'), r('371.1 356.3 330.9 299.7'), r('401.8 384.4 354.1 318.4'),
    r('430.1 409.4 373.1 333.4'), r('459.0 434.5 391.9 348.5')] },
  hualien: { DH: [11.2, 8.7, 6.2, 4.1], IH: [
    r('920.9 862.3 794.8 716.9'), r('329.8 295.1 257.1 218.6'), r('352.9 320.2 282.1 243.7'), r('377.0 347.6 311.3 274.1'), r('386.5 360.3 326.8 291.5'),
    r('377.7 354.4 324.2 291.4'), r('353.4 332.0 305.1 274.9'), r('316.6 296.1 272.0 244.0'), r('275.4 255.2 232.4 206.0'), r('242.0 221.8 199.4 173.9'),
    r('248.4 228.1 205.6 179.7'), r('271.7 250.8 227.6 200.6'), r('296.4 273.4 248.8 219.6'), r('316.6 290.7 263.7 232.1'), r('330.5 301.2 271.3 237.3'),
    r('335.4 302.9 270.0 233.7'), r('333.2 298.5 262.6 224.6')] },
  kaohsiung: { DH: [16.7, 13.2, 9.9, 7.0], IH: [
    r('1206.5 1151.3 1068.7 985.3'), r('546.1 508.1 453.4 401.6'), r('588.4 549.6 491.7 438.8'), r('611.3 574.7 518.2 467.7'), r('604.6 571.9 520.1 473.9'),
    r('567.6 540.07 495.4 455.0'), r('508.7 486.1 449.9 416.1'), r('439.0 420.5 391.9 363.6'), r('380.0 362.8 337.4 311.6'), r('342.2 325.1 300.0 274.4'),
    r('342.1 324.9 299.7 274.1'), r('360.1 342.6 317.0 290.6'), r('386.8 367.7 340.3 311.3'), r('416.3 394.8 364.3 331.7'), r('447.0 421.9 387.6 350.8'),
    r('476.2 447.2 407.7 366.4'), r('510.4 476.3 429.0 381.9')] },
  taitung: { DH: [14.2, 11.1, 8.2, 5.7], IH: [
    r('1299.2 1233.5 1139.7 1024.4'), r('524.3 480.0 421.7 351.7'), r('559.9 515.9 458.6 389.0'), r('585.3 544.6 492.2 427.8'), r('583.1 546.9 500.6 443.6'),
    r('549.8 518.8 478.9 430.1'), r('491.9 466.0 431.9 391.3'), r('418.8 397.3 367.3 332.6'), r('349.2 329.5 301.1 269.2'), r('301.4 281.8 253.8 222.6'),
    r('305.7 286.1 258.1 226.8'), r('338.6 318.3 289.6 257.2'), r('381.4 358.6 326.8 290.5'), r('423.9 397.0 360.2 318.0'), r('460.8 429.4 386.6 337.0'),
    r('487.3 451.4 402.1 344.6'), r('507.0 466.1 410.8 345.5')] },
};
// 表8 日射修正係數 fk (order T_ORDER)
export const FK = {
  taipei: r('2.31 1.00 1.04 1.06 1.05 1.00 0.93 0.84 0.76 0.71 0.73 0.78 0.84 0.90 0.94 0.97 0.99'),
  taichung: r('3.29 1.51 1.63 1.69 1.68 1.57 1.40 1.20 1.03 0.91 0.91 0.97 1.06 1.15 1.25 1.34 1.43'),
  hualien: r('2.86 1.02 1.10 1.17 1.20 1.17 1.10 0.98 0.86 0.75 0.77 0.84 0.92 0.98 1.03 1.04 1.03'),
  kaohsiung: r('3.75 1.70 1.83 1.90 1.88 1.76 1.58 1.36 1.18 1.06 1.06 1.12 1.20 1.29 1.39 1.48 1.58'),
  taitung: r('4.03 1.63 1.74 1.82 1.81 1.71 1.53 1.30 1.08 0.94 0.95 1.05 1.18 1.32 1.43 1.51 1.57'),
};
// 表5.a ENVLOADms / EVmin (N, C, S) and 表6 regression coefficients
export const EZONES = {
  office: { zh: '辦公文教宗教照護分區', en: 'Office / education / religion / care', s: [150, 170, 180], ev: [108, 118, 123], a: [66, 0.727, 0.761] },
  retail: { zh: '商場餐飲娛樂分區', en: 'Retail / dining / entertainment', s: [245, 265, 275], ev: [202, 212, 217], a: [159, 0.257, 0.908] },
  clinic: { zh: '醫院診療分區', en: 'Hospital clinics', s: [185, 205, 215], ev: [151, 161, 166], a: [116, 0.206, 0.956] },
  ward: { zh: '醫院病房分區', en: 'Hospital wards', s: [175, 195, 200], ev: [142, 152, 154], a: [108, 0.106, 1.095] },
  hotel: { zh: '旅館、招待所之客房分區', en: 'Hotel guest rooms', s: [110, 130, 135], ev: [76, 86, 88], a: [41, 0.456, 0.93] },
  transport: { zh: '交通運輸旅客大廳分區', en: 'Transport passenger halls', s: [290, 315, 325], ev: [254, 267, 272], a: [218, 0.170, 0.75] },
};
export const CATEGORIES = {
  ac: { zh: '空調型建築', en: 'Air-conditioned (A2, B, C*, D2, D5, E, F1, F3, F4, G)', index: 'ENVLOAD' },
  residential: { zh: '住宿類建築 (H1、H2)', en: 'Residential (H1, H2)', index: 'Req' },
  school: { zh: '學校類建築 (D3、D4、F2)', en: 'Schools (D3, D4, F2)', index: 'AWSG' },
  large: { zh: '大型空間類建築 (A1、D1)', en: 'Large-space (A1, D1)', index: 'AWSG' },
  other: { zh: '其他類建築', en: 'Other', index: null },
};
// 表4 分項規範 (WR bands: >0.5, >0.4, >0.3, >0.2, >0.1, ≤0.1)
const T4 = { lim: [0.5, 0.4, 0.3, 0.2, 0.1], Uafs: [2.7, 3.0, 3.5, 4.7, 5.2, 6.5],
  SFs: { res: [0.10, 0.15, 0.25, 0.35, 0.45, 0.55], non: [0.20, 0.30, 0.40, 0.50, 0.55, 0.60] },
  SFmin: { res: [0.05, 0.08, 0.13, 0.18, 0.23, 0.28], non: [0.10, 0.15, 0.20, 0.25, 0.28, 0.30] } };
// 表3 海拔 800 m 以上 (WR > 0.4, > 0.3, > 0.2, ≤ 0.2)
const T3 = { lim: [0.4, 0.3, 0.2], low: { Uafs: [3.5, 4.0, 5.0, 5.5], Uaws: 2.5, Uawmin: 1.3 }, high: { Uafs: [2.0, 2.5, 3.0, 3.5], Uaws: 1.5, Uawmin: 0.8 } };
const band = (wr, lims) => { const i = lims.findIndex((l) => wr > l); return i < 0 ? lims.length : i; };

export const DEFAULT_CODE = { city: 'auto', altitude: null, category: 'ac', ezone: 'office', rowhouse: false, Ki: { N: 1, E: 1, S: 1, W: 1 }, Vac: 1.0 };

export function nearestCity(lat, lon) {
  let best = 'taipei', d = Infinity;
  for (const [k, c] of Object.entries(CITIES)) { const dd = Math.hypot(lat - c.lat, (lon - c.lon) * Math.cos((lat * Math.PI) / 180)); if (dd < d) { d = dd; best = k; } }
  return { city: best, km: d * 111 };
}
function dir16(n, northAxis) {
  const az = ((((Math.atan2(n[0], n[1]) * 180) / Math.PI + northAxis) % 360) + 360) % 360;
  return DIR16[Math.round(az / 22.5) % 16];
}
const quad = (d) => ({ N: 'N', NNE: 'N', NE: 'E', ENE: 'E', E: 'E', ESE: 'E', SE: 'S', SSE: 'S', S: 'S', SSW: 'S', SW: 'W', WSW: 'W', W: 'W', WNW: 'W', NW: 'N', NNW: 'N' }[d]);

// ------------------------------------------------------------------ main calculation
export function codeCheck(model, lib, s, code) {
  computeBoundaries(model.zones, s);
  const zones = model.zones.filter((z) => z.include);
  const L = s.location;
  const auto = nearestCity(L.lat, L.lon);
  const cityKey = code.city === 'auto' ? auto.city : code.city;
  const city = CITIES[cityKey], zone = city.zone, zi = ZI[zone];
  const alt = code.altitude ?? L.elev ?? 0;
  const altBand = Math.min(3, Math.max(0, Math.floor(alt / 200)));
  const clim = CLIMATE[cityKey];
  const IH = (d) => clim.IH[T_ORDER.indexOf(d)][altBand];
  const fk = (d) => FK[cityKey][T_ORDER.indexOf(d)];
  const DH = clim.DH[altBand];
  const res = code.category === 'residential';
  const Kof = (d) => (d === 'H' ? 1 : code.Ki?.[quad(d)] ?? 1);

  // ---- envelope parts
  const parts = [];
  for (const z of zones) {
    const H = z.z1 - z.z0;
    const wins = zoneWindows(z, s);
    z.poly.forEach((_, k) => {
      const f = edgeFrame(z.poly, k), d = dir16(f.n, s.northAxis);
      const gross = f.L * H;
      const winA = wins[k].reduce((a, w) => a + (w.t1 - w.t0) * (w.z1 - w.z0), 0);
      const wc = surfaceCons(lib, z, 'wall', k), cp = consProps(lib, wc);
      const gid = surfaceCons(lib, z, 'window', k), g = glazingProps(lib, gid);
      parts.push({ zone: z.name, level: z.level, surface: `${z.name}_Wall_${k + 1}`, type: 'wall', dir: d, A: Math.max(0, gross - winA), gross, U: cp?.U ?? 0, cons: lib.constructions[wc]?.name || wc });
      if (winA > 0.01 && g) {
        parts.push({ zone: z.name, level: z.level, surface: `${z.name}_Win_${k + 1}`, type: 'window', dir: d, A: winA, U: g.U, eta: g.eta ?? g.shgc, K: Kof(d), rvi: g.rvi, gid, cons: g.name });
      }
    });
    const A = Math.abs(polyArea(z.poly));
    if (z.bc.ceiling === 'Outdoors') {
      const rc = surfaceCons(lib, z, 'roof'), cp = consProps(lib, rc);
      parts.push({ zone: z.name, level: z.level, surface: `${z.name}_Roof`, type: 'roof', dir: 'H', A, U: cp?.U ?? 0, cons: lib.constructions[rc]?.name || rc });
    }
    if (z.bc.floor === 'OutdoorsFloor') {
      const fc = surfaceCons(lib, z, 'exposedFloor'), cp = consProps(lib, fc);
      parts.push({ zone: z.name, level: z.level, surface: `${z.name}_ExposedFloor`, type: 'exposedFloor', dir: '-', A, U: cp?.U ?? 0, cons: lib.constructions[fc]?.name || fc });
    }
  }
  for (const p of parts) { p.UA = p.U * p.A; p.etaAK = p.type === 'window' ? p.eta * p.A * p.K : 0; }
  const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
  const walls = parts.filter((p) => p.type === 'wall'), windows = parts.filter((p) => p.type === 'window'), roofs = parts.filter((p) => p.type === 'roof');
  const Awall = sum(walls, (p) => p.A), Awin = sum(windows, (p) => p.A), Afacade = Awall + Awin, Aroof = sum(roofs, (p) => p.A);
  const Uaw = Awall ? sum(walls, (p) => p.UA) / Awall : 0;
  const Uaf = Awin ? sum(windows, (p) => p.UA) / Awin : 0;
  const Uar = Aroof ? sum(roofs, (p) => p.UA) / Aroof : 0;
  const WR = Afacade ? Awin / Afacade : 0;
  const SF = Awin ? sum(windows, (p) => p.etaAK) / Awin : 0;

  // ---- perimeter zone areas (外周區, 5 m from the exterior wall; whole floor for roof floors / floors over open air)
  const perim = Object.fromEntries([...DIR16, 'H'].map((d) => [d, 0]));
  let AFc = 0;
  const step = 0.5;
  for (const z of zones) {
    const xs = z.poly.map((p) => p[0]), ys = z.poly.map((p) => p[1]);
    const frames = z.poly.map((_, k) => edgeFrame(z.poly, k));
    const allPerim = z.bc.ceiling === 'Outdoors' || z.bc.floor === 'OutdoorsFloor';
    for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
      for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
        if (!pointInPoly([x, y], z.poly)) continue;
        AFc += step * step;
        // nearest edge decides the orientation (equivalent to the 45° corner rule)
        let best = Infinity, bk = 0;
        frames.forEach((f, k) => {
          const vx = f.p1[0] - f.p0[0], vy = f.p1[1] - f.p0[1];
          const t = Math.max(0, Math.min(1, ((x - f.p0[0]) * vx + (y - f.p0[1]) * vy) / (vx * vx + vy * vy || 1)));
          const d = Math.hypot(x - (f.p0[0] + t * vx), y - (f.p0[1] + t * vy));
          if (d < best) { best = d; bk = k; }
        });
        if (best <= 5) perim[dir16(frames[bk].n, s.northAxis)] += step * step;
        else if (allPerim) perim.H += step * step; // 內部屋頂外周區 / floors over open air
      }
    }
  }
  const AFmp = sum(Object.values(perim), (v) => v);

  // ---- per-orientation summary
  const byDir = [...DIR16, 'H'].map((d) => {
    const ps = parts.filter((p) => p.dir === d);
    const ua = sum(ps, (p) => p.UA), etaAK = sum(ps, (p) => p.etaAK);
    const opaqueUA = sum(ps.filter((p) => p.type !== 'window'), (p) => p.UA);
    return { dir: d, wall: sum(ps.filter((p) => p.type === 'wall'), (p) => p.A), win: sum(ps.filter((p) => p.type === 'window'), (p) => p.A),
      roof: sum(ps.filter((p) => p.type === 'roof'), (p) => p.A), UA: ua, etaAK, opaqueUA, IH: IH(d), fk: fk(d), AFp: perim[d] };
  }).filter((x) => x.wall + x.win + x.roof + x.AFp > 0);
  const UAexp = sum(parts.filter((p) => p.type === 'exposedFloor'), (p) => p.UA);

  // ---- ENVLOAD (公式 13–20), single energy-characteristic zone
  const ez = EZONES[code.ezone] || EZONES.office;
  const [a1, a2, a3] = ez.a;
  const Lm = AFmp ? (sum(parts, (p) => p.UA)) / AFmp : 0;
  for (const b of byDir) { b.Mk = AFmp ? (b.etaAK + 0.03 * b.opaqueUA) / AFmp : 0; b.MkIH = b.Mk * b.IH; }
  const sumMIH = sum(byDir, (b) => b.MkIH);
  const Vac = code.Vac ?? 1;
  const ENVLOAD = a1 + (a2 * Lm * DH + a3 * sumMIH) * Vac;
  const ENVLOADs = ez.s[zi];
  const EVminEnv = ENVLOADs - (ENVLOADs - a1) / 2;

  // ---- Req (公式 21–26), Ab = 0
  const Aen = Afacade + Aroof;
  const Aeq = (sum(windows, (p) => p.A * fk(p.dir) * p.K)) * Vac;
  const Req = Aen ? Aeq / Aen : 0;
  const Reqs = [0.13, 0.15, 0.18][zi];
  const ReqMin = (code.rowhouse ? [0.046, 0.053, 0.060] : [0.07, 0.08, 0.09])[zi];

  // ---- AWSG (公式 27–29)
  const school = code.category === 'school';
  const AWSG = Awin ? sum(windows, (p) => IH(p.dir) * p.K * (school ? 1 : p.eta) * p.A) / Awin : 0;
  const AWR = Afacade ? Awin / Afacade : 0;
  const big = [[146.2, -414.9, 276.2], [273.3, -616.9, 375.4], [348.4, -748.4, 436.0]][zi];
  const AWSGs = school ? [160, 200, 230][zi] : big[0] * AWR * AWR + big[1] * AWR + big[2];
  const AWSGmin = school ? [80, 100, 115][zi] : AWSGs / 2;

  // ---- checks
  const checks = [];
  const add = (group, key, zh, en, value, limit, op, unit, evmin = null, note = '') => {
    const pass = value == null || limit == null ? null : op === '<' ? value < limit : value <= limit;
    checks.push({ group, key, zh, en, value, limit, op, unit, evmin, pass, note });
  };
  // 基本門檻 (§6)
  add('basic', 'Uar', '屋頂平均熱傳透率', 'Roof average U', Aroof ? Uar : null, 0.8, '<', 'W/m²·K', 0.4, Aroof ? '' : 'No roof');
  const rviMax = windows.length ? Math.max(...windows.map((p) => p.rvi ?? 0)) : null;
  add('basic', 'Rvi', '玻璃可見光反射率（最大值）', 'Glass visible reflectance (max)', rviMax, 0.2, '<=', '–');
  add('basic', 'HWs', '屋頂透光天窗平均日射透過率', 'Skylight solar transmittance', null, null, '<', '–', null, 'No skylights (HWa ≤ 1 m²) — not applicable');
  if (alt >= 800) {
    const t = alt >= 1800 ? T3.high : T3.low, i = band(WR, T3.lim);
    add('altitude', 'Uaw', '外牆平均熱傳透率', 'Wall average U', Uaw, t.Uaws, '<', 'W/m²·K', t.Uawmin);
    add('altitude', 'Uaf', '窗平均熱傳透率', 'Window average U', Awin ? Uaf : null, t.Uafs[i], '<', 'W/m²·K');
  } else {
    const i = band(WR, T4.lim), cls = res ? 'res' : 'non';
    add('item', 'Uaw', '外牆平均熱傳透率', 'Wall average U', Uaw, res ? 2.75 : 2.0, '<', 'W/m²·K');
    add('item', 'Uaf', '窗平均熱傳透率', 'Window average U', Awin ? Uaf : null, T4.Uafs[i], '<', 'W/m²·K');
    add('item', 'SF', '窗平均遮陽係數', 'Window average shading factor', Awin ? SF : null, T4.SFs[cls][i], '<', '–', T4.SFmin[cls][i]);
    const idx = CATEGORIES[code.category].index;
    if (idx === 'ENVLOAD') add('total', 'ENVLOAD', '建築外殼耗能量', 'Envelope load', ENVLOAD, ENVLOADs, '<', 'kWh/m²·yr', EVminEnv);
    if (idx === 'Req') { add('total', 'Uaw35', '外牆平均熱傳透率', 'Wall average U', Uaw, 3.5, '<', 'W/m²·K'); add('total', 'Req', '外殼等價開窗率', 'Equivalent window ratio', Req, Reqs, '<', '–', ReqMin); }
    if (idx === 'AWSG') {
      if (!school && AWR <= 0.1) add('total', 'AWSG', '窗面平均日射取得量', 'Average window solar gain', AWSG, null, '<', 'kWh/m²·yr', null, 'AWR ≤ 10 % — exempt (§9.3.1)');
      else add('total', 'AWSG', '窗面平均日射取得量', 'Average window solar gain', AWSG, AWSGs, '<', 'kWh/m²·yr', AWSGmin);
    }
  }
  const groupPass = (g) => { const cs = checks.filter((c) => c.group === g && c.pass !== null); return cs.length ? cs.every((c) => c.pass) : null; };
  const basicPass = groupPass('basic');
  const verdict = alt >= 800
    ? { altitude: basicPass && groupPass('altitude') }
    : { item: basicPass && groupPass('item'), total: CATEGORIES[code.category].index ? basicPass && groupPass('total') : basicPass };

  return {
    city: cityKey, cityAuto: auto, zone, alt, altBand, DH, category: code.category, ezone: code.ezone, Vac,
    areas: { Awall, Awin, Afacade, Aroof, AFmp, AFc, Aen }, Uaw, Uaf, Uar, WR, SF,
    env: { a1, a2, a3, Lm, sumMIH, ENVLOAD, ENVLOADs, EVmin: EVminEnv, EEV: ENVLOAD / ENVLOADs, sumUA: sum(parts, (p) => p.UA), UAexp },
    req: { Req, Reqs, ReqMin, Aeq, Aen, EEV: Req / Reqs },
    awsg: { AWSG, AWSGs, AWSGmin, AWR, school, EEV: AWSGs ? AWSG / AWSGs : null },
    parts, byDir, perim, checks, basicPass, verdict, IH, fk,
  };
}
