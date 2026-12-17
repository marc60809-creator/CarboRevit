import { PROJECT } from './project.js'; // must stay first: scopes requests and storage to this tab's project
import { runEnergyPlus, progressDate } from './eplus.js';
import { ask } from './dialog.js';
import * as THREE from 'three';
import { loadIfc } from './ifc.js';
import { Viewer, E2T } from './viewer.js';
import {
  defaultLevels, generateEnergyModel, offsetEdge, edgeFrame, zoneStats, polyArea, computeBoundaries,
  zoneWindows, orientationOf, assignWindows, assignPartitions, partitionSummary, PARTITION_CLASSES, distToBoundary,
  refineLevels, assignColumns, columnSummary,
} from './energy.js';
import { DEFAULT_SETTINGS, buildIdf } from './idf.js';
import { parseCsv, analyse, stackedBars, END_USES, rampColor, RAMP_CSS, fmt, BREAKDOWN } from './results.js';
import { loadLibrary, saveLibrary } from './materials.js';
import { initMaterials, overrideHtml } from './materialsUi.js';
import { initCompliance } from './complianceUi.js';
import { initSiteTools } from './sitetools.js';
import { initZones } from './zonesUi.js';
import { initWeather } from './weather.js';
import { initI18n } from './i18n.js';
import { initWorkspace, lastModelFor } from './workspace.js';
import { initLebr } from './lebrUi.js';
import { initAc } from './acUi.js'; // Air Conditioning (AC) Settings panel: AC OFF vs ON study

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clone = (o) => JSON.parse(JSON.stringify(o));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = {
  ifc: null, ifcName: '', levels: [], model: null, settings: loadSettings(), tool: 'select', sel: null, hover: null,
  undo: [], redo: [], results: null, run: null, info: null, heat: { on: false, metric: 'cool' }, chartMode: 'elec',
  tape: null, push: null, lastPush: null, typeOn: {}, storeyOn: {},
  lib: loadLibrary(), baseline: (() => { try { return JSON.parse(localStorage.getItem('bes.baseline') || 'null'); } catch { return null; } })(),
};
const viewer = new Viewer($('#viewport'));
viewer.onControlsChanged = () => applyToolControls();

function loadSettings() {
  const s = clone(DEFAULT_SETTINGS);
  try { const saved = JSON.parse(localStorage.getItem('bes.settings') || 'null'); if (saved) deepMerge(s, saved); } catch {}
  return s;
}
function saveSettings() { try { localStorage.setItem('bes.settings', JSON.stringify(state.settings)); } catch {} }
function deepMerge(a, b) {
  for (const k of Object.keys(b)) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') deepMerge(a[k], b[k]);
    else if (k in a) a[k] = b[k];
  }
}
const hint = (t) => { $('#hint').textContent = t; };
function setLoading(on, text) {
  $('#loading').classList.toggle('hidden', !on);
  if (text) $('#loadingText').textContent = text;
}

// ====================================================================== IFC loading
async function openIfcBuffer(buf, name, rel = '') {
  setLoading(true, `Loading ${name}…`);
  try {
    await new Promise((r) => setTimeout(r, 30));
    const ifc = await loadIfc(buf, (t) => { $('#loadingText').textContent = t; });
    state.ifc = ifc; state.ifcName = name; state.ifcRel = rel;
    state.ifcBytes = buf; // original file bytes: the embodied-carbon engines read the same model from these
    if (rel) workspaceUi?.rememberModel(rel);
    workspaceUi?.refresh();
    const fit = viewer.setIfc(ifc); // builds the meshes, then centres and fits the whole model in the viewport
    if (fit?.empty) throw new Error('the file contains no displayable geometry (no tessellated building elements)');
    state.levels = defaultLevels(ifc.storeys);
    state.levelNotes = refineLevels(state.levels, ifc);
    state.typeOn = {}; state.storeyOn = {};
    renderLevels(); buildTags();
    $('#projectName').textContent = `[${PROJECT.name}] ${name}${ifc.projectName ? ' — ' + ifc.projectName : ''} · ${ifc.elements.length} elements · ${ifc.storeys.length} storeys`;
    $('#projectName').title = `Project folder: ${PROJECT.root}\nSource file: ${rel ? PROJECT.root.replace(/[\\/]+$/, '') + '\\' + rel.replace(/\//g, '\\') : name}`;
    document.title = `${PROJECT.name} — ${name} — BIM Energy Studio`;
    state.project = { name: PROJECT.name, root: PROJECT.root, source: rel || name };
    const sec = $('#secH'); sec.min = Math.floor(ifc.bbox.min.y); sec.max = Math.ceil(ifc.bbox.max.y); sec.value = (ifc.bbox.min.y + ifc.bbox.max.y) / 2;
    updateSection();
    setLoading(true, 'Generating thermal zones…');
    await new Promise((r) => setTimeout(r, 30));
    state.model = null; state.undo = []; state.redo = []; state.results = null;
    generate(false);
    updateSun();
    if (window.parent && window.parent !== window) {
      try {
        const zCount = state.model?.zones?.length || 0;
        const zArea = state.model?.zones ? state.model.zones.reduce((s, z) => s + Math.abs(polyArea(z.poly)), 0) : 0;
        window.parent.postMessage({ type: 'ENERGY_STUDIO_MODEL_LOADED', name, zones: zCount, area: Math.round(zArea), storeys: ifc.storeys?.length || 0 }, '*');
      } catch {}
    }
    const nfix = ifc.placementFixes?.length || 0;
    hint(`${nfix ? `Repositioned ${nfix} elements with a broken host placement (Revit export bug). ` : ""}${fit?.outliers ? `Zoom-to-fit ignores ${fit.outliers} stray elements far from the building. ` : ''}Loaded ${name}. Middle-drag to orbit, right-drag to pan, wheel to zoom. Select (Space) to inspect elements.`);
  } catch (e) {
    console.error(e);
    hint('Failed to load IFC: ' + e.message);
    alert('Failed to load IFC: ' + e.message);
  } finally { setLoading(false); }
}
async function openIfcUrl(url, name, rel = '') {
  setLoading(true, `Downloading ${name}…`);
  const res = await fetch(url);
  if (!res.ok) { setLoading(false); hint('Could not fetch ' + url); return; }
  await openIfcBuffer(await res.arrayBuffer(), name, rel);
}

// ====================================================================== tags
function buildTags() {
  const types = new Map(), storeys = new Map();
  for (const el of state.ifc.elements) {
    types.set(el.type, (types.get(el.type) || 0) + 1);
    storeys.set(el.storey, (storeys.get(el.storey) || 0) + 1);
  }
  const mk = (map, target, store) => {
    target.innerHTML = '';
    for (const [k, n] of [...map.entries()].sort((a, b) => (store === state.storeyOn ? 0 : b[1] - a[1]))) {
      store[k] = store[k] ?? true;
      const lab = document.createElement('label');
      lab.innerHTML = `<input type="checkbox" ${store[k] ? 'checked' : ''}> <span>${esc(k.replace(/^Ifc/, ''))}</span><span class="cnt">${n}</span>`;
      lab.querySelector('input').onchange = (e) => { store[k] = e.target.checked; applyTagVisibility(); };
      target.appendChild(lab);
    }
  };
  const storeyOrder = new Map([...state.ifc.storeys.map((s) => [s.name, storeys.get(s.name) || 0]), ...storeys]);
  mk(types, $('#tagTypes'), state.typeOn);
  mk(new Map([...storeyOrder].filter(([, n]) => n > 0)), $('#tagStoreys'), state.storeyOn);
}
function applyTagVisibility() { viewer.setGroupVisibility((g) => state.typeOn[g.type] !== false && state.storeyOn[g.storey] !== false); }

