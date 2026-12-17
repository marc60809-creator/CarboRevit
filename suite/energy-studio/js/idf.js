// EnergyPlus IDF writer for the zone model.
import { edgeFrame, zoneWindows, computeBoundaries, polyArea, partitionSummary, PARTITION_CLASSES, wallPieces } from './energy.js';
import { layeredIdf, surfaceCons, consName, glzConsName, PART_CAT } from './materials.js';
import { contextShadingSurfaces } from './sitetools.js';

export const DEFAULT_SETTINGS = {
  buildingName: 'CERB',
  epVersion: '26.2',
  northAxis: 0,
  terrain: 'City',
  mode: 'annual',          // 'annual' | 'designday'
  weather: '',
  runBegin: [1, 1], runEnd: [12, 31],
  timestep: 4,
  location: { name: 'Taipei', lat: 25.03, lon: 121.52, tz: 8, elev: 9 },
  designDays: { heatDB: 8.4, coolDB: 34.6, coolWB: 27.3, range: 6.8 },
  constructions: { wallU: 2.0, roofU: 0.8, groundU: 1.5, winU: 3.5, shgc: 0.45, vt: 0.6 },
  loads: { m2PerPerson: 10, lpd: 10, epd: 12, ach: 0.5 },
  hvac: { heatSP: 20, coolSP: 26, heatSB: 15, coolSB: 30, coolCOP: 3.0, heatCOP: 3.0 },
  schedule: { start: 8, end: 18, saturday: false },
  glazingMode: 'ifc',      // 'ifc' | 'wwr'
  wwr: { N: 30, E: 30, S: 30, W: 30 },
  shading: true,
  partitions: true,        // interior partition walls -> InternalMass
  columns: true,           // concrete columns: InternalMass (interior), RC facade strips (perimeter), shading (outdoor)
  contextShading: true,    // neighbouring buildings drawn with Line/Rectangle -> Shading:Building:Detailed
  contextReflect: false,   // FullExteriorWithReflections (reflected solar from neighbours/ground)
  envelopeMode: 'layers',  // 'layers' (Materials panel) | 'simple' (U-values below)
  groundTemps: [20.0, 20.0, 20.5, 21.5, 23.0, 24.5, 25.0, 25.0, 24.5, 23.5, 22.0, 20.5],
};

const f = (x) => (typeof x === 'number' ? (Number.isInteger(x) ? String(x) : x.toFixed(4)) : x ?? '');

export function obj(type, fields, comments = []) {
  const lines = [`${type},`];
  fields.forEach((v, i) => {
    const last = i === fields.length - 1;
    const c = comments[i] ? `  !- ${comments[i]}` : '';
    lines.push(`    ${f(v)}${last ? ';' : ','}${c}`);
  });
  return lines.join('\n') + '\n';
}

// Build a day profile "Until: hh:mm, v" list from occupied hours
function dayProfile(start, end, occ, unocc, lunch = null) {
  const out = [];
  const pts = [];
  if (start > 0) pts.push([start, unocc]);
  if (lunch !== null && start < 12 && end > 13) { pts.push([12, occ]); pts.push([13, lunch]); pts.push([end, occ]); }
  else pts.push([end, occ]);
  if (end < 24) pts.push([24, unocc]);
  for (const [h, v] of pts) out.push(`Until: ${String(h).padStart(2, '0')}:00`, v);
  return out;
}

