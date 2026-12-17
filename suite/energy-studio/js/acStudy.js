// Air-conditioning (AC) study: AC OFF vs AC ON with the existing EnergyPlus workflow.
//
// Fair comparison: both runs start from ONE base IDF, built by the app's own generator (idf.js buildIdf or
// rooms.js buildRoomIdf) from the same model, settings, materials, weather and run period. applyAc() changes
// only the cooling side of each zone's ZoneHVAC:IdealLoadsAirSystem and the cooling setpoint:
//   • AC OFF: cooling availability schedule = always 0 in every zone (free-running in summer)
//   • AC ON : zones switched on get the AC operating schedule, the AC setpoint and (optionally) a capacity limit
// Heating, internal loads, infiltration, envelope, shading and outputs are identical in both runs.
// Electricity: cooling = ideal-loads total cooling energy / AC COP; heating = heating energy / heating COP from
// the Energy settings (same in both runs); lighting and equipment are EnergyPlus' electricity outputs.
import { polyArea } from './energy.js';

export const AC_DEFAULTS = {
  on: true,            // AC ON/OFF toggle: which scenario "Run current" simulates
  setpoint: 26,        // cooling setpoint while operating (°C)
  start: 8, end: 18,   // operating hours (whole hours, 0–24)
  days: 'weekdays',    // 'weekdays' | 'weekdays+sat' | 'all'
  capacityKW: 0,       // total cooling capacity (kW) shared by area over zones that are on; 0 = unlimited
  cop: 3.0,            // AC energy efficiency (COP = cooling delivered / electricity)
  level: 'storey',     // 'storey' (Energy model zones) | 'rooms' (Thermal Zone Analysis rooms)
  floors: {},          // level -> false to switch a whole floor off
  zones: {},           // zone name -> { on: bool, kW: number }  (per zone/room override)
};
export const DAY_SETS = {
  weekdays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
  'weekdays+sat': ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  all: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Holiday'],
};
const J2KWH = 1 / 3.6e6;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// zones the study works on, from the Energy model (storey level) or the detected rooms (room level)
export function acZones(state, level) {
  if (level === 'rooms') {
    const RM = state.zones?.RM;
    if (!RM) return null;
    return RM.rooms.map((r) => ({ name: r.name, level: r.level, area: r.area, key: r.id }));
  }
  if (!state.model?.zones?.length) return null;
  return state.model.zones.filter((z) => z.include).map((z) => ({ name: z.name, level: z.level, area: Math.abs(polyArea(z.poly)), key: z.name }));
}

// which zones are on, and each zone's capacity (W; null = unlimited)
export function acPlan(zones, ac) {
  const isOn = (z) => (ac.zones[z.name]?.on ?? (ac.floors[z.level] !== false));
  const list = zones.map((z) => ({ ...z, on: isOn(z) }));
  const onArea = list.filter((z) => z.on).reduce((a, z) => a + z.area, 0);
  const fixedKW = list.filter((z) => z.on && ac.zones[z.name]?.kW > 0).reduce((a, z) => a + ac.zones[z.name].kW, 0);
  const shareArea = list.filter((z) => z.on && !(ac.zones[z.name]?.kW > 0)).reduce((a, z) => a + z.area, 0);
  const rest = ac.capacityKW > 0 ? Math.max(0, ac.capacityKW - fixedKW) : 0;
  for (const z of list) {
    const own = ac.zones[z.name]?.kW;
    z.capW = !z.on ? null : own > 0 ? own * 1000 : ac.capacityKW > 0 ? (shareArea > 0 ? (rest * 1000 * z.area) / shareArea : 0) : null;
  }
  return { zones: list, onArea, area: list.reduce((a, z) => a + z.area, 0), nOn: list.filter((z) => z.on).length };
}