// ====================================================================== levels & generation
function renderLevels() {
  const tb = $('#levelRows'); tb.innerHTML = '';
  state.levels.forEach((lv, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input type="checkbox" ${lv.include ? 'checked' : ''}></td><td>${esc(lv.name)}</td>
      <td><input type="number" step="0.05" value="${lv.elevation}"></td><td><input type="number" step="0.05" min="0" value="${lv.height}"></td>`;
    const [cb, el, h] = tr.querySelectorAll('input');
    cb.onchange = () => { lv.include = cb.checked; lv.forced = cb.checked; };
    el.onchange = () => { lv.elevation = +el.value; };
    h.onchange = () => { lv.height = +h.value; };
    tb.appendChild(tr);
  });
}
function generate(withUndo = true) {
  if (!state.ifc) return;
  if (withUndo && state.model) pushUndo();
  const opts = {
    closeRadius: +$('#optClose').value, tolerance: +$('#optTol').value, orthogonal: $('#optOrtho').checked,
    unify: $('#optUnify').checked, unifyTol: +$('#optUnifyTol').value, shading: $('#optShading').checked,
  };
  const t0 = performance.now();
  const res = generateEnergyModel(state.ifc, state.levels, opts);
  state.model = { zones: res.zones, shading: res.shading, context: state.model?.context || [] };
  state.results = null; renderResults();
  $('#genLog').innerHTML = [...(state.levelNotes || []), ...res.log].map(esc).join('<br>') + ` <span class="muted">(${Math.round(performance.now() - t0)} ms)</span>`;
  lebrUi?.refresh();
  acUi?.render(); acUi?.paint();
  renderLevels();
  $('#showEnergy').checked = true; viewer.energyRoot.visible = true;
  setStyle('xray');
  state.sel = null;
  refreshEnergy();
  renderEntity();
}

function refreshEnergy(light = false) {
  let heat = null, surfColor = null;
  if (state.heat.on && state.results && state.heat.metric === 'solar' && state.results.solar) {
    // facade / roof incident solar heat map, per surface
    const bs = state.results.solar.bySurface;
    const vals = [...bs.values()];
    const lo = Math.min(...vals), hi = Math.max(...vals);
    surfColor = (z, surf, k) => {
      const v = bs.get((surf === 'wall' ? `${z.name}_WALL_${k + 1}` : `${z.name}_CEILING`).toUpperCase());
      return v == null ? undefined : rampColor(hi > lo ? (v - lo) / (hi - lo) : 0.5);
    };
    const lg = $('#legendHeat'); lg.hidden = false;
    lg.innerHTML = `<b>Incident solar</b> (kWh/m²·yr)<div class="bar" style="background:${RAMP_CSS}"></div><div class="ends"><span>${fmt(lo, 0)}</span><span>${fmt(hi, 0)}</span></div>`;
  } else if (state.heat.on && state.results) {
    const vals = new Map();
    for (const [name, t] of state.results.zoneTot) {
      const z = state.model.zones.find((zz) => zz.name === name);
      if (!z) continue;
      const A = Math.abs(polyArea(z.poly));
      const v = state.heat.metric === 'cool' ? t.cooling : state.heat.metric === 'heat' ? t.heating : t.cooling + t.heating;
      vals.set(name, v / 3.6e6 / A);
    }
    const arr = [...vals.values()];
    const lo = Math.min(...arr), hi = Math.max(...arr);
    heat = new Map([...vals].map(([k, v]) => [k, rampColor(hi > lo ? (v - lo) / (hi - lo) : 0.5)]));
    const lg = $('#legendHeat'); lg.hidden = false;
    const name = { cool: 'Cooling load', heat: 'Heating load', total: 'Heating + cooling load' }[state.heat.metric];
    lg.innerHTML = `<b>${name}</b> (kWh/m²)<div class="bar" style="background:${RAMP_CSS}"></div><div class="ends"><span>${fmt(lo, 1)}</span><span>${fmt(hi, 1)}</span></div>`;
  } else $('#legendHeat').hidden = true;
  viewer.setContext(state.model?.context || [], { selected: state.sel?.kind === 'context' ? state.sel.idx : null });
  if (light) return; // fast path while dragging a neighbouring building
  // concrete columns follow the (possibly push/pulled) zone outlines
  if (state.ifc && state.model) for (const z of state.model.zones) assignColumns(state.ifc, z);
  viewer.setEnergyModel(state.model, state.settings, { heat, surfColor });
  paintEnergy();
  renderZoneList();
  renderContextList();
  if (document.querySelector("#pMaterials")?.classList.contains("open")) materialsUi?.render();
  if (complianceUi?.isOpen()) complianceUi.render();
}

// ====================================================================== zone list
function renderZoneList() {
  const box = $('#zoneList');
  if (!state.model) { box.innerHTML = ''; return; }
  computeBoundaries(state.model.zones, state.settings);
  let totA = 0, totP = 0;
  const rows = state.model.zones.map((z, i) => {
    const st = zoneStats(z, state.settings);
    if (z.include) { totA += st.area; totP += st.partitionArea; }
    const sel = state.sel?.kind === 'energy' && state.sel.zone === i ? 'sel' : '';
    return `<tr data-i="${i}" class="${sel}"><td><input type="checkbox" ${z.include ? 'checked' : ''} data-inc="${i}" title="Include in simulation"></td>
      <td>${esc(z.name)}</td><td class="n">${fmt(st.area)}</td><td class="n">${fmt(st.height, 2)}</td><td class="n">${fmt(st.wwr * 100)}%</td><td class="n">${z.partitions?.length ? fmt(st.partitionArea) : "–"}</td><td class="n" title="interior / in facade">${st.columns.interior + st.columns.perimeter ? `${st.columns.interior}/${st.columns.perimeter}` : '–'}</td></tr>`;
  }).join('');
  box.innerHTML = `<table><thead><tr><th></th><th>Zone</th><th class="n">Area m²</th><th class="n">H m</th><th class="n">WWR</th><th class="n" title="Interior partition face area (one side) used as internal mass">Part. m²</th><th class="n" title="Concrete columns: interior (thermal mass) / in the facade (thermal bridge)">Col.</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td></td><td><b>Total conditioned</b></td><td class="n"><b>${fmt(totA)}</b></td><td></td><td></td><td class="n"><b>${fmt(totP)}</b></td><td></td></tr></tfoot></table>`;
  box.querySelectorAll('tbody tr').forEach((tr) => tr.addEventListener('click', (e) => {
    if (e.target.matches('input')) return;
    select({ kind: 'energy', zone: +tr.dataset.i, surf: 'zone' });
  }));
  box.querySelectorAll('[data-inc]').forEach((cb) => cb.addEventListener('change', () => {
    pushUndo(); state.model.zones[+cb.dataset.inc].include = cb.checked; refreshEnergy(); renderEntity();
  }));
}

// ====================================================================== selection & entity info
function select(sel) {
  state.sel = sel; paintSelection(); paintEnergy(); renderEntity(); renderZoneList();
  viewer.setContext(state.model?.context || [], { selected: sel?.kind === 'context' ? sel.idx : null });
  if (sel?.kind === 'context' || sel?.kind === 'room') $('#pEntity').classList.add('open');
  zonesUi?.onSelect(sel);
}
function renderContextList() {
  const box = $('#ctxList');
  if (!box || !siteTools) return;
  box.innerHTML = siteTools.listHtml();
  siteTools.bindList(box);
}
function paintSelection() {
  viewer.overlay.clear();
  if (state.sel?.kind === 'bim') {
    const el = state.sel.el;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(el.positions, 3));
    g.setIndex(new THREE.BufferAttribute(el.indices, 1));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2a78d6, transparent: true, opacity: 0.35, depthTest: false, side: THREE.DoubleSide }));
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), new THREE.LineBasicMaterial({ color: 0x1557c0, depthTest: false }));
    m.renderOrder = e.renderOrder = 10; m.raycast = e.raycast = () => {};
    viewer.overlay.add(m, e);
  }
}
function paintEnergy() {
  viewer.energyRoot.traverse((o) => {
    if (!o.isMesh || !o.userData.energy) return;
    const ud = o.userData;
    let em = 0x000000;
    const s = state.sel;
    if (s?.kind === 'energy' && ud.zone === s.zone) {
      if (s.surf === 'zone' || (ud.surf === s.surf && ud.edge === s.edge && (s.surf !== 'window' || ud.win === s.win) && (s.surf !== 'partition' || ud.idx === s.idx))) em = 0x1d4f9c;
      else em = 0x0b1d3a;
    }
    const h = state.hover;
    if (h && ud.zone === h.zone && ud.surf === h.surf && ud.edge === h.edge) em = 0x2f6fd0;
    o.material.emissive?.setHex(em);
  });
}

function renderEntity() {
  const box = $('#entity');
  const s = state.sel;
  if (!s) { box.innerHTML = '<p class="muted">Nothing selected. Use the Select tool (Space) and click on an element or energy surface.</p>'; return; }
  if (s.kind === 'room') { box.innerHTML = zonesUi?.entityHtml(s.id) || ''; return; }
  if (s.kind === 'context') {
    if (!state.model?.context?.[s.idx]) { box.innerHTML = ''; return; }
    box.innerHTML = siteTools.entityHtml(s.idx);
    siteTools.bindEntity(box, s.idx);
    return;
  }
  if (s.kind === 'bim') {
    const el = s.el;
    const roleTxt = { enclosure: 'Envelope (used for zone detection)', glazing: 'Glazing (projected to facades)', shading: 'Sun shading (exported as shading)', other: 'Not used in energy model' }[el.role];
    let html = `<div class="kv"><div>IFC class</div><div><b>${el.type}</b></div><div>Name</div><div>${esc(el.name)}</div>
      <div>Type</div><div>${esc(el.objectType)}</div><div>Storey</div><div>${esc(el.storey)}</div><div>GlobalId</div><div>${esc(el.gid)}</div>
      <div>Express ID</div><div>#${el.id}</div><div>Energy role</div><div>${roleTxt}</div>
      <div>Size (m)</div><div>${fmt(el.bbox.max.x - el.bbox.min.x, 2)} × ${fmt(el.bbox.max.z - el.bbox.min.z, 2)} × ${fmt(el.bbox.max.y - el.bbox.min.y, 2)}</div></div>`;
    for (const ps of state.ifc.getProperties(el.id)) {
      if (ps.name === 'Attributes') continue;
      html += `<details class="pset"><summary>${esc(ps.name)}</summary><div class="kv">${Object.entries(ps.props).map(([k, v]) => `<div>${esc(k)}</div><div>${esc(v)}</div>`).join('')}</div></details>`;
    }
    html += `<div class="row"><button class="btn small" id="btnHideEl">Hide element</button><span class="muted small">Hidden elements are ignored when generating zones.</span></div>`;
    box.innerHTML = html;
    $('#btnHideEl').onclick = () => { viewer.setElementHidden(el, true); select(null); };
    return;
  }
  const z = state.model.zones[s.zone];
  if (!z) { box.innerHTML = ''; return; }
  computeBoundaries(state.model.zones, state.settings);
  const st = zoneStats(z, state.settings);
  const bcTxt = (b) => (typeof b === 'object' ? `Interzone ↔ ${b.surface}` : b === 'OutdoorsFloor' ? 'Outdoors (exposed floor)' : b);
  let html = `<div class="sub" style="margin-top:0">Thermal zone</div><div class="kv">
    <div>Name</div><div><input type="text" id="zName" value="${esc(z.name)}"></div>
    <div>Level</div><div>${esc(z.level)}</div>
    <div>Floor (m)</div><div><input type="number" step="0.05" id="zZ0" value="${z.z0}"></div>
    <div>Ceiling (m)</div><div><input type="number" step="0.05" id="zZ1" value="${z.z1}"></div>
    <div>Simulate</div><div><label><input type="checkbox" id="zInc" ${z.include ? 'checked' : ''}> include</label></div>
    <div>Floor area</div><div>${fmt(st.area, 1)} m²</div><div>Volume</div><div>${fmt(st.volume)} m³</div>
    <div>Wall / window</div><div>${fmt(st.wallArea)} / ${fmt(st.windowArea)} m² (WWR ${fmt(st.wwr * 100, 1)}%)</div>
    <div>Floor BC</div><div>${bcTxt(z.bc.floor)}</div><div>Ceiling BC</div><div>${bcTxt(z.bc.ceiling)}</div>
    <div>Vertices</div><div>${z.poly.length}</div></div>`;
  if (s.surf === 'wall' || s.surf === 'window') {
    const f = edgeFrame(z.poly, s.edge);
    const wins = zoneWindows(z, state.settings)[s.edge];
    const wa = wins.reduce((a, w) => a + (w.t1 - w.t0) * (w.z1 - w.z0), 0);
    const az = (((Math.atan2(f.n[0], f.n[1]) * 180) / Math.PI + state.settings.northAxis) % 360 + 360) % 360;
    html += `<div class="sub">${s.surf === 'window' ? 'Window' : 'Wall'} — ${z.name}_Wall_${s.edge + 1}</div><div class="kv">
      <div>Facing</div><div>${orientationOf(f.n, state.settings.northAxis)} (azimuth ${fmt(az)}°)</div>
      <div>Length</div><div>${fmt(f.L, 2)} m</div><div>Gross area</div><div>${fmt(f.L * (z.z1 - z.z0), 1)} m²</div>
      <div>Windows</div><div>${wins.length} · ${fmt(wa, 1)} m² (${fmt((wa / (f.L * (z.z1 - z.z0))) * 100, 1)}%)</div>
      ${state.settings.envelopeMode === 'simple' ? `<div>Construction</div><div>ExtWall (U ${state.settings.constructions.wallU})</div>` : ''}</div>
      <div class="row">${state.settings.glazingMode === 'ifc' ? '<button class="btn small" id="btnClearWin">Remove windows on this wall</button>' : ''}</div>`;
  } else if (s.surf === 'floor' || s.surf === 'ceiling') {
    html += `<div class="sub">${s.surf === 'floor' ? 'Floor' : 'Ceiling / roof'}</div><p class="muted small">Push/Pull (P) this face to change the floor-to-floor height; zones above move with it.</p>`;
  } else if (s.surf === 'partition' && z.partitions?.[s.idx]) {
    const p = z.partitions[s.idx];
    html += `<div class="sub">Interior partition</div><div class="kv">
      <div>IFC element</div><div>${esc(p.name)} <span class="muted">#${p.id}</span></div>
      <div>Materials</div><div>${esc(p.materials || '—')}</div>
      <div>Class</div><div>${esc(PARTITION_CLASSES[p.cls].label)}</div>
      <div>Length × height</div><div>${fmt(p.length, 2)} × ${fmt(p.z1 - p.z0, 2)} m</div>
      <div>Thickness</div><div>${fmt(p.t * 1000)} mm</div>
      <div>Face area</div><div>${fmt(p.area, 1)} m² per side (openings excluded)</div>
      <div>Internal mass</div><div>${fmt(2 * p.area, 1)} m² · ${fmt(p.t * 500)} mm half-thickness</div></div>
      <div class="row"><button class="btn small" id="btnDropPart">Exclude this wall</button></div>`;
  }
  if (state.settings.envelopeMode !== 'simple') html += overrideHtml(state.lib, z, s);
  // partition summary for the zone
  const ps = partitionSummary(z);
  const pRows = Object.entries(ps).map(([cls, b]) => `<tr><td><i class="swatch" style="background:#${PARTITION_CLASSES[cls].color.toString(16).padStart(6, '0')}"></i>${esc(PARTITION_CLASSES[cls].label)}</td><td class="n">${b.n}</td><td class="n">${fmt(b.length)}</td><td class="n">${fmt(b.area)}</td><td class="n">${fmt(b.tA / b.area * 1000)}</td></tr>`).join('');
  html += `<div class="sub">Interior partitions (internal mass)</div>${pRows ? `<table><thead><tr><th>Class</th><th class="n">Walls</th><th class="n">Length m</th><th class="n">Area m²</th><th class="n">t mm</th></tr></thead><tbody>${pRows}</tbody></table>
    <p class="muted small">${state.settings.partitions ? `Exported to EnergyPlus as InternalMass: ${fmt(2 * st.partitionArea)} m² exposed (both faces), ${fmt(st.partitionArea / st.area, 2)} m² per m² floor.` : 'Not exported — “Interior partitions” is switched off in Detection options.'}</p>`
    : '<p class="muted small">No interior partition walls detected in this zone.</p>'}`;
  // concrete columns
  const cs = st.columns;
  html += `<div class="sub">Concrete columns</div>${cs.interior + cs.perimeter + cs.outside ? `<div class="kv">
    <div>Interior (thermal mass)</div><div>${cs.interior} · ${fmt(cs.massArea)} m² exposed</div>
    <div>In the facade (thermal bridge)</div><div>${cs.perimeter} · ${fmt(st.colWallArea)} m² of exterior wall</div>
    <div>Outside the zone (shading)</div><div>${cs.outside}</div></div>
    <p class="muted small">${state.settings.columns !== false ? 'Exported to EnergyPlus as reinforced concrete: InternalMass for interior columns, full-depth RC wall pieces where columns sit in the facade, shading for outdoor columns.' : 'Not exported: “Concrete columns” is switched off in Detection options.'}</p>`
    : '<p class="muted small">No columns in this zone.</p>'}`;
  html += `<div class="row"><button class="btn small" id="btnRedetect">Re-detect windows</button><button class="btn small" id="btnRedetectPart">Re-detect partitions</button><button class="btn small" id="btnCopyUp">Copy footprint to all zones above</button></div>`;
  box.innerHTML = html;
  const commit = (fn) => { pushUndo(); fn(); refreshEnergy(); renderEntity(); };
  $('#zName').onchange = (e) => commit(() => { z.name = e.target.value.replace(/[^A-Za-z0-9_\-]/g, '_') || z.name; });
  $('#zZ0').onchange = (e) => commit(() => { z.z0 = Math.min(+e.target.value, z.z1 - 1); });
  $('#zZ1').onchange = (e) => commit(() => { z.z1 = Math.max(+e.target.value, z.z0 + 1); });
  $('#zInc').onchange = (e) => commit(() => { z.include = e.target.checked; });
  $('#btnRedetect').onclick = () => commit(() => assignWindows(state.ifc, z));
  $('#btnCopyUp').onclick = () => commit(() => {
    for (const o of state.model.zones) if (o.z0 >= z.z1 - 0.05) { o.poly = clone(z.poly); assignWindows(state.ifc, o); }
  });
  const cw = $('#btnClearWin'); if (cw) cw.onclick = () => commit(() => { z.windows[s.edge] = []; });
  // per-surface construction overrides
  box.querySelectorAll('[data-ovr]').forEach((sel) => (sel.onchange = () => commit(() => {
    const key = sel.dataset.ovr, v = sel.value;
    z.cons ||= {};
    if (key === 'wall' || key === 'win') { z.cons[key] ||= {}; if (v) z.cons[key][s.edge] = v; else delete z.cons[key][s.edge]; }
    else if (v) z.cons[key] = v; else delete z.cons[key];
  })));
  const applyWalls = (targets) => commit(() => {
    const w = z.cons?.wall?.[s.edge], g = z.cons?.win?.[s.edge];
    for (const [zz, k] of targets) {
      zz.cons ||= {}; zz.cons.wall ||= {}; zz.cons.win ||= {};
      if (w) zz.cons.wall[k] = w; else delete zz.cons.wall[k];
      if (g) zz.cons.win[k] = g; else delete zz.cons.win[k];
    }
  });
  const oz = box.querySelector('[data-ovrzone]');
  if (oz) oz.onclick = () => applyWalls(z.poly.map((_, k) => [z, k]));
  const of = box.querySelector('[data-ovrfacing]');
  if (of) of.onclick = () => {
    const dir = orientationOf(edgeFrame(z.poly, s.edge).n, state.settings.northAxis);
    applyWalls(state.model.zones.flatMap((zz) => zz.poly.map((_, k) => [zz, k]).filter(([, k]) => orientationOf(edgeFrame(zz.poly, k).n, state.settings.northAxis) === dir)));
    hint(`Applied to all ${dir}-facing walls.`);
  };
  $('#btnRedetectPart').onclick = () => commit(() => { assignPartitions(state.ifc, z); if (s.surf === 'partition') s.surf = 'zone'; });
  const dp = $('#btnDropPart');
  if (dp) dp.onclick = () => commit(() => { z.partitions.splice(s.idx, 1); s.surf = 'zone'; });
}

// ====================================================================== undo
function pushUndo() { if (!state.model) return; state.undo.push(clone(state.model)); if (state.undo.length > 60) state.undo.shift(); state.redo = []; }
function undo() { if (!state.undo.length) return hint('Nothing to undo.'); state.redo.push(clone(state.model)); state.model = state.undo.pop(); afterModelSwap(); hint('Undo.'); }
function redo() { if (!state.redo.length) return hint('Nothing to redo.'); state.undo.push(clone(state.model)); state.model = state.redo.pop(); afterModelSwap(); hint('Redo.'); }
function afterModelSwap() { if (state.sel?.kind === 'energy' && !state.model.zones[state.sel.zone]) state.sel = null; refreshEnergy(); renderEntity(); }

// ====================================================================== tools
const TOOL_HINTS = {
  select: 'Select: click an IFC element or an energy-model surface. Esc clears the selection.',
  orbit: 'Orbit: drag to orbit. Shift+drag to pan.',
  pan: 'Pan: drag to pan the view.',
  tape: 'Tape Measure: click a start point, then an end point. Snaps to vertices (green). Esc to reset.',
  push: 'Push/Pull: drag an energy-model wall, roof or floor. Hold Shift when starting on a wall to move that facade on all floors. Type a distance + Enter to adjust.',
  hide: 'Hide: click IFC elements to hide them (they are ignored by zone detection). Edit > Unhide all to restore.',
  line: 'Line: click corners of a neighbouring building footprint on the ground; click the first point (or double-click / Enter) to close. Type a length + Enter for exact segments. Esc cancels, Backspace removes the last point.',
  rect: 'Rectangle: click one corner, then the opposite corner, or type width,depth + Enter.',
  move: 'Move: drag a neighbouring building across the ground. Distances update live in Entity Info.',
};
function setTool(t) {
  state.tool = t;
  state.tape = null; state.push = null; state.hover = null; paintEnergy();
  siteTools?.setTool(t);
  $$('.tool[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  $('#viewport').className = 'tool-' + t;
  $('#vcbLabel').textContent = t === 'tape' || t === 'line' ? 'Length' : t === 'push' || t === 'move' ? 'Distance' : t === 'rect' ? 'Dimensions' : 'Measurements';
  $('#vcb').value = '';
  applyToolControls();
  hint(TOOL_HINTS[t]);
}
function applyToolControls() {
  const c = viewer.controls;
  c.mouseButtons = {
    LEFT: state.tool === 'orbit' ? THREE.MOUSE.ROTATE : state.tool === 'pan' ? THREE.MOUSE.PAN : null,
    MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN,
  };
}
function setStyle(s) {
  viewer.setStyle(s);
  $$('.tool[data-style]').forEach((b) => b.classList.toggle('active', b.dataset.style === s));
}

const isEnergyPushable = (o) => o.userData.context || (o.userData.energy && ['wall', 'floor', 'ceiling'].includes(o.userData.surf) && state.model?.zones[o.userData.zone]?.include);
const pickFilterAll = (o) => o.userData.bim || o.userData.energy || o.userData.context || o.userData.room != null;
// which face of a neighbouring building was hit: roof (top) or wall k
function contextFace(hit) {
  const c = state.model.context[hit.object.userData.idx];
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  if (n.y > 0.7) return { ctx: true, idx: hit.object.userData.idx, surf: 'top' };
  const px = hit.point.x, py = -hit.point.z;
  let best = 0, bd = Infinity;
  c.poly.forEach((p, k) => { const d = distToBoundary([px, py], [p, c.poly[(k + 1) % c.poly.length]]); if (d < bd) { bd = d; best = k; } });
  return { ctx: true, idx: hit.object.userData.idx, surf: 'wall', edge: best };
}

let downPos = null;
function bindViewport() {
  const cv = viewer.renderer.domElement;
  cv.addEventListener('pointerdown', (ev) => {
    downPos = { x: ev.clientX, y: ev.clientY };
    if (ev.button !== 0) return;
    if (siteTools?.onDown(ev)) return;
    if (state.tool === 'push') {
      const hit = viewer.pick(ev, isEnergyPushable);
      if (!hit) return;
      if (hit.object.userData.context) {
        const f = contextFace(hit), c = state.model.context[f.idx];
        let normal;
        if (f.surf === 'wall') { const e = edgeFrame(c.poly, f.edge); normal = new THREE.Vector3(e.n[0], 0, -e.n[1]); } else normal = new THREE.Vector3(0, 1, 0);
        state.push = { ud: f, origin: hit.point.clone(), normal, snapshot: clone(state.model), d: 0 };
        viewer.controls.enabled = false; cv.setPointerCapture(ev.pointerId);
        return;
      }
      const ud = hit.object.userData;
      const z = state.model.zones[ud.zone];
      let normal;
      if (ud.surf === 'wall') { const f = edgeFrame(z.poly, ud.edge); normal = new THREE.Vector3(f.n[0], 0, -f.n[1]); }
      else normal = new THREE.Vector3(0, ud.surf === 'ceiling' ? 1 : -1, 0);
      state.push = { ud: { ...ud }, origin: hit.point.clone(), normal, snapshot: clone(state.model), all: ev.shiftKey, d: 0 };
      viewer.controls.enabled = false;
      cv.setPointerCapture(ev.pointerId);
    }
  });
  cv.addEventListener('pointermove', (ev) => {
    if (siteTools?.onMove(ev)) return;
    if (state.push) {
      const ray = viewer.ray(ev);
      const p = state.push;
      const w0 = p.origin.clone().sub(ray.origin);
      const b = p.normal.dot(ray.direction), d = p.normal.dot(w0), e = ray.direction.dot(w0);
      const den = 1 - b * b;
      if (den < 1e-4) return;
      let s = (b * e - d) / den;
      s = Math.round(s * 100) / 100;
      if (s !== p.d) { p.d = s; applyPush(p, s); }
      $('#vcb').value = `${s.toFixed(2)} m`;
      return;
    }
    if (state.tool === 'push') {
      const hit = viewer.pick(ev, isEnergyPushable);
      const h = hit ? hit.object.userData : null;
      if ((h?.zone) !== state.hover?.zone || h?.surf !== state.hover?.surf || h?.edge !== state.hover?.edge) { state.hover = h; paintEnergy(); }
    } else if (state.tool === 'tape') {
      updateTapeHover(ev);
    }
  });
  cv.addEventListener('pointerup', (ev) => {
    const isClick = downPos && Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y) <= 4;
    if (siteTools?.onUp(ev, isClick)) return;
    if (state.push) {
      const p = state.push; state.push = null;
      viewer.controls.enabled = true;
      if (Math.abs(p.d) > 0) {
        state.undo.push(p.snapshot); state.redo = [];
        state.lastPush = p;
        if (p.ud.ctx) { refreshEnergy(); select({ kind: 'context', idx: p.ud.idx }); }
        hint(`Push/Pull ${p.d.toFixed(2)} m. Type an exact distance in Measurements and press Enter to adjust.`);
        renderEntity();
      }
      return;
    }
    if (ev.button !== 0 || !downPos || Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y) > 4) return;
    if (state.tool === 'select') {
      const hit = (zonesUi?.active && viewer.pick(ev, (o) => o.userData.room != null)) || viewer.pick(ev, pickFilterAll);
      if (!hit) return select(null);
      const ud = hit.object.userData;
      if (ud.context) { select({ kind: 'context', idx: ud.idx }); return; }
      if (ud.room != null) { select({ kind: 'room', id: ud.room }); return; }
      if (ud.energy) {
        if (ud.surf === 'shading') return select(null);
        select({ kind: 'energy', zone: ud.zone, surf: ud.surf, edge: ud.edge, win: ud.win, idx: ud.idx });
        $('#pEntity').classList.add('open');
      } else {
        const el = viewer.elementFromHit(hit);
        select(el ? { kind: 'bim', el } : null);
        $('#pEntity').classList.add('open');
      }
    } else if (state.tool === 'hide') {
      const hit = viewer.pick(ev, (o) => o.userData.bim);
      const el = hit && viewer.elementFromHit(hit);
      if (el) { viewer.setElementHidden(el, true); hint(`Hidden ${el.type} "${el.name}". Edit > Unhide all to restore.`); }
    } else if (state.tool === 'tape') {
      const p = tapePoint(ev);
      if (!p) return;
      if (!state.tape || state.tape.b) state.tape = { a: p.point, b: null, cur: null };
      else { state.tape.b = p.point; $('#vcb').value = `${state.tape.a.distanceTo(p.point).toFixed(3)} m`; }
    }
  });
  cv.addEventListener('dblclick', (ev) => {
    if (siteTools?.onDblClick()) return;
    if (state.tool !== 'select') return;
    const hit = viewer.pick(ev, (o) => o.userData.energy && o.userData.zone !== undefined);
    if (hit) select({ kind: 'energy', zone: hit.object.userData.zone, surf: 'zone' });
  });
  viewer.onFrame = drawOverlay;
}

function applyPush(p, d) {
  if (p.ud.ctx) {
    const model = clone(p.snapshot), c = model.context[p.ud.idx];
    if (p.ud.surf === 'top') c.height = Math.max(0.5, +(c.height + d).toFixed(2));
    else c.poly = offsetEdge(c.poly, p.ud.edge, d);
    state.model = model;
    refreshEnergy(true);
    return;
  }
  const model = clone(p.snapshot);
  const zones = model.zones;
  const z = zones[p.ud.zone];
  if (p.ud.surf === 'wall') {
    const f0 = edgeFrame(z.poly, p.ud.edge);
    const targets = [];
    if (p.all) {
      zones.forEach((o) => o.poly.forEach((_, k) => {
        const f = edgeFrame(o.poly, k);
        const par = f.u[0] * f0.u[0] + f.u[1] * f0.u[1] > 0.999;
        const off = Math.abs((f.p0[0] - f0.p0[0]) * f0.n[0] + (f.p0[1] - f0.p0[1]) * f0.n[1]);
        const t0 = (f.p0[0] - f0.p0[0]) * f0.u[0] + (f.p0[1] - f0.p0[1]) * f0.u[1];
        const t1 = (f.p1[0] - f0.p0[0]) * f0.u[0] + (f.p1[1] - f0.p0[1]) * f0.u[1];
        if (par && off < 0.1 && t1 > 0.05 && t0 < f0.L - 0.05) targets.push([o, k]);
      }));
    } else targets.push([z, p.ud.edge]);
    for (const [o, k] of targets) {
      const old = o.poly;
      o.poly = offsetEdge(old, k, d);
      // keep windows anchored: shift t by the movement of each edge's start vertex
      o.windows = (o.windows || []).map((ws, j) => {
        const f = edgeFrame(o.poly, j);
        const sh = (o.poly[j][0] - old[j][0]) * f.u[0] + (o.poly[j][1] - old[j][1]) * f.u[1];
        return (ws || []).map((w) => ({ ...w, t0: w.t0 - sh, t1: w.t1 - sh }));
      });
    }
  } else if (p.ud.surf === 'ceiling') {
    const oldZ1 = z.z1;
    const nd = Math.max(d, 1.5 - (z.z1 - z.z0));
    z.z1 = +(z.z1 + nd).toFixed(3);
    for (const o of zones) {
      if (o !== z && o.z0 >= oldZ1 - 0.05) {
        o.z0 = +(o.z0 + nd).toFixed(3); o.z1 = +(o.z1 + nd).toFixed(3);
        o.windows = (o.windows || []).map((ws) => (ws || []).map((w) => ({ ...w, z0: w.z0 + nd, z1: w.z1 + nd })));
      }
    }
  } else if (p.ud.surf === 'floor') {
    const below = zones.find((o) => o !== z && Math.abs(o.z1 - z.z0) < 0.05);
    let nz0 = z.z0 - d;
    nz0 = Math.min(nz0, z.z1 - 1.5);
    if (below) nz0 = Math.max(nz0, below.z0 + 1.5);
    if (below) below.z1 = +nz0.toFixed(3);
    z.z0 = +nz0.toFixed(3);
  }
  state.model = model;
  refreshEnergy();
}

function tapePoint(ev) {
  const hit = viewer.pick(ev, pickFilterAll);
  if (!hit) return null;
  const pos = hit.object.geometry.attributes.position;
  let best = null, bestD = 14;
  if (hit.face) {
    for (const i of [hit.face.a, hit.face.b, hit.face.c]) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(hit.object.matrixWorld);
      const s = viewer.toScreen(v);
      const rect = viewer.renderer.domElement.getBoundingClientRect();
      const dd = Math.hypot(s.x - (ev.clientX - rect.left), s.y - (ev.clientY - rect.top));
      if (dd < bestD) { bestD = dd; best = v; }
    }
  }
  return { point: best || hit.point.clone(), snap: best ? 'Endpoint' : 'On Face' };
}
let tapeHoverT = 0;
function updateTapeHover(ev) {
  const now = performance.now();
  if (now - tapeHoverT < 40) return;
  tapeHoverT = now;
  const p = tapePoint(ev);
  state.tapeHover = p;
  if (state.tape && !state.tape.b && p) { state.tape.cur = p.point; $('#vcb').value = `${state.tape.a.distanceTo(p.point).toFixed(3)} m`; }
}

function drawOverlay() {
  const svg = $('#overlaySvg');
  let html = '';
  if (state.tool === 'tape') {
    const h = state.tapeHover;
    if (h) {
      const s = viewer.toScreen(h.point);
      const col = h.snap === 'Endpoint' ? '#1a9e3a' : '#2a78d6';
      html += `<circle cx="${s.x}" cy="${s.y}" r="5" fill="${col}" stroke="#fff" stroke-width="1.5"/><text class="lbl" x="${s.x + 10}" y="${s.y - 8}">${h.snap}</text>`;
    }
    const t = state.tape;
    if (t) {
      const b = t.b || t.cur;
      const a = viewer.toScreen(t.a);
      html += `<circle cx="${a.x}" cy="${a.y}" r="4" fill="#111"/>`;
      if (b) {
        const bs = viewer.toScreen(b);
        html += `<line class="tape" x1="${a.x}" y1="${a.y}" x2="${bs.x}" y2="${bs.y}"/>`;
        html += `<text class="lbl" x="${(a.x + bs.x) / 2 + 8}" y="${(a.y + bs.y) / 2 - 8}">${t.a.distanceTo(b).toFixed(3)} m</text>`;
        if (t.b) html += `<circle cx="${bs.x}" cy="${bs.y}" r="4" fill="#111"/>`;
      }
    }
  }
  if (siteTools) html += siteTools.overlay();
  if (svg._last !== html) { svg.innerHTML = html; svg._last = html; }
  // compass
  const tgt = viewer.controls.target;
  const na = (state.settings.northAxis * Math.PI) / 180;
  const n = tgt.clone().add(new THREE.Vector3(-Math.sin(na), 0, -Math.cos(na)).multiplyScalar(10));
  const s0 = viewer.toScreen(tgt), s1 = viewer.toScreen(n);
  const ang = (Math.atan2(s1.x - s0.x, -(s1.y - s0.y)) * 180) / Math.PI;
  $('#compass svg').style.transform = `rotate(${ang}deg)`;
}

// ====================================================================== VCB
function bindVcb() {
  $('#vcb').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const raw = e.target.value.trim().toLowerCase();
    let v = parseFloat(raw);
    if (!isFinite(v)) return;
    if (siteTools?.onVcb(raw)) { e.target.value = ''; e.target.blur(); return; }
    if (raw.endsWith('mm')) v /= 1000; else if (raw.endsWith('cm')) v /= 100;
    if (state.tool === 'push' && state.lastPush) {
      applyPush(state.lastPush, v); if (state.lastPush.ud.ctx) refreshEnergy();
      state.lastPush.d = v;
      e.target.value = `${v.toFixed(3)} m`;
      hint(`Push/Pull set to ${v.toFixed(3)} m.`);
      renderEntity();
    }
    e.target.blur();
  });
}

// ====================================================================== settings binding
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
function setPath(o, p, v) { const ks = p.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }
function bindSettings() {
  for (const inp of $$('[data-bind]')) {
    const path = inp.dataset.bind;
    const load = () => {
      const v = getPath(state.settings, path);
      if (inp.type === 'checkbox') inp.checked = !!v; else if (v !== undefined) inp.value = v;
    };
    load();
    inp.addEventListener('change', () => {
      let v = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? +inp.value : inp.value;
      setPath(state.settings, path, v);
      saveSettings();
      onSettingChanged(path);
    });
  }
  onSettingChanged('glazingMode');
}
function onSettingChanged(path) {
  if (/^(glazingMode|wwr|shading|northAxis|partitions)/.test(path)) { refreshEnergy(); renderEntity(); }
  if (/^(location|northAxis)/.test(path)) updateSun();
  $('#wwrRow').style.display = state.settings.glazingMode === 'wwr' ? '' : 'none';
  $('#envNote').hidden = state.settings.envelopeMode === 'simple';
  updateEpStatus();
}
function updateEpStatus() {
  const i = state.info;
  const box = $('#epStatus');
  if (!i) { box.innerHTML = '<span class="badge err">Server offline</span> Start <code>server.ps1</code> to run simulations.'; return; }
  box.innerHTML = i.available ? `<span class="badge ok">EnergyPlus ${esc(i.version)}</span> ${esc(i.energyplus)}` : '<span class="badge err">EnergyPlus not found</span> Set ENERGYPLUS_DIR and restart the server.';
  const sel = $('#weatherSel');
  const cur = state.settings.weather;
  sel.innerHTML = `<option value="">(none)</option>` + (i.weather || []).map((w) => `<option ${w === cur ? 'selected' : ''}>${esc(w)}</option>`).join('');
  if (state.settings.mode === 'annual' && !(i.weather || []).length) {
    box.innerHTML += '<br><span class="badge warn">No .epw weather file</span> Upload one (e.g. Taipei) or switch to design-day mode.';
  }
  if (i.version) state.settings.epVersion = i.version;
}

// ====================================================================== simulation
// Annual runs need an .epw. When none is selected, pick the library file for the project location (typical year
// first) instead of stopping; only when the library is empty ask whether to run design days.
async function ensureWeather() {
  const s = state.settings;
  if (s.mode !== 'annual' || s.weather) return true;
  const lib = state.info?.weather || [];
  if (lib.length) {
    const loc = (s.location?.name || '').toLowerCase().split(/[\s,]+/)[0];
    const near = lib.filter((w) => loc && w.toLowerCase().includes(loc));
    const pool = near.length ? near : lib;
    const pick = pool.find((w) => /tmy/i.test(w)) || pool[0];
    s.weather = pick; saveSettings(); updateEpStatus();
    hint(`No weather file was selected: using ${pick}. Change it in the Simulation panel.`);
    return true;
  }
  if (!(await ask('Annual simulation needs a weather file (.epw) and the weather library is empty. Run a design-day simulation instead?'))) return false;
  s.mode = 'designday'; saveSettings(); $('[data-bind="mode"]').value = 'designday';
  return true;
}
// opts.override: settings merged for this run only (e.g. { contextShading: false }); opts.tag: label suffix.
// Resolves to the analysed results, or null when the run failed / was cancelled.
async function runSimulation(opts = {}) {
  if (!state.model?.zones?.length) { alert('Generate thermal zones first.'); return null; }
  if (!state.info?.available) { alert('The EnergyPlus server is not available. Start server.ps1 (see README).'); return null; }
  if (!(await ensureWeather())) return null;
  const s = opts.override ? { ...state.settings, ...opts.override } : state.settings;
  const idf = buildIdf(state.model, s, state.lib);
  const btns = $$('[data-cmd="run"]');
  btns.forEach((b) => (b.disabled = true));
  $('#pResults').classList.add('open');
  const n = state.model.zones.filter((z) => z.include).length;
  $('#results').innerHTML = `<div class="row"><div class="spinner" style="width:18px;height:18px;border-width:2px"></div> Running EnergyPlus (${n} zones, ${s.mode === 'annual' ? 'annual' : 'design days'})…</div>`;
  hint('EnergyPlus is running…');
  const t0 = performance.now();
  try {
    const res = await runEnergyPlus({ idf, weather: s.mode === 'annual' ? s.weather : '', label: `${s.buildingName || 'model'}_${s.mode}${opts.tag ? '_' + opts.tag : ''}` },
      (st) => { const d = progressDate(st.progress); hint(`EnergyPlus is running… ${d ? `simulating ${d}, ` : ''}${Math.round(st.seconds)} s`); });
    state.run = res;
    workspaceUi?.refresh();
    if (!res.ok) { state.results = null; renderResults(); hint(`EnergyPlus failed (exit ${res.exitCode}).`); return null; }
    const csvText = await (await fetch(`/runs/${res.runId}/eplusout.csv`)).text();
    state.results = analyse(parseCsv(csvText), state.model, s);
    state.results.mode = s.mode;
    state.results.label = runLabel(s);
    setTimeout(() => complianceUi?.isOpen() && complianceUi.render(), 0);
    renderResults();
    if (state.heat.on) refreshEnergy();
    hint(`Simulation finished in ${res.seconds} s (round trip ${((performance.now() - t0) / 1000).toFixed(1)} s).`);
    return state.results;
  } catch (e) {
    console.error(e);
    $('#results').innerHTML = `<p><span class="badge err">Error</span> ${esc(e.message)}</p>`;
    return null;
  } finally { btns.forEach((b) => (b.disabled = false)); }
}
const activeContext = (s = state.settings) => (s.contextShading !== false ? (state.model?.context || []).filter((c) => c.enabled !== false) : []);
function runLabel(s = state.settings) {
  const n = activeContext(s).length;
  return `${envelopeLabel()} · ${n ? `${n} neighbour${n > 1 ? 's' : ''}` : 'no neighbours'}`;
}
// Neighbour impact study: same model and weather, without then with the enabled neighbouring buildings.
async function impactStudy() {
  if (!state.model?.zones?.length) return alert('Generate thermal zones first.');
  const n = (state.model.context || []).filter((c) => c.enabled !== false).length;
  if (!n) return alert('Draw at least one neighbouring building (Line L / Rectangle R) and keep it enabled first.');
  const btn = $('#btnImpact'); if (btn) btn.disabled = true;
  try {
    hint('Impact study 1/2: running without neighbours…');
    const r0 = await runSimulation({ override: { contextShading: false }, tag: 'noNeighbours' });
    if (!r0) return;
    state.baseline = { ...summaryOf(r0), label: r0.label, time: new Date().toLocaleString() };
    try { localStorage.setItem('bes.baseline', JSON.stringify(state.baseline)); } catch {}
    if (!state.settings.contextShading) { state.settings.contextShading = true; saveSettings(); const cb = $('[data-bind="contextShading"]'); if (cb) cb.checked = true; }
    hint(`Impact study 2/2: running with ${n} neighbour${n > 1 ? 's' : ''}…`);
    const r1 = await runSimulation({ tag: 'withNeighbours' });
    if (!r1) return;
    $('#pResults').classList.add('open');
    // results stay where they are: the panel is not scrolled automatically (user keeps their scroll position)
    const d = (r1.eui - r0.eui) / Math.abs(r0.eui || 1) * 100;
    hint(`Impact study done: neighbours change cooling load by ${fmt((r1.totals.coolingLoad - r0.totals.coolingLoad) / 1000, 1)} MWh and EUI by ${d > 0 ? '+' : ''}${fmt(d, 1)}%. See Results > Compare.`);
  } finally { if (btn) btn.disabled = false; }
}

function errSummary(err) {
  const sev = (err.match(/\*\* Severe/g) || []).length, warn = (err.match(/\*\* Warning/g) || []).length;
  const fatal = /\*\*  Fatal/.test(err);
  return { sev, warn, fatal };
}
function renderResults() {
  const box = $('#results');
  const run = state.run;
  if (!run) { box.innerHTML = '<p class="muted">Run a simulation to see results.</p>'; return; }
  const es = errSummary(run.err || '');
  const links = `<div class="row small"><a href="/runs/${run.runId}/eplustbl.htm" target="_blank">Full HTML report ↗</a>
    <a href="/runs/${run.runId}/eplusout.err" target="_blank">Errors/warnings (${es.warn} W, ${es.sev} S) ↗</a>
    <a href="/runs/${run.runId}/in.idf" target="_blank">IDF ↗</a><a href="/runs/${run.runId}/eplusout.csv" target="_blank">CSV ↗</a></div>
    ${run.savedTo ? `<div class="row small"><span class="muted">Saved to workspace:</span> <code>results\\${esc(run.savedName)}</code><button class="btn small" id="btnOpenRun">Open folder</button></div>`
      : run.saveError ? `<div class="small"><span class="badge warn">Not saved to workspace</span> ${esc(run.saveError)}</div>` : ''}`;
  if (!run.ok || !state.results) {
    const sev = (run.err || '').split(/\r?\n/).filter((l) => /Severe|Fatal|\*\*\s+~~~/.test(l)).slice(0, 40).join('\n');
    box.innerHTML = `<p><span class="badge err">Simulation failed</span> exit code ${run.exitCode}</p>${links}<pre class="err">${esc(sev || run.err || run.stdout || run.error)}</pre>`;
    return;
  }
  const r = state.results;
  const tiles = r.mode === 'annual' ? `
    <div class="tile"><div class="k">Energy use intensity</div><div class="v">${fmt(r.eui, 1)}<span class="u">kWh/m²·yr</span></div></div>
    <div class="tile"><div class="k">Site electricity (est.)</div><div class="v">${fmt(r.elec / 1000, 1)}<span class="u">MWh</span></div></div>
    <div class="tile"><div class="k">Cooling load</div><div class="v">${fmt(r.totals.coolingLoad / 1000, 1)}<span class="u">MWh</span></div></div>
    <div class="tile"><div class="k">Heating load</div><div class="v">${fmt(r.totals.heatingLoad / 1000, 1)}<span class="u">MWh</span></div></div>
    <div class="tile"><div class="k">Peak cooling</div><div class="v">${fmt(r.peakCool / 1000, 0)}<span class="u">kW</span></div></div>
    <div class="tile"><div class="k">Conditioned area</div><div class="v">${fmt(r.area)}<span class="u">m²</span></div></div>` : `
    <div class="tile"><div class="k">Peak cooling (design day)</div><div class="v">${fmt(r.peakCool / 1000, 0)}<span class="u">kW</span></div></div>
    <div class="tile"><div class="k">Peak heating (design day)</div><div class="v">${fmt(r.peakHeat / 1000, 0)}<span class="u">kW</span></div></div>
    <div class="tile"><div class="k">Cooling intensity</div><div class="v">${fmt(r.peakCool / r.area, 0)}<span class="u">W/m²</span></div></div>
    <div class="tile"><div class="k">Conditioned area</div><div class="v">${fmt(r.area)}<span class="u">m²</span></div></div>`;
  const chartHead = r.mode === 'annual'
    ? `<div class="row"><b>Monthly</b><div class="seg" id="chartSeg"><button data-m="elec" class="${state.chartMode === 'elec' ? 'on' : ''}">Electricity by end use</button><button data-m="load" class="${state.chartMode === 'load' ? 'on' : ''}">Thermal loads</button></div></div>`
    : `<div class="row"><b>Hourly building load on design days (kW)</b></div>`;
  const zrows = [...r.zoneTot].map(([name, t]) => {
    const z = state.model.zones.find((zz) => zz.name === name);
    const A = z ? Math.abs(polyArea(z.poly)) : 1;
    return `<tr><td>${esc(name)}</td><td class="n">${fmt(A)}</td><td class="n">${fmt(t.cooling / 3.6e6 / A, 1)}</td><td class="n">${fmt(t.heating / 3.6e6 / A, 1)}</td><td class="n">${fmt(t.peakCool / A, 0)}</td><td class="n">${fmt(t.maxT, 1)}</td></tr>`;
  }).join('');
  box.innerHTML = `<p class="small"><span class="badge ok">Completed</span> ${run.seconds} s · ${es.warn} warnings · ${es.sev} severe</p>
    <div class="tiles">${tiles}</div>${chartHead}<div id="chart"></div>
    <div class="row"><label><input type="checkbox" id="heatOn" ${state.heat.on ? 'checked' : ''}> Colour zones by</label>
      <select id="heatMetric" style="width:auto"><option value="cool">cooling kWh/m²</option><option value="heat">heating kWh/m²</option><option value="total">heating + cooling</option>${r.solar ? '<option value="solar">facade incident solar kWh/m²</option>' : ''}</select></div>
    ${solarHtml(r)}${breakdownHtml(r)}${compareHtml(r)}
    <div class="sub">Zones</div>
    <div style="max-height:240px;overflow:auto"><table><thead><tr><th>Zone</th><th class="n">m²</th><th class="n">Cool kWh/m²</th><th class="n">Heat kWh/m²</th><th class="n">Peak W/m²</th><th class="n">Max °C</th></tr></thead><tbody>${zrows}</tbody></table></div>
    <p class="muted small">Electricity = ideal-load cooling ÷ COP ${state.settings.hvac.coolCOP} + heating ÷ COP ${state.settings.hvac.heatCOP} + lighting + equipment. Ideal loads represent the thermal demand, not a specific HVAC system.</p>
    ${links}`;
  $('#heatMetric').value = state.heat.metric;
  $('#heatOn').onchange = (e) => { state.heat.on = e.target.checked; refreshEnergy(); };
  $('#heatMetric').onchange = (e) => { state.heat.metric = e.target.value; if (state.heat.on) refreshEnergy(); };
  $$('#chartSeg button').forEach((b) => (b.onclick = () => { state.chartMode = b.dataset.m; renderResults(); }));
  const pin = $('#btnPinBase');
  if (pin) pin.onclick = () => {
    state.baseline = { ...summaryOf(r), label: r.label || envelopeLabel(), time: new Date().toLocaleString() };
    try { localStorage.setItem('bes.baseline', JSON.stringify(state.baseline)); } catch {}
    renderResults(); hint('Baseline pinned — change materials and run again to compare.');
  };
  const clr = $('#btnClearBase');
  if (clr) clr.onclick = () => { state.baseline = null; try { localStorage.removeItem('bes.baseline'); } catch {} renderResults(); };
  drawChart();
}

// ---------------------------------------------------------------- heat-gain breakdown & baseline comparison
function summaryOf(r) {
  return { mode: r.mode, eui: r.eui, elec: r.elec, cool: r.totals.coolingLoad, heat: r.totals.heatingLoad, peakCool: r.peakCool, peakHeat: r.peakHeat, area: r.area,
    breakdown: r.breakdown ? Object.fromEntries(Object.entries(r.breakdown).map(([k, v]) => [k, { ...v }])) : null,
    solar: r.solar ? { totalMWh: r.solar.totalMWh, winTransMWh: r.solar.winTransMWh, byDir: Object.fromEntries(Object.entries(r.solar.byDir).map(([k, v]) => [k, v.area ? v.kWh / v.area : 0])) } : null };
}
// Annual solar radiation reaching the target building (reduced by neighbours' shading)
const DIR_LABEL = { N: 'North', E: 'East', S: 'South', W: 'West', Roof: 'Roof' };
function solarHtml(r) {
  const so = r.solar;
  if (!so) return '';
  const max = Math.max(...Object.values(so.byDir).map((d) => (d.area ? d.kWh / d.area : 0)), 1);
  const rows = Object.entries(so.byDir).filter(([, d]) => d.area > 0).map(([k, d]) => {
    const v = d.kWh / d.area;
    return `<tr><td>${DIR_LABEL[k]}</td><td class="n">${fmt(d.area)}</td><td style="width:40%"><div class="solarbar" style="width:${(v / max) * 100}%"></div></td><td class="n">${fmt(v, 0)}</td><td class="n">${fmt(d.kWh / 1000, 1)}</td></tr>`;
  }).join('');
  const nb = activeContext().length;
  return `<div class="sub">Solar exposure of the envelope (${r.mode === 'annual' ? 'annual' : 'design days'})</div>
    <p class="small muted">${nb ? `${nb} neighbouring building${nb > 1 ? 's' : ''} included as shading.` : 'No neighbouring buildings in this run.'} Incident = radiation reaching the outside face (after shading by neighbours and shading devices).</p>
    <table class="cmp"><thead><tr><th>Facade</th><th class="n">m²</th><th></th><th class="n">kWh/m²</th><th class="n">MWh</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="small">Total incident on facades + roof <b>${fmt(so.totalMWh, 1)} MWh</b> · solar transmitted through windows <b>${fmt(so.winTransMWh, 1)} MWh</b></p>`;
}
function envelopeLabel() {
  const s = state.settings, lib = state.lib;
  if (s.envelopeMode === 'simple') return `Simple U: wall ${s.constructions.wallU}, roof ${s.constructions.roofU}, window ${s.constructions.winU}/SHGC ${s.constructions.shgc}`;
  const n = (id) => { const t = lib.constructions[id]?.name || lib.glazing[id]?.name || id; return t.length > 26 ? t.slice(0, 25) + '…' : t; };
  return `Wall ${n(lib.assign.extWall)} · Roof ${n(lib.assign.roof)} · Glass ${n(lib.assign.window)}${s.partitions ? '' : ' · no partitions'}`;
}
function breakdownHtml(r) {
  const b = r.breakdown;
  if (!b) return '';
  const max = Math.max(...BREAKDOWN.map((c) => Math.max(b[c.key].gain, b[c.key].loss)), 1);
  const rows = BREAKDOWN.map((c) => {
    const v = b[c.key];
    return `<div>${c.label}</div>
      <div class="losscell">${v.loss > 0.5 ? `<span class="num">${fmt(v.loss / 1000, 1)}</span>` : ''}<div class="lossbar" style="width:${(v.loss / max) * 80}%"></div></div>
      <div class="gaincell"><div class="gainbar" style="width:${(v.gain / max) * 80}%"></div>${v.gain > 0.5 ? `<span class="num">${fmt(v.gain / 1000, 1)}</span>` : ''}</div>`;
  }).join('');
  return `<div class="sub">Heat gains and losses by component (${r.mode === 'annual' ? 'annual' : 'design days'}, MWh)</div>
    <div class="legend"><span><i style="background:var(--series-1)"></i>Heat removed from zones (loss)</span><span><i style="background:var(--series-2)"></i>Heat added to zones (gain)</span></div>
    <div class="bd"><div class="head"></div><div class="head" style="text-align:right">loss</div><div class="head">gain</div>${rows}</div>
    <p class="muted small">Walls, roofs and floors: conduction at the inside face, which also carries the solar and internal radiation they absorb. Windows: transmitted solar + conduction. People include latent heat.</p>`;
}
function compareHtml(r) {
  const cur = summaryOf(r), base = state.baseline;
  const btns = `<div class="row"><button class="btn small" id="btnPinBase">${base ? 'Replace baseline with this run' : 'Pin this run as baseline'}</button>${base ? '<button class="btn small" id="btnClearBase">Clear baseline</button>' : ''}</div>`;
  if (!base) return `<div class="sub">Compare designs</div><p class="muted small">Pin this run as the baseline, change materials or settings, and run again to see the difference.</p>${btns}`;
  if (base.mode !== cur.mode) return `<div class="sub">Compare designs</div><p class="muted small">Baseline is a ${base.mode} run — run the same mode to compare.</p>${btns}`;
  const line = (label, a, b, unit, d = 1) => {
    // % change relative to the baseline magnitude, so net values that are negative keep a meaningful sign
    const diff = b - a, pct = a ? (diff / Math.abs(a)) * 100 : 0;
    const cls = Math.abs(pct) < 0.05 ? '' : diff > 0 ? 'up' : 'down';
    return `<tr><td>${label}</td><td class="n">${fmt(a, d)}</td><td class="n">${fmt(b, d)}</td><td class="n ${cls}">${diff > 0 ? '+' : ''}${fmt(diff, d)}</td><td class="n ${cls}">${pct > 0 ? '+' : ''}${fmt(pct, 1)}%</td><td>${unit}</td></tr>`;
  };
  let rows = '';
  if (cur.mode === 'annual') {
    rows += line('Energy use intensity', base.eui, cur.eui, 'kWh/m²·yr') + line('Site electricity', base.elec / 1000, cur.elec / 1000, 'MWh')
      + line('Cooling load', base.cool / 1000, cur.cool / 1000, 'MWh') + line('Heating load', base.heat / 1000, cur.heat / 1000, 'MWh', 2);
  }
  rows += line('Peak cooling', base.peakCool / 1000, cur.peakCool / 1000, 'kW', 0) + line('Peak heating', base.peakHeat / 1000, cur.peakHeat / 1000, 'kW', 0);
  if (base.solar && cur.solar) {
    rows += line('Solar transmitted by windows', base.solar.winTransMWh, cur.solar.winTransMWh, 'MWh') + line('Incident solar, facades + roof', base.solar.totalMWh, cur.solar.totalMWh, 'MWh');
    for (const k of ['S', 'E', 'W', 'N', 'Roof']) if (base.solar.byDir[k] || cur.solar.byDir[k]) rows += line(`Incident solar, ${DIR_LABEL[k]}`, base.solar.byDir[k] || 0, cur.solar.byDir[k] || 0, 'kWh/m²', 0);
  }
  if (base.breakdown && cur.breakdown) {
    for (const c of BREAKDOWN.slice(0, 5)) {
      const net = (x) => (x[c.key].gain - x[c.key].loss) / 1000;
      rows += line(`${c.label} (net)`, net(base.breakdown), net(cur.breakdown), 'MWh');
    }
  }
  return `<div class="sub" id="cmpBox">Compare with baseline</div>
    <p class="small muted">Baseline: ${esc(base.label)} · ${esc(base.time)}<br>This run: ${esc(r.label || envelopeLabel())}</p>
    <table class="cmp"><thead><tr><th></th><th class="n">Baseline</th><th class="n">This run</th><th class="n">Δ</th><th class="n">Δ%</th><th></th></tr></thead><tbody>${rows}</tbody></table>${btns}`;
}
function drawChart() {
  const r = state.results, el = $('#chart');
  if (!r || !el) return;
  if (r.mode === 'annual') {
    if (state.chartMode === 'elec') stackedBars(el, r.monthly, END_USES, { unit: 'kWh' });
    else stackedBars(el, r.monthly.map((m) => ({ month: m.month, cool: m.coolingLoad, heat: m.heatingLoad })),
      [{ key: 'cool', label: 'Cooling load', color: 'var(--series-1)' }, { key: 'heat', label: 'Heating load', color: 'var(--series-2)' }], { unit: 'kWh' });
  } else {
    const data = r.hourly.map((h) => ({ label: h.dt.trim().replace(/:00:00$/, 'h').replace(/\s+/, ' '), cool: h.cool, heat: h.heat }));
    stackedBars(el, data, [{ key: 'cool', label: 'Cooling', color: 'var(--series-1)' }, { key: 'heat', label: 'Heating', color: 'var(--series-2)' }], { unit: 'kW' });
  }
}

// ====================================================================== sun / section
function updateSun() {
  const doy = +$('#sunDay').value, hour = +$('#sunHour').value;
  const d = new Date(Date.UTC(2025, 0, doy));
  const month = d.getUTCMonth() + 1, day = d.getUTCDate();
  $('#sunDayVal').textContent = d.toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  $('#sunHourVal').textContent = `${String(Math.floor(hour)).padStart(2, '0')}:${String(Math.round((hour % 1) * 60)).padStart(2, '0')}`;
  const L = state.settings.location;
  const { alt, az } = viewer.setSun({ lat: L.lat, lon: L.lon, tz: L.tz, month, day, hour, northAxis: state.settings.northAxis }, $('#shadowOn').checked);
  $('#sunInfo').textContent = `alt ${alt.toFixed(0)}°, az ${az.toFixed(0)}°`;
  $('#btnShadows').classList.toggle('active', $('#shadowOn').checked);
}
function updateSection() {
  const on = $('#secOn').checked, h = +$('#secH').value;
  $('#secVal').textContent = `${h.toFixed(1)} m`;
  viewer.setSection(on, h);
  $('#btnSection').classList.toggle('active', on);
}

// ====================================================================== files
function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function uploadEpw(file) {
  hint(`Uploading ${file.name}…`);
  const res = await (await fetch(`/api/weather?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })).json();
  if (res.ok) {
    state.info.weather = res.weather; state.settings.weather = res.name; state.settings.mode = 'annual'; saveSettings();
    $('[data-bind="mode"]').value = 'annual';
    updateEpStatus(); hint(`Weather file ${res.name} uploaded and selected.`);
    weatherUi?.reloadLibrary();
  }
}

