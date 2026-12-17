// Air Conditioning (AC) Settings panel: settings, per-floor / per-zone controls, paired EnergyPlus runs
// (AC OFF vs AC ON from one base IDF), comparison table + charts, colour-coded 3D model.
// Settings and results are stored under "bes.ac*" keys, which project.js scopes per project folder,
// and every run is saved by the server into THIS project's results folder.
import { runEnergyPlus, progressDate } from './eplus.js';
import { buildIdf } from './idf.js';
import { buildRoomIdf, parseEso, roomBoxes } from './rooms.js';
import { stackedBars, END_USES, fmt as fmt0 } from './results.js';
import { AC_DEFAULTS, acZones, acPlan, applyAc, analyseAc, hashText, diff } from './acStudy.js';

const bi = (zh, en) => `<span class="i18n"><span class="zh">${zh}</span><span class="en">${en}</span></span>`;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x, d = 0) => (x == null || !isFinite(x) ? '–' : fmt0(x, d));
const sgn = (x, d = 0) => (x == null || !isFinite(x) ? '–' : (x > 0 ? '+' : x < 0 ? '−' : '±') + fmt(Math.abs(x), d));
// fixed scenario colours (entity, not rank): AC OFF = series-2, AC ON = series-1
const SC = { off: 'var(--series-2)', on: 'var(--series-1)' };
const SC_HEX = { off: '#eb6834', on: '#2a78d6' };
const BLUE = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95', '#0d366b'];
const WARM = ['#fde4d3', '#f9c3a0', '#f39f6c', '#eb6834', '#c44e1f', '#93380f'];
const ramp = (R, t) => {
  const x = Math.min(1, Math.max(0, t)) * (R.length - 1), i = Math.floor(x), f = x - i;
  const h = (s) => [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16));
  const a = h(R[i]), b = h(R[Math.min(R.length - 1, i + 1)]);
  return (Math.round(a[0] + (b[0] - a[0]) * f) << 16) | (Math.round(a[1] + (b[1] - a[1]) * f) << 8) | Math.round(a[2] + (b[2] - a[2]) * f);
};
const MAP_METRICS = [
  { key: 'status', zh: 'AC 開/關', en: 'AC on / off', unit: '' },
  { key: 'tOff', zh: '室溫（無空調）', en: 'Indoor temp, AC OFF', unit: '°C', d: 1, R: WARM, get: (o) => o.off?.tOcc },
  { key: 'tOn', zh: '室溫（開空調）', en: 'Indoor temp, AC ON', unit: '°C', d: 1, R: WARM, get: (o) => o.on?.tOcc },
  { key: 'dT', zh: '降溫幅度', en: 'Temperature drop (OFF − ON)', unit: '°C', d: 1, R: BLUE, get: (o) => (o.off?.tOcc != null && o.on?.tOcc != null ? o.off.tOcc - o.on.tOcc : null) },
  { key: 'coolM2', zh: '冷房耗電 / m²', en: 'Cooling electricity / m²', unit: 'kWh/m²', d: 1, R: BLUE, get: (o) => (o.on && o.on.area > 0 ? o.on.coolElec / o.on.area : null) },
  { key: 'peakM2', zh: '尖峰冷房負荷 / m²', en: 'Peak cooling load / m²', unit: 'W/m²', d: 0, R: BLUE, get: (o) => (o.on && o.on.area > 0 ? (o.on.peakCoolKW * 1000) / o.on.area : null) },
];

