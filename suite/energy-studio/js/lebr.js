// LEBR 2025 — manual-based embodied-carbon calculation engine (independent of the existing carbon tool).
// Source: 內政部建築研究所「低碳（低蘊含碳）建築評估手冊 2025年版」(Manual of Low Embodied-carbon Building
// Rating System). Every formula below cites the manual's equation number and printed page (PDF page = printed + 12).
// Methodology reference: reference/lebr/LEBR-2025-methodology.md (transcribed from the PDF).
// All values in kgCO2e unless stated. No parameter is invented: inputs the model cannot supply are user inputs,
// and the UI marks them as assumptions.

export const MANUAL = '低碳（低蘊含碳）建築評估手冊 2025年版 (ABRI)';
const P = (printed) => `p. ${printed} / PDF ${printed + 12}`;

// ---------------------------------------------------------------- tables (verbatim values)
// 表 4-1 構造係數 W (p. 29)
export const T4_1_W = { masonry: 1.2, RC: 1.0, SRC: 1.05, S: 0.9, LS: 0.8, timber: 0.7 };
// 表 4-2 額外靜載重 D0 kgf/m² (p. 29)
export const T4_2_D0 = { few: 275, light: 300, brick: 350, rc: 375 };
// 表 4-3 f1 from PAr, 表 4-4 f2 from b, 表 4-5 f3 from Rc (p. 30–32)
export const f1Of = (PAr) => (PAr <= 1.2 ? 1.0 : PAr <= 1.4 ? 1.03 : PAr <= 1.6 ? 1.05 : 1.08);
export const f2Of = (b) => (b <= 4 ? 1.0 : b <= 6 ? 1.05 : 1.1);
export const f3Of = (Rc) => (Rc <= 0.1 ? 1.0 : Rc <= 0.2 ? 0.98 : 0.93);
// 表 4-6 baseline scenario (p. 32)
export function baselineScenario(S, AFa) {
  const W = S <= 25 ? 1.0 : 0.9;
  let Sp;
  if (AFa > 500) Sp = S <= 8 ? 2.0 : S <= 16 ? 1.8 : S <= 25 ? 1.6 : 1.4;
  else if (AFa >= 200) Sp = S <= 8 ? 1.8 : S <= 16 ? 1.6 : 1.4;
  else Sp = S <= 8 ? 1.6 : 1.4;
  const F = S <= 8 ? 1.2 : S <= 16 ? 1.15 : S <= 25 ? 1.1 : 1.05;
  return { W, LCCR: 1.0, Sp, F };
}
// 表 4-7 Wd kg/m² (p. 40); timber uses light-steel data (*1)
export const T4_7_WD = {
  RC: { residential: 390, factory: 240, other: 294 },
  SRC: { residential: 405, factory: 315, other: 321 },
  S: { residential: 309, factory: 318, other: 270 },
  LS: { factory: 306, other: 270 },
};
export function wdOf(structure, category) {
  const s = structure === 'timber' ? 'LS' : structure === 'masonry' ? 'RC' : structure;
  const t = T4_7_WD[s] || T4_7_WD.RC;
  return t[category] ?? (category === 'residential' ? t.other : t.other);
}
// 表 5-1 grade intervals (p. 44): lower bound exclusive, upper inclusive
export function gradeOf(CFR) {
  if (CFR > 0.20) return '1+';
  if (CFR > 0.16) return '1';
  if (CFR > 0.12) return '2';
  if (CFR > 0.08) return '3';
  if (CFR > 0.03) return '4';
  if (CFR > -0.10) return '5';
  if (CFR > -0.20) return '6';
  return '7';
}
// 表 6-1 scale ticks (p. 45)
export const T6_1 = [['1+', 0.80], ['1', 0.84], ['2', 0.88], ['3', 0.92], ['4', 0.97], ['5', 1.10], ['6', 1.20]];
// 表 5-2 LL (p. 44): one of {1,2} + one of {3,4}, total ≤ 0.08; 1/2 only for RC
export function llOf(ll, structure) {
  const a = structure === 'RC' ? (ll.durability === 'both' ? 0.04 : ll.durability === 'one' ? 0.02 : 0) : 0;
  const b = ll.quality === 'gold-top' ? 0.05 : ll.quality === 'iso-or-gold' ? 0.04 : 0;
  return Math.min(0.08, a + b);
}