// ====================================================================== weather data
function refreshBoundInputs() {
  $$('[data-bind]').forEach((i) => { const v = getPath(state.settings, i.dataset.bind); if (i.type === 'checkbox') i.checked = !!v; else if (v !== undefined) i.value = v; });
}
let weatherUi = null;
function initWeatherUi() {
  weatherUi = initWeather({
    settings: state.settings, saveSettings, hint,
    refreshInfo: async () => { try { state.info = await (await fetch('/api/info')).json(); } catch {} updateEpStatus(); },
    onApplyLocation: (loc, design) => {
      Object.assign(state.settings.location, loc);
      if (design) Object.assign(state.settings.designDays, design);
      saveSettings(); updateSun();
    },
    onSettingsChanged: () => { refreshBoundInputs(); updateEpStatus(); },
  });
}

// ====================================================================== commands
const COMMANDS = {
  'open-ifc': () => $('#fileIfc').click(),
  'reload-model': () => { const rel = state.ifcRel || pickModel(); if (rel) openIfcUrl(modelUrl(rel), rel.split('/').pop(), rel); },
  'export-idf': () => { if (!state.model?.zones?.length) return alert('Generate thermal zones first.'); saveToWorkspace(`${state.settings.buildingName || 'model'}_${stamp()}.idf`, buildIdf(state.model, state.settings, state.lib)); },
  'export-json': () => { if (!state.model?.zones?.length) return alert('Generate thermal zones first.'); saveToWorkspace(`energy-model_${stamp()}.json`, JSON.stringify({ levels: state.levels, model: state.model, settings: state.settings, materials: state.lib }, null, 1), 'application/json'); },
  workspace: () => { const p = $('#pWorkspace'); if (!p.classList.contains('open')) p.querySelector('h3').click(); p.scrollIntoView({ behavior: 'smooth' }); if ($('#wsBrowser').hidden) $('#wsChange').click(); },
  'open-workspace-explorer': () => workspaceUi?.openFolder(''),
  'import-json': () => $('#fileJson').click(),
  undo, redo,
  'unhide-all': () => { state.ifc?.elements.forEach((el) => el.hidden && viewer.setElementHidden(el, false)); hint('All elements visible.'); },
  'select-none': () => select(null),
  'style-shaded-edges': () => setStyle('shaded-edges'), 'style-shaded': () => setStyle('shaded'), 'style-xray': () => setStyle(viewer.style === 'xray' ? 'shaded-edges' : 'xray'),
  'style-wire': () => setStyle('wire'), 'style-mono': () => setStyle('mono'),
  'toggle-axes': () => { viewer.axes.visible = !viewer.axes.visible; },
  'toggle-ground': () => { viewer.ground.visible = !viewer.ground.visible; },
  'toggle-shadows': () => { $('#shadowOn').checked = !$('#shadowOn').checked; $('#pShadows').classList.add('open'); updateSun(); },
  'toggle-section': () => { $('#secOn').checked = !$('#secOn').checked; $('#pTags').classList.add('open'); updateSection(); },
  'toggle-parallel': () => { viewer.setProjection(viewer.camera !== viewer.ortho); hint(viewer.camera === viewer.ortho ? 'Parallel projection.' : 'Perspective.'); },
  'zoom-extents': () => viewer.zoomExtents(),
  'tool-select': () => setTool('select'), 'tool-orbit': () => setTool('orbit'), 'tool-pan': () => setTool('pan'),
  'tool-tape': () => setTool('tape'), 'tool-push': () => setTool('push'), 'tool-hide': () => setTool('hide'),
  'tool-line': () => setTool('line'), 'tool-rect': () => setTool('rect'), 'tool-move': () => setTool('move'),
  generate: () => generate(true), run: () => runSimulation(), 'impact-study': () => impactStudy(),
  help: () => $('#helpDlg').showModal(),
  weather: () => weatherUi?.open(),
  materials: () => materialsUi?.open('assign'),
  compliance: () => complianceUi?.open(),
  zones: () => zonesUi?.open(),
  'export-xlsx': () => complianceUi?.exportXlsx(),
  'api-settings': () => { const p = $('#pApi'); if (!p.classList.contains('open')) p.querySelector('h3').click(); p.scrollIntoView({ behavior: 'smooth' }); },
};
for (const v of ['iso', 'top', 'front', 'right', 'back', 'left']) COMMANDS['view-' + v] = () => viewer.setView(v);
function runCmd(c) { $$('.menu.open').forEach((m) => m.classList.remove('open')); COMMANDS[c]?.(); }