export function schedules(s) {
  const { start, end, saturday } = s.schedule;
  const wk = saturday ? 'Weekdays Saturday' : 'Weekdays';
  const sch = (name, limits, occ, unocc, lunch, summerDD, winterDD) => obj('Schedule:Compact', [
    name, limits, 'Through: 12/31',
    `For: ${wk}`, ...dayProfile(start, end, occ, unocc, lunch),
    'For: SummerDesignDay', ...(summerDD ?? dayProfile(start, end, occ, unocc, lunch)),
    'For: WinterDesignDay', ...(winterDD ?? ['Until: 24:00', unocc]),
    'For: AllOtherDays', 'Until: 24:00', unocc,
  ]);
  const h = s.hvac;
  return [
    obj('ScheduleTypeLimits', ['Fraction', 0, 1, 'Continuous']),
    obj('ScheduleTypeLimits', ['Temperature', -60, 200, 'Continuous']),
    obj('ScheduleTypeLimits', ['Control Type', 0, 4, 'Discrete']),
    obj('ScheduleTypeLimits', ['Any Number']),
    obj('Schedule:Compact', ['Sch_On', 'Fraction', 'Through: 12/31', 'For: AllDays', 'Until: 24:00', 1]),
    obj('Schedule:Compact', ['Sch_Activity', 'Any Number', 'Through: 12/31', 'For: AllDays', 'Until: 24:00', 120]),
    obj('Schedule:Compact', ['Sch_ControlType', 'Control Type', 'Through: 12/31', 'For: AllDays', 'Until: 24:00', 4]),
    sch('Sch_Occ', 'Fraction', 1.0, 0.05, 0.5, null, ['Until: 24:00', 0]),
    sch('Sch_Light', 'Fraction', 0.9, 0.1, 0.8),
    sch('Sch_Equip', 'Fraction', 0.9, 0.3, 0.8),
    sch('Sch_HeatSP', 'Temperature', h.heatSP, h.heatSB, null, ['Until: 24:00', h.heatSB], ['Until: 24:00', h.heatSP]),
    sch('Sch_CoolSP', 'Temperature', h.coolSP, h.coolSB, null, ['Until: 24:00', h.coolSP], ['Until: 24:00', h.coolSB]),
  ].join('\n');
}

// One half-thickness construction per partition class actually present (area-weighted mean thickness).
export function partitionConstructions(zones) {
  const tot = {};
  for (const z of zones) for (const [cls, b] of Object.entries(partitionSummary(z))) {
    const t = (tot[cls] ||= { area: 0, tA: 0 }); t.area += b.area; t.tA += b.tA;
  }
  const out = [];
  for (const [cls, t] of Object.entries(tot)) {
    const T = t.tA / t.area, half = Math.max(0.02, T / 2), c = PARTITION_CLASSES[cls];
    out.push(`! Partition class "${cls}" (${c.label}): mean thickness ${(T * 1000).toFixed(0)} mm -> half-thickness layer for InternalMass\n`);
    if (cls === 'light') {
      // stud wall: 2 x 12.5 mm gypsum per side + half of the stud cavity as an air resistance
      out.push(obj('Material', ['Part_Gypsum25', 'Smooth', 0.025, c.k, c.rho, c.cp, 0.9, 0.5, 0.5]));
      out.push(obj('Material:NoMass', ['Part_CavityHalf', 'Rough', 0.09, 0.9, 0.7, 0.7]));
      out.push(obj('Construction', ['Partition_light', 'Part_CavityHalf', 'Part_Gypsum25']));
    } else {
      const m = `Part_${cls}_${Math.round(half * 1000)}mm`;
      out.push(obj('Material', [m, 'MediumRough', +half.toFixed(4), c.k, c.rho, c.cp, 0.9, 0.6, 0.6]));
      out.push(obj('Construction', [`Partition_${cls}`, m]));
    }
  }
  return out.join('\n');
}

