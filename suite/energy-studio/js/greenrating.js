// Green building assessment: EEWH (Taiwan) and LEED v5 BD+C: New Construction.
// EEWH formulas/caps follow the EEWH-BC/RS 分級評估表 (綠建築解說與評估手冊 format; confirm against the
// latest manual). LEED v5 scorecard from USGBC "LEED v5 BD+C Rating System" (Nov 2025 / Feb 2026 edition).

// ------------------------------------------------------------------ EEWH
// Each indicator: R = (design − base)/base (or (base − design)/base when lower is better); RS = k·R + c, clamped to [0, cap]
export const EEWH = [
  { id: 'BD', no: 1, cat: '生態', zh: '生物多樣性指標', en: 'Biodiversity', sym: 'BD', k: 18.75, c: 1.5, cap: 9, base: 50, higher: true, exemptable: true },
  { id: 'TCO2', no: 2, cat: '生態', zh: '綠化量指標', en: 'Greenery (CO₂ fixation)', sym: 'TCO2', k: 6.81, c: 1.5, cap: 9, base: 1000, higher: true, unit: 'kg' },
  { id: 'LAMBDA', no: 3, cat: '生態', zh: '基地保水指標', en: 'Site water retention', sym: 'λ', k: 4.0, c: 1.5, cap: 9, base: 0.5, higher: true },
  { id: 'ENERGY', no: 4, cat: '節能', zh: '日常節能指標', en: 'Daily energy saving', composite: true, mandatory: true },
  { id: 'CCO2', no: 5, cat: '減廢', zh: 'CO₂減量指標', en: 'CO₂ reduction (materials)', sym: 'CCO2', k: 19.40, c: 1.5, cap: 8, base: 0.82, higher: false },
  { id: 'PI', no: 6, cat: '減廢', zh: '廢棄物減量指標', en: 'Construction waste reduction', sym: 'PI', k: 13.13, c: 1.5, cap: 8, base: 3.30, higher: false },
  { id: 'IE', no: 7, cat: '健康', zh: '室內環境指標', en: 'Indoor environment', sym: 'IE', k: 18.67, c: 1.5, cap: 12, base: 60, higher: true },
  { id: 'WI', no: 8, cat: '健康', zh: '水資源指標', en: 'Water resources', sym: 'WI', k: 2.50, c: 1.5, cap: 8, base: 2.0, higher: true, mandatory: true },
  { id: 'GI', no: 9, cat: '健康', zh: '污水垃圾改善指標', en: 'Sewage & garbage', sym: 'GI', k: 5.15, c: 1.5, cap: 5, base: 10, higher: true },
];
// 日常節能 sub-scores (RS41–RS46)
export const EEWH_ENERGY = {
  RS41: { zh: '外殼節能 EEV', en: 'Envelope efficiency EEV', cap: 9 },   // e·(0.80−EEV)/0.80 + 2.0
  RS42: { zh: '外牆隔熱 Uaw', en: 'Wall insulation Uaw', cap: 4 },        // 4.0·(3.0−Uaw)
  RS43: { zh: '玻璃隔熱 Uaf', en: 'Glazing insulation Uaf', cap: 4 },     // 2.0·(5.5−Uaf)
  RS44: { zh: '空調節能 EAC', en: 'HVAC efficiency EAC', cap: 6 },        // 10.0·(0.80−EAC)/0.80 + 1.5
  RS45: { zh: '照明節能 EL', en: 'Lighting efficiency EL', cap: 5 },      // 10.5·(0.70−EL)/0.70 + 1.5
  RS46: { zh: '固定耗能設備', en: 'Fixed energy equipment', cap: 4 },     // Σ Eqi·Ui
};
export const EEWH_LEVELS = [
  { zh: '鑽石級', en: 'Diamond', full: 64, exempt: 58 },
  { zh: '黃金級', en: 'Gold', full: 53, exempt: 48 },
  { zh: '銀級', en: 'Silver', full: 45, exempt: 41 },
  { zh: '銅級', en: 'Bronze', full: 37, exempt: 34 },
  { zh: '合格級', en: 'Certified', full: 20, exempt: 18 },
];
export function defaultEewh() {
  return {
    bdExempt: true,
    design: Object.fromEntries(EEWH.filter((x) => !x.composite).map((x) => [x.id, x.base])),
    base: Object.fromEntries(EEWH.filter((x) => !x.composite).map((x) => [x.id, x.base])),
    e: 15, countUawUaf: false, EAC: 0.8, EL: 0.7, Eq: 0, sewageOk: true, waterOk: true,
  };
}
const clamp = (v, cap) => Math.max(0, Math.min(cap, v));