function bindUi() {
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-cmd]');
    if (c) { e.preventDefault(); runCmd(c.dataset.cmd); return; }
    const mb = e.target.closest('.menu > button');
    if (mb) { const m = mb.parentElement; const was = m.classList.contains('open'); $$('.menu.open').forEach((x) => x.classList.remove('open')); if (!was) m.classList.add('open'); return; }
    if (!e.target.closest('.dropdown')) $$('.menu.open').forEach((x) => x.classList.remove('open'));
  });
  $$('.menu').forEach((m) => m.addEventListener('mouseenter', () => { if ($('.menu.open') && !m.classList.contains('open')) { $$('.menu.open').forEach((x) => x.classList.remove('open')); m.classList.add('open'); } }));
  $$('.tool[data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
  $$('.panel > h3').forEach((h) => (h.onclick = () => h.parentElement.classList.toggle('open')));
  $('#showBim').onchange = (e) => { viewer.bimRoot.visible = e.target.checked; e.target.blur(); };
  $('#showEnergy').onchange = (e) => { viewer.energyRoot.visible = e.target.checked && !zonesUi?.active; $('#legendHeat').style.visibility = e.target.checked ? '' : 'hidden'; e.target.blur(); };
  $('#secOn').onchange = updateSection; $('#secH').oninput = updateSection;
  $('#shadowOn').onchange = updateSun; $('#sunHour').oninput = updateSun; $('#sunDay').oninput = updateSun;
  $('#btnUploadEpw').onclick = () => $('#fileEpw').click();
  $('#fileEpw').onchange = (e) => e.target.files[0] && uploadEpw(e.target.files[0]);
  $('#fileIfc').onchange = async (e) => { const f = e.target.files[0]; if (f) await openIfcBuffer(await f.arrayBuffer(), f.name); };
  $('#fileJson').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const d = JSON.parse(await f.text());
    pushUndo(); state.model = d.model; if (d.levels) { state.levels = d.levels; renderLevels(); }
    if (d.materials) { for (const k of Object.keys(d.materials)) state.lib[k] = d.materials[k]; saveLibrary(state.lib); materialsUi?.render(); }
    if (d.settings) { deepMerge(state.settings, d.settings); saveSettings(); $$('[data-bind]').forEach((i) => { const v = getPath(state.settings, i.dataset.bind); if (i.type === 'checkbox') i.checked = !!v; else i.value = v; }); }
    refreshEnergy(); hint(`Energy model loaded from ${f.name}.`);
  };
  // drag & drop
  const vp = $('#viewport');
  vp.addEventListener('dragover', (e) => { e.preventDefault(); vp.classList.add('drag'); });
  vp.addEventListener('dragleave', () => vp.classList.remove('drag'));
  vp.addEventListener('drop', async (e) => {
    e.preventDefault(); vp.classList.remove('drag');
    const f = e.dataTransfer.files[0];
    if (!f) return;
    if (/\.ifc$/i.test(f.name)) await openIfcBuffer(await f.arrayBuffer(), f.name);
    else if (/\.epw$/i.test(f.name)) await uploadEpw(f);
  });
  // splitter
  const sp = $('#splitter');
  sp.addEventListener('pointerdown', (e) => {
    sp.setPointerCapture(e.pointerId);
    const move = (ev) => document.documentElement.style.setProperty('--tray-w', Math.min(700, Math.max(260, window.innerWidth - ev.clientX)) + 'px');
    const up = () => { sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up); drawChart(); };
    sp.addEventListener('pointermove', move); sp.addEventListener('pointerup', up);
  });
  // keyboard
  document.addEventListener('keydown', (e) => {
    const typing = e.target.matches?.('input:not([type=checkbox]):not([type=range]):not([type=radio]), select, textarea');
    if (e.key === 'F5') { e.preventDefault(); return runSimulation(); }
    if (e.ctrlKey && e.key.toLowerCase() === 'o') { e.preventDefault(); return COMMANDS['open-ifc'](); }
    if (typing) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); return undo(); }
    if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); return redo(); }
    if (e.ctrlKey || e.altKey) return;
    if (e.shiftKey && e.key.toLowerCase() === 'z') return viewer.zoomExtents();
    if (siteTools?.onKey(e)) { e.preventDefault(); return; }
    const map = { ' ': 'select', o: 'orbit', h: 'pan', t: 'tape', p: 'push', e: 'hide', l: 'line', r: 'rect', m: 'move' };
    const k = e.key.toLowerCase();
    if (map[k]) { e.preventDefault(); return setTool(map[k]); }
    if (k === 's') return COMMANDS['toggle-section']();
    if (k === 'x') return COMMANDS['style-xray']();
    if (e.key === 'Escape') { state.tape = null; state.push = null; viewer.controls.enabled = true; select(null); return; }
    if (/^[0-9.\-]$/.test(e.key) && (state.tool === 'push' || state.tool === 'tape')) { $('#vcb').focus(); $('#vcb').value = ''; }
  });
  window.addEventListener('resize', () => drawChart());
}

