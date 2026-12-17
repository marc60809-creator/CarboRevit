import { runEnergyPlus, progressDate } from './eplus.js';
// Thermal Zone Analysis panel: room detection, room-level EnergyPlus run, 3D heat maps, slab checks.
import { detectRooms, checkRooms, buildRoomIdf, parseEso, analyseRooms, roomBoxes, ROOM_DEFAULTS, ROOM_METRICS } from './rooms.js';
import { rampColor, RAMP_CSS, stackedBars, fmt as fmt0 } from './results.js';

const bi = (zh, en) => `<span class="i18n"><span class="zh">${zh}</span><span class="en">${en}</span></span>`;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x, d = 0) => (x == null || !isFinite(x) ? '–' : fmt0(x, d));
const KIND = { room: ['房間', 'Room'], C: ['核心區', 'Core'], PN: ['北側周邊區', 'Perimeter N'], PE: ['東側周邊區', 'Perimeter E'], PS: ['南側周邊區', 'Perimeter S'], PW: ['西側周邊區', 'Perimeter W'] };
const KIND_COLOR = { room: 0xe4d7b8, C: 0xcfd6dc, PN: 0xa9c7e6, PE: 0xf1c48f, PS: 0xf09d8c, PW: 0xc6a9e0 };
const kindLabel = (k) => bi(...(KIND[k] || KIND.room));
// daylight: dark (no daylight) -> yellow (well daylit)
const DAY = ['#1f2c4a', '#3a5c96', '#78a0cf', '#e7d77c', '#f6c21a'];
const DAY_CSS = `linear-gradient(90deg, ${DAY.join(',')})`;
function dayColor(t) {
  const x = Math.min(1, Math.max(0, t)) * (DAY.length - 1), i = Math.floor(x), f = x - i;
  const h = (s) => [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16));
  const a = h(DAY[i]), b = h(DAY[Math.min(DAY.length - 1, i + 1)]);
  return (Math.round(a[0] + (b[0] - a[0]) * f) << 16) | (Math.round(a[1] + (b[1] - a[1]) * f) << 8) | Math.round(a[2] + (b[2] - a[2]) * f);
}
const GROUPS = [
  { key: 'daylight', zh: '自然採光', en: 'Daylight' }, { key: 'thermal', zh: '熱環境', en: 'Thermal' }, { key: 'eui', zh: '能源強度', en: 'Energy intensity' },
  { key: 'loads', zh: '冷暖房負荷', en: 'Heating & cooling loads' }, { key: 'energy', zh: '年耗能', en: 'Annual energy' },
];
const SEV = { error: ['錯誤', 'Error', 'err'], warn: ['注意', 'Warning', 'warn'], info: ['資訊', 'Info', 'info'], ok: ['通過', 'OK', 'ok'] };