// ---------------------------------------------------------------- main structure §4-1
// 式(a)(b)(c) span-variation factor (p. 28–29); spans in m per axis
export function spanFactor(xSpans, ySpans, Bx, By) {
  // B = total span length of the axis (= overall plan dimension, p. 28); defaults to the sum of the spans
  const axis = (sp, Bo) => {
    if (!sp?.length) return { a: 1, B: Bo || 0 };
    const mx = Math.max(...sp), mn = Math.min(...sp), avg = sp.reduce((s, v) => s + v, 0) / sp.length;
    return { a: Math.max(mx / avg, avg / mn), B: Bo || sp.reduce((s, v) => s + v, 0), mx, mn, avg };
  };
  const x = axis(xSpans, Bx), y = axis(ySpans, By);
  const Sp = x.B + y.B > 0 ? Math.max(1, (x.a * x.B + y.a * y.B) / (x.B + y.B)) : 1;
  return { Sp, x, y };
}
// 式(4) C, 式(3) Cu
export function cOf(p) {
  const inner = 224 + 4.11 * (p.S - 10) + 300 * ((p.I * p.SaD) / p.Fu - 0.192) + 68.74 * (p.Sp - 1.0)
    + 0.17 * (p.D0 - 300) + 0.13 * (p.L - 300) + 1.05 * (p.BH - 3.5);
  return Math.max(165, inner * p.Rs * p.F);
}