export function constructions(s) {
  const c = s.constructions;
  const rConc = 0.15 / 1.95;
  const rIns = (U, films) => Math.max(0.001, 1 / U - films - rConc);
  return [
    obj('Material', ['Concrete150', 'MediumRough', 0.15, 1.95, 2240, 900, 0.9, 0.7, 0.7],
      ['Name', 'Roughness', 'Thickness {m}', 'Conductivity {W/m-K}', 'Density {kg/m3}', 'Specific Heat {J/kg-K}', 'Thermal Absorptance', 'Solar Absorptance', 'Visible Absorptance']),
    obj('Material:NoMass', ['Ins_Wall', 'MediumRough', rIns(c.wallU, 0.17), 0.9, 0.6, 0.6]),
    obj('Material:NoMass', ['Ins_Roof', 'MediumRough', rIns(c.roofU, 0.14), 0.9, 0.7, 0.7]),
    obj('Material:NoMass', ['Ins_Ground', 'MediumRough', rIns(c.groundU, 0.21), 0.9, 0.7, 0.7]),
    obj('WindowMaterial:SimpleGlazingSystem', ['Glazing', c.winU, c.shgc, c.vt], ['Name', 'U-Factor {W/m2-K}', 'SHGC', 'Visible Transmittance']),
    obj('Construction', ['ExtWall', 'Ins_Wall', 'Concrete150']),
    obj('Construction', ['Roof', 'Ins_Roof', 'Concrete150']),
    obj('Construction', ['ExtFloor', 'Ins_Roof', 'Concrete150']),
    obj('Construction', ['GroundFloor', 'Ins_Ground', 'Concrete150']),
    obj('Construction', ['IntFloor', 'Concrete150']),
    obj('Construction', ['Window', 'Glazing']),
  ].join('\n');
}

const V = (x, y, z) => [x, y, z];
export function surface(name, type, cons, zone, bc, bcObj, sun, wind, verts) {
  const fields = [name, type, cons, zone, '', bc, bcObj, sun, wind, 'autocalculate', verts.length];
  for (const p of verts) fields.push(...p);
  return obj('BuildingSurface:Detailed', fields);
}

// Simulation control, site, run period / design days and schedules (shared by storey- and room-level models)
export function idfPreamble(s, out) {
  out.push(`! Generated by BIM Energy Studio from IFC model\n! ${new Date().toISOString()}\n`);
  out.push(obj('Version', [s.epVersion]));
  out.push(obj('SimulationControl', ['No', 'No', 'No', s.mode === 'designday' ? 'Yes' : 'No', s.mode === 'annual' ? 'Yes' : 'No', 'No', 1]));
  out.push(obj('Building', [s.buildingName, s.northAxis, s.terrain, 0.04, 0.4, s.contextReflect ? 'FullExteriorWithReflections' : 'FullExterior', 25, 6],
    ['Name', 'North Axis {deg}', 'Terrain', 'Loads Convergence', 'Temp Convergence', 'Solar Distribution', 'Max Warmup Days', 'Min Warmup Days']));
  out.push(obj('Timestep', [s.timestep]));
  out.push(obj('ShadowCalculation', ['PolygonClipping', 'Periodic', 20, 15000]));
  out.push(obj('SurfaceConvectionAlgorithm:Inside', ['TARP']));
  out.push(obj('SurfaceConvectionAlgorithm:Outside', ['DOE-2']));
  out.push(obj('HeatBalanceAlgorithm', ['ConductionTransferFunction']));
  out.push(obj('GlobalGeometryRules', ['UpperLeftCorner', 'Counterclockwise', 'World', 'World']));
  const L = s.location;
  out.push(obj('Site:Location', [L.name, L.lat, L.lon, L.tz, L.elev]));
  out.push(obj('Site:GroundTemperature:BuildingSurface', s.groundTemps));
  if (s.mode === 'annual') {
    out.push(obj('RunPeriod', ['Annual', s.runBegin[0], s.runBegin[1], '', s.runEnd[0], s.runEnd[1], '', '', 'Yes', 'Yes', 'No', 'Yes', 'Yes']));
  } else {
    const d = s.designDays;
    out.push(obj('SizingPeriod:DesignDay', [`${L.name} Cooling DB`, 7, 21, 'SummerDesignDay', d.coolDB, d.range, 'DefaultMultipliers', '',
      'Wetbulb', d.coolWB, '', '', '', '', 101200, 3.0, 90, 'No', 'No', 'No', 'ASHRAEClearSky', '', '', '', '', 1.0]));
    out.push(obj('SizingPeriod:DesignDay', [`${L.name} Heating DB`, 1, 21, 'WinterDesignDay', d.heatDB, 0, 'DefaultMultipliers', '',
      'Wetbulb', d.heatDB, '', '', '', '', 101200, 2.0, 0, 'No', 'No', 'No', 'ASHRAEClearSky', '', '', '', '', 0.0]));
  }
  out.push(schedules(s));
}

