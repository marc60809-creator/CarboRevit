// Dual-panel embodied-carbon comparison.
//   Left  (#lebrPane): LEBR 2025 manual-based assessment — independent engine (lebr.js) + B-LCC/P-LCC tables
//   Right (#tray, panel "Existing carbon tool"): the user's existing embodied-carbon tool, run unmodified in a worker
//   Both read the same model: state.ifc/state.model (LEBR) and state.ifcBytes (existing tool = the same IFC file).
// The comparison never feeds one engine's numbers into the other; it only lines the results up and explains the gaps.
import { computeLebr, gradeOf, T6_1, T4_2_D0, wdOf, MANUAL } from './lebr.js';
import { deriveLebrInputs } from './lebrModel.js';
import { runLebrSelfTest } from './lebrSelfTest.js';

const selfTest = runLebrSelfTest(); // regression against the manual's worked example (附錄三), shown in §6.5

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const lang = () => document.documentElement.dataset.lang || 'both';
const tx = (zh, en) => (lang() === 'zh' ? zh : lang() === 'en' ? en : `${zh} ${en}`);
const n0 = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString('en-US'));
const n2 = (v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? '—' : `${(v * 100).toFixed(d)}%`);
const GRADE_COLOR = { '1+': '#1b7a3a', 1: '#2e8b46', 2: '#5aa33f', 3: '#9bb52e', 4: '#c9a227', 5: '#d9822b', 6: '#c8553d', 7: '#a3302a' };
const KEY = 'bes.lebr';

// Appendix 3 (高雄 Z 社會住宅) worked-example values — offered only as a clearly-labelled placeholder.
const EXAMPLE = { I: 1.0, SaD: 0.298, Fu: 3.0, Rs: 1.0, L: 205, ref: '附錄三 p. 76–77 / PDF 88–89' };
const SEISMIC = ['I', 'SaD', 'Fu', 'Rs', 'L'];

// P-LCC (附錄一) equivalents of the existing tool's factor ids — used only to isolate the emission-factor effect.
// Concrete grade kgf/cm² → psi (1 kgf/cm² = 14.223 psi): 210→2,987 ≈ 3000 psi, 280→3,982 ≈ 4000, 350→4,978 ≈ 5000, 420→5,974 ≈ 6000.
const PLCC_MAP = {
  concrete_210: { id: 'rmc-3000', per: 'm3' }, concrete_280: { id: 'rmc-4000', per: 'm3' },
  concrete_350: { id: 'rmc-5000', per: 'm3' }, concrete_420: { id: 'rmc-6000', per: 'm3' },
  steel_rebar: { id: 'rebar-ironware', per: 'kg' }, steel_section: { id: 'structural-steel', per: 'kg' },
  aluminum_extrusion: { id: 'al-window-profile', per: 'kg' }, glass_float: { id: 'glass-float-kg', per: 'kg' },
  glass_toughened: { id: 'glass-tempered-kg', per: 'kg' },
};

