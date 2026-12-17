import { ask } from './dialog.js';
// Materials & Constructions panel: assign constructions, edit layers, edit the library, evaluate envelope loads.
import {
  CATEGORIES, PART_CAT, consProps, glazingProps, evaluateEnvelope, defaultLibrary, saveLibrary, surfaceCons,
} from './materials.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x, d = 0) => (x == null || !isFinite(x) ? '–' : Number(x).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const uid = (p) => p + '_' + Date.now().toString(36);
const ROOF_REF_U = 0.8; // Taiwan building code reference for roof average U (Uar) [W/m2·K]

// colour of a layer in the cross-section drawing
function layerColor(m) {
  if (!m) return '#ddd';
  if (m.noMass) return 'repeating-linear-gradient(45deg,#eef3f8,#eef3f8 3px,#dbe5ef 3px,#dbe5ef 6px)';
  if (m.k <= 0.05) return '#f3d36b';        // insulation
  if (m.k >= 20) return '#9aa4ad';          // metals
  if (m.rho >= 2100) return '#a9a9a9';      // concrete / stone / tile
  if (m.rho >= 1500) return '#c98b6b';      // brick / mortar
  return '#e9dcc5';                         // boards, timber, ALC
}

export function initMaterials(ctx) {
  // ctx: { state, hint, pushUndo, refreshEnergy, renderEntity, runSimulation }
  const lib = ctx.state.lib;
  const panel = $('#pMaterials');
  let tab = 'assign', editId = lib.assign.extWall;
  const save = () => { saveLibrary(lib); ctx.onLibraryChanged?.(); };

  panel.querySelectorAll('#matTabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.t)));
  function setTab(t) {
    tab = t;
    panel.querySelectorAll('#matTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    render();
  }
  const consOfCat = (cat) => Object.entries(lib.constructions).filter(([, c]) => c.cat === cat);
  const inUse = (id) => Object.values(lib.assign).includes(id) || (ctx.state.model?.zones || []).some((z) => JSON.stringify(z.cons || {}).includes(`"${id}"`));

  // ---------------------------------------------------------------- render dispatcher
  function render() {
    const box = $('#matBody');
    if (tab === 'assign') box.innerHTML = renderAssign();
    else if (tab === 'cons') box.innerHTML = renderCons();
    else if (tab === 'lib') box.innerHTML = renderLib();
    else box.innerHTML = renderEval();
    bind(box);
  }

  // ---------------------------------------------------------------- assign
  function renderAssign() {
    const ev = ctx.state.model ? evaluateEnvelope(lib, ctx.state.model, ctx.state.settings) : null;
    const area = (k) => ev?.rows.find((r) => r.key === k)?.A;
    const nOver = (ctx.state.model?.zones || []).reduce((a, z) => a + Object.keys(z.cons?.wall || {}).length + Object.keys(z.cons?.win || {}).length + (z.cons?.roof ? 1 : 0) + (z.cons?.floor ? 1 : 0), 0);
    const rows = Object.entries(CATEGORIES).map(([cat, c]) => {
      if (c.glazing) {
        const g = glazingProps(lib, lib.assign.window);
        return `<tr><td>${c.label}</td><td><select data-assign="window">${Object.entries(lib.glazing).map(([id, x]) => `<option value="${id}" ${id === lib.assign.window ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></td>
          <td class="n">${fmt(g?.U, 2)}</td><td class="n" title="SHGC">${fmt(g?.shgc, 2)}</td><td class="n">${fmt(area('window'))}</td><td></td></tr>`;
      }
      const id = lib.assign[cat], p = consProps(lib, id);
      const warn = cat === 'roof' && p && p.U > ROOF_REF_U ? ` <span class="badge warn" title="Taiwan building code: roof average U (Uar) ≤ 0.8 W/m²·K">&gt; 0.8</span>` : '';
      return `<tr><td>${c.label}</td><td><select data-assign="${cat}">${consOfCat(cat).map(([cid, x]) => `<option value="${cid}" ${cid === id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></td>
        <td class="n">${fmt(p?.U, 2)}${warn}</td><td class="n">${fmt(p?.C)}</td><td class="n">${fmt(area(cat))}</td><td><button class="btn small" data-edit="${id}">Edit</button></td></tr>`;
    }).join('');
    return `<div class="row"><label class="small">Envelope model
        <select data-envmode><option value="layers" ${ctx.state.settings.envelopeMode !== 'simple' ? 'selected' : ''}>Layered constructions (this panel)</option>
        <option value="simple" ${ctx.state.settings.envelopeMode === 'simple' ? 'selected' : ''}>Simple U-values (Simulation Settings)</option></select></label></div>
      <table class="mat"><thead><tr><th>Surface</th><th>Construction</th><th class="n">U W/m²K</th><th class="n" title="Areal heat capacity">κ kJ/m²K</th><th class="n">Area m²</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <p class="muted small">For windows the κ column shows SHGC. Select a wall, roof or floor in the 3D view to override its construction (Entity Info). ${nOver ? `<b>${nOver}</b> surface override(s) active. <button class="btn small" data-clearover>Clear all overrides</button>` : 'No surface overrides.'}</p>`;
  }

  // ---------------------------------------------------------------- construction editor
  function renderCons() {
    if (!lib.constructions[editId]) editId = Object.keys(lib.constructions)[0];
    const c = lib.constructions[editId], p = consProps(lib, editId);
    const groups = Object.keys(CATEGORIES).filter((k) => !CATEGORIES[k].glazing).map((cat) => `<optgroup label="${esc(CATEGORIES[cat].label)}">${consOfCat(cat).map(([id, x]) => `<option value="${id}" ${id === editId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('');
    const matOpts = (sel) => Object.entries(lib.materials).map(([id, m]) => `<option value="${id}" ${id === sel ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    const totalT = c.layers.reduce((a, l) => a + (lib.materials[l.m]?.noMass ? 0.03 : l.t), 0) || 1;
    const section = c.layers.map((l) => { const m = lib.materials[l.m]; const w = ((m?.noMass ? 0.03 : l.t) / totalT) * 100; return `<div style="width:${w}%;background:${layerColor(m)}" title="${esc(m?.name)} ${m?.noMass ? 'R ' + m.R : fmt(l.t * 1000, 1) + ' mm'}"></div>`; }).join('');
    const rows = c.layers.map((l, i) => {
      const m = lib.materials[l.m];
      return `<tr><td class="n">${i + 1}</td><td><select data-lm="${i}">${matOpts(l.m)}</select></td>
        <td><input type="number" step="1" min="0" data-lt="${i}" value="${fmt(l.t * 1000, 1).replace(/,/g, '')}" ${m?.noMass ? 'disabled title="No-mass layer: thermal resistance only"' : ''}></td>
        <td class="n">${fmt(m?.noMass ? m.R : l.t / (m?.k || 1), 3)}</td>
        <td class="actions"><button class="btn small" data-up="${i}" ${i ? '' : 'disabled'}>↑</button><button class="btn small" data-down="${i}" ${i < c.layers.length - 1 ? '' : 'disabled'}>↓</button><button class="btn small" data-del="${i}" ${c.layers.length > 1 ? '' : 'disabled'}>✕</button></td></tr>`;
    }).join('');
    return `<div class="row nowrap"><select data-pick>${groups}</select><button class="btn small" data-dup>Duplicate</button><button class="btn small" data-delcons ${inUse(editId) ? 'disabled title="In use"' : ''}>Delete</button></div>
      <div class="grid2"><label>Name<input type="text" data-cname value="${esc(c.name)}"></label>
        <label>Category<select data-ccat>${Object.entries(CATEGORIES).filter(([, x]) => !x.glazing).map(([k, x]) => `<option value="${k}" ${k === c.cat ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label></div>
      <div class="xsec"><span>Outside</span><div class="xbar">${section}</div><span>Inside</span></div>
      <table class="mat"><thead><tr><th>#</th><th>Material (outside → inside)</th><th>mm</th><th class="n">R</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <div class="row"><button class="btn small" data-addlayer>+ Add layer</button></div>
      <div class="tiles">
        <div class="tile"><div class="k">U-value</div><div class="v">${fmt(p.U, 3)}<span class="u">W/m²·K</span></div></div>
        <div class="tile"><div class="k">Total R (with surface films)</div><div class="v">${fmt(p.Rt, 3)}<span class="u">m²·K/W</span></div></div>
        <div class="tile"><div class="k">Areal heat capacity κ</div><div class="v">${fmt(p.C)}<span class="u">kJ/m²·K</span></div></div>
        <div class="tile"><div class="k">Mass · thickness</div><div class="v">${fmt(p.mass)}<span class="u">kg/m² · ${fmt(p.T * 1000)} mm</span></div></div>
      </div>
      <p class="muted small">Surface films: inside ${CATEGORIES[c.cat].Rsi}, outside ${CATEGORIES[c.cat].Rse} m²·K/W. Changes apply to every surface using this construction.</p>`;
  }

  // ---------------------------------------------------------------- library
  function renderLib() {
    const mats = Object.entries(lib.materials).map(([id, m]) => `<tr><td><input type="text" data-mname="${id}" value="${esc(m.name)}"></td>
      ${m.noMass ? `<td colspan="3" class="small muted">No-mass layer · R <input type="number" step="0.01" data-mR="${id}" value="${m.R}" class="w60"></td>`
        : `<td><input type="number" step="0.01" data-mk="${id}" value="${m.k}"></td><td><input type="number" step="10" data-mrho="${id}" value="${m.rho}"></td><td><input type="number" step="10" data-mcp="${id}" value="${m.cp}"></td>`}
      <td><input type="number" step="0.05" min="0" max="1" data-msa="${id}" value="${m.sa}"></td>
      <td><button class="btn small" data-mdel="${id}" ${matUsed(id) ? 'disabled title="Used in a construction"' : ''}>✕</button></td></tr>`).join('');
    const glz = Object.entries(lib.glazing).map(([id, g]) => `<tr><td><input type="text" data-gname="${id}" value="${esc(g.name)}"></td>
      <td><input type="number" step="0.1" data-gU="${id}" value="${g.U}"></td><td><input type="number" step="0.01" data-gshgc="${id}" value="${g.shgc}"></td><td><input type="number" step="0.01" data-gvt="${id}" value="${g.vt}"></td>
      <td><button class="btn small" data-gdel="${id}" ${Object.values(lib.assign).includes(id) || inUse(id) ? 'disabled title="In use"' : ''}>✕</button></td></tr>`).join('');
    return `<div class="sub" style="margin-top:0">Opaque materials</div>
      <div class="scrollx"><table class="mat lib"><thead><tr><th>Name</th><th>k W/m·K</th><th>ρ kg/m³</th><th>cp J/kg·K</th><th title="Solar absorptance of an exposed face">αs</th><th></th></tr></thead><tbody>${mats}</tbody></table></div>
      <div class="row"><button class="btn small" data-addmat>+ Material</button><button class="btn small" data-addair>+ Air gap / no-mass layer</button></div>
      <div class="sub">Glazing types</div>
      <div class="scrollx"><table class="mat lib"><thead><tr><th>Name</th><th>U W/m²K</th><th>SHGC</th><th>VT</th><th></th></tr></thead><tbody>${glz}</tbody></table></div>
      <div class="row"><button class="btn small" data-addglz>+ Glazing</button><button class="btn small" data-resetlib>Reset library to defaults</button></div>`;
  }
  const matUsed = (id) => Object.values(lib.constructions).some((c) => c.layers.some((l) => l.m === id));

  // ---------------------------------------------------------------- evaluation
  function renderEval() {
    if (!ctx.state.model) return '<p class="muted">Generate thermal zones first.</p>';
    const ev = evaluateEnvelope(lib, ctx.state.model, ctx.state.settings);
    const label = { extWall: 'Exterior walls', window: 'Windows', roof: 'Roofs', groundFloor: 'Ground floors', exposedFloor: 'Exposed floors', infiltration: 'Infiltration' };
    const maxUA = Math.max(...ev.rows.map((r) => r.UA));
    const rows = ev.rows.map((r) => `<tr><td>${label[r.key]}</td><td class="n">${r.A ? fmt(r.A) : '–'}</td><td class="n">${r.U != null ? fmt(r.U, 2) : '–'}</td>
      <td class="n">${fmt(r.UA)}</td><td class="barcell"><div class="hbar" style="width:${(r.UA / maxUA) * 100}%"></div><span>${fmt(r.share * 100)}%</span></td>
      <td class="n">${fmt(r.peakC / 1000, 1)}</td><td class="n">${fmt(r.heatLoss / 1000, 1)}</td></tr>`).join('');
    const ori = Object.entries(ev.byOrient).map(([o, v]) => `<td class="n">${fmt(v.wall + v.win ? (v.win / (v.wall + v.win)) * 100 : 0)}%</td>`).join('');
    return `<div class="tiles">
        <div class="tile"><div class="k">Envelope UA (incl. infiltration)</div><div class="v">${fmt(ev.UAtot)}<span class="u">W/K</span></div></div>
        <div class="tile"><div class="k">Mean envelope U</div><div class="v">${fmt(ev.Umean, 2)}<span class="u">W/m²·K</span></div></div>
        <div class="tile"><div class="k">Peak cooling (envelope)</div><div class="v">${fmt(ev.peakC / 1000)}<span class="u">kW · ${fmt(ev.peakC / ev.floorA)} W/m²</span></div></div>
        <div class="tile"><div class="k">Design heat loss</div><div class="v">${fmt(ev.heatLoss / 1000)}<span class="u">kW · ${fmt(ev.heatLoss / ev.floorA)} W/m²</span></div></div>
      </div>
      <table class="mat"><thead><tr><th>Component</th><th class="n">Area m²</th><th class="n">U</th><th class="n">UA W/K</th><th>Share of UA</th><th class="n">Cool kW</th><th class="n">Heat kW</th></tr></thead><tbody>${rows}</tbody></table>
      <table class="mat small"><thead><tr><th>WWR by facing</th><th class="n">N</th><th class="n">E</th><th class="n">S</th><th class="n">W</th></tr></thead><tbody><tr><td></td>${ori}</tr></tbody></table>
      <p class="muted small">Steady-state screening at design conditions: cooling ΔT ${fmt(ev.dTc, 1)} K (${ctx.state.settings.designDays.coolDB} → ${ctx.state.settings.hvac.coolSP} °C) plus sol-air on walls/roofs and SHGC × peak irradiance on windows (≈25°N clear sky: N 140, E/W 620, S 250, roof 950 W/m²); heating ΔT ${fmt(ev.dTh, 1)} K. Component peaks are non-coincident. For hour-by-hour loads, run EnergyPlus — the Results panel then shows the annual heat-gain breakdown and a comparison with your baseline.</p>
      <div class="row"><button class="btn primary run" data-runsim>Run EnergyPlus</button></div>`;
  }

  // ---------------------------------------------------------------- events
  function bind(box) {
    const on = (sel, ev, fn) => box.querySelectorAll(sel).forEach((e) => e.addEventListener(ev, fn));
    box.querySelectorAll('input, select').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
    const changed = (rerender = true) => { save(); ctx.refreshEnergy(); ctx.renderEntity(); if (rerender) render(); };
    // assign
    on('[data-assign]', 'change', (e) => { lib.assign[e.target.dataset.assign] = e.target.value; changed(); ctx.hint(`Assigned ${e.target.selectedOptions[0].text}`); });
    on('[data-envmode]', 'change', (e) => { ctx.state.settings.envelopeMode = e.target.value; ctx.saveSettings(); render(); ctx.onEnvModeChanged?.(); });
    on('[data-edit]', 'click', (e) => { editId = e.target.dataset.edit; setTab('cons'); });
    on('[data-clearover]', 'click', () => { ctx.pushUndo(); for (const z of ctx.state.model.zones) delete z.cons; changed(); });
    on('[data-runsim]', 'click', () => ctx.runSimulation());
    // construction editor
    const c = lib.constructions[editId];
    on('[data-pick]', 'change', (e) => { editId = e.target.value; render(); });
    on('[data-dup]', 'click', () => { const id = uid('c'); lib.constructions[id] = JSON.parse(JSON.stringify({ ...c, name: c.name + ' (copy)' })); editId = id; changed(); });
    on('[data-delcons]', 'click', async () => { if (!(await ask(`Delete construction "${c.name}"?`))) return; delete lib.constructions[editId]; editId = Object.keys(lib.constructions)[0]; changed(); });
    on('[data-cname]', 'change', (e) => { c.name = e.target.value || c.name; changed(); });
    on('[data-ccat]', 'change', (e) => { c.cat = e.target.value; changed(); });
    on('[data-lm]', 'change', (e) => { const l = c.layers[+e.target.dataset.lm]; l.m = e.target.value; if (lib.materials[l.m].noMass) l.t = 0; else if (!l.t) l.t = 0.02; changed(); });
    on('[data-lt]', 'change', (e) => { c.layers[+e.target.dataset.lt].t = Math.max(0.0005, +e.target.value / 1000); changed(); });
    on('[data-up]', 'click', (e) => { const i = +e.target.dataset.up; [c.layers[i - 1], c.layers[i]] = [c.layers[i], c.layers[i - 1]]; changed(); });
    on('[data-down]', 'click', (e) => { const i = +e.target.dataset.down; [c.layers[i + 1], c.layers[i]] = [c.layers[i], c.layers[i + 1]]; changed(); });
    on('[data-del]', 'click', (e) => { c.layers.splice(+e.target.dataset.del, 1); changed(); });
    on('[data-addlayer]', 'click', () => { c.layers.push({ m: 'mortar', t: 0.015 }); changed(); });
    // library
    const setM = (attr, key, conv = Number) => on(`[data-${attr}]`, 'change', (e) => { const id = e.target.getAttribute(`data-${attr}`); lib.materials[id][key] = conv(e.target.value); changed(false); });
    setM('mname', 'name', String); setM('mk', 'k'); setM('mrho', 'rho'); setM('mcp', 'cp'); setM('msa', 'sa'); setM('mR', 'R');
    const setG = (attr, key, conv = Number) => on(`[data-${attr}]`, 'change', (e) => { const id = e.target.getAttribute(`data-${attr}`); lib.glazing[id][key] = conv(e.target.value); changed(false); });
    setG('gname', 'name', String); setG('gU', 'U'); setG('gshgc', 'shgc'); setG('gvt', 'vt');
    on('[data-mdel]', 'click', (e) => { delete lib.materials[e.target.dataset.mdel]; changed(); });
    on('[data-gdel]', 'click', (e) => { delete lib.glazing[e.target.dataset.gdel]; changed(); });
    on('[data-addmat]', 'click', () => { lib.materials[uid('m')] = { name: 'New material', k: 1.0, rho: 1500, cp: 1000, sa: 0.6 }; changed(); });
    on('[data-addair]', 'click', () => { lib.materials[uid('m')] = { name: 'New air gap', noMass: true, R: 0.18, sa: 0.6 }; changed(); });
    on('[data-addglz]', 'click', () => { lib.glazing[uid('g')] = { name: 'New glazing', U: 2.8, shgc: 0.5, vt: 0.6 }; changed(); });
    on('[data-resetlib]', 'click', async () => {
      if (!(await ask('Reset all materials, constructions, glazing and assignments to the defaults? Your edits will be lost.'))) return;
      const d = defaultLibrary(); for (const k of Object.keys(d)) lib[k] = d[k]; changed();
    });
  }

  panel.querySelector('h3').addEventListener('click', () => { if (panel.classList.contains('open')) render(); });
  return { render, open(t) { panel.classList.add('open'); setTab(t || tab); panel.scrollIntoView({ behavior: 'smooth' }); } };
}

// ---------------------------------------------------------------- Entity Info: per-surface construction override
export function overrideHtml(lib, zone, sel) {
  const opt = (cat, cur, def) => `<option value="">${esc('Default: ' + (lib.constructions[def]?.name || lib.glazing[def]?.name || def))}</option>` +
    (cat === 'window' ? Object.entries(lib.glazing) : Object.entries(lib.constructions).filter(([, c]) => c.cat === cat))
      .map(([id, x]) => `<option value="${id}" ${id === cur ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  const o = zone.cons || {};
  const show = (cat, cur, key) => {
    const eff = cur || lib.assign[cat];
    const p = cat === 'window' ? glazingProps(lib, eff) : consProps(lib, eff);
    const info = cat === 'window' ? `U ${fmt(p?.U, 2)} · SHGC ${fmt(p?.shgc, 2)}` : `U ${fmt(p?.U, 2)} W/m²K · κ ${fmt(p?.C)} kJ/m²K`;
    return `<div>${cat === 'window' ? 'Glazing' : 'Construction'}</div><div><select data-ovr="${key}">${opt(cat, cur, lib.assign[cat])}</select><div class="muted small">${info}</div></div>`;
  };
  if (sel.surf === 'wall' || sel.surf === 'window') {
    return `<div class="sub">Materials</div><div class="kv">${show('extWall', o.wall?.[sel.edge], 'wall')}${show('window', o.win?.[sel.edge], 'win')}</div>
      <div class="row"><button class="btn small" data-ovrzone>Apply to all walls of this zone</button><button class="btn small" data-ovrfacing>Apply to all walls facing the same way</button></div>`;
  }
  if (sel.surf === 'ceiling' && zone.bc?.ceiling === 'Outdoors') return `<div class="sub">Materials</div><div class="kv">${show('roof', o.roof, 'roof')}</div>`;
  if (sel.surf === 'floor' && (zone.bc?.floor === 'Ground' || zone.bc?.floor === 'OutdoorsFloor')) {
    return `<div class="sub">Materials</div><div class="kv">${show(zone.bc.floor === 'Ground' ? 'groundFloor' : 'exposedFloor', o.floor, 'floor')}</div>`;
  }
  return '';
}