export function scoreEewh(inp, code) {
  const rows = [];
  for (const ind of EEWH) {
    if (ind.composite) continue;
    if (ind.exemptable && inp.bdExempt) { rows.push({ ...ind, exempt: true, RS: 0 }); continue; }
    const d = +inp.design[ind.id], b = +inp.base[ind.id];
    const R = b ? (ind.higher ? (d - b) / b : (b - d) / b) : 0;
    rows.push({ ...ind, design: d, baseVal: b, R, RS: clamp(ind.k * R + ind.c, ind.cap), formula: `${ind.k}×R+${ind.c}` });
  }
  // 日常節能
  const EEV = code?.EEV ?? null;
  const sub = {
    RS41: EEV == null ? 0 : clamp(inp.e * (0.80 - EEV) / 0.80 + 2.0, 9),
    RS42: inp.countUawUaf && code ? clamp(4.0 * (3.0 - code.Uaw), 4) : 0,
    RS43: inp.countUawUaf && code ? clamp(2.0 * (5.5 - code.Uaf), 4) : 0,
    RS44: clamp(10.0 * (0.80 - inp.EAC) / 0.80 + 1.5, 6),
    RS45: clamp(10.5 * (0.70 - inp.EL) / 0.70 + 1.5, 5),
    RS46: clamp(+inp.Eq || 0, 4),
  };
  const RS4 = Object.values(sub).reduce((a, b) => a + b, 0);
  const energyPass = EEV != null && EEV <= 0.80 && inp.EAC <= 0.80 && inp.EL <= 0.70;
  const energyRow = { ...EEWH[3], RS: RS4, sub, EEV, energyPass };
  rows.splice(3, 0, energyRow);
  const RS = rows.reduce((a, r) => a + r.RS, 0);
  const waterRow = rows.find((r) => r.id === 'WI');
  const waterPass = inp.waterOk && waterRow.design >= waterRow.baseVal;
  const mandatoryPass = energyPass && waterPass && inp.sewageOk;
  const key = inp.bdExempt ? 'exempt' : 'full';
  const lvl = EEWH_LEVELS.find((l) => RS >= l[key]) || null;
  const next = [...EEWH_LEVELS].reverse().find((l) => RS < l[key]) || null;
  return { rows, RS, level: mandatoryPass ? lvl : null, rawLevel: lvl, next, toNext: next ? next[key] - RS : 0, mandatoryPass, energyPass, waterPass, key };
}

// ------------------------------------------------------------------ LEED v5 BD+C: New Construction
export const LEED = [
  { cat: 'IP', zh: '整合流程、規劃與評估', en: 'Integrative Process, Planning & Assessments', items: [
    ['IPp1', 'Climate Resilience Assessment', 0], ['IPp2', 'Human Impact Assessment', 0], ['IPp3', 'Carbon Assessment', 0], ['IPc1', 'Integrative Design Process', 1]] },
  { cat: 'LT', zh: '區位與交通', en: 'Location & Transportation', items: [
    ['LTc1', 'Sensitive Land Protection', 1], ['LTc2', 'Equitable Development', 2], ['LTc3', 'Compact and Connected Development', 6], ['LTc4', 'Transportation Demand Management', 4], ['LTc5', 'Electric Vehicles', 2]] },
  { cat: 'SS', zh: '永續基地', en: 'Sustainable Sites', items: [
    ['SSp1', 'Minimize Site Disturbance', 0], ['SSc1', 'Biodiverse Habitat', 2], ['SSc2', 'Accessible Outdoor Space', 1], ['SSc3', 'Rainwater Management', 3], ['SSc4', 'Enhanced Resilient Site Design', 2], ['SSc5', 'Heat Island Reduction', 2], ['SSc6', 'Light Pollution Reduction', 1]] },
  { cat: 'WE', zh: '用水效率', en: 'Water Efficiency', items: [
    ['WEp1', 'Water Metering and Reporting', 0], ['WEp2', 'Minimum Water Efficiency', 0], ['WEc1', 'Water Metering and Leak Detection', 1], ['WEc2', 'Enhanced Water Efficiency', 8]] },
  { cat: 'EA', zh: '能源與大氣', en: 'Energy & Atmosphere', items: [
    ['EAp1', 'Operational Carbon Projection and Decarbonization Plan', 0], ['EAp2', 'Minimum Energy Efficiency', 0], ['EAp3', 'Fundamental Commissioning', 0], ['EAp4', 'Energy Metering and Reporting', 0], ['EAp5', 'Fundamental Refrigerant Management', 0],
    ['EAc1', 'Electrification', 5], ['EAc2', 'Reduce Peak Thermal Loads', 5], ['EAc3', 'Enhanced Energy Efficiency', 10], ['EAc4', 'Renewable Energy', 5], ['EAc5', 'Enhanced Commissioning', 4], ['EAc6', 'Grid Interactive', 2], ['EAc7', 'Enhanced Refrigerant Management', 2]] },
  { cat: 'MR', zh: '材料與資源', en: 'Materials & Resources', items: [
    ['MRp1', 'Planning for Zero Waste Operations', 0], ['MRp2', 'Quantify and Assess Embodied Carbon', 0], ['MRc1', 'Building and Materials Reuse', 3], ['MRc2', 'Reduce Embodied Carbon', 6], ['MRc3', 'Low-Emitting Materials', 2], ['MRc4', 'Building Product Selection and Procurement', 5], ['MRc5', 'Construction and Demolition Waste Diversion', 2]] },
  { cat: 'EQ', zh: '室內環境品質', en: 'Indoor Environmental Quality', items: [
    ['EQp1', 'Construction Management', 0], ['EQp2', 'Fundamental Air Quality', 0], ['EQp3', 'No Smoking or Vehicle Idling', 0], ['EQc1', 'Enhanced Air Quality', 1], ['EQc2', 'Occupant Experience', 7], ['EQc3', 'Accessibility and Inclusion', 1], ['EQc4', 'Resilient Spaces', 2], ['EQc5', 'Air Quality Testing and Monitoring', 2]] },
  { cat: 'PR', zh: '專案優先', en: 'Project Priorities', items: [['PRc1', 'Project Priorities', 9], ['PRc2', 'LEED AP', 1]] },
];
export const LEED_LEVELS = [{ en: 'Platinum', zh: '白金級', min: 80 }, { en: 'Gold', zh: '金級', min: 60 }, { en: 'Silver', zh: '銀級', min: 50 }, { en: 'Certified', zh: '認證級', min: 40 }];
export function defaultLeed() { return { pts: {}, prereq: {}, auto: { EAc2: true, EAc3: true }, platRenewable100: false, platEC20: false, eac2Opts: 0 }; }

