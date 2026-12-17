// Excel (.xlsx) workbook of the code calculation, EEWH and LEED assessment (SheetJS, global XLSX).
// Key results are written as live Excel formulas referencing the input cells, so the workbook can be audited.
import { CITIES, ZONE_ZH, EZONES, CATEGORIES, DIR_ZH } from './codecheck.js';
import { EEWH, EEWH_ENERGY, EEWH_LEVELS, LEED_LEVELS } from './greenrating.js';
import { CATEGORIES as CONS_CAT, consProps, glazingProps } from './materials.js';

const R = (v, d = 3) => (v == null || !isFinite(v) ? null : +(+v).toFixed(d));

function sheet(rows, widths) {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  if (widths) ws['!cols'] = widths.map((w) => ({ wch: w }));
  return ws;
}
// set a formula cell (A1 address) with its cached value
function F(ws, addr, f, v) { ws[addr] = { t: typeof v === 'string' ? 's' : 'n', f, v }; }

export function buildWorkbook({ code, eewh, leed, lib, settings, results, projectName, ifcName }) {
  if (!window.XLSX) throw new Error('Excel library (SheetJS) not loaded — check the internet connection.');
  const wb = XLSX.utils.book_new();
  const today = new Date().toLocaleString();
  const city = CITIES[code.city];

  // ---------------------------------------------------------------- 1. 摘要 Summary
  const sum = [
    ['建築物節約能源設計技術規範 — 外殼節能檢討 / Building energy code check'],
    ['專案 Project', projectName || '', '模型 Model', ifcName || ''],
    ['產生時間 Generated', today],
    ['氣候分區 Climate zone', `${ZONE_ZH[code.zone]} (${city.zh} ${city.en})`, '海拔 Altitude (m)', R(code.alt, 1)],
    ['建築類別 Category', `${CATEGORIES[code.category].zh} ${CATEGORIES[code.category].en}`, '耗能特性分區 Energy zone', `${EZONES[code.ezone].zh} ${EZONES[code.ezone].en}`],
    [],
    ['類別 Group', '指標 Index', '名稱 Name', '計算值 Value', '條件', '基準值 Limit', '單位 Unit', '判定 Result', 'EVmin 極限值', '備註 Note'],
  ];
  const groupZh = { basic: '基本門檻 Basic', item: '分項規範 Itemized', total: '總量規範 Total', altitude: '海拔800m以上 ≥800 m' };
  for (const c of code.checks) {
    sum.push([groupZh[c.group], c.key.replace('Uaw35', 'Uaw'), `${c.zh} ${c.en}`, R(c.value, 3), c.op, c.limit, c.unit,
      c.pass == null ? '不適用 N/A' : c.pass ? '合格 Pass' : '不合格 Fail', c.evmin, c.note]);
  }
  sum.push([]);
  const v = code.verdict;
  if ('item' in v) sum.push(['結論 Verdict', '分項規範 Itemized path', v.item ? '合格 Pass' : '不合格 Fail'], ['', '總量規範 Total path', v.total ? '合格 Pass' : '不合格 Fail'],
    ['', '海拔 800 m 以下可擇一規範適用 (§5.1) — either path may be used below 800 m']);
  else sum.push(['結論 Verdict', '海拔 800 m 以上規範', v.altitude ? '合格 Pass' : '不合格 Fail']);
  sum.push([], ['假設 Assumptions', 'Ki = 1.0（外遮陽未計，規範允許之簡化）；Vac = ' + code.Vac + '；η 以玻璃 SHGC 代入；U 值依「材料與構造」分層構造計算（含表面熱阻）；外周區以外牆 5 m 內計，屋頂層全區計入；非空調區未扣除。']);
  XLSX.utils.book_append_sheet(wb, sheet(sum, [18, 16, 34, 12, 6, 12, 12, 14, 12, 40]), '摘要 Summary');

  // ---------------------------------------------------------------- 2. 外殼部位 Envelope parts
  const pr = [['熱區 Zone', '樓層 Level', '部位 Surface', '類型 Type', '方位 Dir', '面積 A (m²)', 'U (W/m²K)', 'η', 'Ki', 'U·A (W/K)', 'η·A·Ki', '構造 Construction']];
  code.parts.forEach((p) => pr.push([p.zone, p.level, p.surface, p.type, p.dir, R(p.A, 3), R(p.U, 4), p.type === 'window' ? R(p.eta, 3) : null, p.type === 'window' ? p.K : null, null, null, p.cons]));
  const wsP = sheet(pr, [12, 8, 22, 12, 6, 12, 10, 7, 6, 12, 10, 40]);
  code.parts.forEach((p, i) => {
    const row = i + 2;
    F(wsP, `J${row}`, `F${row}*G${row}`, R(p.UA, 3));
    F(wsP, `K${row}`, p.type === 'window' ? `F${row}*H${row}*I${row}` : '0', R(p.etaAK, 3));
  });
  XLSX.utils.book_append_sheet(wb, wsP, '外殼部位 Envelope');

  // ---------------------------------------------------------------- 3. 方位彙總 Orientation
  const or = [['方位 Dir', '名稱', '牆 Wall (m²)', '窗 Window (m²)', '屋頂 Roof (m²)', 'Σ U·A', 'Σ η·A·Ki', 'Σ U·A 不透光', '外周區 AFp (m²)', 'IHk', 'fk', 'Mk', 'Mk·IHk']];
  code.byDir.forEach((b) => or.push([b.dir, DIR_ZH[b.dir], R(b.wall, 2), R(b.win, 2), R(b.roof, 2), R(b.UA, 2), R(b.etaAK, 3), R(b.opaqueUA, 2), R(b.AFp, 1), b.IH, b.fk, null, null]));
  const wsO = sheet(or, [8, 8, 12, 12, 12, 12, 12, 14, 14, 10, 8, 10, 10]);
  code.byDir.forEach((b, i) => {
    const row = i + 2;
    F(wsO, `L${row}`, `(G${row}+0.03*H${row})/'ENVLOAD'!C3`, R(b.Mk, 5));
    F(wsO, `M${row}`, `L${row}*J${row}`, R(b.MkIH, 4));
  });
  XLSX.utils.book_append_sheet(wb, wsO, '方位彙總 Orientation');

  // ---------------------------------------------------------------- 4. ENVLOAD
  const e = code.env, ez = EZONES[code.ezone];
  const en = [
    ['ENVLOAD 計算 (公式 13–20) — ' + ez.zh + ' ' + ez.en],
    ['項目 Item', '符號', '數值 Value', '單位', '公式 / 來源'],
    ['外周區空調樓地板面積 Perimeter AC floor area', 'AFmp', R(code.areas.AFmp, 1), 'm²', '外牆 5 m 內 + 屋頂層'],
    ['外殼熱傳透 Σ(Ui·Ai)', 'ΣUA', null, 'W/K', "SUM('外殼部位 Envelope'!J:J)"],
    ['外殼熱損失係數 Lm', 'Lm', null, 'W/m²K', '(19) ΣUA / AFmp'],
    ['冷房度時 Cooling degree-hours', 'DH', code.DH, '1000Kh/yr', `表7 ${city.zh}`],
    ['Σ(Mmk·IHk)', 'ΣMIH', null, 'kWh/m²yr', "SUM('方位彙總 Orientation'!M:M)"],
    ['回歸係數 a1', 'a1', e.a1, 'kWh/m²yr', '表6'],
    ['回歸係數 a2', 'a2', e.a2, '–', '表6'],
    ['回歸係數 a3', 'a3', e.a3, '–', '表6'],
    ['自然通風空調節能率 Vac', 'Vac', code.Vac, '–', '附錄三（簡化 = 1.0）'],
    ['建築外殼耗能量 ENVLOAD', 'ENVLOAD', null, 'kWh/m²yr', '(16) a1+(a2·Lm·DH+a3·ΣMIH)·Vac'],
    ['基準值 ENVLOADs', 'ENVLOADs', e.ENVLOADs, 'kWh/m²yr', '表5.a'],
    ['外殼節能極限值 EVmin', 'EVmin', null, 'kWh/m²yr', 'ENVLOADms − (ENVLOADms − a1)/2'],
    ['外殼節能效率 EEV', 'EEV', null, '–', 'ENVLOAD / ENVLOADs'],
    ['判定 Result', '', null, '', 'ENVLOAD < ENVLOADs'],
  ];
  const wsE = sheet(en, [40, 10, 14, 12, 40]);
  F(wsE, 'C4', "SUM('外殼部位 Envelope'!J:J)", R(e.sumUA, 2));
  F(wsE, 'C5', 'C4/C3', R(e.Lm, 4));
  F(wsE, 'C7', "SUM('方位彙總 Orientation'!M:M)", R(e.sumMIH, 3));
  F(wsE, 'C12', 'C8+(C9*C5*C6+C10*C7)*C11', R(e.ENVLOAD, 2));
  F(wsE, 'C14', 'C13-(C13-C8)/2', R(e.EVmin, 1));
  F(wsE, 'C15', 'C12/C13', R(e.EEV, 4));
  F(wsE, 'C16', 'IF(C12<C13,"合格 Pass","不合格 Fail")', e.ENVLOAD < e.ENVLOADs ? '合格 Pass' : '不合格 Fail');
  XLSX.utils.book_append_sheet(wb, wsE, 'ENVLOAD');

  // ---------------------------------------------------------------- 5. Req / AWSG / 平均值
  const q = code.req, a = code.awsg;
  const rq = [
    ['平均熱傳透率與其他指標 / Averages and other indices'],
    ['項目 Item', '數值', '單位', '說明'],
    ['外牆不透光面積 Awall', R(code.areas.Awall, 1), 'm²'], ['開窗面積 Awin', R(code.areas.Awin, 1), 'm²'], ['屋頂面積 Aroof', R(code.areas.Aroof, 1), 'm²'],
    ['立面開窗率 WR', R(code.WR, 4), '–', 'ΣAg / ΣAe'], ['外牆平均熱傳透率 Uaw', R(code.Uaw, 3), 'W/m²K'], ['窗平均熱傳透率 Uaf', R(code.Uaf, 3), 'W/m²K'],
    ['屋頂平均熱傳透率 Uar', R(code.Uar, 3), 'W/m²K'], ['窗平均遮陽係數 SF', R(code.SF, 4), '–', 'Σ(η·Ki·A)/ΣA'],
    [], ['住宿類 Req (公式 21–26)'], ['等價開窗面積 Aeq', R(q.Aeq, 2), 'm²', 'Σ Agi·fk·Ki × Vac'], ['外殼總面積 Aen', R(q.Aen, 2), 'm²', '立面 + 屋頂 (Ab = 0)'],
    ['Req', R(q.Req, 4), '–'], ['Reqs', q.Reqs, '–', '北 13% / 中 15% / 南 18%'],
    [], ['學校 / 大型空間 AWSG (公式 27–29)'], ['AWSG', R(a.AWSG, 2), 'kWh/m²yr'], ['AWSGs', R(a.AWSGs, 2), 'kWh/m²yr', a.school ? '學校類 (η = 1.0)' : '大型空間類 (表9, AWR)'], ['AWR', R(a.AWR, 4), '–'],
  ];
  XLSX.utils.book_append_sheet(wb, sheet(rq, [34, 14, 12, 34]), '指標 Indices');

  // ---------------------------------------------------------------- 6. 構造 Constructions
  const cs = [['類別 Category', '構造 Construction', 'U (W/m²K)', 'κ (kJ/m²K)', '質量 kg/m²', '層 Layers (outside → inside)']];
  for (const [cat, id] of Object.entries(lib.assign)) {
    if (CONS_CAT[cat]?.glazing) { const g = glazingProps(lib, id); cs.push([CONS_CAT[cat].label, g?.name, g?.U, null, null, `SHGC ${g?.shgc}, VT ${g?.vt}, Rvi ${g?.rvi}`]); continue; }
    const c = lib.constructions[id], p = consProps(lib, id);
    if (!c) continue;
    cs.push([CONS_CAT[cat]?.label || cat, c.name, R(p.U, 3), R(p.C, 1), R(p.mass, 0), c.layers.map((l) => { const m = lib.materials[l.m]; return m?.noMass ? `${m.name} (R ${m.R})` : `${m?.name} ${R(l.t * 1000, 1)}mm`; }).join(' | ')]);
  }
  XLSX.utils.book_append_sheet(wb, sheet(cs, [24, 40, 10, 10, 10, 90]), '構造 Constructions');

  // ---------------------------------------------------------------- 7. EEWH
  const ew = [['EEWH 綠建築分級評估 (公式依綠建築評估手冊分級評估表格式；請以最新版手冊核對)'], ['#', '指標 Indicator', '類別', '設計值 Design', '基準值 Base', '變距 R', '係數 k', '常數 c', '上限 Cap', '得分 RSi']];
  let row = 3;
  const rsCells = [];
  for (const x of eewh.rows) {
    if (x.composite) {
      const subs = Object.entries(x.sub);
      ew.push([x.no, `${x.zh} ${x.en}`, x.cat, x.EEV != null ? R(x.EEV, 3) : null, 0.8, null, null, null, 32, null]);
      const head = row; row++;
      subs.forEach(([k, val]) => { ew.push(['', `  ${k} ${EEWH_ENERGY[k].zh}`, '', null, null, null, null, null, EEWH_ENERGY[k].cap, R(val, 2)]); row++; });
      rsCells.push(`J${head}`);
      ew._energy = { head, from: head + 1, to: head + subs.length };
      continue;
    }
    if (x.exempt) { ew.push([x.no, `${x.zh} ${x.en}`, x.cat, '免評估 exempt', null, null, null, null, x.cap, 0]); rsCells.push(`J${row}`); row++; continue; }
    ew.push([x.no, `${x.zh} ${x.en}`, x.cat, x.design, x.baseVal, null, x.k, x.c, x.cap, null]);
    ew._rows = ew._rows || []; ew._rows.push({ row, x });
    rsCells.push(`J${row}`); row++;
  }
  ew.push([], ['', '總分 RS = ΣRSi', '', '', '', '', '', '', '', null], ['', '等級 Level', '', '', '', '', '', '', '', null],
    ['', eewh.mandatoryPass ? '必要指標合格 (日常節能、水資源、污水)' : '必要指標未合格 — 不得取得標章', '', '', '', '', '', '', '', '']);
  const wsW = sheet(ew, [5, 42, 6, 14, 12, 10, 8, 8, 8, 10]);
  for (const { row: rr, x } of ew._rows || []) {
    F(wsW, `F${rr}`, x.higher ? `(D${rr}-E${rr})/E${rr}` : `(E${rr}-D${rr})/E${rr}`, R(x.R, 4));
    F(wsW, `J${rr}`, `MAX(0,MIN(I${rr},G${rr}*F${rr}+H${rr}))`, R(x.RS, 2));
  }
  if (ew._energy) F(wsW, `J${ew._energy.head}`, `SUM(J${ew._energy.from}:J${ew._energy.to})`, R(eewh.rows.find((x) => x.composite).RS, 2));
  const tot = row + 1, lvl = row + 2;
  F(wsW, `J${tot}`, rsCells.join('+'), R(eewh.RS, 2));
  const th = EEWH_LEVELS.map((l) => [l[eewh.key], `${l.zh} ${l.en}`]);
  F(wsW, `J${lvl}`, th.reduceRight((acc, [t, n]) => `IF(J${tot}>=${t},"${n}",${acc})`, '"未達合格 Below certified"'), eewh.rawLevel ? `${eewh.rawLevel.zh} ${eewh.rawLevel.en}` : '未達合格 Below certified');
  XLSX.utils.book_append_sheet(wb, wsW, 'EEWH');

  // ---------------------------------------------------------------- 8. LEED v5
  const lr = [['LEED v5 BD+C: New Construction — estimated scorecard (USGBC, Nov 2025 / Feb 2026 edition)'], ['類別 Category', '代號 Credit', '名稱 Name', '上限 Max', '得分 Points / 先決條件', '來源 Source']];
  const ptRows = [];
  let lrow = 3;
  for (const c of leed.cats) {
    for (const i of c.items) {
      lr.push([`${c.cat} ${c.en}`, i.id, i.name, i.pre ? 'Required' : i.max, i.pre ? (i.done ? '✓ Done' : '✗ Missing') : i.pts, i.src === 'auto' ? 'Auto (simulation)' : '']);
      if (!i.pre) ptRows.push(`E${lrow}`);
      lrow++;
    }
  }
  lr.push([], ['', '', '總分 Total', 110, null], ['', '', '等級 Level', '', null], ['', '', '先決條件 Prerequisites', '', leed.prereqOk ? '全部完成 All met' : '未完成 Missing']);
  const wsL = sheet(lr, [36, 8, 48, 10, 18, 18]);
  const lt = lrow + 1, ll = lrow + 2;
  F(wsL, `E${lt}`, `SUM(${ptRows[0]}:${ptRows[ptRows.length - 1]})`, leed.total);
  F(wsL, `E${ll}`, LEED_LEVELS.slice().reverse().reduce((acc, l) => `IF(E${lt}>=${l.min},"${l.en}",${acc})`, '"Not certified"'), leed.level ? leed.level.en : 'Not certified');
  XLSX.utils.book_append_sheet(wb, wsL, 'LEED v5');

  // ---------------------------------------------------------------- 9. Simulation (optional)
  if (results) {
    const sr = [['EnergyPlus 模擬結果 / Simulation results (' + results.mode + ')'], ['項目', '數值', '單位'],
      ['空調面積 Conditioned area', R(results.area, 1), 'm²'], ['尖峰冷房 Peak cooling', R(results.peakCool / 1000, 1), 'kW'], ['尖峰暖房 Peak heating', R(results.peakHeat / 1000, 1), 'kW']];
    if (results.mode === 'annual') sr.push(['EUI', R(results.eui, 2), 'kWh/m²yr'], ['用電 Site electricity', R(results.elec / 1000, 2), 'MWh'], ['冷房負荷 Cooling load', R(results.totals.coolingLoad / 1000, 2), 'MWh'], ['暖房負荷 Heating load', R(results.totals.heatingLoad / 1000, 2), 'MWh']);
    if (results.breakdown) { sr.push([], ['構件 Component', '得熱 Gain (MWh)', '失熱 Loss (MWh)']); for (const [k, b] of Object.entries(results.breakdown)) sr.push([k, R(b.gain / 1000, 2), R(b.loss / 1000, 2)]); }
    XLSX.utils.book_append_sheet(wb, sheet(sr, [34, 14, 14]), '模擬 Simulation');
  }
  return wb;
}