// ====================================================================== init
async function init() {
  initI18n();
  bindUi(); bindViewport(); bindVcb(); bindSettings(); initWeatherUi(); initWorkspaceUi(); initMaterialsUi(); initComplianceUi(); initSiteToolsUi(); initZonesUi();
  try { lebrUi = initLebr({ state, viewer, hint }); } catch (e) { console.error('LEBR panel', e); }
  try {
    acUi = initAc({ state, viewer, hint, ensureWeather, save: (name, text) => saveToWorkspace(name, text), stamp: () => stamp(), workspaceRefresh: () => workspaceUi?.refresh() });
    $('#pAc > h3')?.addEventListener('click', () => acUi.render()); // rooms may have been detected since
  } catch (e) { console.error('AC panel', e); }
  setTool('select'); setStyle('shaded-edges');
  $('#tray').scrollTop = 0; // the information panel always starts at the top
  try { state.info = await (await fetch('/api/info')).json(); } catch { state.info = null; }
  updateEpStatus();
  await workspaceUi.refresh();
  const rel = pickModel();
  if (rel) await openIfcUrl(modelUrl(rel), rel.split('/').pop(), rel);
  else { setLoading(false); $('#projectName').textContent = `[${PROJECT.name}]`; hint('Open an IFC file (File > Open IFC… or drag & drop).'); }
}