// IDF field values as written by idf.js obj(): one field per line, "value," / "value;", optional "!- comment"
function objFields(text) {
  return text.split('\n').slice(1).map((l) => l.replace(/\s*!-.*$/, '').trim().replace(/[,;]$/, '')).filter((_, i, a) => i < a.length);
}
function objText(type, fields) {
  return `${type},\n` + fields.map((v, i) => `    ${v}${i === fields.length - 1 ? ';' : ','}`).join('\n') + '\n';
}
function compact(name, limits, rows) { return objText('Schedule:Compact', [name, limits, 'Through: 12/31', ...rows]); }
const hh = (h) => `Until: ${String(h).padStart(2, '0')}:00`;
function dayRows(start, end, on = 1, off = 0) {
  const r = [];
  if (start > 0) r.push(hh(start), off);
  r.push(hh(end), on);
  if (end < 24) r.push(hh(24), off);
  return r;
}

// Turn the base IDF into the AC OFF or AC ON scenario. Throws if the IDF does not have the expected objects.
export function applyAc(baseIdf, plan, ac, acOn, heatSP) {
  if (!(ac.end > ac.start)) throw new Error('AC operating hours: the end hour must be after the start hour.');
  if (!(ac.setpoint >= heatSP + 1)) throw new Error(`AC setpoint ${ac.setpoint} °C must be at least 1 °C above the heating setpoint (${heatSP} °C).`);
  if (!(ac.cop > 0)) throw new Error('AC COP must be greater than 0.');
  const byName = new Map(plan.zones.map((z) => [z.name.toUpperCase(), z]));
  let n = 0;
  const seen = new Set();
  // objects start at column 0; the same word indented is a field of ZoneHVAC:EquipmentList and must not match
  let idf = baseIdf.replace(/^ZoneHVAC:IdealLoadsAirSystem,\n(?:[^\n]*\n)*?[^\n]*;[^\n]*\n/gm, (txt) => {
    const f = objFields(txt);
    const zoneName = f[0].replace(/ Ideal Loads$/i, '');
    const z = byName.get(zoneName.toUpperCase());
    if (!z) throw new Error(`AC study: zone "${zoneName}" in the IDF is not in the AC zone list (regenerate zones and reopen the AC panel).`);
    seen.add(z.name.toUpperCase()); n++;
    const cool = acOn && z.on;
    const cap = cool && z.capW != null;
    const g = f.slice(0, 9);
    // A6 Heating Limit … A9 Cooling Availability Schedule (EnergyPlus 26.2 IDD order)
    g.push('NoLimit', '', '', cap ? 'LimitCapacity' : 'NoLimit', '', cap ? Math.max(1, Math.round(z.capW)) : '', '', cool ? 'Sch_AC_Avail' : 'Sch_AC_Off');
    return objText('ZoneHVAC:IdealLoadsAirSystem', g) + `! AC ${cool ? `ON (setpoint ${ac.setpoint} °C${cap ? `, capacity ${(z.capW / 1000).toFixed(2)} kW` : ', unlimited capacity'})` : 'OFF (cooling unavailable)'}\n`;
  });
  if (!n) throw new Error('AC study: no ZoneHVAC:IdealLoadsAirSystem found in the IDF.');
  if (n !== plan.zones.length) throw new Error(`AC study: the IDF has ${n} HVAC zones but the AC zone list has ${plan.zones.length}. Regenerate the zones.`);
  // every zone thermostat uses the AC cooling setpoint (heating setpoint schedule unchanged)
  const before = idf;
  idf = idf.replace(/ThermostatSetpoint:DualSetpoint,\n    DualSP;/g, 'ThermostatSetpoint:DualSetpoint,\n    DualSP_AC;');
  if (idf === before) throw new Error('AC study: no zone thermostat found in the IDF.');
  const days = ac.days === 'all' ? ['For: AllDays'] : [`For: ${ac.days === 'weekdays+sat' ? 'Weekdays Saturday' : 'Weekdays'}`];
  const extra = [
    `\n! ===== AC study: ${acOn ? 'AC ON' : 'AC OFF'} (BIM Energy Studio AC panel) =====\n`,
    `! days ${ac.days}, ${ac.start}:00-${ac.end}:00, cooling setpoint ${ac.setpoint} °C, COP ${ac.cop} (applied when reading results), ` +
      `${ac.capacityKW > 0 ? `total capacity ${ac.capacityKW} kW` : 'unlimited capacity'}; ${plan.nOn}/${plan.zones.length} zones on\n`,
    compact('Sch_AC_Off', 'Fraction', ['For: AllDays', 'Until: 24:00', 0]),
    compact('Sch_AC_Avail', 'Fraction', ac.days === 'all'
      ? ['For: AllDays', ...dayRows(ac.start, ac.end)]
      : [...days, ...dayRows(ac.start, ac.end), 'For: SummerDesignDay', ...dayRows(ac.start, ac.end), 'For: AllOtherDays', 'Until: 24:00', 0]),
    compact('Sch_AC_CoolSP', 'Temperature', ['For: AllDays', 'Until: 24:00', ac.setpoint]),
    objText('ThermostatSetpoint:DualSetpoint', ['DualSP_AC', 'Sch_HeatSP', 'Sch_AC_CoolSP']),
  ];
  for (const v of ['Zone Ideal Loads Supply Air Total Cooling Energy', 'Zone Ideal Loads Supply Air Total Heating Energy',
    'Zone Lights Electricity Energy', 'Zone Electric Equipment Electricity Energy', 'Zone Mean Air Temperature']) {
    if (!new RegExp(`Output:Variable,\\n    \\*,\\n    ${v},\\n    Hourly;`).test(idf)) extra.push(objText('Output:Variable', ['*', v, 'Hourly']));
  }
  return idf + extra.join('\n');
}

