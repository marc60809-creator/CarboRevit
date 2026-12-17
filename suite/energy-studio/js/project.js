// Project isolation — imported FIRST by main.js.
// A browser tab works on exactly one project folder (e.g. 1revit, 2revit, 3revit):
//   • the folder is in the page URL (?ws=<path>); without it the tab uses the server's own project folder
//   • every same-origin request carries it (header X-BES-Workspace), so the server reads models, weather,
//     results and exports of THAT folder only — another tab or session can no longer switch it globally
//   • browser storage (settings, baseline, LEBR inputs, last model …) is namespaced per project
//   • switching project reloads the page, which clears the 3D viewer, energy model, results and caches.
const params = new URLSearchParams(location.search);
const ws = params.get('ws') || null;                 // null = the server's own project folder
const server = window.__BES_SERVER || null;          // { root, name } from /api/project.js (absent on file://)
const root = ws || server?.root || (location.protocol === 'file:' ? 'file' : 'server');
const norm = (p) => String(p).replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();

export const PROJECT = {
  ws,                                                   // explicit folder for this tab, or null
  root,                                                 // folder this tab works on
  name: String(root).split(/[\\/]/).filter(Boolean).pop() || root,
  id: norm(root),
  serverRoot: server?.root || null,
};
window.__BES_PROJECT = PROJECT;

// ---------------------------------------------------------------- requests carry the project
if (ws && location.protocol !== 'file:') {
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    const same = url.startsWith('/') || url.startsWith(location.origin);
    if (!same) return realFetch(input, init);
    const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined));
    headers.set('X-BES-Workspace', encodeURIComponent(ws)); // headers are ISO-8859-1 only: paths like 資料夾 are URL-encoded
    return realFetch(input, { ...init, headers });
  };
  // links opened in a new tab (reports in the workspace results folder) cannot send headers: add ?ws=
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="/wsresults/"], a[href^="/models/"]');
    if (a && !/[?&]ws=/.test(a.getAttribute('href'))) a.setAttribute('href', a.getAttribute('href') + (a.getAttribute('href').includes('?') ? '&' : '?') + 'ws=' + encodeURIComponent(ws));
  }, true);
}

// ---------------------------------------------------------------- storage is per project
// Keys "bes.xxx" become "bes@<project>.xxx". The UI language stays global.
const GLOBAL_KEYS = new Set(['bes.lang']);
const scoped = (k) => (typeof k === 'string' && k.startsWith('bes.') && !GLOBAL_KEYS.has(k) ? `bes@${PROJECT.id}.${k.slice(4)}` : k);
const SP = Storage.prototype, get = SP.getItem, set = SP.setItem, del = SP.removeItem;
SP.getItem = function (k) { return get.call(this, this === localStorage ? scoped(k) : k); };
SP.setItem = function (k, v) { return set.call(this, this === localStorage ? scoped(k) : k, v); };
SP.removeItem = function (k) { return del.call(this, this === localStorage ? scoped(k) : k); };

// one-time migration: settings saved before isolation (unscoped "bes.*") belong to the server's own project.
// Copied, not moved — the old keys stay untouched. "Last model" entries are only copied when they name this folder.
if (!ws && location.protocol !== 'file:' && get.call(localStorage, `bes@${PROJECT.id}.__migrated`) == null) {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith('bes.') || GLOBAL_KEYS.has(k)) continue;
    if (k.startsWith('bes.ws.model:') && norm(k.slice(13)) !== PROJECT.id) continue;
    const target = scoped(k);
    if (get.call(localStorage, target) == null) set.call(localStorage, target, get.call(localStorage, k));
  }
  set.call(localStorage, `bes@${PROJECT.id}.__migrated`, '1');
}

// ---------------------------------------------------------------- switching project = fresh page
export function switchProject(path) {
  const u = new URL(location.href);
  const toHome = !path || (PROJECT.serverRoot && norm(path) === norm(PROJECT.serverRoot));
  if (toHome) u.searchParams.delete('ws'); else u.searchParams.set('ws', path);
  location.assign(u.toString()); // full reload: viewer, model, results and in-memory caches start empty
}