// Reinforced-concrete column constructions, created on demand.
//   strip(zone, k, depth): facade piece where a column sits in the wall — the wall's finishes (layers outside and
//     inside its first RC layer) around RC of the column depth; plain RC when the wall has no RC layer.
//   mass(half): RC of half the column's smaller side, for InternalMass (heat enters from all faces).
export function columnConstructions(lib, s, lay) {
  const rc = lay && lib.materials.rc ? lib.materials.rc : { k: 1.95, rho: 2240, cp: 900, sa: 0.7 };
  const mats = new Map(), cons = new Map();
  const ascii = (x) => String(x).replace(/[^A-Za-z0-9_]/g, '_');
  const rcMat = (t) => { const n = `COLM_RC_${Math.round(t * 1000)}mm`; mats.set(n, obj('Material', [n, 'MediumRough', +t.toFixed(4), rc.k, rc.rho, rc.cp, 0.9, rc.sa ?? 0.7, rc.sa ?? 0.7])); return n; };
  const finMat = (l) => {
    const m = lib.materials[l.m]; if (!m) return null;
    const n = `COLF_${ascii(l.m)}_${Math.round(l.t * 10000)}`;
    mats.set(n, m.noMass ? obj('Material:NoMass', [n, 'MediumRough', +m.R.toFixed(4), 0.9, m.sa ?? 0.6, m.sa ?? 0.6])
      : obj('Material', [n, 'MediumRough', +l.t.toFixed(4), m.k, m.rho, m.cp, 0.9, m.sa ?? 0.6, m.sa ?? 0.6]));
    return n;
  };
  return {
    strip(zone, k, depth) {
      const d = Math.round(depth * 100) / 100, wallId = lay ? surfaceCons(lib, zone, 'wall', k) : 'simple';
      const name = `Col_${ascii(wallId)}_${Math.round(d * 1000)}mm`;
      if (!cons.has(name)) {
        const layers = lay ? lib.constructions[wallId]?.layers || [] : [];
        const i = layers.findIndex((l) => l.m === 'rc');
        const names = i < 0 ? [rcMat(d)] : [...layers.slice(0, i).map(finMat), rcMat(d), ...layers.slice(i + 1).map(finMat)].filter(Boolean);
        cons.set(name, `! RC column in the facade, ${Math.round(d * 1000)} mm deep (wall ${wallId})\n` + obj('Construction', [name, ...names]));
      }
      return name;
    },
    mass(half) {
      const name = `ColMass_RC_${Math.round(half * 1000)}mm`;
      if (!cons.has(name)) cons.set(name, obj('Construction', [name, rcMat(half)]));
      return name;
    },
    idf: () => (cons.size ? '\n! ===== Concrete columns =====\n' + [...mats.values(), ...cons.values()].join('\n') : ''),
  };
}

