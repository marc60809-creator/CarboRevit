// Parse EnergyPlus CSV output and render results (summary, charts, zone table).
export const END_USES = [
  { key: 'cooling', label: 'Cooling', color: 'var(--series-1)' },
  { key: 'heating', label: 'Heating', color: 'var(--series-2)' },
  { key: 'equipment', label: 'Equipment', color: 'var(--series-3)' },
  { key: 'lighting', label: 'Lighting', color: 'var(--series-4)' },
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const J2KWH = 1 / 3.6e6;
import { edgeFrame, orientationOf, wallPieces } from './energy.js';

export function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const header = splitCsv(lines[0]);
  const rows = lines.slice(1).map((l) => splitCsv(l));
  return { header, rows };
}
function splitCsv(line) {
  const out = []; let cur = '', q = false;
  for (const ch of line) {
    if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out.map((s) => s.trim());
}

// Aggregate the hourly CSV into monthly end uses and per-zone totals.
export function analyse(csv, model, settings) {
  const { header, rows } = csv;
  const zones = model.zones.filter((z) => z.include).map((z) => z.name);
  const col = (zone, v) => header.findIndex((h) => h.toUpperCase().startsWith(`${zone.toUpperCase()}:${v.toUpperCase()}`)
    || h.toUpperCase().startsWith(`${zone.toUpperCase()} IDEAL LOADS:${v.toUpperCase()}`)
    || h.toUpperCase().startsWith(`${zone.toUpperCase()} LIGHTS:${v.toUpperCase()}`)
    || h.toUpperCase().startsWith(`${zone.toUpperCase()} EQUIP:${v.toUpperCase()}`));
  const sumCols = (re) => header.map((h, i) => (re.test(h) ? i : -1)).filter((i) => i >= 0);
  const cZ = zones.map((z) => ({
    name: z,
    heat: col(z, 'Zone Ideal Loads Supply Air Total Heating Energy'),
    cool: col(z, 'Zone Ideal Loads Supply Air Total Cooling Energy'),
    temp: col(z, 'Zone Mean Air Temperature'),
  }));
  const lightCols = sumCols(/Zone Lights Electricity Energy/i);
  const equipCols = sumCols(/Zone Electric Equipment Electricity Energy/i);
  const lightByZone = new Map(), equipByZone = new Map();
  for (const i of lightCols) lightByZone.set(header[i].split(':')[0].replace(/ LIGHTS$/i, '').toUpperCase(), i);
  for (const i of equipCols) equipByZone.set(header[i].split(':')[0].replace(/ EQUIP$/i, '').toUpperCase(), i);
  const toutCol = header.findIndex((h) => /Site Outdoor Air Drybulb Temperature/i.test(h));

  const monthly = Array.from({ length: 12 }, () => ({ heatingLoad: 0, coolingLoad: 0, lighting: 0, equipment: 0 }));
  const zoneTot = new Map(zones.map((z) => [z, { heating: 0, cooling: 0, lighting: 0, equipment: 0, peakCool: 0, peakHeat: 0, maxT: -99, minT: 99 }]));
  const hourly = [];
  let peakCool = 0, peakHeat = 0;
  for (const r of rows) {
    const dt = r[0];
    const m = parseInt(dt.trim().slice(0, 2), 10) - 1;
    if (!(m >= 0 && m < 12)) continue;
    let hc = 0, hh = 0;
    for (const z of cZ) {
      const t = zoneTot.get(z.name);
      const h = z.heat >= 0 ? +r[z.heat] || 0 : 0, c = z.cool >= 0 ? +r[z.cool] || 0 : 0;
      const li = lightByZone.get(z.name.toUpperCase()), eq = equipByZone.get(z.name.toUpperCase());
      const l = li !== undefined ? +r[li] || 0 : 0, e = eq !== undefined ? +r[eq] || 0 : 0;
      t.heating += h; t.cooling += c; t.lighting += l; t.equipment += e;
      t.peakCool = Math.max(t.peakCool, c / 3600); t.peakHeat = Math.max(t.peakHeat, h / 3600);
      if (z.temp >= 0) { const T = +r[z.temp]; t.maxT = Math.max(t.maxT, T); t.minT = Math.min(t.minT, T); }
      monthly[m].heatingLoad += h; monthly[m].coolingLoad += c; monthly[m].lighting += l; monthly[m].equipment += e;
      hc += c; hh += h;
    }
    peakCool = Math.max(peakCool, hc / 3600); peakHeat = Math.max(peakHeat, hh / 3600);
    hourly.push({ dt, cool: hc / 3600 / 1000, heat: hh / 3600 / 1000, tout: toutCol >= 0 ? +r[toutCol] : null });
  }
  const { coolCOP, heatCOP } = settings.hvac;
  const monthlyElec = monthly.map((mm, i) => ({
    month: MONTHS[i],
    cooling: (mm.coolingLoad * J2KWH) / coolCOP, heating: (mm.heatingLoad * J2KWH) / heatCOP,
    lighting: mm.lighting * J2KWH, equipment: mm.equipment * J2KWH,
    coolingLoad: mm.coolingLoad * J2KWH, heatingLoad: mm.heatingLoad * J2KWH,
  }));
  const tot = monthlyElec.reduce((a, m) => {
    for (const k of Object.keys(a)) a[k] += m[k]; return a;
  }, { cooling: 0, heating: 0, lighting: 0, equipment: 0, coolingLoad: 0, heatingLoad: 0 });
  const area = model.zones.filter((z) => z.include).reduce((a, z) => a + Math.abs(areaOf(z.poly)), 0);
  const elec = tot.cooling + tot.heating + tot.lighting + tot.equipment;
  return { monthly: monthlyElec, totals: tot, elec, area, eui: elec / area, zoneTot, peakCool, peakHeat, hourly, rows: rows.length,
    breakdown: heatBreakdown(csv, model, hourly.length, tot), solar: solarAnalysis(csv, model, settings, hourly.length) };
}
// Annual heat gains / losses to the zones by component [kWh], from the once-per-run outputs.
export const BREAKDOWN = [
  { key: 'extWall', label: 'Exterior walls' }, { key: 'roof', label: 'Roofs' }, { key: 'floor', label: 'Ground / exposed floors' },
  { key: 'window', label: 'Windows (solar + conduction)' }, { key: 'infiltration', label: 'Infiltration' },
  { key: 'people', label: 'People' }, { key: 'lighting', label: 'Lighting' }, { key: 'equipment', label: 'Equipment' },
];
function heatBreakdown(csv, model, hours, tot) {
  const { header, rows } = csv;
  const cols = header.map((h, i) => ({ h, i })).filter((c) => /\(RunPeriod\)$/.test(c.h));
  if (!cols.length) return null;
  const out = Object.fromEntries(BREAKDOWN.map((b) => [b.key, { gain: 0, loss: 0 }]));
  for (const { h, i } of cols) {
    const vals = [];
    for (const r of rows) { const v = r[i]; if (v !== undefined && v !== '') vals.push(+v); }
    if (!vals.length) continue;
    const sum = vals.reduce((a, b) => a + b, 0);
    const [key, varName] = h.split(':');
    const isRate = /Rate \[W\]/.test(varName);
    const kWh = isRate ? (sum * (hours / vals.length)) / 1000 : sum / 3.6e6; // average W x hours, or J
    const gain = /Gain/.test(varName) || /People/.test(varName);
    let comp = null;
    if (/Surface Inside Face Conduction/.test(varName)) comp = /_WALL_\d+(_P\d+)?$|_COL_\d+_\d+$/.test(key) ? 'extWall' : /_CEILING$/.test(key) ? 'roof' : /_FLOOR$/.test(key) ? 'floor' : null;
    else if (/Zone Windows Total Heat/.test(varName)) comp = 'window';
    else if (/Infiltration Total/.test(varName)) comp = 'infiltration';
    else if (/Zone People Total Heating/.test(varName)) comp = 'people';
    if (!comp) continue;
    out[comp][gain ? 'gain' : 'loss'] += kWh;
  }
  out.lighting.gain = tot.lighting; out.equipment.gain = tot.equipment;
  return out;
}

// Annual incident solar on the envelope (kWh/m2.yr per surface, by orientation) and solar transmitted by the windows.
function solarAnalysis(csv, model, settings, hours) {
  const { header, rows } = csv;
  const avg = (i) => { let s = 0, n = 0; for (const r of rows) { const v = r[i]; if (v !== undefined && v !== '') { s += +v; n++; } } return n ? s / n : null; };
  const bySurface = new Map();
  let winJ = 0, found = false;
  header.forEach((h, i) => {
    if (!/\(RunPeriod\)$/.test(h)) return;
    const [key, v] = h.split(':');
    if (/Surface Outside Face Incident Solar Radiation Rate per Area/i.test(v)) { const a = avg(i); if (a != null) { bySurface.set(key.trim().toUpperCase(), (a * hours) / 1000); found = true; } }
    else if (/(Zone|Enclosure) Windows Total Transmitted Solar Radiation Energy/i.test(v)) { let s = 0; for (const r of rows) if (r[i] !== undefined && r[i] !== '') s += +r[i]; winJ += s; }
  });
  if (!found) return null;
  const byDir = { N: { kWh: 0, area: 0 }, E: { kWh: 0, area: 0 }, S: { kWh: 0, area: 0 }, W: { kWh: 0, area: 0 }, Roof: { kWh: 0, area: 0 } };
  for (const z of model.zones.filter((zz) => zz.include)) {
    const H = z.z1 - z.z0;
    // every facade piece (plain wall and RC column strips) of edge k, area-weighted
    for (const { frame: fr, pieces } of wallPieces(z, settings)) {
      const d = byDir[orientationOf(fr.n, settings.northAxis)];
      for (const pc of pieces) {
        const v = bySurface.get(pc.name.toUpperCase());
        if (v == null) continue;
        const A = (pc.t1 - pc.t0) * H;
        d.kWh += v * A; d.area += A;
      }
    }
    const v = bySurface.get(`${z.name}_CEILING`.toUpperCase());
    if (v != null) { const A = Math.abs(areaOf(z.poly)); byDir.Roof.kWh += v * A; byDir.Roof.area += A; }
  }
  const totalKWh = Object.values(byDir).reduce((a, d) => a + d.kWh, 0);
  return { bySurface, byDir, totalMWh: totalKWh / 1000, winTransMWh: winJ / 3.6e9 };
}

function areaOf(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; } return a / 2; }