// EAc2 Option 4 Path 1 (peak heating + cooling per treated floor area, NC: 50/38/25 W/m²) + Options 1–3 (1 pt each)
export function eac2FromSim(results) {
  if (!results) return null;
  const pli = (results.peakCool + results.peakHeat) / results.area;
  const pts = pli <= 25 ? 3 : pli <= 38 ? 2 : pli <= 50 ? 1 : 0;
  return { pli, pts };
}
// EAc3 Option 2 Path 1 table: 3 % → 1 pt … 30 % → 10 pts (here: % reduction of simulated site energy vs the pinned baseline)
export function eac3FromBaseline(results, baseline) {
  if (!results || !baseline || baseline.mode !== results.mode || !baseline.elec) return null;
  const red = 1 - results.elec / baseline.elec;
  return { red, pts: Math.max(0, Math.min(10, Math.floor((red * 100 + 1e-9) / 3))) };
}

export function scoreLeed(inp, auto) {
  const cats = LEED.map((c) => {
    const items = c.items.map(([id, name, max]) => {
      const pre = max === 0;
      let pts = pre ? 0 : Math.min(max, Math.max(0, +inp.pts[id] || 0));
      let src = 'manual';
      if (id === 'EAc2' && inp.auto.EAc2 && auto.eac2) { pts = Math.min(5, auto.eac2.pts + (+inp.eac2Opts || 0)); src = 'auto'; }
      if (id === 'EAc3' && inp.auto.EAc3 && auto.eac3) { pts = auto.eac3.pts; src = 'auto'; }
      return { id, name, max, pre, pts, done: pre ? !!inp.prereq[id] : null, src };
    });
    return { ...c, items, pts: items.reduce((a, i) => a + i.pts, 0), max: items.reduce((a, i) => a + i.max, 0) };
  });
  const total = cats.reduce((a, c) => a + c.pts, 0);
  const prereqs = cats.flatMap((c) => c.items.filter((i) => i.pre));
  const prereqOk = prereqs.every((p) => p.done);
  const get = (id) => cats.flatMap((c) => c.items).find((i) => i.id === id)?.pts || 0;
  const platinumReqs = [
    { id: 'EAc1', text: 'EAc1 Electrification: 5 points', ok: get('EAc1') >= 5 },
    { id: 'EAc3', text: 'EAc3 Enhanced Energy Efficiency: 8 points', ok: get('EAc3') >= 8 },
    { id: 'EAc4', text: 'EAc4 Renewable Energy: 100 % of site energy use', ok: !!inp.platRenewable100 },
    { id: 'MRc2', text: 'MRc2 Reduce Embodied Carbon: 20 % reduction', ok: !!inp.platEC20 },
  ];
  let level = LEED_LEVELS.find((l) => total >= l.min) || null;
  if (level?.en === 'Platinum' && !platinumReqs.every((x) => x.ok)) level = LEED_LEVELS[1];
  if (!prereqOk) level = null;
  const next = [...LEED_LEVELS].reverse().find((l) => total < l.min) || null;
  return { cats, total, prereqOk, prereqs, platinumReqs, level, next, toNext: next ? next.min - total : 0 };
}