export function buildIdf(model, s, lib = null) {
  const zones = model.zones.filter((z) => z.include);
  computeBoundaries(model.zones, s);
  const out = [];
  idfPreamble(s, out);
  const L = s.location;
  const lay = s.envelopeMode !== 'simple' && lib;
  if (lay) out.push(layeredIdf(lib, model, s, obj));
  else { out.push(constructions(s)); if (s.partitions) out.push(partitionConstructions(zones)); }
  const CN = {
    wall: (z, k) => (lay ? consName(surfaceCons(lib, z, 'wall', k)) : 'ExtWall'),
    win: (z, k) => (lay ? glzConsName(surfaceCons(lib, z, 'window', k)) : 'Window'),
    roof: (z) => (lay ? consName(surfaceCons(lib, z, 'roof')) : 'Roof'),
    ground: (z) => (lay ? consName(surfaceCons(lib, z, 'groundFloor')) : 'GroundFloor'),
    exposed: (z) => (lay ? consName(surfaceCons(lib, z, 'exposedFloor')) : 'ExtFloor'),
    intFloor: () => (lay ? consName(lib.assign.intFloor) : 'IntFloor'),       // floor of the upper zone: layers bottom -> top
    intCeil: () => (lay ? consName(lib.assign.intFloor) + '_R' : 'IntFloor'), // ceiling of the lower zone: reversed
    part: (cls) => (lay ? consName(lib.assign[PART_CAT[cls]]) + '_H' : `Partition_${cls}`),
  };
  const envSurfaces = [];
  const COL = columnConstructions(lib, s, lay);
  const outdoorCols = new Map();

  out.push(obj('ThermostatSetpoint:DualSetpoint', ['DualSP', 'Sch_HeatSP', 'Sch_CoolSP']));

  for (const z of zones) {
    const N = z.name;
    out.push(`\n! ===== Zone ${N} (level ${z.level}) =====\n`);
    // prismatic zone: volume = floor area x height (given explicitly: facade walls split at columns have T-junctions
    // that EnergyPlus' edge-matching enclosure test reports as 'not fully enclosed')
    out.push(obj('Zone', [N, 0, 0, 0, 0, 1, 1, 'autocalculate', +(Math.abs(polyArea(z.poly)) * (z.z1 - z.z0)).toFixed(3), 'autocalculate', '', '', 'Yes']));
    // facade: one wall per edge. Concrete columns sitting in the facade are opaque RC subsurfaces of that wall
    // (FenestrationSurface type Door with the RC construction: full conduction + thermal mass, and the wall's
    // net area excludes them) - a thermal bridge without splitting the wall into T-junctioned pieces.
    for (const { k, frame: fr, pieces, wallCol } of wallPieces(z, s)) {
      const P = (t, zz) => [fr.p0[0] + fr.u[0] * t, fr.p0[1] + fr.u[1] * t, zz];
      const wname = `${N}_Wall_${k + 1}`;
      envSurfaces.push(wname);
      out.push(surface(wname, 'Wall', wallCol ? COL.strip(z, k, wallCol) : CN.wall(z, k), N, 'Outdoors', '', 'SunExposed', 'WindExposed', [P(0, z.z1), P(0, z.z0), P(fr.L, z.z0), P(fr.L, z.z1)]));
      let j = 0;
      for (const pc of pieces) {
        if (pc.kind === 'col') {
          envSurfaces.push(pc.name);
          out.push(obj('FenestrationSurface:Detailed', [pc.name, 'Door', COL.strip(z, k, pc.depth), wname, '', 'autocalculate', '', 1, 4,
            ...P(Math.max(pc.t0, 0.002), z.z1 - 0.002), ...P(Math.max(pc.t0, 0.002), z.z0 + 0.002), ...P(Math.min(pc.t1, fr.L - 0.002), z.z0 + 0.002), ...P(Math.min(pc.t1, fr.L - 0.002), z.z1 - 0.002)])); // 2 mm inside the wall edges
        }
        for (const w of pc.wins) {
          out.push(obj('FenestrationSurface:Detailed', [`${N}_Win_${k + 1}_${++j}`, 'Window', CN.win(z, k), wname, '', 'autocalculate', '', 1, 4,
            ...P(w.t0, w.z1), ...P(w.t0, w.z0), ...P(w.t1, w.z0), ...P(w.t1, w.z1)]));
        }
      }
    }
    // interior concrete columns -> internal mass (all faces exposed; penetration depth = half the smaller side)
    if (s.columns !== false) {
      const byT = new Map();
      for (const c of z.columns || []) if (c.kind === 'interior') { const t = Math.round(c.half * 100); byT.set(t, (byT.get(t) || { a: 0, n: 0 })); byT.get(t).a += c.area; byT.get(t).n++; }
      for (const [t, b] of byT) out.push(obj('InternalMass', [`${N}_Columns_${t * 10}mm`, COL.mass(t / 100), N, '', +b.a.toFixed(2)],
        ['Name', 'Construction Name', 'Zone Name', 'Space Name', `Surface Area {m2} (${b.n} RC columns, all faces)`]));
      for (const c of z.columns || []) if (c.kind === 'outside') outdoorCols.set(c.id, c);
    }
    // floor (vertices clockwise seen from above => outward normal down)
    const fl = z.poly.slice().reverse().map(([x, y]) => V(x, y, z.z0));
    // partial models (one storey cut out of a taller building): s.adiabaticGround / s.adiabaticRoof
    const bf = s.adiabaticGround && (z.bc.floor === 'Ground' || z.bc.floor === 'OutdoorsFloor') ? 'Adiabatic' : z.bc.floor;
    if (bf === 'Ground' || bf === 'OutdoorsFloor') envSurfaces.push(`${N}_Floor`);
    if (typeof bf === 'object') out.push(surface(`${N}_Floor`, 'Floor', CN.intFloor(), N, 'Surface', bf.surface, 'NoSun', 'NoWind', fl));
    else if (bf === 'Ground') out.push(surface(`${N}_Floor`, 'Floor', CN.ground(z), N, 'Ground', '', 'NoSun', 'NoWind', fl));
    else if (bf === 'OutdoorsFloor') out.push(surface(`${N}_Floor`, 'Floor', CN.exposed(z), N, 'Outdoors', '', 'NoSun', 'WindExposed', fl));
    else out.push(surface(`${N}_Floor`, 'Floor', CN.intFloor(), N, 'Adiabatic', '', 'NoSun', 'NoWind', fl));
    // ceiling / roof (counter-clockwise seen from above)
    const cl = z.poly.map(([x, y]) => V(x, y, z.z1));
    const bcl = s.adiabaticRoof && z.bc.ceiling === 'Outdoors' ? 'Adiabatic' : z.bc.ceiling;
    if (bcl === 'Outdoors') envSurfaces.push(`${N}_Ceiling`);
    if (typeof bcl === 'object') out.push(surface(`${N}_Ceiling`, 'Ceiling', CN.intCeil(), N, 'Surface', bcl.surface, 'NoSun', 'NoWind', cl));
    else if (bcl === 'Outdoors') out.push(surface(`${N}_Ceiling`, 'Roof', CN.roof(z), N, 'Outdoors', '', 'SunExposed', 'WindExposed', cl));
    else out.push(surface(`${N}_Ceiling`, 'Ceiling', CN.intCeil(), N, 'Adiabatic', '', 'NoSun', 'NoWind', cl));

    // interior partitions -> internal mass (both faces in the zone: 2 x face area, half-thickness construction)
    if (s.partitions && z.partitions?.length) {
      for (const [cls, b] of Object.entries(partitionSummary(z))) {
        out.push(obj('InternalMass', [`${N}_Partitions_${cls}`, CN.part(cls), N, '', +(2 * b.area).toFixed(2)],
          ['Name', 'Construction Name', 'Zone Name', 'Space Name', `Surface Area {m2} (2 sides x ${b.area.toFixed(1)} m2, ${b.n} walls)`]));
      }
    }

    // internal loads
    out.push(obj('People', [`${N} People`, N, 'Sch_Occ', 'Area/Person', '', '', s.loads.m2PerPerson, 0.3, 'autocalculate', 'Sch_Activity']));
    out.push(obj('Lights', [`${N} Lights`, N, 'Sch_Light', 'Watts/Area', '', s.loads.lpd, '', 0, 0.42, 0.18, 1, 'General']));
    out.push(obj('ElectricEquipment', [`${N} Equip`, N, 'Sch_Equip', 'Watts/Area', '', s.loads.epd, '', 0, 0.5, 0, 'General']));
    out.push(obj('ZoneInfiltration:DesignFlowRate', [`${N} Infil`, N, 'Sch_On', 'AirChanges/Hour', '', '', '', s.loads.ach, 1, 0, 0, 0]));
    // ideal loads HVAC
    out.push(obj('ZoneControl:Thermostat', [`${N} Thermostat`, N, 'Sch_ControlType', 'ThermostatSetpoint:DualSetpoint', 'DualSP']));
    out.push(obj('ZoneHVAC:IdealLoadsAirSystem', [`${N} Ideal Loads`, '', `${N} Supply Inlet`, '', '', 50, 13, 0.0156, 0.0077]));
    out.push(obj('ZoneHVAC:EquipmentList', [`${N} Equipment`, 'SequentialLoad', 'ZoneHVAC:IdealLoadsAirSystem', `${N} Ideal Loads`, 1, 1, '', '']));
    out.push(obj('ZoneHVAC:EquipmentConnections', [N, `${N} Equipment`, `${N} Supply Inlet`, '', `${N} Air Node`, `${N} Return Node`]));
  }

  if (s.shading && model.shading?.length) {
    out.push('\n! ===== Shading devices (IFC sun_shading elements) =====\n');
    for (const sh of model.shading) {
      out.push(obj('Shading:Building:Detailed', [sh.name, '', sh.verts.length, ...sh.verts.flat()]));
    }
  }
  // concrete column constructions used above, and outdoor columns (arcades, open balconies) as obstructions
  out.push(COL.idf());
  if (s.shading && outdoorCols.size) {
    out.push('\n! ===== Outdoor concrete columns (shading) =====\n');
    for (const c of outdoorCols.values()) {
      const pts = [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1]];
      pts.forEach((p, i) => { const q = pts[(i + 1) % 4]; out.push(obj('Shading:Building:Detailed', [`ColShade_${c.id}_${i + 1}`, '', 4, p[0], p[1], c.z1, p[0], p[1], c.z0, q[0], q[1], c.z0, q[0], q[1], c.z1])); });
    }
  }
  const ctxOn = s.contextShading !== false ? (model.context || []).filter((c) => c.enabled !== false && c.height > 0 && c.poly?.length >= 3) : [];
  if (ctxOn.length) {
    out.push('\n! ===== Neighbouring buildings (site context, drawn in the app) =====\n');
    ctxOn.forEach((c, i) => {
      for (const sh of contextShadingSurfaces(c, i)) out.push(obj('Shading:Building:Detailed', [sh.name, '', sh.verts.length, ...sh.verts.flat()]));
    });
  }

  // outputs
  out.push('\n! ===== Outputs =====\n');
  const vars = [
    ['*', 'Zone Ideal Loads Supply Air Total Heating Energy'],
    ['*', 'Zone Ideal Loads Supply Air Total Cooling Energy'],
    ['*', 'Zone Lights Electricity Energy'],
    ['*', 'Zone Electric Equipment Electricity Energy'],
    ['*', 'Zone Mean Air Temperature'],
    ['Environment', 'Site Outdoor Air Drybulb Temperature'],
  ];
  for (const [k, v] of vars) out.push(obj('Output:Variable', [k, v, 'Hourly']));
  // heat-gain breakdown: one value per run period (average rate per envelope surface, energy per zone)
  for (const sn of envSurfaces) {
    out.push(obj('Output:Variable', [sn, 'Surface Inside Face Conduction Heat Gain Rate', 'RunPeriod']));
    out.push(obj('Output:Variable', [sn, 'Surface Inside Face Conduction Heat Loss Rate', 'RunPeriod']));
    out.push(obj('Output:Variable', [sn, 'Surface Outside Face Incident Solar Radiation Rate per Area', 'RunPeriod']));
  }
  for (const v of ['Enclosure Windows Total Transmitted Solar Radiation Energy', 'Zone Windows Total Heat Gain Energy', 'Zone Windows Total Heat Loss Energy', 'Infiltration Total Heat Gain Energy',
    'Infiltration Total Heat Loss Energy', 'Zone People Total Heating Energy']) out.push(obj('Output:Variable', ['*', v, 'RunPeriod']));
  out.push(obj('Output:VariableDictionary', ['IDF']));
  out.push(obj('OutputControl:Table:Style', ['HTML']));
  out.push(obj('Output:Table:SummaryReports', ['AllSummary']));
  out.push(obj('Output:Diagnostics', ['DisplayAdvancedReportVariables']));
  return out.join('\n');
}

export function modelSummary(model) {
  const zones = model.zones.filter((z) => z.include);
  const area = zones.reduce((a, z) => a + Math.abs(polyArea(z.poly)), 0);
  return { zones: zones.length, area };
}