// ---------------------------------------------------------------- full calculation
// inp: { S, Sb, AFu, AFb, BH, I, SaD, Fu, Rs, L, D0, structure, wasteCategory,
//        design: { Sp, F, W, CSER, EBF }, baselineOverride?: {Sp,F,W},
//        components: [{ cls:'ow'|'w'|'cw'|'iw'|'f'|'p', area, design:{F,Fs,label}, baseline:{F,Fs,label} }],
//        LL: {durability, quality} | number, credits: { reuse, circular, method } }
export function computeLebr(inp) {
  const tr = []; // trace
  const step = (id, label, formula, value, ref, detail) => { tr.push({ id, label, formula, value, ref, detail }); return value; };
  const { S, Sb = 0, AFu, AFb = 0, structure = 'RC' } = inp;
  const AF = AFu + AFb, AFa = AFu / Math.max(1, S);

  // main structure, design (式 1-1, 3, 4, 5, 6)
  const W = inp.design.W ?? T4_1_W[structure] ?? 1.0;
  const common = { S, I: inp.I, SaD: inp.SaD, Fu: inp.Fu, D0: inp.D0, L: inp.L, BH: inp.BH, Rs: inp.Rs };
  const Cd = step('C', 'C 設計案 design', 'C = [224 + 4.11(S−10) + 300(I·S_aD/F_u − 0.192) + 68.74(Sp−1) + 0.17(D0−300) + 0.13(L−300) + 1.05(BH−3.5)]·Rs·F, C ≥ 165',
    cOf({ ...common, Sp: inp.design.Sp, F: inp.design.F }), `式(4) ${P(26)}`, { ...common, Sp: inp.design.Sp, F: inp.design.F });
  const CSER = ['RC', 'SRC', 'S'].includes(structure) ? (inp.design.CSER || 0) : 0;
  const LCCR = step('LCCR', 'LCCR 低碳混凝土減碳率', 'LCCR = 1.0 − CSER×0.05 (RC/SRC/S only; else 1.0)', ['RC', 'SRC', 'S'].includes(structure) ? 1 - CSER * 0.05 : 1, `式(5) ${P(26)}`, { CSER });
  const RN = step('RN', 'RN 舊建築利用減碳率', 'RN = (AFu − EBF)/AFu', (AFu - (inp.design.EBF || 0)) / AFu, `式(6) ${P(26)}`, { EBF: inp.design.EBF || 0 });
  const Cud = step('Cu', 'Cu 設計案', 'Cu = AFu × C × W', AFu * Cd * W, `式(3) ${P(26)}`, { AFu, C: Cd, W });
  const CFs = step('CFs', 'CFs 設計案地上層主結構', 'CFs = Cu × LCCR × RN', Cud * LCCR * RN, `式(1-1) ${P(25)}`);

  // main structure, baseline (式 1-2 with 表 4-6)
  const b46 = { ...baselineScenario(S, AFa), ...(inp.baselineOverride || {}) };
  step('T4-6', '基準案情境 baseline scenario', `AFa = AFu/S = ${AFa.toFixed(1)} m² → W ${b46.W}, Sp ${b46.Sp}, F ${b46.F}, LCCR 1.0`, AFa, `表 4-6 ${P(32)}`, b46);
  const Cb = step('Cc', 'C 基準案 baseline', '式(4) with 表 4-6 Sp, F', cOf({ ...common, Sp: b46.Sp, F: b46.F }), `式(4) ${P(26)}`);
  const CFsc = step('CFsc', 'CFsc 基準案地上層主結構', 'CFsc = Cu(基準案) = AFu × C × W', AFu * Cb * b46.W, `式(1-2) ${P(26)}`);
  const CFs_b = step("CFs'", "CFs' 地下層主結構", "CFs' = 330×AFb + 45.5×(AFu+AFb)", 330 * AFb + 45.5 * AF, `式(2) ${P(26)}`);

  // non-structural components (式 8, 11-1…11-6*): new-build F×A and renewal F*×A, design and baseline
  const cls = ['ow', 'w', 'cw', 'iw', 'f', 'p'];
  const comp = { design: {}, baseline: {} };
  for (const k of ['design', 'baseline']) for (const c of cls) comp[k][c] = { new: 0, renew: 0, area: 0 };
  for (const c of inp.components || []) {
    for (const k of ['design', 'baseline']) {
      const f = c[k];
      if (!f) continue;
      comp[k][c.cls].new += (f.F || 0) * c.area;
      comp[k][c.cls].renew += (f.Fs || 0) * c.area;
      comp[k][c.cls].area += c.area;
    }
  }
  const sum = (k, part) => cls.reduce((s, c) => s + comp[k][c][part], 0);
  const CFns = step('CFns', 'CFns 設計案非結構', 'CFns = CFow + CFw + CFcw + CFiw + CFf + CFp (each ΣF×A)', sum('design', 'new'), `式(8),(11-1…11-6) ${P(33)}`);
  const CFnsB = step('CFnsc', 'CFns 基準案非結構', 'same with baseline component standards (附錄二)', sum('baseline', 'new'), `式(8) ${P(33)}`);
  const CFum = step('CFum', 'CFum 設計案製造運輸', 'CFum = CFs + CFns', CFs + CFns, `式(9) ${P(33)}`);
  const CFumB = step('CFumc', 'CFum 基準案製造運輸', 'CFum = CFsc + CFns(基準)', CFsc + CFnsB, `式(9) ${P(33)}`);
  const CFrm = step('CFrm', 'CFrm 設計案更新修繕', 'CFrm = Σ F*×A (replacement counts embedded in B-LCC F*)', sum('design', 'renew'), `式(10),(11-1*…11-6*) ${P(33)}`);
  const CFrmB = step('CFrmc', 'CFrm 基準案更新修繕', 'same with baseline F*', sum('baseline', 'renew'), `式(10) ${P(33)}`);

  // construction & end of life — computed once with design CFum/CFrm (p. 38, 40)
  const ratio = CFum > 0 ? CFrm / CFum : 0;
  const CFc = step('CFc', 'CFc 施工 (設計=基準)', 'CFc = (0.14 + 0.95×S)×AFu×(1 + CFrm/CFum)', (0.14 + 0.95 * S) * AFu * (1 + ratio), `式(12) ${P(37)}`);
  const CFc_b = step("CFc'", "CFc' 地下施工", "CFc' = (0.14 + 2.14×Sb)×AF", (0.14 + 2.14 * Sb) * AF, `式(13) ${P(38)}`);
  const Wd = inp.Wd ?? wdOf(structure, inp.wasteCategory || 'other');
  const CFd = step('CFd', 'CFd 拆除', 'CFd = (0.06×S + 2.01)×AFu', (0.06 * S + 2.01) * AFu, `式(15) ${P(38)}`);
  const CFwa = step('CFwa', 'CFwa 廢棄物處理', `CFwa = 0.055×Wd×AFu (Wd ${Wd} kg/m², 表 4-7)`, 0.055 * Wd * AFu, `式(16), 表 4-7 ${P(38)}`);
  const CFdw = step('CFdw', 'CFdw 拆除廢棄 (設計=基準)', 'CFdw = (CFd + CFwa)×(1 + CFrm/CFum)', (CFd + CFwa) * (1 + ratio), `式(14) ${P(38)}`);
  const CFd_b = (0.15 * Sb + 2.01) * AFb, CFwa_b = 0.135 * Wd * AFb;
  const CFdw_b = step("CFdw'", "CFdw' 地下拆除廢棄", "CFdw' = (0.15×Sb + 2.01)×AFb + 0.135×Wd×AFb", CFd_b + CFwa_b, `式(17)–(19) ${P(39)}`);

  // rating (式 20–27)
  const LL = typeof inp.LL === 'number' ? inp.LL : llOf(inp.LL || {}, structure);
  const cr = inp.credits || {};
  const credits = (cr.reuse || 0) + (cr.circular || 0) + (cr.method || 0);
  const EECc = step('EECc', 'EECc 基準案評估範疇蘊含碳', 'EECc = CFum + CFrm + CFc + CFdw (baseline variables)', CFumB + CFrmB + CFc + CFdw, `式(20) ${P(41)}`);
  const EEC = step('EEC', 'EEC 設計案評估範疇蘊含碳', 'EEC = [(CFum + CFrm + CFc + CFdw) − (ΣRMk·Rk + ΣLCRk·Lk + ΣLCCm)]/(1 + LL)', (CFum + CFrm + CFc + CFdw - credits) / (1 + LL), `式(21) ${P(41)}`, { LL, credits });
  const under = CFs_b + CFc_b + CFdw_b;
  const TECc = step('TECc', 'TECc 基準案全生命週期', "TECc = EECc + CFs' + CFc' + CFdw'", EECc + under, `式(22) ${P(41)}`);
  const TEC = step('TEC', 'TEC 設計案全生命週期', "TEC = EEC + CFs' + CFc' + CFdw'", EEC + under, `式(23) ${P(41)}`);
  const ECIs = step('ECIs', 'ECIs 基準案碳排密度', 'ECIs = EECc/AFu', EECc / AFu, `式(24) ${P(41)}`);
  const ECI = step('ECI', 'ECI 設計案碳排密度', 'ECI = EEC/AFu', EEC / AFu, `式(25) ${P(41)}`);
  const dCF = step('dCF', 'ΔCF 減碳量', 'ΔCF = EECc − EEC', EECc - EEC, `式(26) ${P(41)}`);
  const CFR = step('CFR', 'CFR 減碳率', 'CFR = ΔCF/EECc', dCF / EECc, `式(27) ${P(41)}`);
  const grade = gradeOf(CFR);
  step('grade', '等級 grade', '表 5-1: 1+ >20%, 1 >16%, 2 >12%, 3 >8%, 4 >3%, 5 >−10%, 6 >−20%, 7 ≤−20%', grade, `表 5-1 ${P(44)}`);
  const ticks = T6_1.map(([g, k]) => ({ grade: g, eci: ECIs * k }));

  return {
    inputs: { ...inp, AF, AFa, Wd, LL }, design: { C: Cd, Cu: Cud, LCCR, RN, CFs, CFns, CFum, CFrm, comp: comp.design },
    baseline: { scenario: b46, C: Cb, CFsc, CFns: CFnsB, CFum: CFumB, CFrm: CFrmB, comp: comp.baseline },
    stages: { CFc, CFdw, CFd, CFwa }, basement: { CFs: CFs_b, CFc: CFc_b, CFdw: CFdw_b },
    EECc, EEC, TECc, TEC, ECIs, ECI, dCF, CFR, grade, ticks, trace: tr,
  };
}