const fmt = (x, d = 0) => x.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });

// ---------------------------------------------------------------- stacked bar chart (SVG)
export function stackedBars(el, data, series, { unit = 'kWh', height = 220 } = {}) {
  const W = Math.max(280, el.clientWidth || 300), H = height;
  const m = { l: 46, r: 8, t: 10, b: 22 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const totals = data.map((d) => series.reduce((a, s) => a + (d[s.key] || 0), 0));
  const max = niceMax(Math.max(1e-9, ...totals));
  const bw = iw / data.length;
  const labelW = Math.max(...data.map((d) => String(d.label ?? d.month).length)) * 6 + 8;
  const tickStep = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(iw / labelW))));
  const barW = Math.max(3, Math.min(28, bw * 0.62));
  const y = (v) => m.t + ih - (v / max) * ih;
  let svg = `<svg width="${W}" height="${H}" role="img" aria-label="Monthly energy by end use">`;
  for (let i = 0; i <= 4; i++) {
    const v = (max * i) / 4, yy = y(v);
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}" class="grid"/>`;
    svg += `<text x="${m.l - 6}" y="${yy + 3}" text-anchor="end" class="tick">${shortNum(v)}</text>`;
  }
  data.forEach((d, i) => {
    const x = m.l + i * bw + (bw - barW) / 2;
    let acc = 0;
    const segs = series.filter((s) => (d[s.key] || 0) > 0);
    segs.forEach((s, j) => {
      const v = d[s.key];
      const y0 = y(acc), y1 = y(acc + v);
      const top = j === segs.length - 1;
      const h = Math.max(0, y0 - y1 - (j > 0 ? 2 : 0)); // 2px surface gap between segments
      const yTop = y1;
      if (h > 0.3) {
        svg += top ? `<path d="${roundTop(x, yTop, barW, h, Math.min(4, barW / 2, h))}" fill="${s.color}"/>`
          : `<rect x="${x}" y="${yTop}" width="${barW}" height="${h}" fill="${s.color}"/>`;
      }
      acc += v;
    });
    svg += `<rect x="${m.l + i * bw}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent" data-i="${i}" class="hit"/>`;
    if (i % tickStep === 0) svg += `<text x="${m.l + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle" class="tick">${d.label ?? d.month}</text>`;
  });
  svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}" class="axis"/></svg>`;
  const legend = series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>` : '';
  el.innerHTML = legend + `<div class="chart-wrap">${svg}<div class="tooltip" hidden></div></div>`;
  const tip = el.querySelector('.tooltip');
  el.querySelectorAll('.hit').forEach((r) => {
    r.addEventListener('mousemove', (ev) => {
      const d = data[+r.dataset.i];
      tip.hidden = false;
      tip.innerHTML = `<b>${d.label ?? d.month}</b>` + series.map((s) => `<div><i style="background:${s.color}"></i>${s.label}<span>${fmt(d[s.key] || 0, unit === 'kW' ? 1 : 0)} ${unit}</span></div>`).join('')
        + (series.length > 1 ? `<div class="tt-total">Total<span>${fmt(totals[+r.dataset.i], unit === 'kW' ? 1 : 0)} ${unit}</span></div>` : '');
      const wrap = el.querySelector('.chart-wrap').getBoundingClientRect();
      let left = ev.clientX - wrap.left + 12;
      if (left + 170 > wrap.width) left = ev.clientX - wrap.left - 180;
      tip.style.left = left + 'px'; tip.style.top = Math.max(0, ev.clientY - wrap.top - 20) + 'px';
      r.setAttribute('fill', 'rgba(127,127,127,0.08)');
    });
    r.addEventListener('mouseleave', () => { tip.hidden = true; r.setAttribute('fill', 'transparent'); });
  });
}
function roundTop(x, y, w, h, r) {
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function niceMax(v) { const p = Math.pow(10, Math.floor(Math.log10(v))); for (const k of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (k * p >= v) return k * p; return 10 * p; }
function shortNum(v) { return v >= 1e6 ? fmt(v / 1e6, 1) + 'M' : v >= 1e3 ? fmt(v / 1e3, v >= 1e4 ? 0 : 1) + 'k' : fmt(v, v < 10 ? 1 : 0); }

// sequential blue ramp for zone heat map (light -> dark)
const RAMP = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95', '#0d366b'];
export function rampColor(t) {
  const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.floor(x), f = x - i;
  const a = hex(RAMP[i]), b = hex(RAMP[Math.min(RAMP.length - 1, i + 1)]);
  return (Math.round(a[0] + (b[0] - a[0]) * f) << 16) | (Math.round(a[1] + (b[1] - a[1]) * f) << 8) | Math.round(a[2] + (b[2] - a[2]) * f);
}
export const RAMP_CSS = `linear-gradient(90deg, ${RAMP.join(',')})`;
function hex(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }

export { fmt };
