import { ask } from './dialog.js';
// Weather data: station catalogs, nearest-station search, Open-Meteo -> EPW conversion,
// EPW library management and the "Weather Data" / "Weather API Settings" panels.

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x, d = 0) => (x == null || !isFinite(x) ? '–' : Number(x).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));

// OneBuilding.org TMYx location files (one per WMO region) + EnergyPlus.net catalog
export const CATALOGS = [
  { id: 'Region2_Asia_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — Asia (WMO 2)' },
  { id: 'Region6_Europe_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — Europe (WMO 6)' },
  { id: 'Region4_USA_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — USA (WMO 4)' },
  { id: 'Region4_Canada_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — Canada (WMO 4)' },
  { id: 'Region4_NA_CA_Caribbean_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — Mexico, C. America & Caribbean' },
  { id: 'Region3_South_America_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — South America (WMO 3)' },
  { id: 'Region5_Southwest_Pacific_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — SW Pacific (WMO 5)' },
  { id: 'Region1_Africa_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — Africa (WMO 1)' },
  { id: 'Region2_Region6_Russia_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — Russia' },
  { id: 'Region7_Antarctica_TMYx_EPW_Processing_locations.kml', label: 'OneBuilding TMYx — Antarctica (WMO 7)' },
  { id: 'energyplus', label: 'EnergyPlus.net — global (TMY3, IWEC, CSWD…)' },
];
export const OM_MODELS = [
  ['best_match', 'Best match (default)'], ['era5_seamless', 'ERA5 seamless'], ['era5', 'ERA5 (0.25°)'],
  ['era5_land', 'ERA5-Land (0.1°)'], ['ecmwf_ifs', 'ECMWF IFS (9 km, 2017+)'], ['cerra', 'CERRA (Europe, 5 km)'],
];