// ====================================================================== workspace folder
const modelUrl = (rel) => '/models/' + rel.split('/').map(encodeURIComponent).join('/');
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
function pickModel() {
  const models = state.info?.models || [];
  const last = workspaceUi?.state && lastModelFor(workspaceUi.state.path);
  return models.includes(last) ? last : models[0];
}
async function saveToWorkspace(name, text, type = 'text/plain') {
  try {
    const path = await workspaceUi.saveExport(name, text);
    hint(`Saved to ${path}`);
  } catch (e) {
    hint(`Could not save to the workspace (${e.message}) — downloading instead.`);
    download(name, text, type);
  }
}
let zonesUi = null;
let lebrUi = null; // dual-panel embodied-carbon comparison (LEBR manual | existing tool)
let acUi = null; // Air Conditioning (AC) Settings panel
function initZonesUi() {
  zonesUi = initZones({ state, viewer, hint, select, ensureWeather, save: (name, text) => saveToWorkspace(name, text), stamp: () => stamp() });
  zonesUi.render();
}
let siteTools = null;
function initSiteToolsUi() {
  siteTools = initSiteTools({
    viewer, state, hint, pushUndo, select,
    refresh: (light) => { if (!state.model) return; refreshEnergy(light); if (!light) renderEntity(); },
    groundZ: () => Math.min(0, ...(state.levels.length ? state.levels.map((l) => l.elevation) : [0])),
  });
}
let complianceUi = null;
function initComplianceUi() {
  complianceUi = initCompliance({
    state, hint,
    saveBinary: async (name, base64) => {
      const r = await fetch('/api/workspace/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, base64 }) });
      const j = await r.json();
      if (!r.ok || j.ok === false) throw new Error(j.error || r.statusText);
      workspaceUi?.refresh();
      return j.path;
    },
  });
}
let materialsUi = null;
function initMaterialsUi() {
  materialsUi = initMaterials({
    state, hint, pushUndo, saveSettings, runSimulation,
    refreshEnergy: () => refreshEnergy(), renderEntity: () => renderEntity(),
    onEnvModeChanged: () => { $('#envNote').hidden = state.settings.envelopeMode === 'simple'; renderEntity(); },
  });
}
let workspaceUi = null;
document.addEventListener('click', (e) => {
  if (e.target.closest('#btnOpenRun') && state.run?.savedName) workspaceUi?.openFolder('results/' + state.run.savedName);
});
function initWorkspaceUi() {
  workspaceUi = initWorkspace({
    hint,
    currentModel: () => state.ifcRel || '',
    openModel: (url, name, rel) => openIfcUrl(url, name, rel),
    onChanged: async () => {
      try { state.info = await (await fetch('/api/info')).json(); } catch {}
      updateEpStatus();
      weatherUi?.reloadLibrary();
    },
  });
}
window.__bes = {
  state, viewer, get weatherUi() { return weatherUi; }, get workspaceUi() { return workspaceUi; },
  // automation entry points used by the building-energy-sim skill harness (/js/harness.js)
  api: {
    openModel: (rel) => openIfcUrl(modelUrl(rel), rel.split('/').pop(), rel),
    generate: () => generate(true),
    refresh: () => refreshEnergy(),
    run: (opts = {}) => runSimulation(opts),
    get zones() { return zonesUi; },
    get compliance() { return complianceUi; },
    get lebr() { return lebrUi; },
    openUrl: (url, name) => openIfcUrl(url, name || url.split('/').pop()),
    command: (name) => COMMANDS[name]?.(),
  },
};
init().then(() => {
  if (window.parent && window.parent !== window) {
    try { window.parent.postMessage({ type: 'ENERGY_STUDIO_READY' }, '*'); } catch {}
  }
});

// CarboRevit Studio Bridge: accept imported .ifc buffer or URL directly from parent studio.html
window.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'CARBOREVIT_LOAD_IFC_BUFFER' && msg.buffer && msg.name) {
    await openIfcBuffer(msg.buffer, msg.name);
  } else if (msg.type === 'CARBOREVIT_LOAD_IFC_URL' && msg.url) {
    await openIfcUrl(msg.url, msg.name || msg.url.split('/').pop());
  } else if (msg.type === 'CARBOREVIT_RESIZE') {
    window.dispatchEvent(new Event('resize'));
    try { viewer?.zoomExtents?.(); } catch {}
  }
});
