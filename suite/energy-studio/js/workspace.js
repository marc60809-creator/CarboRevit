// Workspace folder panel: choose a local folder, list its IFC models and saved results,
// open it in Explorer, and save exports into it.
import { switchProject } from './project.js';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mb = (b) => (b / 1048576).toFixed(b > 104857600 ? 0 : 1) + ' MB';
const modelUrl = (rel) => '/models/' + rel.split('/').map(encodeURIComponent).join('/');

async function api(url, body) {
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const j = await res.json().catch(() => ({ ok: false, error: res.statusText }));
  if (!res.ok || j.ok === false) throw new Error(j.error || res.statusText);
  return j;
}
export function lastModelFor(path) { try { return localStorage.getItem('bes.ws.model:' + path); } catch { return null; } }
function rememberModel(path, rel) { try { localStorage.setItem('bes.ws.model:' + path, rel); } catch {} }

export function initWorkspace(ctx) {
  // ctx: { openModel(url, name), currentModel(): string, hint(t), onChanged(state) }
  const W = { state: null, browsePath: '' };

  async function refresh() {
    try { W.state = await api('/api/workspace'); } catch (e) { $('#wsPath').textContent = '—'; ctx.hint(e.message); return null; }
    render();
    return W.state;
  }
  function render() {
    const s = W.state;
    $('#wsPath').textContent = s.path;
    $('#wsHeadName').textContent = s.path.split(/[\\/]/).filter(Boolean).pop() || s.path;
    $('#wsReset').hidden = s.isProjectFolder;
    $('#wsCounts').innerHTML = `<span>${s.models.length}</span> IFC · <span>${s.weatherCount}</span> EPW · <span>${s.results.length}</span> results · <span>${s.exportCount}</span> exports`;
    const cur = ctx.currentModel();
    $('#wsModels').innerHTML = s.models.length ? `<table class="wx"><tbody>${s.models.map((m, i) => `
      <tr class="${m.rel === cur ? 'sel' : ''}"><td><b>${esc(m.name)}</b><div class="muted small">${esc(m.rel.includes('/') ? m.rel.slice(0, m.rel.lastIndexOf('/') + 1) : './')} · ${mb(m.size)} · ${esc(m.modified)}</div></td>
      <td class="actions"><button class="btn small" data-open="${i}">${m.rel === cur ? 'Reload' : 'Open'}</button></td></tr>`).join('')}</tbody></table>`
      : '<p class="muted small">No IFC files found in this folder. Copy .ifc files into it, or use File > Open IFC…</p>';
    $('#wsModels').querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => {
      const m = s.models[+b.dataset.open];
      rememberModel(s.path, m.rel);
      ctx.openModel(modelUrl(m.rel), m.name, m.rel);
    }));
    $('#wsResults').innerHTML = s.results.length ? `<table class="wx"><tbody>${s.results.slice(0, 12).map((r) => `
      <tr><td><b>${esc(r.name)}</b><div class="muted small">${esc(r.modified)}</div></td>
      <td class="actions">${r.report ? `<a class="btn small" target="_blank" href="/wsresults/${encodeURIComponent(r.name)}/eplustbl.htm">Report</a>` : ''}
        <button class="btn small" data-res="${esc(r.name)}">Folder</button></td></tr>`).join('')}</tbody></table>`
      : '<p class="muted small">No saved results yet — every simulation run is copied here automatically.</p>';
    $('#wsResults').querySelectorAll('[data-res]').forEach((b) => (b.onclick = () => openFolder('results/' + b.dataset.res)));
  }
  async function openFolder(sub = '') {
    try { const r = await api('/api/workspace/open', { sub }); ctx.hint(`Opened ${r.path}`); } catch (e) { ctx.hint(e.message); }
  }

  // ---------- folder browser
  async function browse(path) {
    const box = $('#wsDirs');
    box.innerHTML = '<span class="muted small">…</span>';
    try {
      const l = await api('/api/fs/list?path=' + encodeURIComponent(path || ''));
      W.browsePath = l.path;
      $('#wsPathInput').value = l.path;
      $('#wsUp').disabled = !l.parent;
      $('#wsUp').dataset.p = l.parent || '';
      $('#wsUse').disabled = !l.path;
      $('#wsHere').textContent = l.path ? (l.ifcHere ? `${l.ifcHere} IFC file(s) directly in this folder` : 'No IFC files directly in this folder (subfolders are scanned too)') : 'Choose a drive or place';
      const places = [...l.places.map((p) => ({ label: p.label, path: p.path })), ...l.recent.filter((r) => !l.places.some((p) => p.path === r)).map((r) => ({ label: r.split('\\').filter(Boolean).pop(), path: r, recent: true }))];
      $('#wsPlaces').innerHTML = places.map((p, i) => `<button class="chipbtn${p.recent ? ' recent' : ''}" data-pl="${i}" title="${esc(p.path)}">${p.recent ? '⟲ ' : ''}${esc(p.label)}</button>`).join('');
      $('#wsPlaces').querySelectorAll('[data-pl]').forEach((b) => (b.onclick = () => browse(places[+b.dataset.pl].path)));
      box.innerHTML = l.path ? (l.dirs.length ? l.dirs.map((d, i) => `<button class="dir" data-d="${i}">📁 ${esc(d.name)}</button>`).join('') : '<span class="muted small">No subfolders.</span>') : '';
      box.querySelectorAll('[data-d]').forEach((b) => (b.ondblclick = b.onclick = () => browse(l.dirs[+b.dataset.d].path)));
    } catch (e) {
      box.innerHTML = `<span class="badge err">Error</span> <span class="small">${esc(e.message)}</span>`;
      W.browsePath = path; $('#wsUse').disabled = false;
    }
  }
  $('#wsChange').onclick = () => { $('#wsBrowser').hidden = false; $('#wsChange').hidden = true; browse(W.state?.path || ''); };
  $('#wsCancel').onclick = () => { $('#wsBrowser').hidden = true; $('#wsChange').hidden = false; };
  $('#wsUp').onclick = () => browse($('#wsUp').dataset.p);
  $('#wsGo').onclick = () => browse($('#wsPathInput').value);
  $('#wsPathInput').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') browse(e.target.value); });
  $('#wsUse').onclick = () => setWorkspace($('#wsPathInput').value.trim() || W.browsePath, $('#wsCreate').checked);
  $('#wsOpen').onclick = () => openFolder('');
  $('#wsReset').onclick = () => setWorkspace(null);

  async function setWorkspace(path, create = false) {
    const msg = $('#wsMsg');
    try {
      // the server only validates the folder; the project itself is opened in a fresh page, so the previous
      // project's model, energy model, results and caches are cleared instead of being mixed in
      const s = await api('/api/workspace', path ? { path, create } : { reset: true });
      msg.innerHTML = `<span class="badge ok">Opening project</span> <span class="small">${esc(s.path)}</span>`;
      ctx.hint(`Opening project folder: ${s.path}`);
      switchProject(path ? s.path : null);
    } catch (e) {
      msg.innerHTML = `<span class="badge err">Not connected</span> <span class="small">${esc(e.message)}</span>`;
    }
  }

  // ---------- save a text file into <workspace>/exports
  async function saveExport(name, content) {
    const r = await api('/api/workspace/save', { name, content });
    refresh();
    return r.path;
  }

  return { refresh, saveExport, openFolder, rememberModel: (rel) => W.state && rememberModel(W.state.path, rel), get state() { return W.state; } };
}