// ---------------------------------------------------------------- catalog parsing
function parseKml(text) {
  const out = [];
  const re = /<Placemark>([\s\S]*?)<\/Placemark>/g;
  let m;
  const num = (b, r) => { const x = b.match(r); return x ? parseFloat(x[1]) : null; };
  while ((m = re.exec(text))) {
    const b = m[1];
    const url = (b.match(/URL\s+(https?:\/\/[^\s<]+\.zip)/) || [])[1];
    const c = b.match(/<coordinates>\s*([-\d.]+)\s*,\s*([-\d.]+)/);
    if (!url || !c) continue;
    const file = url.split('/').pop().replace(/\.zip$/, '');
    const period = (file.match(/_(TMYx(?:\.\d{4}-\d{4})?|[A-Za-z0-9]+(?:\.\d{4}-\d{4})?)$/) || [])[1] || '';
    out.push({
      key: file.replace(/_[^_]+$/, ''), file, url, period, lon: +c[1], lat: +c[2],
      name: ((b.match(/<name>([^<]+)<\/name>/) || [])[1] || file).trim(),
      wmo: (b.match(/WMO <b>(\d+)<\/b>/) || [])[1] || '',
      tz: num(b, /Time Zone \{GMT <b>([-+\d.]+)<\/b>/), elev: num(b, /Elevation <b>([-\d.]+)<\/b>/),
      cz: ((b.match(/Climate Zone <b>([^<]+)<\/b>/) || [])[1] || '').trim(),
      heatDB: num(b, /99% Heating DB <b>([-\d.]+) C/), coolDB: num(b, /1% Cooling DB <b>([-\d.]+) C/),
      hdd: num(b, /HDD18 <b>(\d+)/), cdd: num(b, /CDD10 <b>(\d+)/),
      source: ((b.match(/Data Source ([^<]+)</) || [])[1] || '').trim(),
    });
  }
  return out;
}
function parseGeoJson(text) {
  const gj = JSON.parse(text);
  return gj.features.map((f) => {
    const p = f.properties;
    const url = ((p.all || p.epw || '').match(/href=([^>\s]+)/) || [])[1];
    const [lon, lat] = f.geometry.coordinates;
    const title = p.title || '';
    const parts = title.split('_');
    return { key: title, file: title, url, period: parts[parts.length - 1], lon, lat, name: parts.slice(1, -1).join(' ').replace(/\.\d{6}$/, '').replace(/\./g, ' '),
      wmo: (title.match(/\.(\d{6})_/) || [])[1] || '', tz: null, elev: null, cz: '', heatDB: null, coolDB: null, source: 'EnergyPlus.net' };
  }).filter((s) => s.url && isFinite(s.lat));
}

function haversine(a, b, c, d) {
  const R = 6371, r = Math.PI / 180;
  const x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
// group variants (periods) of the same station; newest dated period first
function groupStations(list) {
  const g = new Map();
  for (const s of list) {
    const k = `${s.key}|${s.lat.toFixed(3)}|${s.lon.toFixed(3)}`;
    if (!g.has(k)) g.set(k, { ...s, variants: [] });
    g.get(k).variants.push(s);
  }
  for (const st of g.values()) {
    st.variants.sort((a, b) => periodRank(b.period) - periodRank(a.period));
    Object.assign(st, { ...st.variants[0], variants: st.variants });
  }
  return [...g.values()];
}
function periodRank(p) { const m = p.match(/(\d{4})-(\d{4})/); return m ? +m[2] : p === 'TMYx' ? 1 : 0; }

// ---------------------------------------------------------------- Open-Meteo -> EPW
export function openMeteoToEpw(json, { year, tz, lat, lon, name, country, model }) {
  const H = json.hourly;
  const t0 = Date.parse(H.time[0] + ':00Z');
  const n = H.time.length;
  const get = (key, i, fallback) => {
    const arr = H[key]; if (!arr) return fallback;
    for (let k = 0; k < 6; k++) { const v = arr[i - k]; if (v != null && isFinite(v)) return v; }
    for (let k = 1; k < 6; k++) { const v = arr[i + k]; if (v != null && isFinite(v)) return v; }
    return fallback;
  };
  const rows = [];
  let missing = 0;
  for (let m = 0; m < 12; m++) {
    const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    for (let d = 1; d <= days; d++) {
      if (m === 1 && d === 29) continue; // keep 8760 h
      for (let h = 1; h <= 24; h++) {
        const utc = Date.UTC(year, m, d) + h * 3600e3 - tz * 3600e3;
        const i = Math.round((utc - t0) / 3600e3);
        if (i < 0 || i >= n || H.temperature_2m[i] == null) missing++;
        const T = get('temperature_2m', i, 20), Td = Math.min(T, get('dew_point_2m', i, T - 5));
        const RH = Math.max(1, Math.min(100, get('relative_humidity_2m', i, 70)));
        const P = get('surface_pressure', i, 1013.25) * 100;
        const ghi = Math.max(0, get('shortwave_radiation', i, 0)), dni = Math.max(0, get('direct_normal_irradiance', i, 0)), dhi = Math.max(0, get('diffuse_radiation', i, 0));
        const cc = Math.round(Math.max(0, Math.min(100, get('cloud_cover', i, 50))) / 10);
        const wd = get('wind_direction_10m', i, 0), ws = Math.max(0, get('wind_speed_10m', i, 0));
        const pr = Math.max(0, get('precipitation', i, 0)), sd = Math.max(0, get('snow_depth', i, 0)) * 100;
        rows.push([year, m + 1, d, h, 60, '?9?9?9?9E0?9?9?9?9?9?9?9?9?9?9?9?9?9?9?9*9*9?9*9*9',
          T.toFixed(1), Td.toFixed(1), Math.round(RH), Math.round(P), 9999, 9999, 9999,
          Math.round(ghi), Math.round(dni), Math.round(dhi), 999999, 999999, 999999, 9999,
          Math.round(wd), ws.toFixed(1), cc, cc, 9999, 99999, 9, '999999999', 999, 0.999,
          Math.round(sd), 88, 999, pr.toFixed(1), 1].join(','));
      }
    }
  }
  const dow = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(Date.UTC(year, 0, 1)).getUTCDay()];
  const clean = (s) => String(s || '').replace(/[,\r\n]/g, ' ').trim() || '-';
  const header = [
    `LOCATION,${clean(name)},-,${clean(country)},Open-Meteo ${clean(model)},999999,${lat.toFixed(4)},${lon.toFixed(4)},${tz.toFixed(1)},${(json.elevation ?? 0).toFixed(1)}`,
    'DESIGN CONDITIONS,0',
    'TYPICAL/EXTREME PERIODS,0',
    'GROUND TEMPERATURES,0',
    'HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0',
    `COMMENTS 1,Generated by BIM Energy Studio from the Open-Meteo historical weather API (${clean(model)}) for calendar year ${year} (actual year - not a typical meteorological year). Feb 29 removed.`,
    'COMMENTS 2,Weather data by Open-Meteo.com (CC BY 4.0). Horizontal IR and illuminance left missing (calculated by EnergyPlus).',
    `DATA PERIODS,1,1,Data,${dow},1/1,12/31`,
  ];
  return { text: header.join('\r\n') + '\r\n' + rows.join('\r\n') + '\r\n', missing, hours: rows.length };
}

// ---------------------------------------------------------------- EPW statistics
export function epwStats(text) {
  const lines = text.split(/\r?\n/);
  const loc = lines[0].split(',');
  const T = [], ghi = [], months = Array.from({ length: 12 }, () => ({ s: 0, n: 0 }));
  const daily = new Map();
  for (let i = 8; i < lines.length; i++) {
    const f = lines[i].split(',');
    if (f.length < 20) continue;
    const t = +f[6], m = +f[1] - 1;
    if (t > 90) continue; // missing 99.9
    T.push(t); ghi.push(+f[13] < 9999 ? +f[13] : 0);
    months[m].s += t; months[m].n++;
    const dk = f[1] + '/' + f[2];
    const dd = daily.get(dk) || { s: 0, n: 0 }; dd.s += t; dd.n++; daily.set(dk, dd);
  }
  let hdd = 0, cdd = 0;
  for (const d of daily.values()) { const mt = d.s / d.n; hdd += Math.max(0, 18 - mt); cdd += Math.max(0, mt - 18); }
  return {
    city: loc[1], country: loc[3], source: loc[4], lat: +loc[6], lon: +loc[7], tz: +loc[8], elev: +loc[9],
    hours: T.length, min: Math.min(...T), max: Math.max(...T), mean: T.reduce((a, b) => a + b, 0) / T.length,
    ghi: ghi.reduce((a, b) => a + b, 0) / 1000, monthly: months.map((x) => (x.n ? x.s / x.n : null)), hdd18: hdd, cdd18: cdd,
  };
}
export function parseEpwHeader(h) {
  const f = (h || '').split(',');
  return { city: f[1], region: f[2], country: f[3], source: f[4], wmo: f[5], lat: +f[6], lon: +f[7], tz: +f[8], elev: +f[9] };
}

// ================================================================ UI
export function initWeather(ctx) {
  // ctx: { settings, saveSettings, refreshInfo(): Promise, onApplyLocation(loc, design), hint(t) }
  const W = {
    point: { lat: ctx.settings.location.lat, lon: ctx.settings.location.lon, label: ctx.settings.location.name },
    catalogId: localGet('bes.wx.catalog') || CATALOGS[0].id, catalogs: new Map(), stations: [],
    map: null, layer: null, pointMarker: null, tab: 'stations', apiCfg: null, library: [],
  };
  const panel = $('#pWeather');

  // ---------- tabs
  panel.querySelectorAll('#wxTabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.t)));
  function setTab(t) {
    W.tab = t;
    panel.querySelectorAll('#wxTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    panel.querySelectorAll('.wx-tab').forEach((d) => (d.hidden = d.dataset.t !== t));
    $('#wxLocBlock').hidden = !(t === 'stations' || t === 'generate');
    if (t === 'files') loadLibrary();
    if (t === 'stations' || t === 'generate') setTimeout(() => W.map?.invalidateSize(), 30);
  }

  // ---------- map
  function ensureMap() {
    if (W.map || !window.L) return;
    W.map = L.map('wxMap', { worldCopyJump: true, zoomControl: true }).setView([W.point.lat, W.point.lon], 6);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(W.map);
    W.layer = L.layerGroup().addTo(W.map);
    W.pointMarker = L.circleMarker([W.point.lat, W.point.lon], { radius: 7, color: '#c0392b', weight: 2, fillColor: '#e74c3c', fillOpacity: 0.9 }).addTo(W.map);
    W.map.on('click', (e) => setPoint(e.latlng.lat, wrapLon(e.latlng.lng), 'Map point'));
    W.map.on('moveend', drawStations);
    // the map lives in a collapsible, resizable tray: re-measure and keep the selected point centred
    let lastW = 0;
    new ResizeObserver(() => {
      const w = $('#wxMap').clientWidth;
      if (!w || w === lastW) return;
      lastW = w;
      W.map.invalidateSize();
      W.map.setView([W.point.lat, W.point.lon], W.map.getZoom(), { animate: false });
    }).observe($('#wxMap'));
  }
  const wrapLon = (x) => ((((x + 180) % 360) + 360) % 360) - 180;
  function setPoint(lat, lon, label, zoom) {
    W.point = { lat, lon, label };
    $('#wxPoint').textContent = `${label ? label + ' · ' : ''}${lat.toFixed(4)}°, ${lon.toFixed(4)}°`;
    $('#gLat').value = lat.toFixed(4); $('#gLon').value = lon.toFixed(4);
    if ($('#gName').dataset.auto !== '0') { $('#gName').value = label && label !== 'Map point' ? label : `Site ${lat.toFixed(2)} ${lon.toFixed(2)}`; }
    if ($('#gTz').dataset.auto !== '0') $('#gTz').value = Math.round(lon / 15);
    if (W.map) { W.pointMarker.setLatLng([lat, lon]); if (zoom) W.map.setView([lat, lon], zoom); }
    renderNearest();
  }

  // ---------- geocoding
  async function geocode() {
    const typed = $('#wxQuery').value.trim();
    if (!typed) return;
    const q = zhPlace(typed);
    const box = $('#wxGeo');
    box.innerHTML = '<span class="muted small">Searching…</span>';
    try {
      const r = await (await fetch('/api/geocode?q=' + encodeURIComponent(q))).json();
      if (r.error && !r.results) throw new Error(r.error);
      const res = r.results || [];
      if (!res.length) {
        box.innerHTML = /[㐀-鿿]/.test(q)
          ? '<span class="muted small">No places found. The geocoding service only understands Latin names — try the English name (e.g. Taipei, Taichung).</span>'
          : '<span class="muted small">No places found.</span>';
        return;
      }
      box.innerHTML = res.map((p, i) => `<button class="geo" data-i="${i}">${esc(p.name)}<span class="muted">${esc([p.admin1, p.country].filter(Boolean).join(', '))} · ${p.latitude.toFixed(2)}, ${p.longitude.toFixed(2)}</span></button>`).join('');
      box.querySelectorAll('.geo').forEach((b) => (b.onclick = () => {
        const p = res[+b.dataset.i];
        box.innerHTML = '';
        setPoint(p.latitude, p.longitude, [p.name, p.country].filter(Boolean).join(', '), 8);
        $('#gCountry').value = p.country_code || '';
      }));
    } catch (e) { box.innerHTML = `<span class="badge err">Geocoding failed</span> <span class="small">${esc(e.message)}</span>`; }
  }
  $('#wxSearch').onclick = geocode;
  $('#wxQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); geocode(); } e.stopPropagation(); });
  $('#wxProject').onclick = () => { const L0 = ctx.settings.location; setPoint(L0.lat, L0.lon, L0.name, 9); };

  // ---------- catalogs
  const sel = $('#wxCatalog');
  sel.innerHTML = CATALOGS.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join('');
  sel.value = W.catalogId;
  sel.onchange = () => { W.catalogId = sel.value; localSet('bes.wx.catalog', sel.value); loadCatalog(); };
  $('#wxRefresh').onclick = () => loadCatalog(true);
  $('#wxFilter').addEventListener('input', renderNearest);
  $('#wxFilter').addEventListener('keydown', (e) => e.stopPropagation());

  async function loadCatalog(refresh = false) {
    const id = W.catalogId;
    const status = $('#wxCatStatus');
    if (!refresh && W.catalogs.has(id)) { W.stations = W.catalogs.get(id); status.textContent = `${W.stations.length} stations`; renderNearest(); drawStations(); return; }
    status.innerHTML = '<span class="spinner tiny"></span> Loading catalog… (first load downloads and caches it)';
    try {
      const res = await fetch(`/api/weather/catalog?id=${encodeURIComponent(id)}${refresh ? '&refresh=1' : ''}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
      const text = await res.text();
      const list = id === 'energyplus' ? parseGeoJson(text) : parseKml(text);
      const grouped = groupStations(list);
      W.catalogs.set(id, grouped);
      if (W.catalogId !== id) return;
      W.stations = grouped;
      const cached = res.headers.get('X-Cache-Date');
      status.textContent = `${grouped.length} stations · ${list.length} files${cached ? ' · cached ' + cached.replace('T', ' ').slice(0, 16) : ''}`;
      renderNearest(); drawStations();
    } catch (e) { status.innerHTML = `<span class="badge err">Catalog error</span> ${esc(e.message)}`; }
  }

  function drawStations() {
    if (!W.map) return;
    W.layer.clearLayers();
    const b = W.map.getBounds();
    const inView = W.stations.filter((s) => b.contains([s.lat, s.lon]));
    if (inView.length > 1500) return;
    for (const s of inView) {
      const m = L.circleMarker([s.lat, s.lon], { radius: 4, color: '#1f5fa8', weight: 1, fillColor: '#2a78d6', fillOpacity: 0.8 });
      m.bindTooltip(`${s.name}${s.cz ? ' · ' + s.cz : ''}`);
      m.on('click', (e) => { L.DomEvent.stopPropagation(e); setPoint(s.lat, s.lon, s.name); });
      W.layer.addLayer(m);
    }
  }

  function renderNearest() {
    const box = $('#wxStations');
    if (!W.stations.length) { box.innerHTML = ''; return; }
    const f = $('#wxFilter').value.trim().toLowerCase();
    let list = W.stations;
    if (f) list = list.filter((s) => (s.name + ' ' + s.file + ' ' + s.wmo).toLowerCase().includes(f));
    const ranked = list.map((s) => ({ s, d: haversine(W.point.lat, W.point.lon, s.lat, s.lon) })).sort((a, b) => a.d - b.d).slice(0, 25);
    box.innerHTML = `<table class="wx"><thead><tr><th>Station (distance)</th><th>Dataset</th></tr></thead><tbody>${ranked.map(({ s, d }, i) => `
      <tr><td><b>${esc(s.name)}</b> <span class="muted small">${fmt(d, d < 10 ? 1 : 0)} km</span>
        <div class="muted small">${s.wmo ? 'WMO ' + esc(s.wmo) : ''}${s.cz ? ' · ' + esc(s.cz) : ''}${s.heatDB != null ? ` · 99% ${s.heatDB} °C / 1% ${s.coolDB} °C` : ''}</div></td>
      <td class="actions">${s.variants.length > 1 ? `<select data-v="${i}" title="Period of record">${s.variants.map((v, j) => `<option value="${j}">${esc(v.period.replace(/^TMYx\.?/, 'TMYx ') || v.period)}</option>`).join('')}</select>` : `<span class="small">${esc(s.period)}</span>`}
        <button class="btn small" data-dl="${i}" title="Download EPW/DDY/STAT into the project weather folder and use it">Get</button></td></tr>`).join('')}</tbody></table>`;
    box.querySelectorAll('[data-dl]').forEach((b) => (b.onclick = async () => {
      const { s } = ranked[+b.dataset.dl];
      const vs = box.querySelector(`[data-v="${b.dataset.dl}"]`);
      const v = vs ? s.variants[+vs.value] : s;
      b.disabled = true; b.textContent = '…';
      try { await downloadUrl(v.url, v); } finally { b.disabled = false; b.textContent = 'Get'; }
    }));
  }

  // ---------- download / import
  async function downloadUrl(url, station = null) {
    ctx.hint(`Downloading ${url.split('/').pop()}…`);
    const r = await (await fetch('/api/weather/download', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) })).json();
    if (!r.ok) { ctx.hint('Download failed: ' + r.error); alert('Download failed:\n' + r.error); return null; }
    await afterNewEpw(r.epw, station);
    ctx.hint(`Downloaded ${r.files.join(', ')}`);
    return r.epw;
  }
  async function afterNewEpw(epw, station) {
    ctx.settings.weather = epw; ctx.settings.mode = 'annual';
    await ctx.refreshInfo();
    if ($('#wxApplyLoc').checked) {
      const lib = await loadLibrary();
      const item = lib.find((x) => x.name === epw);
      if (item) applyLocation(item, station);
    }
    ctx.saveSettings();
    ctx.onSettingsChanged();
  }
  function applyLocation(item, station) {
    const h = parseEpwHeader(item.header);
    const loc = { name: (h.city || '').replace(/\..*$/, '') || h.city, lat: h.lat, lon: h.lon, tz: h.tz, elev: h.elev };
    const design = station && station.heatDB != null ? { heatDB: station.heatDB, coolDB: station.coolDB } : null;
    ctx.onApplyLocation(loc, design);
    ctx.hint(`Project location set to ${loc.name} (${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}, GMT${loc.tz >= 0 ? '+' : ''}${loc.tz})${design ? `; design temps 99% ${design.heatDB} °C / 1% ${design.coolDB} °C` : ''}.`);
  }
  $('#wxUrlGo').onclick = async () => {
    const u = $('#wxUrl').value.trim();
    if (!/^https?:\/\//.test(u)) return alert('Enter an http(s) URL to an .epw or .zip file.');
    $('#wxUrlGo').disabled = true;
    try { const n = await downloadUrl(u); if (n) $('#wxUrlMsg').innerHTML = `<span class="badge ok">Imported</span> ${esc(n)}`; }
    finally { $('#wxUrlGo').disabled = false; }
  };
  $('#wxUrl').addEventListener('keydown', (e) => e.stopPropagation());
  $('#wxUpload').onclick = () => $('#fileEpw').click();

  // ---------- generate from Open-Meteo
  const ySel = $('#gYear');
  const lastYear = new Date().getFullYear() - 1;
  ySel.innerHTML = Array.from({ length: lastYear - 1940 + 1 }, (_, i) => lastYear - i).map((y) => `<option>${y}</option>`).join('');
  $('#gModel').innerHTML = OM_MODELS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('');
  for (const id of ['gName', 'gTz']) $('#' + id).addEventListener('input', (e) => (e.target.dataset.auto = '0'));
  for (const id of ['gLat', 'gLon']) $('#' + id).addEventListener('change', () => setPoint(+$('#gLat').value, +$('#gLon').value, W.point.label, 8));
  panel.querySelectorAll('.wx-tab input').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
  $('#gGo').onclick = async () => {
    const year = +ySel.value, tz = +$('#gTz').value, lat = +$('#gLat').value, lon = +$('#gLon').value;
    const model = $('#gModel').value || W.apiCfg?.openMeteoModel || 'best_match';
    const name = $('#gName').value.trim() || `Site ${lat.toFixed(2)} ${lon.toFixed(2)}`;
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90) return alert('Enter a valid latitude/longitude.');
    const msg = $('#gMsg'), btn = $('#gGo');
    btn.disabled = true;
    msg.innerHTML = '<span class="spinner tiny"></span> Requesting hourly data from Open-Meteo…';
    try {
      const pad = (d) => d.toISOString().slice(0, 10);
      const start = pad(new Date(Date.UTC(year - 1, 11, 31))), end = pad(new Date(Date.UTC(year + 1, 0, 1)));
      const res = await fetch(`/api/openmeteo?lat=${lat}&lon=${lon}&start=${start}&end=${end}&model=${encodeURIComponent(model)}`);
      const json = await res.json();
      if (json.error || !json.hourly) throw new Error(json.reason || json.error || 'No hourly data returned');
      msg.innerHTML = '<span class="spinner tiny"></span> Converting to EPW…';
      const epw = openMeteoToEpw(json, { year, tz, lat, lon, name, country: $('#gCountry').value, model });
      if (epw.missing > 24) throw new Error(`${epw.missing} hours missing in the response — the selected model may not cover ${year} at this location.`);
      const file = `${name.replace(/[^A-Za-z0-9_.-]+/g, '_')}_OpenMeteo_${model}_${year}.epw`;
      const up = await (await fetch(`/api/weather?name=${encodeURIComponent(file)}`, { method: 'POST', body: epw.text })).json();
      if (!up.ok) throw new Error(up.error || 'Upload failed');
      await afterNewEpw(up.name, null);
      const st = epwStats(epw.text);
      msg.innerHTML = `<span class="badge ok">Created</span> ${esc(up.name)}<br><span class="small">${epw.hours} h · mean ${fmt(st.mean, 1)} °C (min ${fmt(st.min, 1)}, max ${fmt(st.max, 1)}) · GHI ${fmt(st.ghi)} kWh/m²·yr · HDD18 ${fmt(st.hdd18)} · CDD18 ${fmt(st.cdd18)}</span>`;
    } catch (e) {
      msg.innerHTML = `<span class="badge err">Failed</span> ${esc(e.message)}`;
    } finally { btn.disabled = false; }
  };

  // ---------- library
  async function loadLibrary() {
    const box = $('#wxFiles');
    try {
      const r = await (await fetch('/api/weather/list')).json();
      W.library = r.files || [];
    } catch { W.library = []; }
    const cur = ctx.settings.weather;
    box.innerHTML = `<table class="wx"><thead><tr><th>File</th><th>Location</th><th></th></tr></thead><tbody>${W.library.map((f, i) => {
      const h = parseEpwHeader(f.header);
      return `<tr class="${f.name === cur ? 'sel' : ''}"><td><b>${esc(f.name)}</b><div class="muted small">${{ workspace: 'workspace/weather', project: 'project/weather' }[f.folder] || 'EnergyPlus WeatherData'} · ${fmt(f.size / 1024)} kB${f.ddy ? ' · DDY' : ''}${f.stat ? ' · STAT' : ''}</div></td>
        <td class="small">${esc(h.city)} ${esc(h.country)}<div class="muted">${fmt(h.lat, 2)}, ${fmt(h.lon, 2)} · GMT${h.tz >= 0 ? '+' : ''}${h.tz} · ${esc(h.source)}</div></td>
        <td class="actions"><button class="btn small" data-use="${i}">${f.name === cur ? 'In use' : 'Use'}</button>
          <button class="btn small" data-stats="${i}" title="Climate summary">Stats</button>
          ${f.folder === 'workspace' ? `<button class="btn small" data-del="${i}" title="Delete from workspace weather folder">✕</button>` : ''}</td></tr>
        <tr hidden data-statrow="${i}"><td colspan="3"></td></tr>`;
    }).join('')}</tbody></table>`;
    box.querySelectorAll('[data-use]').forEach((b) => (b.onclick = async () => {
      const f = W.library[+b.dataset.use];
      ctx.settings.weather = f.name; ctx.settings.mode = 'annual';
      if ($('#wxApplyLoc').checked) applyLocation(f, null);
      ctx.saveSettings(); await ctx.refreshInfo(); ctx.onSettingsChanged(); loadLibrary();
    }));
    box.querySelectorAll('[data-stats]').forEach((b) => (b.onclick = async () => {
      const i = +b.dataset.stats, row = box.querySelector(`[data-statrow="${i}"]`);
      if (!row.hidden) { row.hidden = true; return; }
      row.hidden = false; row.firstElementChild.innerHTML = '<span class="muted small">Reading…</span>';
      const st = epwStats(await (await fetch('/weather/' + encodeURIComponent(W.library[i].name))).text());
      const M = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
      row.firstElementChild.innerHTML = `<div class="small">Dry-bulb mean <b>${fmt(st.mean, 1)} °C</b> (min ${fmt(st.min, 1)}, max ${fmt(st.max, 1)}) · GHI <b>${fmt(st.ghi)}</b> kWh/m²·yr · HDD18 ${fmt(st.hdd18)} · CDD18 ${fmt(st.cdd18)}</div>
        <div class="months">${st.monthly.map((t, k) => `<div><span>${M[k]}</span><b>${fmt(t, 1)}</b></div>`).join('')}</div>`;
    }));
    box.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      const f = W.library[+b.dataset.del];
      if (!(await ask(`Delete ${f.name} (and its .ddy/.stat) from the project weather folder? This cannot be undone.`))) return;
      const r = await (await fetch('/api/weather/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: f.name }) })).json();
      if (!r.ok) return alert(r.error);
      if (ctx.settings.weather === f.name) { ctx.settings.weather = ''; ctx.saveSettings(); }
      await ctx.refreshInfo(); ctx.onSettingsChanged(); loadLibrary();
    }));
    return W.library;
  }

  // ---------- API settings panel
  const api = $('#pApi');
  async function loadApiCfg() {
    try { W.apiCfg = await (await fetch('/api/weather/config')).json(); } catch { return; }
    const c = W.apiCfg;
    for (const k of ['onebuildingBase', 'energyplusCatalog', 'geocodingUrl', 'openMeteoUrl', 'timeoutSec', 'cacheDays', 'userAgent']) api.querySelector(`[name=${k}]`).value = c[k];
    api.querySelector('[name=openMeteoModel]').innerHTML = OM_MODELS.map(([v, l]) => `<option value="${v}" ${v === c.openMeteoModel ? 'selected' : ''}>${esc(l)}</option>`).join('');
    const key = api.querySelector('[name=openMeteoKey]');
    key.value = ''; key.placeholder = c.openMeteoKeySet ? `saved (${c.openMeteoKeyHint})` : 'not set — free non-commercial use';
    $('#apiKeyClear').hidden = !c.openMeteoKeySet;
    $('#apiPaths').innerHTML = `Settings file: <code>${esc(c.configPath)}</code><br>Catalog cache: <code>${esc(c.cacheDir)}</code>`;
    $('#gModel').value = c.openMeteoModel;
  }
  api.querySelectorAll('input, select').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
  async function saveApi(extra = {}) {
    const body = { ...extra };
    api.querySelectorAll('[name]').forEach((i) => { body[i.name] = i.type === 'number' ? +i.value : i.value; });
    const r = await fetch('/api/weather/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok || j.ok === false) { $('#apiMsg').innerHTML = `<span class="badge err">Not saved</span> ${esc(j.error)}`; return; }
    $('#apiMsg').innerHTML = '<span class="badge ok">Saved</span>';
    W.catalogs.clear();
    await loadApiCfg();
  }
  $('#apiSave').onclick = () => saveApi();
  $('#apiKeyClear').onclick = () => saveApi({ clearOpenMeteoKey: true });
  $('#apiReset').onclick = async () => { if (await ask('Reset all weather API settings to defaults (also clears the API key)?')) saveApi({ resetDefaults: true }); };
  $('#apiClearCache').onclick = async () => { await fetch('/api/weather/clear-cache', { method: 'POST' }); W.catalogs.clear(); $('#apiMsg').innerHTML = '<span class="badge ok">Cache cleared</span>'; };
  $('#apiTest').onclick = async () => {
    const box = $('#apiTestRes');
    const names = { onebuilding: 'OneBuilding.org', energyplus: 'EnergyPlus catalog', geocoding: 'Geocoding', openmeteo: 'Open-Meteo archive' };
    box.innerHTML = Object.keys(names).map((k) => `<div id="t-${k}"><span class="badge">…</span> ${names[k]}</div>`).join('');
    await Promise.all(Object.keys(names).map(async (k) => {
      let r; try { r = await (await fetch('/api/weather/test?which=' + k)).json(); } catch (e) { r = { ok: false, error: e.message }; }
      $('#t-' + k).innerHTML = `<span class="badge ${r.ok ? 'ok' : 'err'}">${r.ok ? 'OK' : 'Fail'}</span> ${names[k]} <span class="muted small">${r.status ? 'HTTP ' + r.status + ' · ' : ''}${r.ms ?? ''} ms ${r.error ? esc(r.error) : ''}</span>`;
    }));
  };

  // ---------- panel open
  let started = false;
  const start = () => {
    if (started) return; started = true;
    ensureMap(); setPoint(W.point.lat, W.point.lon, W.point.label); loadCatalog();
    if (W.map) setTimeout(() => { W.map.invalidateSize(); W.map.setView([W.point.lat, W.point.lon], 7); drawStations(); }, 50);
  };
  panel.querySelector('h3').addEventListener('click', () => { if (panel.classList.contains('open')) { start(); setTimeout(() => W.map?.invalidateSize(), 30); } });
  api.querySelector('h3').addEventListener('click', () => { if (api.classList.contains('open')) loadApiCfg(); });
  loadApiCfg();
  setTab('stations');

  return {
    open() { panel.classList.add('open'); start(); panel.scrollIntoView({ behavior: 'smooth' }); setTimeout(() => W.map?.invalidateSize(), 60); },
    reloadLibrary: loadLibrary,
  };
}

// The free Open-Meteo geocoder does not match Chinese names; translate common ones first.
const ZH_PLACES = {
  台北: 'Taipei', 臺北: 'Taipei', 新北: 'New Taipei', 桃園: 'Taoyuan', 台中: 'Taichung', 臺中: 'Taichung', 台南: 'Tainan', 臺南: 'Tainan',
  高雄: 'Kaohsiung', 新竹: 'Hsinchu', 基隆: 'Keelung', 嘉義: 'Chiayi', 花蓮: 'Hualien', 台東: 'Taitung', 臺東: 'Taitung', 宜蘭: 'Yilan',
  屏東: 'Pingtung', 彰化: 'Changhua', 苗栗: 'Miaoli', 南投: 'Nantou', 雲林: 'Douliu', 澎湖: 'Magong', 金門: 'Kinmen', 馬祖: 'Nangan',
  東京: 'Tokyo', 大阪: 'Osaka', 京都: 'Kyoto', 沖繩: 'Naha', 那霸: 'Naha', 首爾: 'Seoul', 釜山: 'Busan', 香港: 'Hong Kong', 澳門: 'Macau',
  上海: 'Shanghai', 北京: 'Beijing', 廣州: 'Guangzhou', 深圳: 'Shenzhen', 新加坡: 'Singapore', 曼谷: 'Bangkok', 吉隆坡: 'Kuala Lumpur',
  馬尼拉: 'Manila', 河內: 'Hanoi', 胡志明市: 'Ho Chi Minh City', 雅加達: 'Jakarta', 倫敦: 'London', 巴黎: 'Paris', 柏林: 'Berlin',
  紐約: 'New York', 洛杉磯: 'Los Angeles', 舊金山: 'San Francisco', 西雅圖: 'Seattle', 芝加哥: 'Chicago', 雪梨: 'Sydney', 墨爾本: 'Melbourne',
};
function zhPlace(s) {
  const t = s.trim();
  if (!/[㐀-鿿]/.test(t)) return t;
  return ZH_PLACES[t] || ZH_PLACES[t.replace(/[市縣區]$/, '')] || t;
}

function localGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch {} }