// cheap stable hash (FNV-1a) of the base IDF: both scenarios must come from the same one
export function hashText(t) {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Read one scenario's ESO (rooms.js parseEso) into the study metrics.
export function analyseAc(eso, plan, ac, s) {
  const N = eso.time.length;
  if (!N) throw new Error('The EnergyPlus output has no hourly records.');
  const work = new Set(DAY_SETS[ac.days] || DAY_SETS.weekdays);
  // hour-ending stamps: hour h covers (h-1, h]
  const op = eso.time.map((t) => (work.has(t.dayType) || t.dayType === 'SummerDesignDay') && t.hour - 1 >= ac.start && t.hour <= ac.end);
  const find = (zone, name) => {
    const Z = zone.toUpperCase();
    for (const [id, d] of eso.dict) {
      if (d.freq !== 'Hourly' || d.name !== name) continue;
      const k = d.key.toUpperCase();
      if (k === Z || (k.startsWith(Z + ' ') && /^ (IDEAL LOADS|LIGHTS|EQUIP)$/.test(k.slice(Z.length)))) return eso.hourly.get(id) || [];
    }
    return null;
  };
  const totCool = new Float64Array(N), tW = new Float64Array(N), monthIdx = eso.time.map((t) => t.month - 1);
  const months = Array.from({ length: 12 }, () => ({ coolingLoad: 0, heatingLoad: 0, lighting: 0, equipment: 0, tSum: 0, tN: 0 }));
  let missing = [];
  const zones = plan.zones.map((z) => {
    const c = find(z.name, 'Zone Ideal Loads Supply Air Total Cooling Energy'), h = find(z.name, 'Zone Ideal Loads Supply Air Total Heating Energy');
    const l = find(z.name, 'Zone Lights Electricity Energy'), e = find(z.name, 'Zone Electric Equipment Electricity Energy'), T = find(z.name, 'Zone Mean Air Temperature');
    if (!c || !T) missing.push(z.name);
    const r = { name: z.name, level: z.level, key: z.key, area: z.area, on: z.on, capKW: z.capW != null ? z.capW / 1000 : null,
      cool: 0, heat: 0, light: 0, equip: 0, peakCoolKW: 0, tOccSum: 0, tOccN: 0, tMax: -99, over28: 0, overSP: 0 };
    for (let i = 0; i < N; i++) {
      const ci = c?.[i] || 0, hi = h?.[i] || 0, li = l?.[i] || 0, ei = e?.[i] || 0, Ti = T?.[i];
      r.cool += ci; r.heat += hi; r.light += li; r.equip += ei;
      totCool[i] += ci; r.peakCoolKW = Math.max(r.peakCoolKW, ci / 3600 / 1000);
      const m = months[monthIdx[i]]; if (m) { m.coolingLoad += ci; m.heatingLoad += hi; m.lighting += li; m.equipment += ei; }
      if (op[i] && Ti != null && isFinite(Ti)) {
        r.tOccSum += Ti; r.tOccN++; r.tMax = Math.max(r.tMax, Ti);
        if (Ti > 28) r.over28++;
        if (Ti > ac.setpoint + 1) r.overSP++;
        tW[i] += Ti * z.area;
        if (m) { m.tSum += Ti * z.area; m.tN += z.area; }
      }
    }
    r.tOcc = r.tOccN ? r.tOccSum / r.tOccN : null;
    r.coolKWh = r.cool * J2KWH; r.coolElec = r.coolKWh / ac.cop;
    r.heatElec = (r.heat * J2KWH) / s.hvac.heatCOP;
    r.totalElec = r.coolElec + r.heatElec + (r.light + r.equip) * J2KWH;
    r.eui = r.area > 0 ? r.totalElec / r.area : null;
    r.over28Pct = r.tOccN ? (100 * r.over28) / r.tOccN : null;
    return r;
  });
  if (missing.length === plan.zones.length) throw new Error('The EnergyPlus output has no hourly zone results (cooling energy / mean air temperature).');
  const area = plan.area;
  const occN = op.filter(Boolean).length;
  let peak = 0, peakAt = null, tSum = 0;
  for (let i = 0; i < N; i++) {
    const kw = totCool[i] / 3600 / 1000;
    if (kw > peak) { peak = kw; peakAt = eso.time[i]; }
    if (op[i]) tSum += tW[i] / area;
  }
  const sum = (k) => zones.reduce((a, z) => a + z[k], 0);
  const coolingLoad = sum('cool') * J2KWH, heatingLoad = sum('heat') * J2KWH;
  const cooling = coolingLoad / ac.cop, heating = heatingLoad / s.hvac.heatCOP, lighting = sum('light') * J2KWH, equipment = sum('equip') * J2KWH;
  const total = cooling + heating + lighting + equipment;
  const zoneHours = zones.reduce((a, z) => a + z.tOccN * z.area, 0);
  return {
    mode: s.mode, hours: N, occHours: occN, area,
    total, eui: area > 0 ? total / area : null,
    cooling, heating, lighting, equipment, coolingLoad, heatingLoad,
    peakCoolKW: peak, peakAt,
    tOcc: occN ? tSum / occN : null,
    tMax: Math.max(...zones.map((z) => z.tMax)),
    over28Pct: zoneHours ? (100 * zones.reduce((a, z) => a + z.over28 * z.area, 0)) / zoneHours : null,
    overSPPct: zoneHours ? (100 * zones.filter((z) => z.on).reduce((a, z) => a + z.overSP * z.area, 0)) / Math.max(1e-9, zones.filter((z) => z.on).reduce((a, z) => a + z.tOccN * z.area, 0)) : null,
    monthly: months.map((m, i) => ({ month: MONTHS[i], cooling: (m.coolingLoad * J2KWH) / ac.cop, heating: (m.heatingLoad * J2KWH) / s.hvac.heatCOP,
      lighting: m.lighting * J2KWH, equipment: m.equipment * J2KWH, coolingLoad: m.coolingLoad * J2KWH, tOcc: m.tN ? m.tSum / m.tN : null })),
    zones: zones.map(({ tOccSum, tOccN, ...z }) => ({ ...z, tMax: z.tMax > -99 ? z.tMax : null })),
    missing,
  };
}

// difference ON vs OFF
export const diff = (off, on) => (off == null || on == null ? { abs: null, pct: null } : { abs: on - off, pct: Math.abs(off) > 1e-9 ? (100 * (on - off)) / Math.abs(off) : null });