export function initZones(ctx) {
  const { state, viewer } = ctx;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('bes.rooms') || '{}'); } catch {}
  const Z = (state.zones = { opts: { ...ROOM_DEFAULTS, ...saved }, RM: null, check: null, res: null, run: null, metric: 'eui', show: true, storey: null, sel: null, tab: 'detect', busy: '', modelRef: null });
  const box = $('#zonesBody');
  const saveOpts = () => { try { localStorage.setItem('bes.rooms', JSON.stringify(Z.opts)); } catch {} };

  // ---------------------------------------------------------------- actions
  function detect() {
    if (!state.model?.zones?.length) { alert('Generate thermal zones first (Energy Model panel).'); return false; }
    const t0 = performance.now();
    Z.RM = detectRooms(state.model, state.settings, Z.opts, state.ifc);
    Z.modelRef = state.model; Z.res = null; Z.run = null; Z.sel = null;
    Z.check = checkRooms(Z.RM, state.ifc, state.model, state.settings, state.lib, state.levels);
    Z.boxes = roomBoxes(Z.RM);
    Z.walls = Z.RM.surfaces.filter((x) => x.kind === 'extWall' || (x.kind === 'intWall' && !x.rev)).map((x) => ({ verts: x.verts, storey: x.storey, ext: x.kind === 'extWall' }));
    Z.show = true;
    ctx.hint(`Detected ${Z.RM.rooms.length} thermal zones on ${Z.RM.storeys.length} storeys in ${Math.round(performance.now() - t0)} ms.`);
    paint(); render();
    return true;
  }
  async function run() {
    if (!Z.RM || stale()) { if (!detect()) return; }
    const s = state.settings;
    if (!state.info?.available) return alert('The EnergyPlus server is not available. Start server.ps1 (see README).');
    if (!(await ctx.ensureWeather())) return;
    const idf = buildRoomIdf(Z.RM, state.model, s, state.lib);
    Z.busy = `Running EnergyPlus for ${Z.RM.rooms.length} zones…`; render();
    ctx.hint(Z.busy);
    try {
      const res = await runEnergyPlus({ idf, weather: s.mode === 'annual' ? s.weather : '', label: `${s.buildingName || 'model'}_rooms_${s.mode}` },
        (st) => { const d = progressDate(st.progress); const msg = `Running EnergyPlus for ${Z.RM.rooms.length} zones… ${d ? `simulating ${d}, ` : ''}${Math.round(st.seconds)} s`; ctx.hint(msg); const el = box.querySelector('.zbusy'); if (el) el.textContent = msg; });
      Z.run = res;
      if (!res.ok) { Z.res = null; Z.tab = 'checks'; ctx.hint(`EnergyPlus failed (exit ${res.exitCode}).`); return; }
      Z.busy = 'Reading results…'; render();
      const eso = parseEso(await (await fetch(`/runs/${res.runId}/eplusout.eso`)).text());
      Z.res = analyseRooms(eso, Z.RM, s);
      Object.assign(Z.res, { mode: s.mode, runId: res.runId, seconds: res.seconds });
      Z.tab = 'results';
      ctx.hint(`Room-level simulation finished: ${Z.RM.rooms.length} zones in ${res.seconds} s.`);
      paint();
    } catch (e) {
      console.error(e); Z.run = { ok: false, error: e.message }; ctx.hint(`Room-level simulation failed: ${e.message}`);
    } finally { Z.busy = ''; render(); }
  }
  const stale = () => Z.RM && Z.modelRef !== state.model;

  // ---------------------------------------------------------------- 3D
  const metricDef = () => ROOM_METRICS.find((m) => m.key === Z.metric);
  function range() {
    const vals = Z.res.rooms.map((r) => r[Z.metric]).filter((v) => v != null && isFinite(v));
    if (!vals.length) return null;
    return { lo: Math.min(...vals), hi: Math.max(...vals) };
  }
  function colorOf(id) {
    if (Z.res && Z.metric) {
      const M = metricDef(), rg = range(), v = Z.res.rooms[id]?.[Z.metric];
      if (!rg || v == null || !isFinite(v)) return 0xb4b4b4;
      const t = rg.hi > rg.lo ? (v - rg.lo) / (rg.hi - rg.lo) : 0.5;
      return M.group === 'daylight' ? dayColor(t) : rampColor(t);
    }
    return KIND_COLOR[Z.RM.rooms[id].kind] ?? KIND_COLOR.room;
  }
  function paint() {
    const on = !!(Z.show && Z.RM);
    viewer.energyRoot.visible = on ? false : !!$('#showEnergy')?.checked;
    const lg = $('#legendRooms');
    if (!on) { viewer.setRooms([]); if (lg) lg.hidden = true; return; }
    viewer.setRooms(Z.boxes, { walls: Z.walls, color: colorOf, storeys: Z.storey == null ? null : new Set([Z.storey]), selected: Z.sel });
    if (!lg) return;
    lg.hidden = false;
    if (Z.res && Z.metric) {
      const M = metricDef(), rg = range();
      lg.innerHTML = `<b>${bi(M.zh, M.en)}</b> <span class="muted">(${M.unit})</span>
        <div class="bar" style="background:${M.group === 'daylight' ? DAY_CSS : RAMP_CSS}"></div>
        <div class="ends"><span>${fmt(rg?.lo, M.d)}</span><span>${fmt(rg?.hi, M.d)}</span></div>
        <div class="muted small">${bi('EnergyPlus 模擬結果', 'EnergyPlus results')} · ${Z.res.mode === 'annual' ? bi('全年', 'annual') : bi('設計日', 'design days')}${M.group === 'daylight' ? ` · ${bi('灰色＝無窗', 'grey = no windows')}` : ''}</div>`;
    } else {
      lg.innerHTML = `<b>${bi('熱區類型', 'Zone type')}</b><div class="kinds">${Object.keys(KIND).map((k) => `<span><i style="background:#${KIND_COLOR[k].toString(16).padStart(6, '0')}"></i>${kindLabel(k)}</span>`).join('')}</div>`;
    }
  }

  // ---------------------------------------------------------------- HTML
  const chips = () => Z.RM ? `<div class="chips">${[`<button data-st="" class="${Z.storey == null ? 'on' : ''}">${bi('全部樓層', 'All storeys')}</button>`,
    ...Z.RM.storeys.map((st) => `<button data-st="${st.si}" class="${Z.storey === st.si ? 'on' : ''}">${esc(st.level)}</button>`)].join('')}</div>` : '';
  function optionsHtml() {
    const o = Z.opts;
    const num = (k, step, min) => `<input type="number" data-opt="${k}" value="${o[k]}" step="${step}" min="${min}">`;
    const chk = (k) => `<input type="checkbox" data-opt="${k}" ${o[k] ? 'checked' : ''}>`;
    return `<details class="opts"><summary>${bi('偵測與模擬選項', 'Detection & simulation options')}</summary><div class="grid2">
      <label>${bi('網格尺寸 (m)', 'Grid size (m)')}${num('cell', 0.1, 0.2)}</label>
      <label>${bi('最小房間 (m²)', 'Smallest room (m²)')}${num('minRoom', 1, 1)}</label>
      <label>${bi('隔間牆延伸 (m)', 'Wall-end reach (m)')}${num('reach', 0.1, 0)}</label>
      <label>${chk('split')} ${bi('開放空間劃分周邊／核心區', 'Split open-plan spaces into perimeter / core')}</label>
      <label>${bi('劃分門檻 (m²)', 'Split above (m²)')}${num('splitArea', 10, 20)}</label>
      <label>${bi('周邊區深度 (m)', 'Perimeter depth (m)')}${num('depth', 0.5, 1)}</label>
      <label>${chk('voidAir')} ${bi('無 IFC 樓板處視為挑空（空氣邊界）', 'No IFC slab = open void (air boundary)')}</label>
      <label>${chk('daylight')} ${bi('自然採光模擬', 'Daylight simulation')}</label>
      <label>${chk('dimming')} ${bi('照明依日光調光', 'Dim lights with daylight')}</label>
      <label>${bi('照度設定 (lx)', 'Illuminance setpoint (lx)')}${num('lux', 50, 100)}</label>
    </div><p class="muted small">${bi('房間＝樓層外框內由 IFC 隔間牆、柱與外牆圍成的空間；門洞不分隔房間。', 'A room is a space enclosed by IFC partitions, columns and the facade inside the storey outline; door openings do not split rooms.')}</p></details>`;
  }
  function detectHtml() {
    let h = `<p class="muted small">${bi('自動辨識每層的隔間牆與圍閉空間，作為逐房間的熱區，並以 EnergyPlus 模擬採光、熱環境、EUI、冷暖房負荷與全年耗能。', 'Finds interior partitions and enclosed spaces on every storey, uses them as room-level thermal zones, and simulates daylight, temperatures, EUI, heating/cooling loads and annual energy with EnergyPlus.')}</p>
      ${optionsHtml()}
      <div class="row"><button class="btn" data-z="detect">${bi('偵測房間熱區', 'Detect room zones')}</button>
        <button class="btn primary" data-z="run" ${Z.busy ? 'disabled' : ''}>${bi('執行房間級模擬', 'Run room-level simulation')}</button>
        <button class="btn" data-z="idf" ${Z.RM ? '' : 'disabled'}>${bi('匯出 IDF', 'Export IDF')}</button></div>
      <label class="small row"><input type="checkbox" data-z="show" ${Z.show ? 'checked' : ''}> ${bi('在 3D 模型顯示房間熱區', 'Show room zones on the 3D model')}</label>`;
    if (Z.busy) h += `<div class="row"><div class="spinner" style="width:16px;height:16px;border-width:2px"></div> <span class="zbusy">${esc(Z.busy)}</span></div>`;
    if (!Z.RM) return h + `<p class="muted">${bi('尚未偵測。', 'Not detected yet.')}</p>`;
    if (stale()) h += `<p class="small"><span class="badge warn">${bi('已變更', 'Changed')}</span> ${bi('樓層熱區已修改，請重新偵測。', 'The storey zones changed since detection; detect again.')}</p>`;
    const R = Z.RM, c = Z.check.counts;
    const nd = R.rooms.filter((r) => r.daylit).length, ni = R.rooms.filter((r) => r.interior).length;
    h += `<div class="tiles"><div class="tile"><div class="k">${bi('熱區', 'Zones')}</div><div class="v">${R.rooms.length}</div></div>
      <div class="tile"><div class="k">${bi('樓層', 'Storeys')}</div><div class="v">${R.storeys.length}</div></div>
      <div class="tile"><div class="k">${bi('有窗熱區', 'Zones with windows')}</div><div class="v">${nd}</div></div>
      <div class="tile"><div class="k">${bi('內部熱區', 'Interior zones')}</div><div class="v">${ni}</div></div></div>
      <p class="small"><a href="#" data-tab="checks">${bi('樓板與模型檢核', 'Slab & model checks')}</a>:
        <span class="badge err">${c.error} ${bi('錯誤', 'errors')}</span> <span class="badge warn">${c.warn} ${bi('注意', 'warnings')}</span> <span class="badge">${c.info} ${bi('資訊', 'info')}</span></p>
      ${chips()}`;
    for (const st of R.storeys) {
      if (Z.storey != null && Z.storey !== st.si) continue;
      const rows = st.rooms.map((id) => {
        const r = R.rooms[id];
        return `<tr data-room="${id}" class="${Z.sel === id ? 'sel' : ''}"><td>${esc(r.name.replace(st.name + '_', ''))}</td><td>${kindLabel(r.kind)}</td><td class="n">${fmt(r.area, 1)}</td><td class="n">${fmt(r.extWall, 0)}</td><td class="n">${fmt(r.wwr * 100, 0)}</td></tr>`;
      }).join('');
      const A = st.rooms.reduce((a, id) => a + R.rooms[id].area, 0);
      h += `<details class="storey" ${Z.storey === st.si || R.storeys.length < 3 ? 'open' : ''}><summary><b>${esc(st.level)}</b> · ${st.rooms.length} ${bi('個熱區', 'zones')} · ${fmt(A)} m²</summary>
        <table class="mat zt"><thead><tr><th>${bi('熱區', 'Zone')}</th><th>${bi('類型', 'Type')}</th><th class="n">m²</th><th class="n">${bi('外牆', 'Ext. wall')} m²</th><th class="n">WWR %</th></tr></thead><tbody>${rows}</tbody></table></details>`;
    }
    return h;
  }
  function tile(k, v, u) { return `<div class="tile"><div class="k">${k}</div><div class="v">${v}<span class="u">${u}</span></div></div>`; }
  function resultsHtml() {
    if (Z.busy) return `<div class="row"><div class="spinner" style="width:16px;height:16px;border-width:2px"></div> <span class="zbusy">${esc(Z.busy)}</span></div>`;
    if (!Z.res) return `<p class="muted">${bi('尚無房間級模擬結果。', 'No room-level results yet.')}</p><div class="row"><button class="btn primary" data-z="run">${bi('執行房間級模擬', 'Run room-level simulation')}</button></div>`;
    const R = Z.res, b = R.bld, M = metricDef();
    const lit = R.rooms.filter((r) => r.da300 != null), litA = lit.reduce((a, r) => a + r.area, 0);
    let h = `<p class="small"><span class="badge ok">${bi('完成', 'Completed')}</span> ${R.rooms.length} ${bi('個熱區', 'zones')} · ${R.seconds} s · ${R.mode === 'annual' ? bi('全年', 'annual') : bi('設計日', 'design days')}</p>
      <div class="tiles">${R.mode === 'annual' ? tile(bi('能源使用強度 EUI', 'Energy use intensity'), fmt(b.eui, 1), 'kWh/m²·yr') + tile(bi('全年用電', 'Annual electricity'), fmt(b.elec / 1000, 1), 'MWh') : ''}
        ${tile(bi('冷房負荷', 'Cooling load'), fmt(b.cool / 1000, 1), 'MWh')}${tile(bi('暖房負荷', 'Heating load'), fmt(b.heat / 1000, 2), 'MWh')}
        ${tile(bi('尖峰冷房（同時）', 'Peak cooling (coincident)'), fmt(b.peakCool / 1000, 0), 'kW')}
        ${lit.length ? tile(bi('平均 DA300（有窗熱區）', 'Mean DA300 (zones with windows)'), fmt(lit.reduce((a, r) => a + r.da300 * r.area, 0) / litA, 0), '%') : ''}</div>
      <div class="sub">${bi('在 3D 模型上顯示', 'Show on the 3D model')}</div>
      <div class="mtoggles">${GROUPS.map((g) => `<div class="mg"><span class="small muted">${bi(g.zh, g.en)}</span>${ROOM_METRICS.filter((m) => m.group === g.key).map((m) =>
        `<button class="tbtn ${Z.metric === m.key && Z.show ? 'on' : ''}" data-metric="${m.key}" title="${esc(m.en)}">${bi(m.zh, m.en)}</button>`).join('')}</div>`).join('')}</div>
      <p class="muted small">${bi('再按一次可隱藏該結果。', 'Click an active button again to hide that result.')}</p>
      ${chips()}`;
    // storeys
    h += `<div class="sub">${bi('逐層結果', 'Floor by floor')}</div><div class="tscroll"><table class="mat zt"><thead><tr><th>${bi('樓層', 'Storey')}</th><th class="n">${bi('熱區', 'Zones')}</th><th class="n">m²</th><th class="n">EUI</th><th class="n">${bi('冷房', 'Cool')}<br>kWh/m²</th><th class="n">${bi('暖房', 'Heat')}<br>kWh/m²</th><th class="n">${bi('尖峰', 'Peak')}<br>W/m²</th><th class="n">${bi('均溫', 'Mean')}<br>°C</th><th class="n">DA300<br>%</th><th class="n">MWh</th></tr></thead><tbody>
      ${R.storeys.map((st) => `<tr data-st="${st.si}" class="${Z.storey === st.si ? 'sel' : ''}"><td>${esc(st.level)}</td><td class="n">${st.rooms}</td><td class="n">${fmt(st.area)}</td><td class="n">${fmt(st.eui, 0)}</td><td class="n">${fmt(st.coolI, 0)}</td><td class="n">${fmt(st.heatI, 1)}</td><td class="n">${fmt(st.peakCool, 0)}</td><td class="n">${fmt(st.meanT, 1)}</td><td class="n">${fmt(st.da300, 0)}</td><td class="n">${fmt(st.elec / 1000, 1)}</td></tr>`).join('')}</tbody></table></div>`;
    // rooms
    const key = Z.metric || 'eui';
    const list = R.rooms.filter((r) => Z.storey == null || Z.RM.rooms[r.id].storey === Z.storey).sort((a, c) => (c[key] ?? -1e9) - (a[key] ?? -1e9));
    h += `<div class="sub">${bi('逐房間結果', 'Room by room')} <span class="muted small">(${bi('依', 'sorted by')} ${bi((M || ROOM_METRICS[4]).zh, (M || ROOM_METRICS[4]).en)})</span></div>
      <div class="tscroll tall"><table class="mat zt"><thead><tr><th>${bi('熱區', 'Zone')}</th><th>${bi('類型', 'Type')}</th><th class="n">m²</th><th class="n">EUI</th><th class="n">${bi('冷房', 'Cool')}</th><th class="n">${bi('暖房', 'Heat')}</th><th class="n">${bi('尖峰', 'Peak')}</th><th class="n">°C</th><th class="n">DA300</th><th class="n">lx</th></tr></thead><tbody>
      ${list.map((r) => { const rm = Z.RM.rooms[r.id]; return `<tr data-room="${r.id}" class="${Z.sel === r.id ? 'sel' : ''}"><td>${esc(rm.name)}</td><td>${kindLabel(rm.kind)}</td><td class="n">${fmt(r.area, 0)}</td><td class="n">${fmt(r.eui, 0)}</td><td class="n">${fmt(r.coolI, 0)}</td><td class="n">${fmt(r.heatI, 1)}</td><td class="n">${fmt(r.peakCool, 0)}</td><td class="n">${fmt(r.meanT, 1)}</td><td class="n">${fmt(r.da300, 0)}</td><td class="n">${fmt(r.lux, 0)}</td></tr>`; }).join('')}</tbody></table></div>
      <p class="muted small">${bi('EUI、冷暖房：kWh/m²·年；尖峰：W/m²；°C：平均室溫；DA300：使用時段日光照度 ≥ 300 lx 的時數比例（參考點位於熱區中心、高 0.8 m）。', 'EUI, cooling, heating: kWh/m²·yr; peak: W/m²; °C: mean air temperature; DA300: share of occupied hours with daylight ≥ 300 lx at the reference point (zone centre, 0.8 m high).')}</p>`;
    if (Z.sel != null) h += `<div class="sub">${bi('選取的熱區', 'Selected zone')}</div>${detailHtml(Z.sel)}`;
    if (R.mode === 'annual') h += `<div class="sub">${bi('全棟逐月冷暖房負荷 (kWh)', 'Whole building monthly loads (kWh)')}</div><div id="zChart"></div>`;
    h += `<p class="small"><a href="/runs/${R.runId}/eplustbl.htm" target="_blank">${bi('完整 HTML 報表', 'Full HTML report')} ↗</a> · <a href="/runs/${R.runId}/in.idf" target="_blank">IDF ↗</a> · <a href="/runs/${R.runId}/eplusout.err" target="_blank">${bi('錯誤／警告', 'Errors/warnings')} ↗</a></p>`;
    return h;
  }
  function detailHtml(id) {
    const rm = Z.RM?.rooms[id];
    if (!rm) return '';
    const r = Z.res?.rooms[id];
    const kv = (k, v) => `<div>${k}</div><div>${v}</div>`;
    let h = `<div class="kv">${kv(bi('熱區', 'Zone'), `<b>${esc(rm.name)}</b>`)}${kv(bi('樓層', 'Storey'), esc(rm.level))}${kv(bi('類型', 'Type'), kindLabel(rm.kind))}
      ${kv(bi('面積／體積', 'Area / volume'), `${fmt(rm.area, 1)} m² · ${fmt(rm.area * (rm.z1 - rm.z0), 0)} m³`)}
      ${kv(bi('外牆／窗', 'Exterior wall / windows'), `${fmt(rm.extWall, 1)} m² / ${fmt(rm.winArea, 1)} m² (WWR ${fmt(rm.wwr * 100, 0)}%)`)}
      ${kv(bi('外牆方位', 'Facades'), Object.entries(rm.orient).map(([o, a]) => `${o} ${fmt(a, 0)} m²`).join(' · ') || bi('無（內部熱區）', 'none (interior zone)'))}
      ${kv(bi('熱區間牆', 'Interzone walls'), `${fmt(rm.intWall, 1)} m²`)}
      ${kv(bi('樓板', 'Floor'), Object.entries(rm.floorKind || {}).map(([k, a]) => `${{ floor: bi('樓板（熱區間）', 'slab (interzone)'), ground: bi('地面', 'ground'), expFloor: bi('外露', 'exposed') }[k]} ${fmt(a, 0)} m²`).join(' · '))}</div>`;
    if (!r) return h;
    const q = r.q || {};
    h += `<div class="kv">${kv('EUI', `<b>${fmt(r.eui, 1)}</b> kWh/m²·yr`)}${kv(bi('年耗電', 'Annual electricity'), `${fmt(r.elec, 0)} kWh`)}
      ${kv(bi('冷房負荷', 'Cooling load'), `${fmt(r.cool, 0)} kWh · ${fmt(r.coolI, 1)} kWh/m²`)}${kv(bi('暖房負荷', 'Heating load'), `${fmt(r.heat, 0)} kWh · ${fmt(r.heatI, 2)} kWh/m²`)}
      ${kv(bi('尖峰冷房', 'Peak cooling'), `${fmt(r.peakCool, 0)} W/m²${r.peakCoolAt ? ` (${r.peakCoolAt.month}/${r.peakCoolAt.day} ${r.peakCoolAt.hour}:00)` : ''}`)}
      ${kv(bi('尖峰暖房', 'Peak heating'), `${fmt(r.peakHeat, 0)} W/m²`)}
      ${kv(bi('室溫 平均／最低', 'Air temp. mean / min'), `${fmt(r.meanT, 1)} / ${fmt(r.minT, 1)} °C`)}${kv(bi('最高操作溫度', 'Max operative temp.'), `${fmt(r.maxT, 1)} °C`)}
      ${kv(bi('照明／設備', 'Lighting / equipment'), `${fmt(r.lights, 0)} / ${fmt(r.equip, 0)} kWh`)}
      ${kv(bi('窗戶穿透日射', 'Solar through windows'), `${fmt(r.winSolar, 0)} kWh`)}
      ${kv(bi('自然採光', 'Daylight'), r.da300 != null ? `DA300 <b>${fmt(r.da300, 0)}%</b> · DA500 ${fmt(r.da500, 0)}% · ${fmt(r.lux, 0)} lx${r.dimming != null ? ` · ${bi('照明功率', 'lighting power')} ×${fmt(r.dimming, 2)}` : ''}` : bi('無窗（未模擬）', 'no windows (not simulated)'))}
      ${kv(bi('表面傳熱（淨得熱 kWh）', 'Heat through surfaces (net gain, kWh)'), [['extWall', '外牆', 'ext. walls'], ['intWall', '隔間', 'partitions'], ['floor', '樓板', 'slab below'], ['ceiling', '天花', 'slab above'], ['roof', '屋頂', 'roof'], ['ground', '地坪', 'ground'], ['expFloor', '外露樓板', 'exposed floor']]
        .filter(([k]) => Math.abs(q[k] || 0) > 0.05).map(([k, zh, en]) => `${bi(zh, en)} ${fmt(q[k], 0)}`).join(' · '))}</div>`;
    return h;
  }
  function checksHtml() {
    if (!Z.RM) return `<p class="muted">${bi('請先偵測房間熱區。', 'Detect room zones first.')}</p><div class="row"><button class="btn" data-z="detect">${bi('偵測房間熱區', 'Detect room zones')}</button></div>`;
    const C = Z.check;
    let h = `<div class="sub">${bi('樓板偵測（IfcSlab）', 'Floor slab detection (IfcSlab)')}</div>
      <div class="tscroll"><table class="mat zt"><thead><tr><th>${bi('樓板', 'Slab level')}</th><th class="n">${bi('IFC 樓板', 'IFC slabs')}</th><th class="n">${bi('覆蓋', 'Coverage')}</th><th class="n">${bi('IFC 厚度', 'IFC thickness')}</th><th>${bi('IFC 材料', 'IFC materials')}</th><th>${bi('模型構造', 'Model construction')}</th><th class="n">mm</th><th class="n">U</th></tr></thead><tbody>
      ${C.slabRows.map((r) => `<tr><td>${esc(r.label)}<br><span class="muted small">z ${fmt(r.z, 2)} m</span></td><td class="n">${r.n}</td>
        <td class="n"><span class="badge ${r.cov >= 0.9 ? 'ok' : r.n ? 'warn' : 'err'}">${fmt(r.cov * 100, 0)}%</span><br><span class="muted small">${fmt(r.covered, 0)}/${fmt(r.need, 0)} m²</span></td>
        <td class="n">${r.tIfc ? (Math.abs(r.tMax - r.tMin) > 0.005 ? `${fmt(r.tMin * 1000, 0)}–${fmt(r.tMax * 1000, 0)}` : fmt(r.tIfc * 1000, 0)) + ' mm' : '–'}</td>
        <td class="small">${esc(r.mats.slice(0, 3).join(', ')) || '–'}</td><td class="small">${esc(r.cons.name)}<br><span class="muted">${esc(r.cons.layers)}</span></td>
        <td class="n">${fmt((r.cons.T ?? 0) * 1000, 0)}</td><td class="n">${fmt(r.cons.U, 2)}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">${bi('覆蓋率＝IfcSlab 上表面（平面投影）覆蓋該層熱區地板的比例；IFC 厚度取材料層總厚，無材料層時取幾何厚度。', 'Coverage = share of the zone floor area covered (in plan) by the top faces of IfcSlab elements at that level. IFC thickness = sum of material layers, or the geometric thickness when no layers exist.')}</p>
      <div class="sub">${bi('樓板邊界條件', 'Slab boundary conditions')}</div>
      <div class="tscroll"><table class="mat zt"><thead><tr><th>${bi('下層', 'Below')}</th><th>${bi('上層', 'Above')}</th><th class="n">${bi('熱區間', 'Interzone')} m²</th><th class="n">${bi('屋頂', 'Roof')} m²</th><th class="n">${bi('外露', 'Exposed')} m²</th><th class="n">${bi('地面', 'Ground')} m²</th>
        ${Z.res ? `<th class="n">${bi('流入下層', 'Into below')} kWh</th><th class="n">${bi('流入上層', 'Into above')} kWh</th>` : ''}</tr></thead><tbody>
      ${Z.RM.boundary.map((b, i) => { const sr = Z.res?.slabs[i]; const lv = (k) => (k == null ? '—' : esc(Z.RM.storeys[k].level));
        return `<tr><td>${lv(b.lower)}</td><td>${lv(b.upper)}${b.lower != null && b.upper != null && !b.adj ? ` <span class="badge warn">${bi('不相鄰', 'gap')}</span>` : ''}</td><td class="n">${fmt(b.interzone, 0)}</td><td class="n">${fmt(b.roof, 0)}</td><td class="n">${fmt(b.exposed, 0)}</td><td class="n">${fmt(b.ground, 0)}</td>
        ${Z.res ? `<td class="n">${fmt(sr.intoLower, 0)}</td><td class="n">${fmt(sr.intoUpper, 0)}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>
      <p class="muted small">${bi('熱區間樓板逐片與上下層房間配對（Surface 邊界），樓板傳熱完整納入 EnergyPlus。正值＝熱量流入該側房間（全年淨值）。', 'Interzone slabs are paired piece by piece with the rooms above and below (Surface boundary), so slab heat transfer is fully included in EnergyPlus. Positive = net annual heat flowing into the rooms on that side.')}</p>
      <div class="sub">${bi('模型檢核', 'Model checks')} <span class="badge err">${C.counts.error}</span> <span class="badge warn">${C.counts.warn}</span> <span class="badge">${C.counts.info}</span></div>
      <ul class="issues">${C.issues.map((i) => `<li><span class="badge ${SEV[i.sev][2]}">${bi(SEV[i.sev][0], SEV[i.sev][1])}</span> ${bi(esc(i.zh), esc(i.en))}</li>`).join('')}</ul>`;
    if (Z.run) {
      const err = Z.run.err || '', sev = (err.match(/\*\* Severe/g) || []).length, warn = (err.match(/\*\* Warning/g) || []).length;
      const lines = err.split(/\r?\n/).filter((l) => /\*\* Severe|\*\*  Fatal/.test(l)).slice(0, 12);
      h += `<div class="sub">${bi('EnergyPlus 執行檢核', 'EnergyPlus run check')}</div>
        <p class="small"><span class="badge ${Z.run.ok ? 'ok' : 'err'}">${Z.run.ok ? bi('完成', 'Completed') : bi('失敗', 'Failed')}</span> ${warn} ${bi('個警告', 'warnings')} · ${sev} ${bi('個嚴重錯誤', 'severe')}${Z.run.runId ? ` · <a href="/runs/${Z.run.runId}/eplusout.err" target="_blank">eplusout.err ↗</a>` : ''}</p>
        ${lines.length ? `<pre class="err">${esc(lines.join('\n'))}</pre>` : ''}${Z.run.error ? `<pre class="err">${esc(Z.run.error)}</pre>` : ''}`;
    }
    return h;
  }

  function render() {
    if (!box) return;
    const tabs = [['detect', '偵測', 'Detect'], ['results', '結果', 'Results'], ['checks', '樓板與檢核', 'Slabs & checks']];
    box.innerHTML = `<div class="seg wide" id="zTabs">${tabs.map(([k, zh, en]) => `<button data-tab="${k}" class="${Z.tab === k ? 'on' : ''}">${bi(zh, en)}</button>`).join('')}</div>`
      + (Z.tab === 'detect' ? detectHtml() : Z.tab === 'results' ? resultsHtml() : checksHtml());
    bind();
    const ch = $('#zChart', box);
    if (ch && Z.res) stackedBars(ch, Z.res.bld.monthly.map((m, i) => ({ month: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][i], cool: m.cool, heat: m.heat })),
      [{ key: 'cool', label: 'Cooling load', color: 'var(--series-1)' }, { key: 'heat', label: 'Heating load', color: 'var(--series-2)' }], { unit: 'kWh', height: 180 });
  }
  function bind() {
    box.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); Z.tab = b.dataset.tab; render(); }));
    box.querySelectorAll('[data-z]').forEach((b) => {
      const a = b.dataset.z;
      if (a === 'show') b.onchange = () => { Z.show = b.checked; paint(); render(); };
      else b.onclick = () => {
        if (a === 'detect') detect();
        else if (a === 'run') run();
        else if (a === 'idf' && Z.RM) ctx.save(`${state.settings.buildingName || 'model'}_rooms_${ctx.stamp()}.idf`, buildRoomIdf(Z.RM, state.model, state.settings, state.lib));
      };
    });
    box.querySelectorAll('[data-opt]').forEach((i) => {
      i.addEventListener('keydown', (e) => e.stopPropagation());
      i.onchange = () => { const k = i.dataset.opt; Z.opts[k] = i.type === 'checkbox' ? i.checked : +i.value; saveOpts(); };
    });
    box.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { const v = b.dataset.st; Z.storey = v === '' || +v === Z.storey && b.tagName === 'TR' ? null : +v; paint(); render(); }));
    box.querySelectorAll('[data-metric]').forEach((b) => (b.onclick = () => {
      const k = b.dataset.metric;
      if (Z.metric === k && Z.show) Z.metric = null; else { Z.metric = k; Z.show = true; }
      paint(); render();
    }));
    box.querySelectorAll('tr[data-room]').forEach((tr) => (tr.onclick = () => ctx.select({ kind: 'room', id: +tr.dataset.room })));
  }

  return {
    render, paint, detect, run,
    get active() { return !!(Z.show && Z.RM); },
    onSelect(sel) { const id = sel?.kind === 'room' ? sel.id : null; if (id === Z.sel) return; Z.sel = id; if (Z.RM) { paint(); render(); } },
    entityHtml: (id) => `<div class="sub" style="margin-top:0">${bi('熱區（房間級）', 'Thermal zone (room level)')}</div>${detailHtml(id)}`,
    open() { $('#pZones')?.classList.add('open'); render(); },
  };
}