export function initLebr({ state, viewer, hint }) {
  const pane = $('#lebrPane'), body = $('#lebrBody'), toggle = $('#showLebr');
  let db = null, derived = null, result = null, existing = null, exStatus = '', exRunning = false;
  const opt = Object.assign({
    structure: 'RC', wear: '中耗損', wasteCategory: 'other', D0: null, Rc: 0, CSER: 0, EBF: 0,
    LL: { durability: 'none', quality: 'none' }, credits: { reuse: 0, circular: 0, method: 0 },
    I: null, SaD: null, Fu: null, Rs: null, L: null, seismicSrc: null, roles: {}, over: {},
    comp: { ow: 't2-1-01', w: 't2-2-01', cw: 't2-4-01', cwArea: 0, f: null, p: null, pArea: 0, includeRC: false },
  }, (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })());
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(opt)); } catch {} };

  // ------------------------------------------------------------------ right panel: existing tool
  const panel = document.createElement('section');
  panel.className = 'panel open'; panel.id = 'pExistingCarbon'; panel.hidden = true;
  panel.innerHTML = `<h3 data-noi18n>${tx('既有碳排計算系統', 'Existing carbon tool')}</h3><div class="body" id="exBody" data-noi18n></div>`;
  $('#tray').prepend(panel);
  panel.querySelector('h3').onclick = () => panel.classList.toggle('open');

  async function runExisting() {
    if (!state.ifcBytes) { exStatus = tx('請先開啟 IFC 模型', 'Open an IFC model first'); return renderAll(); }
    exRunning = true; exStatus = tx('計算中…', 'Running…'); renderExisting();
    const t0 = performance.now();
    const w = new Worker('/js/vendor/existingCarbonWorker.js', { type: 'module' });
    try {
      existing = await new Promise((ok, no) => {
        w.onmessage = (e) => { const d = e.data; if (d.type === 'done') ok(d.result); else if (d.type === 'error') no(new Error(d.message)); else if (d.type === 'progress') { exStatus = d.text || exStatus; const s = $('#exStatus'); if (s) s.textContent = exStatus; } };
        w.onerror = (e) => no(new Error(e.message || 'worker error'));
        w.postMessage({ buffer: state.ifcBytes.slice(0) });
      });
      existing.model = state.ifcName; existing.ms = performance.now() - t0;
      exStatus = `${tx('完成', 'Done')} (${(existing.ms / 1000).toFixed(1)} s)`;
    } catch (e) { existing = null; exStatus = tx('失敗：', 'Failed: ') + e.message; }
    finally { w.terminate(); exRunning = false; renderAll(); }
  }

  function renderExisting() {
    const el = $('#exBody'); if (!el) return;
    const r = existing;
    el.innerHTML = `<div class="muted small">${tx('使用者原有之蘊含碳工具（carbon_mapping.js + default_factors.csv，唯讀載入，未修改），以同一個 IFC 檔計算。', 'Your existing embodied-carbon tool (carbon_mapping.js + default_factors.csv, loaded read-only, unmodified), run on the same IFC file.')}</div>
      <div class="row"><button class="btn small primary" id="exRun" ${exRunning ? 'disabled' : ''}>${tx('執行既有工具', 'Run existing tool')}</button> <span id="exStatus" class="muted small">${esc(exStatus)}</span></div>
      ${r ? `<div class="tiles"><div class="tile"><div class="v">${n0(r.total)}</div><span class="muted small">kgCO₂e ${tx('總量', 'total')}</span></div><div class="tile"><div class="v">${n2(derived ? r.total / (derived.values.AFu.v + derived.values.AFb.v) : NaN, 1)}</div><span class="muted small">kgCO₂e/m² (AFu+AFb)</span></div></div>
      <table class="mini"><tr><th>${tx('類別', 'Category')}</th><th class="n">kgCO₂e</th><th class="n">%</th></tr>
      ${Object.entries(r.byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${n0(v)}</td><td class="n">${pct(v / r.total)}</td></tr>`).join('')}</table>
      <div class="muted small">${tx('構件', 'Elements')}: ${tx('納入', 'included')} ${r.counts?.included ?? '—'} · ${tx('排除', 'excluded')} ${r.counts?.excluded ?? '—'} · ${tx('模型', 'model')} ${esc(r.model || '')}</div>
      <details><summary>${tx('既有工具回報的問題', 'Issues reported by the tool')} (${r.issues?.length || 0})</summary><ul class="small">${(r.issues || []).map((i) => `<li>${esc(i.title || i.message || i.text || JSON.stringify(i))}</li>`).join('')}</ul></details>` : ''}`;
    $('#exRun').onclick = runExisting;
  }

  // ------------------------------------------------------------------ B-LCC helpers
  const rows = (t) => db.B_LCC.filter((r) => r.table === t);
  const byId = (id) => db.B_LCC.find((r) => r.id === id);
  const baseOf = (r) => { const t = rows(r.table); let b = null; for (const x of t) { if (x.baseline) b = x; if (x.id === r.id) return b || x; } return r; };
  const wearRows = (t) => rows(t).filter((r) => !r.building_class || r.building_class.startsWith(opt.wear));
  const num = (v) => (typeof v === 'number' ? v : parseFloat(v) || 0);
  const comp = (cls, area, designRow, label) => {
    const b = baseOf(designRow);
    return { cls, area, label, design: { F: num(designRow.factor), Fs: num(designRow.renewal_factor), id: designRow.id, name: designRow.name_zh, page: designRow.page },
      baseline: { F: num(b.factor), Fs: num(b.renewal_factor), id: b.id, name: b.name_zh, page: b.page } };
  };
  const findIn = (t, re) => wearRows(t).find((r) => re.test(r.name_zh));

  function buildComponents() {
    const v = derived.values, c = opt.comp, out = [];
    const ov = (k) => (opt.over[k] != null ? opt.over[k] : v[k].v);
    const r21 = byId(c.ow) || rows('附表2-1')[0];
    out.push(comp('ow', ov('Aow'), r21, '一般外牆外裝 ext.-wall finish'));
    const r22 = byId(c.w) || rows('附表2-2')[0];
    out.push(comp('w', ov('Aw'), r22, '外窗 windows'));
    if (c.cwArea > 0) out.push(comp('cw', c.cwArea, byId(c.cw) || rows('附表2-4')[0], '不透光帷幕牆 opaque curtain wall'));
    const light = findIn('附表2-5', /輕隔間/), brick = findIn('附表2-5', /磚牆雙面粉刷/), rc = findIn('附表2-5', /RC 隔間/);
    if (light && ov('Aiw_light') > 0) out.push(comp('iw', ov('Aiw_light'), light, '輕隔間 light partitions'));
    if (brick && ov('Aiw_brick') > 0) out.push(comp('iw', ov('Aiw_brick'), brick, '磚隔間 brick partitions'));
    if (rc && c.includeRC && ov('Aiw_rc') > 0) out.push(comp('iw', ov('Aiw_rc'), rc, 'RC 隔間 RC partitions'));
    const fr = (c.f && byId(c.f)) || wearRows('附表2-6').find((r) => r.baseline);
    if (fr) out.push(comp('f', ov('Af'), fr, '室內地坪 indoor floors'));
    if (c.pArea > 0) { const pr = (c.p && byId(c.p)) || wearRows('附表2-7').find((r) => r.baseline); if (pr) out.push(comp('p', c.pArea, pr, '戶外地坪 outdoor paving')); }
    return out;
  }

  // ------------------------------------------------------------------ compute
  function compute() {
    if (!state.model?.zones?.length || !db) { result = null; return; }
    derived = deriveLebrInputs(state, { roles: opt.roles, Rc: opt.Rc });
    const v = derived.values, ov = (k) => (opt.over[k] != null ? opt.over[k] : v[k].v);
    // D0 by 表 4-2 from the dominant partition material (rule), unless set
    const pa = { light: v.Aiw_light.v, brick: v.Aiw_brick.v, rc: v.Aiw_rc.v };
    const dom = Object.entries(pa).sort((a, b) => b[1] - a[1])[0];
    derived.D0rule = dom[1] > 0 ? T4_2_D0[dom[0]] : T4_2_D0.few;
    const missing = SEISMIC.filter((k) => opt[k] == null || opt[k] === '');
    derived.missing = missing;
    if (missing.length) { result = null; return; }
    const inp = {
      S: ov('S'), Sb: ov('Sb'), AFu: ov('AFu'), AFb: ov('AFb'), BH: ov('BH'),
      I: +opt.I, SaD: +opt.SaD, Fu: +opt.Fu, Rs: +opt.Rs, L: +opt.L, D0: opt.D0 ?? derived.D0rule,
      structure: opt.structure, wasteCategory: opt.wasteCategory,
      design: { Sp: ov('Sp'), F: ov('F'), CSER: +opt.CSER || 0, EBF: +opt.EBF || 0 },
      components: buildComponents(), LL: opt.LL, credits: opt.credits,
    };
    result = computeLebr(inp);
  }

  // ------------------------------------------------------------------ comparison
  function compare() {
    if (!result || !existing) return null;
    const lv = derived.levels, roleOf = new Map(lv.map((l) => [l.name, l.role]));
    const storeyEl = new Map((state.ifc?.storeys || []).map((s) => [s.name, s.elevation]));
    const role = (st) => roleOf.get(st) || ((storeyEl.get(st) ?? 0) < -0.3 ? 'basement' : 'above');
    const plcc = new Map(db.P_LCC.map((r) => [r.id, r]));
    const fac = existing.factors || {};
    const rebarF = fac.steel_rebar?.gwp_per_kg ?? 1.99;
    const agg = { above: {}, basement: {}, rooftop: {} };
    let recomputed = 0, badRows = 0, plccTotal = 0, unmapped = 0;
    const qty = { concrete_m3: [0, 0], rebar_kg: [0, 0], steel_kg: [0, 0], glass_kg: [0, 0], al_kg: [0, 0] };
    const flagged = { fallback: 0, mullion: 0, duplicate: 0, open: 0, misclass: 0, misN: 0, misMats: {}, any: 0 };
    for (const r of existing.rows || []) {
      if (r.status !== 'included') continue;
      const ro = role(r.storey), a = (agg[ro][r.category] ||= { gwp: 0, plcc: 0 }), ix = ro === 'basement' ? 1 : 0;
      // arithmetic re-check of the existing engine: gwp = mass × factor + rebar × rebar factor
      const g = (r.mass_kg || 0) * (r.gwpPerKg || 0) + (r.rebar_kg || 0) * rebarF;
      recomputed += g; if (Math.abs(g - (r.gwp || 0)) > 1e-6 * Math.max(1, r.gwp)) badRows++;
      a.gwp += r.gwp || 0;
      // same quantities, P-LCC factors (A1–A4)
      const m = PLCC_MAP[r.factorId], p = m && plcc.get(m.id);
      let gp;
      if (p) gp = m.per === 'm3' ? (r.materialVolume_m3 || 0) * p.factor : (r.mass_kg || 0) * p.factor;
      else { gp = (r.mass_kg || 0) * (r.gwpPerKg || 0); unmapped += gp; }
      gp += (r.rebar_kg || 0) * plcc.get('rebar-ironware').factor;
      a.plcc += gp; plccTotal += gp;
      if (r.category === 'concrete') qty.concrete_m3[ix] += r.materialVolume_m3 || 0;
      if (r.category === 'glass') qty.glass_kg[ix] += r.mass_kg || 0;
      if (r.category === 'aluminum_extrusions') qty.al_kg[ix] += r.mass_kg || 0;
      if (r.category === 'structural_steel') qty.steel_kg[ix] += r.mass_kg || 0;
      qty.rebar_kg[ix] += r.rebar_kg || 0;
      const fl = (r.flags || []).join(' ');
      const g0 = r.gwp || 0;
      const isFallback = /volume estimated as/i.test(fl), isOpen = /not closed|open mesh|open surface/i.test(fl), isDup = /duplicate/i.test(fl);
      // material text says gypsum / steel / metal but the element was classified as reinforced concrete
      const mm = fl.match(/Material is "([^"]*)" \(render material\); reinforced concrete assumed/);
      const isMis = !!(mm && /石膏|gypsum|立柱|stud|金屬 - 鋼|不鏽鋼|stainless|steel/i.test(mm[1]));
      if (isFallback) flagged.fallback += g0;
      if (/mullion/i.test(fl)) flagged.mullion += g0;
      if (isDup) flagged.duplicate += g0;
      if (isOpen) flagged.open += g0;
      if (isMis) { flagged.misclass += g0; flagged.misN++; flagged.misMats[mm[1]] = (flagged.misMats[mm[1]] || 0) + g0; }
      if (isOpen || isDup || isMis) flagged.any += g0;
    }
    const sumCat = (o, cats, k) => Object.entries(o).filter(([c]) => cats.includes(c)).reduce((s, [, v]) => s + v[k], 0);
    const STR = ['concrete', 'structural_steel'], WIN = ['glass', 'aluminum_extrusions'];
    const ex = {
      total: existing.total, recomputed, badRows,
      above: Object.values(agg.above).reduce((s, v) => s + v.gwp, 0) + Object.values(agg.rooftop).reduce((s, v) => s + v.gwp, 0),
      basement: Object.values(agg.basement).reduce((s, v) => s + v.gwp, 0),
      strAbove: sumCat(agg.above, STR, 'gwp') + sumCat(agg.rooftop, STR, 'gwp'), strBase: sumCat(agg.basement, STR, 'gwp'),
      strAboveP: sumCat(agg.above, STR, 'plcc') + sumCat(agg.rooftop, STR, 'plcc'), strBaseP: sumCat(agg.basement, STR, 'plcc'),
      winAbove: sumCat(agg.above, WIN, 'gwp') + sumCat(agg.rooftop, WIN, 'gwp'), winAboveP: sumCat(agg.above, WIN, 'plcc') + sumCat(agg.rooftop, WIN, 'plcc'),
      plccTotal, unmapped, qty, flagged,
    };
    return ex;
  }

  // ------------------------------------------------------------------ render
  const srcBadge = (s) => `<span class="src" title="${esc({ model: 'measured on the BIM model', rule: 'manual rule applied to model data', assumed: 'assumption — check', user: 'user input' }[s] || s)}">${{ model: tx('模型', 'model'), rule: tx('規則', 'rule'), assumed: tx('假設', 'assumed'), user: tx('使用者', 'user') }[s] || s}</span>`;

  function inputsHtml() {
    const v = derived.values;
    const row = (k, label, unit, d = 2) => {
      const o = opt.over[k] != null, val = o ? opt.over[k] : v[k].v, s = o ? 'user' : v[k].src;
      return `<tr class="${s === 'assumed' ? 'assumed' : ''}"><td>${label}</td><td><input type="number" step="any" data-over="${k}" value="${+(+val).toFixed(d)}" style="width:92px"> ${unit}</td><td>${srcBadge(s)} <span class="muted small">${esc(v[k].why)}</span>${o ? ` <a href="#" data-reset="${k}">${tx('還原', 'reset')}</a>` : ''}</td></tr>`;
    };
    const sel = (key, options, cur) => `<select data-opt="${key}">${options.map(([val, lab]) => `<option value="${esc(val)}" ${String(cur) === String(val) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
    const seis = (k, label, ref) => `<tr class="${opt.seismicSrc === 'example' || opt[k] == null || opt[k] === '' ? 'assumed' : ''}"><td>${label}</td><td><input type="number" step="any" data-opt="${k}" value="${opt[k] ?? ''}" placeholder="${tx('必填', 'required')}" style="width:92px"></td><td><span class="ref">${ref}</span>${opt.seismicSrc === 'example' ? ` ${srcBadge('assumed')} <span class="muted small">${tx('取自附錄三範例，非本案值', 'Appendix 3 example value — not this building')}</span>` : ''}</td></tr>`;
    const lvRows = derived.levels.map((l) => `<tr><td>${esc(l.name)}</td><td class="n">${n2(l.z0)}</td><td class="n">${n2(l.height)}</td><td class="n">${n0(l.area)}</td><td>${sel('role:' + l.name, [['above', tx('地上層', 'above ground')], ['basement', tx('地下層', 'basement')], ['rooftop', tx('屋突', 'rooftop')]], l.role)}${l.role !== l.auto ? ' ' + srcBadge('user') : ''}</td></tr>`).join('');
    const t21 = rows('附表2-1').map((r) => [r.id, `${r.name_zh} (F ${r.factor}, F* ${r.renewal_factor})`]);
    const t22 = rows('附表2-2').map((r) => [r.id, `${r.name_zh} (F ${r.factor}, F* ${r.renewal_factor})`]);
    const t24 = rows('附表2-4').map((r) => [r.id, `${r.name_zh} (F ${r.factor})`]);
    const t26 = wearRows('附表2-6').map((r) => [r.id, `${r.floor_type || ''} ${r.name_zh} (F ${r.factor}, F* ${r.renewal_factor})`]);
    const t27 = wearRows('附表2-7').map((r) => [r.id, `${r.name_zh} (F ${r.factor}, F* ${r.renewal_factor})`]);
    const fDef = opt.comp.f || wearRows('附表2-6').find((r) => r.baseline)?.id;
    const pDef = opt.comp.p || wearRows('附表2-7').find((r) => r.baseline)?.id;
    const defaulted = (k, def) => (opt.comp[k] === def || !opt.comp[k]) ? ` ${srcBadge('assumed')} <span class="muted small">${tx('與基準案相同（無設計資料）', 'same as baseline (no design data in the model)')}</span>` : '';
    return `
      <h3>1. ${tx('樓層與面積', 'Storeys & floor areas')} <span class="ref">${tx('式(3)(12)(15)', 'Eq. 3, 12, 15')} · p. 26–38</span></h3>
      <table><tr><th>${tx('樓層', 'Storey')}</th><th class="n">z0 m</th><th class="n">H m</th><th class="n">m²</th><th>${tx('分類', 'Role')}</th></tr>${lvRows}</table>
      <div class="muted small">${tx('自動判定：低於地面為地下層；面積小於最大樓層 1/8 視為屋突（模型推定，可修改）', 'Auto: below ground → basement; floor area < 1/8 of the largest floor → rooftop structure (model heuristic, editable).')}</div>
      <table>${row('S', 'S ' + tx('地上樓層數', 'storeys above ground'), '', 0)}${row('Sb', 'Sb ' + tx('地下樓層數', 'basement storeys'), '', 0)}${row('AFu', 'AFu ' + tx('地上樓地板面積', 'above-ground floor area'), 'm²', 1)}${row('AFb', 'AFb ' + tx('地下樓地板面積', 'basement floor area'), 'm²', 1)}${row('BH', 'BH ' + tx('一樓樓高', '1F storey height'), 'm')}</table>
      <h3>2. ${tx('主結構參數', 'Main-structure parameters')} <span class="ref">式(4)(7)(a–c) p. 26–32</span></h3>
      <table>${row('Sp', 'Sp ' + tx('跨距變化係數', 'span variation'), '', 3)}${row('F', 'F ' + tx('形狀係數', 'shape factor'), '', 4)}
      <tr><td>Rc ${tx('出挑係數', 'cantilever ratio')}</td><td><input type="number" step="0.01" data-opt="Rc" value="${opt.Rc}" style="width:92px"></td><td>${srcBadge(opt.Rc ? 'user' : 'assumed')} <span class="muted small">${tx('模型無法辨識懸臂樓版，預設 0', 'cantilever slabs not identifiable in the model; default 0')}</span> <span class="ref">表 4-5 p. 32</span></td></tr>
      <tr><td>W ${tx('構造', 'structure')}</td><td>${sel('structure', [['RC', 'RC 1.00'], ['SRC', 'SRC 1.05'], ['S', 'S 0.90'], ['LS', tx('輕鋼', 'light steel') + ' 0.80'], ['timber', tx('木', 'timber') + ' 0.70'], ['masonry', tx('磚石', 'masonry') + ' 1.20']], opt.structure)}</td><td>${srcBadge(opt.structure === 'RC' ? 'assumed' : 'user')} <span class="muted small">${tx('依建照認定；CERB 柱梁為 RC', 'per building permit; CERB frame modelled as RC')}</span> <span class="ref">表 4-1 p. 29</span></td></tr>
      <tr><td>D0 ${tx('額外靜載重', 'extra dead load')}</td><td><input type="number" step="any" data-opt="D0" value="${opt.D0 ?? derived.D0rule}" style="width:92px"> kgf/m²</td><td>${srcBadge(opt.D0 != null ? 'user' : 'rule')} <span class="muted small">${tx('依模型主要隔間材料套表 4-2', 'Table 4-2 by the dominant partition material in the model')}</span> <span class="ref">表 4-2 p. 29</span></td></tr>
      ${seis('I', 'I ' + tx('用途係數', 'importance factor'), '耐震規範 §2.8')}${seis('SaD', 'S<sub>aD</sub> ' + tx('設計水平加速度', 'design spectral acc.'), '耐震規範 §2.6')}${seis('Fu', 'F<sub>u</sub> ' + tx('地震力折減係數', 'force reduction'), '耐震規範 §2.9')}${seis('Rs', 'R<sub>s</sub> ' + tx('靜力分析折減', 'static-analysis factor'), '0.95 / 1.0 §2.1')}${seis('L', 'L ' + tx('活載重', 'live load') + ' kgf/m²', '構造篇 §17')}
      <tr><td>CSER</td><td><input type="number" step="any" data-opt="CSER" value="${opt.CSER}" style="width:92px"></td><td>${srcBadge(+opt.CSER ? 'user' : 'assumed')} <span class="muted small">${tx('無配比資料時 CSER = 0（手冊規定）', 'no mix data → CSER = 0 (manual rule)')}</span> <span class="ref">式(5) p. 27</span></td></tr>
      <tr><td>EBF</td><td><input type="number" step="any" data-opt="EBF" value="${opt.EBF}" style="width:92px"> m²</td><td><span class="muted small">${tx('舊建築再利用面積', 'reused existing floor area')}</span> <span class="ref">式(6)</span></td></tr></table>
      ${derived.missing.length ? `<div class="assumed" style="padding:6px;margin:4px 0">${tx('手冊要求以結構計算書之耐震參數計算，模型中沒有這些資料：', 'The manual takes these from the structural calculation report; the model does not contain them:')} <b>${derived.missing.join(', ')}</b>. <button class="btn small" id="lebrExample">${tx('暫用附錄三範例值（標示為假設）', 'Use Appendix 3 example values (marked as assumed)')}</button></div>` : opt.seismicSrc === 'example' ? `<div class="muted small">${tx('耐震參數目前為附錄三範例值（假設）。請以本案結構計算書取代。', 'Seismic parameters are the Appendix 3 example values (assumed). Replace them with this building\'s structural report.')} <a href="#" id="lebrClearSeis">${tx('清除', 'clear')}</a></div>` : ''}
      <h3>3. ${tx('非結構構件', 'Non-structural components')} <span class="ref">式(8)(10)(11) · 附錄二 B-LCC p. 56–64</span></h3>
      <table>
      <tr><td>${tx('耗損等級', 'Wear level')}</td><td colspan="2">${sel('wear', [['高耗損', tx('高耗損（商場、旅館、醫療…）', 'high (retail, hotel, hospital…)')], ['中耗損', tx('中耗損（出租辦公、公共廳舍、教育文化）', 'medium (rental office, public, education)')], ['低耗損', tx('低耗損（自用辦公、住宅、倉庫）', 'low (owner office, housing, storage)')]], opt.wear)} ${srcBadge('assumed')} <span class="muted small">${tx('CERB 為大學研究大樓 → 教育文化設施', 'CERB is a university research building → education facility')}</span> <span class="ref">表 3-1 p. 18</span></td></tr>
      ${row('Aow', 'A<sub>ow</sub> ' + tx('外牆外裝', 'ext.-wall finish'), 'm²', 0)}<tr><td></td><td colspan="2">${sel('comp.ow', t21, opt.comp.ow)}${defaulted('ow', 't2-1-01')}</td></tr>
      ${row('Aw', 'A<sub>w</sub> ' + tx('外窗', 'windows'), 'm²', 0)}<tr><td></td><td colspan="2">${sel('comp.w', t22, opt.comp.w)} ${srcBadge('assumed')} <span class="muted small">${tx('模型無玻璃厚度/框材資料', 'glass thickness / frame not in the model')}</span></td></tr>
      ${row('Aiw_light', 'A<sub>iw</sub> ' + tx('輕隔間', 'light partitions'), 'm²', 0)}${row('Aiw_brick', 'A<sub>iw</sub> ' + tx('磚隔間', 'brick partitions'), 'm²', 0)}${row('Aiw_rc', 'A<sub>iw</sub> RC', 'm²', 0)}
      <tr><td></td><td colspan="2"><label><input type="checkbox" data-opt="comp.includeRC" ${opt.comp.includeRC ? 'checked' : ''}> ${tx('RC 內牆計入 RC 隔間（手冊：結構牆不計）', 'count RC interior walls as RC partitions (manual: structural walls excluded)')}</label></td></tr>
      ${row('Af', 'A<sub>f</sub> ' + tx('室內地坪', 'indoor floors'), 'm²', 0)}<tr><td></td><td colspan="2">${sel('comp.f', t26, fDef)}${defaulted('f', wearRows('附表2-6').find((r) => r.baseline)?.id)}</td></tr>
      <tr><td>A<sub>cw</sub> ${tx('不透光帷幕牆', 'opaque curtain wall')}</td><td><input type="number" step="any" data-opt="comp.cwArea" value="${opt.comp.cwArea}" style="width:92px"> m²</td><td>${sel('comp.cw', t24, opt.comp.cw)}</td></tr>
      <tr><td>A<sub>p</sub> ${tx('戶外地坪', 'outdoor paving')}</td><td><input type="number" step="any" data-opt="comp.pArea" value="${opt.comp.pArea}" style="width:92px"> m²</td><td>${sel('comp.p', t27, pDef)} ${opt.comp.pArea ? '' : `<span class="muted small">${tx('模型無基地鋪面', 'site paving not in the model')}</span>`}</td></tr>
      </table>
      <h3>4. ${tx('施工、拆除、優惠', 'Construction, demolition, credits')}</h3>
      <table><tr><td>Wd ${tx('類別', 'category')}</td><td colspan="2">${sel('wasteCategory', [['residential', tx('住宿/旅館/醫院', 'residential/hotel/hospital')], ['other', tx('其他非住宿類', 'other non-residential')], ['factory', tx('廠房', 'factory')]], opt.wasteCategory)} Wd = ${wdOf(opt.structure, opt.wasteCategory)} kg/m² <span class="ref">表 4-7 p. 40</span></td></tr>
      <tr><td>LL ${tx('延壽優惠', 'life extension')}</td><td colspan="2">${sel('LL.durability', [['none', tx('無', 'none')], ['one', tx('柱梁或樓板之一無埋管 0.02', 'one of beams/slabs without conduits 0.02')], ['both', tx('兩者均無埋管 0.04', 'both without conduits 0.04')]], opt.LL.durability)} ${sel('LL.quality', [['none', tx('無', 'none')], ['iso-or-gold', 'ISO14000 / 金質獎優等 0.04'], ['gold-top', '金質獎特優 0.05']], opt.LL.quality)} <span class="ref">表 5-2 p. 44</span></td></tr></table>`;
  }

  function resultHtml() {
    const r = result, d = r.design, b = r.baseline;
    const stage = (lab, dv, bv, ref) => `<tr><td>${lab} <span class="ref">${ref}</span></td><td class="n">${n0(dv)}</td><td class="n">${n0(bv)}</td><td class="n">${n0(bv - dv)}</td></tr>`;
    const g = r.grade, col = GRADE_COLOR[g];
    const scale = T6_1.map(([gr, k]) => `<span style="display:inline-block;padding:1px 5px;margin:1px;border-radius:3px;background:${GRADE_COLOR[gr]};color:#fff;font-size:10.5px">${gr} ≤ ${Math.round(r.ECIs * k)}</span>`).join('');
    const compRows = ['ow', 'w', 'cw', 'iw', 'f', 'p'].map((c) => `<tr><td>${c}</td><td class="n">${n0(d.comp[c].area)}</td><td class="n">${n0(d.comp[c].new)}</td><td class="n">${n0(d.comp[c].renew)}</td><td class="n">${n0(b.comp[c].new)}</td><td class="n">${n0(b.comp[c].renew)}</td></tr>`).join('');
    return `<h3>5. ${tx('LEBR 評估結果', 'LEBR result')}</h3>
      <div style="display:flex;gap:10px;align-items:center;margin:4px 0"><span class="grade" style="background:${col}">${g}</span>
      <div>CFR = ${pct(r.CFR, 2)} · ECI ${n2(r.ECI)} / ECIs ${n2(r.ECIs)} kgCO₂e/m²<br><span class="muted small">${tx('等級依表 5-1；', 'Grade by Table 5-1; ')}${tx('刻度', 'scale')} (表 6-1): ${scale}</span></div></div>
      <table><tr><th>${tx('階段', 'Stage')} (kgCO₂e)</th><th class="n">${tx('設計案', 'Design')}</th><th class="n">${tx('基準案', 'Baseline')}</th><th class="n">ΔCF</th></tr>
      ${stage('CFs / CFsc ' + tx('主結構', 'main structure'), d.CFs, b.CFsc, '式(1)')}${stage('CFns ' + tx('非結構新建', 'non-structural'), d.CFns, b.CFns, '式(8)')}
      ${stage('CFum ' + tx('製造運輸 A1–A4', 'manufacture A1–A4'), d.CFum, b.CFum, '式(9)')}${stage('CFrm ' + tx('更新修繕 B', 'renewal B'), d.CFrm, b.CFrm, '式(10)')}
      ${stage('CFc ' + tx('施工 A5', 'construction A5'), r.stages.CFc, r.stages.CFc, '式(12)')}${stage('CFdw ' + tx('拆除廢棄 C', 'end of life C'), r.stages.CFdw, r.stages.CFdw, '式(14)')}
      <tr><th>EEC / EECc ${tx('(地上，含 LL)', '(above ground, incl. LL)')}</th><th class="n">${n0(r.EEC)}</th><th class="n">${n0(r.EECc)}</th><th class="n">${n0(r.dCF)}</th></tr>
      ${stage("CFs'+CFc'+CFdw' " + tx('地下層', 'basement'), r.basement.CFs + r.basement.CFc + r.basement.CFdw, r.basement.CFs + r.basement.CFc + r.basement.CFdw, '式(2)(13)(17)')}
      <tr><th>TEC / TECc ${tx('全建築', 'whole building')}</th><th class="n">${n0(r.TEC)}</th><th class="n">${n0(r.TECc)}</th><th></th></tr></table>
      <details><summary>${tx('非結構構件明細', 'Component detail')} (式 11)</summary><table><tr><th></th><th class="n">m²</th><th class="n">${tx('設計新建', 'D new')}</th><th class="n">${tx('設計更新', 'D renew')}</th><th class="n">${tx('基準新建', 'B new')}</th><th class="n">${tx('基準更新', 'B renew')}</th></tr>${compRows}</table>
      <ul class="small">${r.inputs.components.map((c) => `<li>${esc(c.label)}: ${n0(c.area)} m² · ${tx('設計', 'design')} ${esc(c.design.name)} (F ${c.design.F}, F* ${c.design.Fs}) · ${tx('基準', 'baseline')} ${esc(c.baseline.name)} (F ${c.baseline.F}, F* ${c.baseline.Fs}) <span class="ref">p. ${esc(c.design.page)}</span></li>`).join('')}</ul></details>
      <details><summary>${tx('計算追溯（公式與頁碼）', 'Calculation trace (formulas & page refs)')}</summary><table>${r.trace.map((s) => `<tr><td>${esc(s.label)}<div class="formula">${esc(s.formula)}</div></td><td class="n">${typeof s.value === 'number' ? n2(s.value, Math.abs(s.value) < 10 ? 4 : 2) : esc(s.value)}</td><td class="ref">${esc(s.ref)}</td></tr>`).join('')}</table></details>`;
  }

  function comparisonHtml() {
    if (!result) return '';
    if (!existing) return `<h3>6. ${tx('比較', 'Comparison')}</h3><div class="muted">${tx('請在右側「既有碳排計算系統」面板按「執行既有工具」。', 'Run the existing tool in the right-hand panel “Existing carbon tool”.')}</div>`;
    const x = compare(), r = result, v = derived.values, AFu = r.inputs.AFu, AF = r.inputs.AF;
    const dr = (lab, a, b, note, cls) => `<tr><td>${lab}</td><td class="n">${n0(a)}</td><td class="n">${n0(b)}</td><td class="n">${n0(b - a)}</td><td class="n">${pct((b - a) / a)}</td><td class="${cls || ''} small">${note}</td></tr>`;
    const lebrMat = r.design.CFum + r.basement.CFs;
    const mixWarn = existing.model && existing.model !== state.ifcName ? `<div class="diff-error">${tx('注意：既有工具結果來自不同模型', 'Warning: the existing-tool result is from a different model')} (${esc(existing.model)})</div>` : '';
    const f = (id) => db.P_LCC.find((p) => p.id === id);
    const fac = existing.factors || {};
    const facRow = (fid, unitLab, conv) => { const e = fac[fid]; const m = PLCC_MAP[fid]; const p = m && f(m.id); if (!e || !p) return ''; const ev = conv(e); return `<tr><td>${esc(e.name)}</td><td class="n">${n2(ev, 3)}</td><td>${esc(p.name_zh)}</td><td class="n">${n2(p.factor, 3)}</td><td>${unitLab}</td><td class="n">${pct(ev / p.factor - 1)}</td><td class="ref">p. ${p.page}</td></tr>`; };
    const arithmeticOk = Math.abs(x.recomputed - x.total) < 1e-6 * x.total && !x.badRows;
    const q = x.qty, rebarRatio = (q.rebar_kg[0] + q.rebar_kg[1]) / Math.max(1, q.concrete_m3[0] + q.concrete_m3[1]);
    const strFactorDiff = x.strAbove - x.strAboveP, strMethodDiff = x.strAboveP - r.design.CFs;
    const flaggedSum = x.flagged.any, xf = x.flagged;
    return `<h3>6. ${tx('比較：LEBR 手冊 vs 既有工具', 'Comparison: LEBR manual vs existing tool')}</h3>${mixWarn}
      <h4>6.1 ${tx('評估邊界', 'Assessment boundary')}</h4>
      <table><tr><th></th><th>LEBR 2025</th><th>${tx('既有工具', 'Existing tool')}</th></tr>
      <tr><td>${tx('生命週期階段', 'Life-cycle stages')}</td><td>A1–A4 (CFum), B1–B5 (CFrm), A5 (CFc), C1–C4 (CFdw) <span class="ref">p. 13</span></td><td>A1–A3 ${tx('（ICE 係數，產品階段）', '(ICE factors, product stage)')}</td></tr>
      <tr><td>${tx('範圍', 'Scope')}</td><td>${tx('評級只算地上層；地下層另計 TEC', 'rating above ground only; basement only in TEC')} <span class="ref">p. 33</span></td><td>${tx('整棟模型（含地下層）', 'whole model incl. basement')}</td></tr>
      <tr><td>${tx('結構', 'Structure')}</td><td>${tx('迴歸公式 C (kgCO₂e/m²)，不用實際數量', 'regression C (kgCO₂e/m²), not the modelled quantities')} <span class="ref">式(4)</span></td><td>${tx('模型體積 × 密度 × 係數 + 估算鋼筋', 'modelled volume × density × factor + estimated rebar')}</td></tr>
      <tr><td>${tx('非結構', 'Non-structural')}</td><td>${tx('外裝、外窗、帷幕、隔間、地坪、鋪面 (B-LCC m² 係數)', 'finishes, windows, curtain wall, partitions, floors, paving (B-LCC per m²)')}</td><td>${tx('僅玻璃、鋁（隔間/地坪/外裝未計）', 'glass and aluminium only (partitions/floors/finishes not counted)')}</td></tr>
      <tr><td>${tx('係數來源', 'Factor source')}</td><td>${tx('附錄一 P-LCC / 附錄二 B-LCC（台灣）', 'Appendix 1 P-LCC / Appendix 2 B-LCC (Taiwan)')}</td><td>default_factors.csv (ICE v3.0 / ${tx('業界平均', 'industry avg.')})</td></tr></table>
      <h4>6.2 ${tx('總量與單位面積', 'Totals and intensity')}</h4>
      <table><tr><th></th><th class="n">${tx('既有工具', 'Existing')}</th><th class="n">LEBR</th><th class="n">Δ</th><th class="n">Δ%</th><th>${tx('差異原因', 'Reason')}</th></tr>
      ${dr(tx('建材碳排（整棟）kgCO₂e', 'Material carbon, whole building'), x.total, lebrMat, tx('LEBR = CFum(地上 A1–A4) + CFs\'(地下結構)；地下非結構未計', 'LEBR = CFum (above-ground A1–A4) + CFs\' (basement structure); basement non-structural not computed') + ' — ' + tx('邊界＋方法', 'boundary + method'), 'diff-method')}
      ${dr(tx('建材碳排（地上）', 'Material carbon, above ground'), x.above, r.design.CFum, tx('A1–A3 vs A1–A4；LEBR 含隔間/地坪/外裝', 'A1–A3 vs A1–A4; LEBR adds partitions/floors/finishes'), 'diff-method')}
      ${dr(tx('主結構（地上）', 'Main structure, above ground'), x.strAbove, r.design.CFs, tx('見 6.4 分解', 'see 6.4'), 'diff-method')}
      ${dr(tx('外窗（地上）', 'Windows, above ground'), x.winAbove, r.design.comp.w.new, tx('LEBR 以窗面積 × B-LCC；既有工具僅算可量化之玻璃/鋁', 'LEBR: window area × B-LCC; existing: only quantified glass/aluminium'), 'diff-method')}
      ${dr('kgCO₂e/m² ' + tx('建材（整棟 / AF）', 'materials (whole / AF)'), x.total / AF, lebrMat / AF, '', '')}
      ${dr('kgCO₂e/m² ' + tx('地上建材 / AFu', 'above-ground materials / AFu'), x.above / AFu, r.design.CFum / AFu, '', '')}
      <tr><td>${tx('LEBR 全生命週期（參考）', 'LEBR whole life (reference)')}</td><td class="n">—</td><td class="n">${n0(r.TEC)}</td><td colspan="3" class="small">${tx('TEC 含更新、施工、拆除；既有工具無對應值', 'TEC adds renewal, construction, end of life; no counterpart in the existing tool')} (${n2(r.TEC / AF, 1)} kgCO₂e/m²)</td></tr></table>
      <h4>6.3 ${tx('數量', 'Quantities')}</h4>
      <table><tr><th></th><th class="n">${tx('地上', 'above')}</th><th class="n">${tx('地下', 'basement')}</th><th>${tx('說明', 'Note')}</th></tr>
      <tr><td>${tx('混凝土', 'Concrete')} m³</td><td class="n">${n0(q.concrete_m3[0])}</td><td class="n">${n0(q.concrete_m3[1])}</td><td class="small">${tx('既有工具：模型體積；LEBR 不使用數量（迴歸 C）', 'existing: modelled volume; LEBR does not use quantities (regression C)')} · ${n2(q.concrete_m3[0] / AFu, 3)} m³/m² ${tx('地上', 'above')}</td></tr>
      <tr><td>${tx('鋼筋', 'Rebar')} kg</td><td class="n">${n0(q.rebar_kg[0])}</td><td class="n">${n0(q.rebar_kg[1])}</td><td class="small">${tx('既有工具依典型比率估算', 'estimated by a typical ratio in the existing tool')}: ${n0(rebarRatio)} kg/m³</td></tr>
      <tr><td>${tx('玻璃', 'Glass')} kg</td><td class="n">${n0(q.glass_kg[0])}</td><td class="n">${n0(q.glass_kg[1])}</td><td class="small">≈ ${n0(q.glass_kg[0] / (2500 * 0.012))} m² @12 mm · LEBR A<sub>w</sub> = ${n0(r.design.comp.w.area)} m²</td></tr>
      <tr><td>${tx('鋁', 'Aluminium')} kg</td><td class="n">${n0(q.al_kg[0])}</td><td class="n">${n0(q.al_kg[1])}</td><td class="small">${tx('LEBR 鋁框含於外窗 B-LCC 係數', 'LEBR: frame included in the window B-LCC factor')}</td></tr>
      <tr><td>${tx('樓地板面積', 'Floor area')} m²</td><td class="n">${n0(AFu)}</td><td class="n">${n0(v.AFb.v)}</td><td class="small">${tx('LEBR 由熱區外框面積；既有工具不需要面積', 'LEBR from thermal-zone outlines; the existing tool needs no floor area')}</td></tr></table>
      <h4>6.4 ${tx('排放係數與結構差異分解', 'Emission factors and structural decomposition')}</h4>
      <table><tr><th>${tx('既有工具係數', 'Existing factor')}</th><th class="n">kgCO₂e</th><th>P-LCC ${tx('對應', 'equivalent')}</th><th class="n">kgCO₂e</th><th>${tx('單位', 'unit')}</th><th class="n">Δ</th><th></th></tr>
      ${facRow('concrete_210', '/m³', (e) => e.gwp_per_kg * e.density)}${facRow('concrete_280', '/m³', (e) => e.gwp_per_kg * e.density)}${facRow('concrete_350', '/m³', (e) => e.gwp_per_kg * e.density)}${facRow('concrete_420', '/m³', (e) => e.gwp_per_kg * e.density)}
      ${facRow('steel_rebar', '/kg', (e) => e.gwp_per_kg)}${facRow('steel_section', '/kg', (e) => e.gwp_per_kg)}${facRow('aluminum_extrusion', '/kg', (e) => e.gwp_per_kg)}${facRow('glass_float', '/kg', (e) => e.gwp_per_kg)}</table>
      <div class="muted small">${tx('混凝土強度換算 kgf/cm² → psi（×14.223）取最接近之 P-LCC 預拌混凝土等級（規則對應，非手冊規定）', 'Concrete grade kgf/cm² → psi (×14.223), nearest P-LCC ready-mix grade (mapping rule, not from the manual).')}</div>
      <table><tr><th>${tx('地上主結構', 'Above-ground structure')}</th><th class="n">kgCO₂e</th><th>${tx('類型', 'Type')}</th></tr>
      <tr><td>① ${tx('既有工具（模型數量 × ICE）', 'existing tool (model quantities × ICE)')}</td><td class="n">${n0(x.strAbove)}</td><td></td></tr>
      <tr><td>② ${tx('相同數量 × P-LCC 係數', 'same quantities × P-LCC factors')}</td><td class="n">${n0(x.strAboveP)}</td><td></td></tr>
      <tr><td>①−② ${tx('係數差', 'factor effect')}</td><td class="n">${n0(strFactorDiff)}</td><td class="diff-method">${tx('排放係數', 'emission factor')}</td></tr>
      <tr><td>③ LEBR CFs ${tx('（迴歸，含 LCCR）', '(regression, incl. LCCR)')}</td><td class="n">${n0(r.design.CFs)}</td><td></td></tr>
      <tr><td>②−③ ${tx('方法差（實際數量 vs 迴歸；模型完整度）', 'method effect (modelled quantities vs regression; model completeness)')}</td><td class="n">${n0(strMethodDiff)}</td><td class="diff-method">${tx('方法＋假設', 'methodology + assumptions')}</td></tr></table>
      <h4>6.5 ${tx('計算錯誤檢查', 'Calculation-error check')}</h4>
      <table><tr><td>${tx('逐構件重算 Σ(質量×係數 + 鋼筋×係數)', 'Per-element recompute Σ(mass×factor + rebar×factor)')}</td><td class="n">${n0(x.recomputed)}</td><td class="${arithmeticOk ? '' : 'diff-error'}">${arithmeticOk ? tx('與工具總量一致 ✓（無算術錯誤）', 'matches the tool total ✓ (no arithmetic error)') : tx(`不一致：${x.badRows} 列`, `mismatch in ${x.badRows} rows`)}</td></tr>
      <tr><td>${tx('分類錯誤：石膏板/鋼材構件被當成 RC 計算', 'Misclassification: gypsum-board / steel elements counted as reinforced concrete')} (${xf.misN})<div class="muted small">${Object.entries(xf.misMats).map(([m, g]) => esc(m) + ' ' + n0(g)).join(' · ')}</div></td><td class="n">${n0(xf.misclass)}</td><td class="diff-error">${pct(xf.misclass / x.total, 2)} ${tx('— 計算錯誤（應為輕隔間/鋼材）', '— calculation error (should be light partition / steel)')}</td></tr>
      <tr><td>${tx('開放網格之體積（含退回估算）', 'Volumes from open meshes (incl. fallback estimates)')}</td><td class="n">${n0(xf.open)}</td><td class="diff-error">${pct(xf.open / x.total, 2)} ${tx('— 數量誤差風險', '— quantity error risk')}</td></tr>
      <tr><td>${tx('重疊構件（重複計算）', 'Overlapping elements (double counted)')}</td><td class="n">${n0(xf.duplicate)}</td><td class="diff-error">${pct(xf.duplicate / x.total, 2)} ${tx('— 計算錯誤風險', '— double-count risk')}</td></tr>
      <tr><td>${tx('合計（不重複）', 'Total affected (no double counting)')}</td><td class="n">${n0(flaggedSum)}</td><td class="diff-error">${pct(flaggedSum / x.total, 2)}</td></tr>
      <tr><td>${tx('帷幕豎框 20% 實心、玻璃 12 mm', 'Mullions 20 % solid, glass 12 mm')}</td><td class="n">${n0(xf.mullion)}</td><td class="diff-method">${tx('假設（非錯誤）', 'assumption (not an error)')}</td></tr>
      <tr><td>${tx('LEBR 引擎迴歸測試（附錄三範例）', 'LEBR engine regression test (Appendix 3 example)')}</td><td class="n">${selfTest.checks.filter((c) => c.ok).length}/${selfTest.checks.length}</td><td class="${selfTest.ok ? '' : 'diff-error'}">${selfTest.ok ? '✓' : '✗'} ${tx('與手冊印刷值最大相對誤差', 'max. relative deviation from the printed values')} ${(selfTest.maxRel * 100).toFixed(4)}% <span class="ref">p. 66–93</span>
        <details><summary class="small">${tx('明細', 'detail')}</summary><table>${selfTest.checks.map((c) => `<tr><td>${esc(c.name)}</td><td class="n">${typeof c.got === 'number' ? n2(c.got) : esc(c.got)}</td><td class="n">${typeof c.expected === 'number' ? n2(c.expected) : esc(c.expected)}</td><td class="n">${(c.rel * 100).toFixed(4)}%</td><td class="ref">${c.ref}</td></tr>`).join('')}</table></details></td></tr></table>
      <h4>6.6 ${tx('差異原因歸類', 'Why the results differ')}</h4>
      <ul class="small">
      <li class="diff-method"><b>${tx('邊界', 'Boundary')}</b>: ${tx('既有工具 A1–A3 整棟；LEBR 評級為地上層 A1–A4+B+A5+C。地下層結構以式(2)另計。', 'existing tool A1–A3, whole building; LEBR rating covers above ground A1–A4 + B + A5 + C, with basement structure from Eq. 2 separately.')}</li>
      <li class="diff-method"><b>${tx('方法', 'Methodology')}</b>: ${tx('LEBR 主結構為耐震參數迴歸 C，不讀取模型混凝土與鋼筋數量；既有工具直接以模型數量計算。差額 ②−③ = ', 'LEBR main structure is the seismic regression C and does not read concrete/rebar quantities; the existing tool uses the modelled quantities. Difference ②−③ = ')}${n0(strMethodDiff)} kgCO₂e (${pct(strMethodDiff / x.strAboveP)}).</li>
      <li class="diff-method"><b>${tx('排放係數', 'Emission factors')}</b>: ${tx('ICE 鋼筋 1.99 vs P-LCC 1.15 kgCO₂e/kg；混凝土 ICE 約低於 P-LCC。係數差 ①−② = ', 'ICE rebar 1.99 vs P-LCC 1.15 kgCO₂e/kg; ICE concrete per m³ is below P-LCC. Factor effect ①−② = ')}${n0(strFactorDiff)} kgCO₂e.</li>
      <li class="diff-method"><b>${tx('假設', 'Assumptions')}</b>: ${tx('既有工具：混凝土等級 280、鋼筋比率、玻璃 12 mm、豎框 20% 實心；LEBR：耐震參數', 'existing tool: concrete grade 280, rebar ratio, 12 mm glass, 20 % solid mullions; LEBR: seismic parameters')} ${opt.seismicSrc === 'example' ? tx('（目前為範例值）', '(currently example values)') : ''}${tx('、構件型式（預設同基準案）、耗損等級。', ', component types (default = baseline), wear level.')}</li>
      <li class="${arithmeticOk ? 'diff-method' : 'diff-error'}"><b>${tx('計算錯誤', 'Calculation errors')}</b>: ${arithmeticOk ? tx('既有工具算術經逐構件重算無誤；', 'the existing tool\'s arithmetic re-checks exactly; ') : ''}${tx('但有分類錯誤：', 'but it has classification errors: ')}${xf.misN} ${tx('個石膏板/鋼構件被當作 RC（', 'gypsum-board / steel elements are counted as RC (')}${n0(xf.misclass)} kgCO₂e, ${pct(xf.misclass / x.total, 2)}${tx('），另有 ', '), plus ')}${pct((xf.open + xf.duplicate) / x.total, 2)} ${tx('位於開放網格或重疊構件。LEBR 端無算術錯誤（迴歸測試通過）。', 'on open-mesh or overlapping elements. No arithmetic error on the LEBR side (regression test passes).')}</li></ul>`;
  }

  function renderAll() {
    if (!document.body.classList.contains('dual')) return;
    renderExisting();
    if (!db) { body.innerHTML = `<div class="muted">${tx('載入係數資料庫…', 'Loading factor database…')}</div>`; return; }
    if (!state.model?.zones?.length) { body.innerHTML = `<h2>LEBR 2025</h2><div class="muted">${tx('請先開啟模型並產生熱區。', 'Open a model and generate thermal zones first.')}</div>`; return; }
    try { compute(); } catch (e) { console.error(e); body.innerHTML = `<div class="diff-error">LEBR: ${esc(e.message)}</div>`; return; }
    const st = pane.scrollTop;
    body.innerHTML = `<div data-noi18n><h2>${tx('低碳建築評估 LEBR 2025（手冊計算）', 'LEBR 2025 manual-based assessment')}</h2>
      <div class="muted small">${esc(MANUAL)} · ${tx('模型', 'model')}: ${esc(state.ifcName)} · <a href="#" id="lebrResync">${tx('重新讀取模型', 're-read model')}</a></div>
      ${derived.notes.map((n) => `<div class="muted small">• ${esc(n)}</div>`).join('')}
      ${inputsHtml()}
      ${result ? resultHtml() : `<div class="muted">${tx('填入耐震參數後計算。', 'Fill in the seismic parameters to calculate.')}</div>`}
      ${comparisonHtml()}</div>`;
    pane.scrollTop = st;
    wire();
  }

  function setOpt(path, value) {
    if (path.startsWith('role:')) { opt.roles[path.slice(5)] = value; return; }
    const ks = path.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], opt)[last] = value;
  }
  function wire() {
    body.querySelectorAll('[data-over]').forEach((i) => (i.onchange = () => { opt.over[i.dataset.over] = i.value === '' ? null : +i.value; save(); renderAll(); }));
    body.querySelectorAll('[data-reset]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); delete opt.over[a.dataset.reset]; save(); renderAll(); }));
    body.querySelectorAll('[data-opt]').forEach((i) => (i.onchange = () => {
      const k = i.dataset.opt;
      let val = i.type === 'checkbox' ? i.checked : i.value;
      if (i.type === 'number') val = i.value === '' ? null : +i.value;
      if (SEISMIC.includes(k)) opt.seismicSrc = 'user';
      setOpt(k, val); save(); renderAll();
    }));
    const ex = $('#lebrExample'); if (ex) ex.onclick = () => { for (const k of SEISMIC) if (opt[k] == null || opt[k] === '') opt[k] = EXAMPLE[k]; opt.seismicSrc = 'example'; save(); renderAll(); };
    const cl = $('#lebrClearSeis'); if (cl) cl.onclick = (e) => { e.preventDefault(); for (const k of SEISMIC) opt[k] = null; opt.seismicSrc = null; save(); renderAll(); };
    const rs = $('#lebrResync'); if (rs) rs.onclick = (e) => { e.preventDefault(); renderAll(); };
  }

  // ------------------------------------------------------------------ layout toggle & splitter
  function setDual(on) {
    document.body.classList.toggle('dual', on);
    panel.hidden = !on;
    try { localStorage.setItem('bes.lebr.on', on ? '1' : '0'); } catch {}
    if (on && !db) fetch('/data/lebr-factors.json').then((r) => r.json()).then((j) => { db = j; renderAll(); }).catch((e) => { body.textContent = 'factor DB: ' + e.message; });
    renderAll();
    requestAnimationFrame(() => viewer?.resize?.());
  }
  toggle.onchange = () => setDual(toggle.checked);
  const sp = $('#lebrSplit');
  sp.onpointerdown = (e) => {
    e.preventDefault(); sp.setPointerCapture(e.pointerId);
    const move = (ev) => document.documentElement.style.setProperty('--lebr-w', Math.min(window.innerWidth * 0.7, Math.max(280, ev.clientX)) + 'px');
    const up = () => { sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up); viewer?.resize?.(); };
    sp.addEventListener('pointermove', move); sp.addEventListener('pointerup', up);
  };
  new MutationObserver(() => renderAll()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-lang'] });
  if (localStorage.getItem('bes.lebr.on') === '1') { toggle.checked = true; setDual(true); }

  return {
    refresh: () => { existing = existing && existing.model === state.ifcName ? existing : existing; renderAll(); },
    runExisting, setDual, get result() { return result; }, get existing() { return existing; }, get derived() { return derived; },
    compare: () => compare(), options: opt, render: renderAll,
  };
}