export function initAc(ctx) {
  const { state, viewer } = ctx;
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
  const A = (state.ac = { s: { ...AC_DEFAULTS, ...load('bes.ac', {}) }, res: load('bes.ac.res', {}), busy: '', map: false, metric: 'dT', open: {} });
  A.s.floors ||= {}; A.s.zones ||= {};
  const box = $('#acBody');
  const save = () => { try { localStorage.setItem('bes.ac', JSON.stringify(A.s)); } catch {} };
  const saveRes = () => { try { localStorage.setItem('bes.ac.res', JSON.stringify(A.res)); } catch (e) { console.warn('AC results not stored', e); } };

  const zones = () => acZones(state, A.s.level);
  const roomsReady = () => !!(state.zones?.RM && state.zones.modelRef === state.model);

  // ---------------------------------------------------------------- runs
  function baseIdf() {
    const s = state.settings;
    if (A.s.level === 'rooms') {
      if (!roomsReady()) throw new Error('Room level: detect rooms first (Thermal Zone Analysis panel), or switch to floor level.');
      return buildRoomIdf(state.zones.RM, state.model, s, state.lib);
    }
    return buildIdf(state.model, s, state.lib);
  }
  async function runScenarios(which) {
    if (A.busy) return;
    if (!state.model?.zones?.length) return alert('Generate thermal zones first (Energy Model panel).');
    if (!state.info?.available) return alert('The EnergyPlus server is not available. Start server.ps1 (see README).');
    const s = state.settings;
    if (!(await ctx.ensureWeather())) return;
    let base, Z;
    try { base = baseIdf(); Z = zones(); } catch (e) { return alert(e.message); }
    const plan = acPlan(Z, A.s);
    // the generator stamps the creation time in a comment: leave it out so identical models hash identically
    const baseHash = hashText(base.replace(/^! \d{4}-\d\d-\d\dT[\d:.]+Z\s*$/m, ''));
    const meta = { baseHash, weather: s.mode === 'annual' ? s.weather : '', mode: s.mode, level: A.s.level, model: state.ifcName, project: state.project?.name || '',
      settings: { ...A.s }, heatSP: s.hvac.heatSP, heatCOP: s.hvac.heatCOP, at: new Date().toISOString() };
    // a new base model invalidates results from another base: keep the comparison fair
    for (const k of ['off', 'on']) if (A.res[k] && A.res[k].meta.baseHash !== baseHash && !which.includes(k)) delete A.res[k];
    try {
      for (const k of which) {
        const idf = applyAc(base, plan, A.s, k === 'on', s.hvac.heatSP);
        const label = `${s.buildingName || 'model'}_AC-${k.toUpperCase()}_${s.mode}`;
        A.busy = `${k === 'on' ? 'AC ON' : 'AC OFF'}: EnergyPlus…`; render();
        const res = await runEnergyPlus({ idf, weather: meta.weather, label }, (st) => {
          const d = progressDate(st.progress);
          A.busy = `${k === 'on' ? 'AC ON' : 'AC OFF'}: EnergyPlus ${d ? `simulating ${d}, ` : ''}${Math.round(st.seconds)} s`;
          const el = box.querySelector('.acbusy'); if (el) el.textContent = A.busy; ctx.hint(A.busy);
        });
        if (!res.ok) throw new Error(`EnergyPlus failed for AC ${k.toUpperCase()} (exit ${res.exitCode}). See /runs/${res.runId}/eplusout.err`);
        A.busy = `${k === 'on' ? 'AC ON' : 'AC OFF'}: reading results…`; render();
        const eso = parseEso(await (await fetch(`/runs/${res.runId}/eplusout.eso`)).text());
        const r = analyseAc(eso, plan, A.s, s);
        A.res[k] = { meta: { ...meta, runId: res.runId, seconds: res.seconds, savedName: res.savedName || '', warn: (res.err?.match(/\*\* Warning \*\*/g) || []).length, severe: (res.err?.match(/\*\* Severe  \*\*/g) || []).length }, r };
        saveRes();
      }
      ctx.hint(`AC study finished (${which.map((k) => k.toUpperCase()).join(' + ')}).`);
      if (A.res.off && A.res.on) { A.map = true; }
    } catch (e) {
      console.error(e); alert(e.message); ctx.hint('AC study failed: ' + e.message);
    } finally { A.busy = ''; render(); paint(); ctx.workspaceRefresh?.(); }
  }
  const fair = () => {
    const { off, on } = A.res;
    if (!off || !on) return null;
    const issues = [];
    if (off.meta.baseHash !== on.meta.baseHash) issues.push('different base model / settings');
    if (off.meta.weather !== on.meta.weather) issues.push('different weather file');
    if (off.meta.mode !== on.meta.mode) issues.push('different run period');
    if (off.meta.level !== on.meta.level) issues.push('different zone level');
    if (off.meta.heatSP !== on.meta.heatSP || off.meta.heatCOP !== on.meta.heatCOP) issues.push('different heating settings');
    if (off.meta.settings.cop !== on.meta.settings.cop || off.meta.settings.start !== on.meta.settings.start || off.meta.settings.end !== on.meta.settings.end || off.meta.settings.days !== on.meta.settings.days)
      issues.push('different AC schedule / COP used to read results');
    return issues;
  };

  // ---------------------------------------------------------------- 3D
  function zoneResults() {
    const m = new Map();
    for (const k of ['off', 'on']) for (const z of A.res[k]?.r.zones || []) { const o = m.get(z.key) || {}; o[k] = z; m.set(z.key, o); }
    return m;
  }
  function boxes() {
    const level = A.res.on?.meta.level || A.res.off?.meta.level || A.s.level;
    if (level === 'rooms') return roomsReady() ? state.zones.boxes || roomBoxes(state.zones.RM) : null;
    if (!state.model) return null;
    return state.model.zones.filter((z) => z.include).map((z) => ({ room: z.name, corners: z.poly, z0: z.z0, z1: z.z1, storey: z.level }));
  }
  function paint() {
    const lg = $('#legendAc');
    if (!A.map) { if (A._painted) { viewer.setRooms([]); viewer.energyRoot.visible = !!$('#showEnergy')?.checked; A._painted = false; } if (lg) lg.hidden = true; return; }
    const B = boxes();
    if (!B) { A.map = false; if (lg) lg.hidden = true; return; }
    const M = MAP_METRICS.find((x) => x.key === A.metric) || MAP_METRICS[0];
    const zr = zoneResults();
    const Zs = zones();
    const planOn = new Map(Zs ? acPlan(Zs, A.s).zones.map((z) => [z.key, z.on]) : []);
    let color, lo = null, hi = null;
    if (M.key === 'status') color = (id) => (planOn.get(id) ? 0x2a78d6 : 0xb5b5b5);
    else {
      const vals = [...zr.values()].map(M.get).filter((v) => v != null && isFinite(v));
      lo = vals.length ? Math.min(...vals) : 0; hi = vals.length ? Math.max(...vals) : 1;
      color = (id) => { const o = zr.get(id); const v = o ? M.get(o) : null; return v == null || !isFinite(v) ? 0xdddddd : ramp(M.R, hi > lo ? (v - lo) / (hi - lo) : 0.5); };
    }
    viewer.energyRoot.visible = false;
    viewer.setRooms(B, { color });
    A._painted = true;
    if (lg) {
      lg.hidden = false;
      lg.innerHTML = M.key === 'status'
        ? `<b>${bi('空調開關', 'AC on / off')}</b><div class="kinds"><span><i style="background:#2a78d6"></i>${bi('開', 'On')}</span><span><i style="background:#b5b5b5"></i>${bi('關', 'Off')}</span></div>`
        : `<b>${bi(M.zh, M.en)}</b> <span class="muted">(${M.unit})</span><div class="bar" style="background:linear-gradient(90deg,${M.R.join(',')})"></div>
           <div class="ends"><span>${fmt(lo, M.d)}</span><span>${fmt(hi, M.d)}</span></div><div class="muted small">${bi('EnergyPlus 模擬結果，空調運轉時段', 'EnergyPlus results, AC operating hours')}</div>`;
    }
  }

  // ---------------------------------------------------------------- charts (SVG, one y-axis each, hover = <title>)
  const niceMax = (v) => { const p = 10 ** Math.floor(Math.log10(v || 1)), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };
  const short = (v) => (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(v >= 1e4 ? 0 : 1) + 'k' : String(+v.toFixed(1)));
  function groupedMonthly(off, on) {
    const W = 340, H = 190, m = { l: 40, r: 6, t: 8, b: 20 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const tot = (x) => x.cooling + x.heating + x.lighting + x.equipment;
    const max = niceMax(Math.max(1e-9, ...off.monthly.map(tot), ...on.monthly.map(tot)));
    const y = (v) => m.t + ih - (v / max) * ih, bw = iw / 12, w = Math.max(3, Math.min(10, bw / 2 - 2));
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = (max * i) / 4; g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${m.l - 5}" y="${y(v) + 3}" text-anchor="end" class="tick">${short(v)}</text>`; }
    off.monthly.forEach((mo, i) => {
      const x0 = m.l + i * bw + bw / 2 - w - 1;
      [['off', mo], ['on', on.monthly[i]]].forEach(([k, d], j) => {
        const v = tot(d), h = Math.max(0, m.t + ih - y(v));
        g += `<rect x="${x0 + j * (w + 2)}" y="${y(v)}" width="${w}" height="${h}" rx="${Math.min(2, w / 2)}" fill="${SC[k]}"><title>${d.month} · AC ${k.toUpperCase()}: ${fmt(v)} kWh</title></rect>`;
      });
      g += `<text x="${m.l + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle" class="tick">${mo.month[0]}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Monthly electricity, AC OFF vs AC ON">${g}</svg>`;
  }
  function tempLines(off, on, sp) {
    const W = 340, H = 180, m = { l: 34, r: 34, t: 10, b: 20 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const vals = [...off.monthly, ...on.monthly].map((x) => x.tOcc).filter((v) => v != null);
    if (!vals.length) return '';
    const lo = Math.floor(Math.min(sp, ...vals) - 1), hi = Math.ceil(Math.max(sp, ...vals) + 1);
    const x = (i) => m.l + (i + 0.5) * (iw / 12), y = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;
    let g = '';
    const step = Math.max(1, Math.round((hi - lo) / 4));
    for (let v = lo; v <= hi; v += step) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${m.l - 5}" y="${y(v) + 3}" text-anchor="end" class="tick">${v}</text>`;
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(sp)}" y2="${y(sp)}" stroke="#6b6b6b" stroke-dasharray="4 3" stroke-width="1"/><text x="${m.l + 3}" y="${y(sp) - 4}" class="tick">SP ${sp} °C</text>`; // plain text: HTML spans are not valid inside SVG
    for (const [k, d] of [['off', off], ['on', on]]) {
      const pts = d.monthly.map((mo, i) => (mo.tOcc == null ? null : [x(i), y(mo.tOcc), mo])).filter(Boolean);
      g += `<polyline fill="none" stroke="${SC[k]}" stroke-width="2" points="${pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"/>`;
      for (const [px, py, mo] of pts) g += `<circle cx="${px}" cy="${py}" r="4" fill="${SC[k]}" stroke="#fff" stroke-width="2"><title>${mo.month} · AC ${k.toUpperCase()}: ${fmt(mo.tOcc, 1)} °C</title></circle>`;
      const last = pts[pts.length - 1];
      if (last) g += `<text x="${last[0] + 7}" y="${last[1] + (k === 'off' ? -4 : 10)}" class="tick">${k.toUpperCase()}</text>`;
    }
    off.monthly.forEach((mo, i) => { g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" class="tick">${mo.month[0]}</text>`; });
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Monthly mean indoor temperature during AC hours">${g}</svg>`;
  }
  const legend = () => `<div class="aclegend"><span><i style="background:${SC.off}"></i>${bi('無空調', 'AC OFF')}</span><span><i style="background:${SC.on}"></i>${bi('開空調', 'AC ON')}</span></div>`;

  // ---------------------------------------------------------------- HTML
  function settingsHtml() {
    const s = A.s;
    const num = (k, step, min, max) => `<input type="number" data-k="${k}" value="${s[k]}" step="${step}" min="${min}" ${max != null ? `max="${max}"` : ''}>`;
    return `<div class="acrow"><label class="switch"><input type="checkbox" data-k="on" ${s.on ? 'checked' : ''}><span></span></label>
        <b>${s.on ? bi('空調：開', 'AC ON') : bi('空調：關', 'AC OFF')}</b><span class="muted small">${bi('（「執行目前情境」使用此狀態）', '(scenario used by “Run current”)')}</span></div>
      <div class="grid2 acgrid">
        <label>${bi('冷房設定溫度 (°C)', 'Cooling setpoint (°C)')}${num('setpoint', 0.5, 18, 32)}</label>
        <label>${bi('能源效率 COP', 'Energy efficiency (COP)')}${num('cop', 0.1, 0.5, 10)}</label>
        <label>${bi('開始時間 (時)', 'Start hour')}${num('start', 1, 0, 23)}</label>
        <label>${bi('結束時間 (時)', 'End hour')}${num('end', 1, 1, 24)}</label>
        <label>${bi('運轉日', 'Operating days')}<select data-k="days">
          <option value="weekdays" ${s.days === 'weekdays' ? 'selected' : ''}>${bi('週一至週五', 'Mon–Fri')}</option>
          <option value="weekdays+sat" ${s.days === 'weekdays+sat' ? 'selected' : ''}>${bi('週一至週六', 'Mon–Sat')}</option>
          <option value="all" ${s.days === 'all' ? 'selected' : ''}>${bi('每天', 'Every day')}</option></select></label>
        <label>${bi('總冷房能力 (kW，0＝不限)', 'Cooling capacity (kW, 0 = unlimited)')}${num('capacityKW', 1, 0)}</label>
      </div>
      <div class="acrow small">${bi('分區層級', 'Zone level')}:
        <label><input type="radio" name="acLevel" value="storey" ${s.level !== 'rooms' ? 'checked' : ''}> ${bi('樓層（能源模型熱區）', 'Floors (Energy model zones)')}</label>
        <label class="${roomsReady() ? '' : 'muted'}"><input type="radio" name="acLevel" value="rooms" ${s.level === 'rooms' ? 'checked' : ''} ${roomsReady() ? '' : 'disabled'}> ${bi('房間（熱區分析）', 'Rooms (Thermal Zone Analysis)')}</label></div>
      <p class="muted small">${bi(`暖房設定與耗能比照「能源模型」設定（${state.settings.hvac.heatSP} °C，COP ${state.settings.hvac.heatCOP}），兩次模擬相同。容量以樓地板面積分配至開啟的區域；個別區域可另行指定。`,
        `Heating follows the Energy settings (${state.settings.hvac.heatSP} °C, COP ${state.settings.hvac.heatCOP}) and is the same in both runs. Capacity is shared by floor area over the zones that are on; a zone can have its own value.`)}</p>`;
  }
  function zonesHtml() {
    const Z = zones();
    if (!Z) return `<p class="muted small">${A.s.level === 'rooms' ? bi('請先在「熱區分析」偵測房間。', 'Detect rooms in Thermal Zone Analysis first.') : bi('請先產生熱區。', 'Generate thermal zones first.')}</p>`;
    const P = acPlan(Z, A.s);
    const levels = [...new Set(P.zones.map((z) => z.level))];
    return `<table class="wx actbl"><thead><tr><th></th><th>${bi('樓層 / 區域', 'Floor / zone')}</th><th>m²</th><th>kW</th></tr></thead><tbody>${levels.map((lv) => {
      const zs = P.zones.filter((z) => z.level === lv), nOn = zs.filter((z) => z.on).length, area = zs.reduce((a, z) => a + z.area, 0);
      const cap = zs.some((z) => z.on && z.capW == null) ? '∞' : fmt(zs.reduce((a, z) => a + (z.capW || 0), 0) / 1000, 1);
      const open = A.open[lv];
      return `<tr class="lvl"><td><input type="checkbox" data-floor="${esc(lv)}" ${nOn === zs.length ? 'checked' : ''} ${nOn > 0 && nOn < zs.length ? 'data-mixed="1"' : ''}></td>
        <td><button class="linkbtn" data-open="${esc(lv)}">${open ? '▾' : '▸'} <b>${esc(lv)}</b></button> <span class="muted small">${nOn}/${zs.length}</span></td><td>${fmt(area)}</td><td>${cap}</td></tr>` +
        (open ? zs.map((z) => `<tr class="zr"><td><input type="checkbox" data-zone="${esc(z.name)}" ${z.on ? 'checked' : ''}></td><td class="small">${esc(z.name)}</td><td class="small">${fmt(z.area)}</td>
          <td><input type="number" class="kw" data-zkw="${esc(z.name)}" min="0" step="0.5" value="${A.s.zones[z.name]?.kW || ''}" placeholder="${z.on ? (z.capW == null ? '∞' : fmt(z.capW / 1000, 1)) : '–'}"></td></tr>`).join('') : '');
    }).join('')}</tbody></table>
    <p class="muted small">${bi(`${P.nOn}/${P.zones.length} 區開啟空調，${fmt(P.onArea)} / ${fmt(P.area)} m²。`, `${P.nOn}/${P.zones.length} zones with AC, ${fmt(P.onArea)} of ${fmt(P.area)} m².`)}</p>`;
  }
  function scenarioLine(k) {
    const x = A.res[k];
    const name = k === 'on' ? bi('開空調', 'AC ON') : bi('無空調', 'AC OFF');
    if (!x) return `<li><i style="background:${SC[k]}"></i>${name}: <span class="muted">${bi('尚未模擬', 'not simulated yet')}</span></li>`;
    const m = x.meta;
    return `<li><i style="background:${SC[k]}"></i>${name}: ${new Date(m.at).toLocaleString()} · ${esc(m.model)} · ${m.mode === 'annual' ? bi('全年', 'annual') : bi('設計日', 'design days')} · ${m.seconds} s
      · <a href="/runs/${m.runId}/eplustbl.htm" target="_blank">${bi('報表', 'report')}</a> · <a href="/runs/${m.runId}/in.idf" target="_blank">IDF</a>
      <span class="muted small">(${m.warn} W, ${m.severe} S)</span></li>`;
  }
  function compareHtml() {
    const { off, on } = A.res;
    if (!off && !on) return '';
    const issues = fair();
    let h = `<h4>${bi('模擬結果', 'Results')}</h4><ul class="acsc">${scenarioLine('off')}${scenarioLine('on')}</ul>`;
    if (!off || !on) return h + `<p class="muted small">${bi('需同時有「無空調」與「開空調」結果才能比較。', 'Both AC OFF and AC ON results are needed for the comparison.')}</p>`;
    h += issues.length ? `<p><span class="badge warn">${bi('不公平比較', 'Not comparable')}</span> <span class="small">${esc(issues.join('; '))} — ${bi('請按「執行兩種情境並比較」重新模擬。', 'run “Run both and compare” again.')}</span></p>`
      : `<p><span class="badge ok">${bi('公平比較', 'Fair comparison')}</span> <span class="small">${bi('相同基準 IDF、氣象檔、模擬期間與暖房設定；僅空調不同。', 'Same base IDF, weather, run period and heating; only the AC differs.')}</span></p>`;
    const a = off.r, b = on.r, period = a.mode === 'annual' ? '/yr' : '';
    const rows = [
      [bi('年耗電量', 'Annual energy consumption'), `kWh${period}`, a.total, b.total, 0],
      [bi('能源使用強度 EUI', 'Energy Use Intensity (EUI)'), `kWh/m²${period}`, a.eui, b.eui, 1],
      [bi('冷房耗電', 'Cooling energy consumption'), 'kWh', a.cooling, b.cooling, 0],
      [bi('冷房負荷（熱量）', 'Cooling load (thermal)'), 'kWh', a.coolingLoad, b.coolingLoad, 0],
      [bi('室內溫度（運轉時段平均）', 'Indoor temperature (mean, AC hours)'), '°C', a.tOcc, b.tOcc, 1],
      [bi('最高室溫', 'Maximum indoor temperature'), '°C', a.tMax, b.tMax, 1],
      [bi('運轉時段 >28 °C 比例', 'AC hours above 28 °C'), '%', a.over28Pct, b.over28Pct, 1],
      [bi('尖峰冷房負荷', 'Peak cooling load'), 'kW', a.peakCoolKW, b.peakCoolKW, 1],
      [bi('暖房耗電', 'Heating energy'), 'kWh', a.heating, b.heating, 0],
      [bi('照明 + 設備', 'Lighting + equipment'), 'kWh', a.lighting + a.equipment, b.lighting + b.equipment, 0],
    ];
    h += `<table class="wx accmp"><thead><tr><th>${bi('項目', 'Metric')}</th><th>${bi('單位', 'Unit')}</th><th style="color:${SC_HEX.off}">OFF</th><th style="color:${SC_HEX.on}">ON</th><th>Δ</th><th>Δ %</th></tr></thead><tbody>
      ${rows.map(([lab, u, x, y, d]) => { const D = diff(x, y); return `<tr><td>${lab}</td><td class="muted small">${u}</td><td>${fmt(x, d)}</td><td>${fmt(y, d)}</td><td>${sgn(D.abs, d)}</td><td>${D.pct == null ? '–' : sgn(D.pct, 1) + '%'}</td></tr>`; }).join('')}
      </tbody></table>`;
    const D = diff(a.total, b.total);
    h += `<p class="small">${bi(`開啟空調使總耗電 ${D.pct >= 0 ? '增加' : '減少'} <b>${fmt(Math.abs(D.pct), 1)}%</b>（${sgn(D.abs)} kWh），運轉時段平均室溫由 ${fmt(a.tOcc, 1)} °C 降至 ${fmt(b.tOcc, 1)} °C。`,
      `Turning the AC on changes total electricity by <b>${sgn(D.pct, 1)}%</b> (${sgn(D.abs)} kWh); mean indoor temperature during AC hours goes from ${fmt(a.tOcc, 1)} °C to ${fmt(b.tOcc, 1)} °C.`)}
      ${b.overSPPct > 5 ? `<br><span class="badge warn">${bi('容量不足', 'Capacity')}</span> ${bi(`開空調區域有 ${fmt(b.overSPPct, 1)}% 運轉時數高於設定溫度 +1 °C。`, `${fmt(b.overSPPct, 1)}% of AC hours in AC zones are more than 1 °C above the setpoint.`)}` : ''}
      ${b.peakAt ? `<br><span class="muted">${bi('尖峰冷房負荷發生於', 'Peak cooling load at')} ${b.peakAt.month}/${b.peakAt.day} ${b.peakAt.hour}:00</span>` : ''}</p>`;
    h += `<h4>${bi('年耗電量（依用途）', 'Annual electricity by end use')}</h4><div id="acChartEU" class="chart"></div>`;
    h += `<h4>${bi('每月耗電量', 'Monthly electricity')} <span class="muted small">kWh</span></h4>${legend()}${groupedMonthly(a, b)}`;
    h += `<h4>${bi('每月平均室溫（空調運轉時段）', 'Monthly mean indoor temperature (AC hours)')} <span class="muted small">°C</span></h4>${legend()}${tempLines(a, b, on.meta.settings.setpoint)}`;
    // per-zone table (table view of the 3D map)
    const zr = zoneResults();
    h += `<details class="opts"><summary>${bi('各區域結果', 'Results per zone')}</summary><table class="wx actbl"><thead><tr><th>${bi('區域', 'Zone')}</th><th>AC</th><th>T off</th><th>T on</th><th>${bi('冷房', 'Cool')} kWh/m²</th><th>${bi('尖峰', 'Peak')} kW</th></tr></thead><tbody>
      ${[...zr.values()].map((o) => { const z = o.on || o.off; return `<tr><td class="small">${esc(z.name)}</td><td>${o.on?.on ? '●' : '○'}</td><td>${fmt(o.off?.tOcc, 1)}</td><td>${fmt(o.on?.tOcc, 1)}</td><td>${fmt(o.on && o.on.area ? o.on.coolElec / o.on.area : null, 1)}</td><td>${fmt(o.on?.peakCoolKW, 1)}</td></tr>`; }).join('')}</tbody></table></details>`;
    return h;
  }
  function render() {
    if (!box) return;
    const ready = !!state.model?.zones?.length;
    box.innerHTML = `${settingsHtml()}
      <h4>${bi('各樓層／區域空調控制', 'AC per floor / zone')}</h4>${zonesHtml()}
      <div class="row acbtns">
        <button class="btn primary" data-act="both" ${!ready || A.busy ? 'disabled' : ''}>${bi('執行兩種情境並比較', 'Run both and compare')}</button>
        <button class="btn" data-act="current" ${!ready || A.busy ? 'disabled' : ''}>${bi('執行目前情境', 'Run current')} (${A.s.on ? 'ON' : 'OFF'})</button>
      </div>
      ${A.busy ? `<p class="row small"><span class="spinner" style="width:14px;height:14px;border-width:2px"></span> <span class="acbusy">${esc(A.busy)}</span></p>` : ''}
      <div class="acmap row small"><label><input type="checkbox" data-map ${A.map ? 'checked' : ''}> ${bi('3D 模型色彩顯示', 'Colour the 3D model')}</label>
        <select data-metric>${MAP_METRICS.map((m) => `<option value="${m.key}" ${A.metric === m.key ? 'selected' : ''}>${m.en}</option>`).join('')}</select></div>
      ${compareHtml()}
      ${A.res.off || A.res.on ? `<div class="row"><button class="btn small" data-act="savejson">${bi('儲存比較結果至專案', 'Save comparison to project')}</button></div>` : ''}`;
    const eu = box.querySelector('#acChartEU');
    if (eu && A.res.off && A.res.on) {
      const d = [{ label: 'AC OFF', ...A.res.off.r }, { label: 'AC ON', ...A.res.on.r }];
      stackedBars(eu, d, END_USES, { unit: 'kWh', height: 190 });
    }
    bind();
  }
  function bind() {
    box.querySelectorAll('[data-k]').forEach((el) => (el.onchange = () => {
      const k = el.dataset.k;
      A.s[k] = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value;
      save(); render(); paint();
    }));
    box.querySelectorAll('[name="acLevel"]').forEach((el) => (el.onchange = () => { A.s.level = el.value; save(); render(); }));
    box.querySelectorAll('[data-floor]').forEach((el) => {
      if (el.dataset.mixed) el.indeterminate = true;
      el.onchange = () => {
        const lv = el.dataset.floor;
        A.s.floors[lv] = el.checked;
        for (const z of zones() || []) if (z.level === lv && A.s.zones[z.name]) delete A.s.zones[z.name].on; // floor switch resets zone overrides
        save(); render(); paint();
      };
    });
    box.querySelectorAll('[data-open]').forEach((el) => (el.onclick = () => { A.open[el.dataset.open] = !A.open[el.dataset.open]; render(); }));
    box.querySelectorAll('[data-zone]').forEach((el) => (el.onchange = () => { (A.s.zones[el.dataset.zone] ||= {}).on = el.checked; save(); render(); paint(); }));
    box.querySelectorAll('[data-zkw]').forEach((el) => (el.onchange = () => { const v = +el.value; (A.s.zones[el.dataset.zkw] ||= {}).kW = v > 0 ? v : 0; save(); render(); }));
    box.querySelectorAll('[data-act]').forEach((el) => (el.onclick = () => {
      const a = el.dataset.act;
      if (a === 'both') runScenarios(['off', 'on']);
      else if (a === 'current') runScenarios([A.s.on ? 'on' : 'off']);
      else if (a === 'savejson') ctx.save(`AC_comparison_${ctx.stamp()}.json`, JSON.stringify({ project: state.project, model: state.ifcName, off: A.res.off, on: A.res.on, fair: fair() }, null, 1));
    }));
    const mp = box.querySelector('[data-map]'); if (mp) mp.onchange = () => { A.map = mp.checked; paint(); };
    const mt = box.querySelector('[data-metric]'); if (mt) mt.onchange = () => { A.metric = mt.value; if (!A.map) { A.map = true; mp && (mp.checked = true); } paint(); };
  }
  render();
  return { render, paint, runScenarios, get state() { return A; } };
}
