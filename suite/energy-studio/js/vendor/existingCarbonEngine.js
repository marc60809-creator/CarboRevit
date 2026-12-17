// GENERATED - DO NOT EDIT. Verbatim copy of the existing embodied-carbon tool's calculation functions.
// source: D:\quinn的資料夾\115-1課程\建築APP開發設計(林裕傑)\for final project\ifc_viewer\app.js
// source-sha256: 28a928bf24da9c08dfd6e4f10277cc4c3f5c1b942aef6b8b870e1ca70a640b8a
// body-sha256: ea2d72eeff3abad482019e3d7c038a9efeeb97510e15aaef22d1d21627f321ce
// generated: 2026-12-16 13:46 by tools\sync-existing-carbon-engine.ps1 (run with -Check to verify)
// Functions: fmt, check/tick/yieldCheck, parseCsv, loadFactors, decodeIfcString, buildMetadata, ifcApi,
//            extractIfc, meshStats, calculate, geometryChecks, countBy, projectIssues.
// Only the preamble below is not copied: module imports (same three 0.160 / web-ifc 0.0.57, by full URL so the
// module also runs in a Web Worker), the web-ifc WASM path line, and FACTORS_CSV,
// which points to the tool's own default_factors.csv through the read-only /ext/carbon/ route.
import * as THREE from '/lib/three.module.js';
import * as WebIFC from '/lib/web-ifc-api.js';
import {
  classify, classifyMesh, REBAR_FACTOR, GLASS_MAX_MODELLED_M, ASSUMED_GLASS_M, MULLION_SOLID_FRACTION,
  FINISH_MAX_MM,
} from '/ext/carbon/ifc_viewer/carbon_mapping.js';
const WEB_IFC_WASM = '/lib/'; // local copy (app/lib); original line: const WEB_IFC_WASM = "https://cdn.jsdelivr.net/npm/web-ifc@0.0.57/";
const FACTORS_CSV = '/ext/carbon/leed_carbon/data/default_factors.csv';
const fmt = (n, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

class CancelError extends Error { constructor() { super("Cancelled"); this.name = "CancelError"; } }

function check(token) { if (token.cancelled) throw new CancelError(); }

const tick = () => new Promise((r) => setTimeout(r, 0));

async function yieldCheck(token) { await tick(); check(token); }

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift().map((h) => h.replace(/^﻿/, "").trim());
  return rows.filter((r) => r.length > 1 && r[0]).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
}

let FACTORS = null;

async function loadFactors(token) {
  if (FACTORS) return FACTORS;
  // The single-file package (double-click index.html) embeds the table, because
  // browsers do not let a local file:// page fetch other local files.
  let text = window.__LC_FACTORS_CSV;
  if (!text) {
    const res = await fetch(FACTORS_CSV, { signal: token.abort.signal });
    if (!res.ok) throw new Error("Cannot load " + FACTORS_CSV);
    text = await res.text();
  }
  const map = {};
  for (const r of parseCsv(text)) {
    map[r.id] = { ...r, gwp_per_kg: parseFloat(r.gwp_per_kg), density: parseFloat(r.density_kg_m3) };
  }
  return (FACTORS = map);
}

const CODE_TO_NAME = {};

for (const [k, v] of Object.entries(WebIFC)) if (/^IFC[A-Z0-9]+$/.test(k) && typeof v === "number") CODE_TO_NAME[v] = k;

function decodeIfcString(s) {
  if (typeof s !== "string") return s ?? "";
  return s
    .replace(/\\X2\\([0-9A-F]+)\\X0\\/gi, (_, h) => h.match(/.{4}/g).map((c) => String.fromCharCode(parseInt(c, 16))).join(""))
    .replace(/\\X\\([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

const val = (x) => (x && typeof x === "object" && "value" in x ? x.value : x);
const str = (x) => decodeIfcString(val(x));
const refs = (x) => (Array.isArray(x) ? x : x ? [x] : []).map(val);

function buildMetadata(api, mid) {
  const line = (id) => api.GetLine(mid, id);
  const ids = (code) => { const v = api.GetLineIDsWithType(mid, code); const out = []; for (let i = 0; i < v.size(); i++) out.push(v.get(i)); return out; };

  const typeOf = new Map();
  for (const r of ids(WebIFC.IFCRELDEFINESBYTYPE)) {
    const l = line(r); const t = val(l.RelatingType);
    for (const o of refs(l.RelatedObjects)) typeOf.set(o, t);
  }
  const matOf = new Map();
  for (const r of ids(WebIFC.IFCRELASSOCIATESMATERIAL)) {
    const l = line(r); const m = val(l.RelatingMaterial);
    for (const o of refs(l.RelatedObjects)) matOf.set(o, m);
  }
  const children = new Map(), parent = new Map();
  for (const r of ids(WebIFC.IFCRELAGGREGATES)) {
    const l = line(r); const p = val(l.RelatingObject); const cs = refs(l.RelatedObjects);
    children.set(p, (children.get(p) || []).concat(cs));
    for (const c of cs) parent.set(c, p);
  }
  const storeyOf = new Map();
  for (const r of ids(WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
    const l = line(r); const s = str(line(val(l.RelatingStructure)).Name);
    for (const o of refs(l.RelatedElements)) storeyOf.set(o, s);
  }
  const elementQuantities = ids(WebIFC.IFCELEMENTQUANTITY).length;

  // Volume unit -> m³ (handles SI prefixes and imperial conversion-based units, e.g. cubic feet).
  const SI_PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6 };
  function unitToSI(uId) {
    if (uId == null) return 1;
    const u = line(uId), t = CODE_TO_NAME[u.type];
    if (t === "IFCSIUNIT") {
      const p = SI_PREFIX[val(u.Prefix)] || 1;
      const ut = val(u.UnitType);
      return ut === "VOLUMEUNIT" ? p ** 3 : ut === "AREAUNIT" ? p ** 2 : p;
    }
    if (t === "IFCCONVERSIONBASEDUNIT") {
      const m = line(val(u.ConversionFactor));
      const vc = val(m.ValueComponent);
      return (typeof vc === "object" ? val(vc) : vc) * unitToSI(val(m.UnitComponent));
    }
    return 1;
  }
  let volFactor = 1;
  try {
    for (const ua of ids(WebIFC.IFCUNITASSIGNMENT)) {
      for (const u of refs(line(ua).Units)) {
        const ul = line(u);
        if (val(ul.UnitType) === "VOLUMEUNIT") volFactor = unitToSI(u);
      }
    }
  } catch { volFactor = 1; }

  // BaseQuantities volumes per element (NetVolume preferred, GrossVolume otherwise).
  const qtyOf = new Map();
  if (elementQuantities) {
    for (const r of ids(WebIFC.IFCRELDEFINESBYPROPERTIES)) {
      const l = line(r);
      const def = line(val(l.RelatingPropertyDefinition));
      if (CODE_TO_NAME[def.type] !== "IFCELEMENTQUANTITY") continue;
      const q = {};
      for (const qi of refs(def.Quantities)) {
        const ql = line(qi);
        if (CODE_TO_NAME[ql.type] !== "IFCQUANTITYVOLUME") continue;
        const n = str(ql.Name), v = val(ql.VolumeValue);
        if (/^NetVolume$/i.test(n)) q.net = v * volFactor;
        else if (/^GrossVolume$/i.test(n)) q.gross = v * volFactor;
      }
      if (q.net == null && q.gross == null) continue;
      for (const o of refs(l.RelatedObjects)) qtyOf.set(o, { ...(qtyOf.get(o) || {}), ...q });
    }
  }

  const matCache = new Map();
  function materialNames(mId) {
    if (mId == null) return [];
    if (matCache.has(mId)) return matCache.get(mId);
    const l = line(mId); const t = CODE_TO_NAME[l.type];
    let out = [];
    if (t === "IFCMATERIAL") out = [str(l.Name)];
    else if (t === "IFCMATERIALLAYERSETUSAGE") out = materialNames(val(l.ForLayerSet));
    else if (t === "IFCMATERIALLAYERSET") out = refs(l.MaterialLayers).flatMap(materialNames);
    else if (t === "IFCMATERIALLAYER") out = materialNames(val(l.Material));
    else if (t === "IFCMATERIALLIST") out = refs(l.Materials).flatMap(materialNames);
    out = [...new Set(out)];
    matCache.set(mId, out);
    return out;
  }

  function describe(id) {
    const l = line(id);
    const ifcClass = CODE_TO_NAME[l.type] || "IFC?" + l.type;
    const typeId = typeOf.get(id);
    const typeLine = typeId ? line(typeId) : null;
    const rawName = str(l.Name);
    const typeName = (str(l.ObjectType) || (typeLine && str(typeLine.Name)) || rawName).replace(/:\d+$/, "");
    let mats = materialNames(matOf.get(id));
    if (!mats.length && typeId) mats = materialNames(matOf.get(typeId));
    let storey = storeyOf.get(id);
    for (let p = parent.get(id); !storey && p; p = parent.get(p)) storey = storeyOf.get(p);
    const q = qtyOf.get(id);
    const qtyVolume = q ? (q.net > 0 ? q.net : q.gross > 0 ? q.gross : null) : null;
    return { id, guid: str(l.GlobalId), ifcClass, name: rawName, typeName, materials: mats, storey: storey || "", qtyVolume };
  }
  return { describe, children, elementQuantities, quantifiedElements: qtyOf.size };
}

let IFC_API = null;

async function ifcApi() {
  if (IFC_API) return IFC_API;
  const api = new WebIFC.IfcAPI();
  api.SetWasmPath(WEB_IFC_WASM, true);
  await api.Init();
  return (IFC_API = api);
}

async function extractIfc(buffer, token, progress) {
  progress("Starting IFC engine…");
  const api = await ifcApi();
  await yieldCheck(token);
  progress("Parsing IFC…", `${fmt(buffer.byteLength / 1e6, 1)} MB`);
  await yieldCheck(token);
  const mid = api.OpenModel(new Uint8Array(buffer), { COORDINATE_TO_ORIGIN: true });
  try {
    const meta = buildMetadata(api, mid);
    await yieldCheck(token);
    progress("Building geometry…", "This step cannot be interrupted; Cancel takes effect right after it");
    await tick();
    const geo = new Map();
    api.StreamAllMeshes(mid, (mesh) => {
      const id = mesh.expressID;
      let g = geo.get(id);
      if (!g) geo.set(id, (g = { pos: [], nrm: [], idx: [] }));
      const n = mesh.geometries.size();
      for (let i = 0; i < n; i++) {
        const pg = mesh.geometries.get(i);
        const gm = api.GetGeometry(mid, pg.geometryExpressID);
        const v = api.GetVertexArray(gm.GetVertexData(), gm.GetVertexDataSize());
        const ix = api.GetIndexArray(gm.GetIndexData(), gm.GetIndexDataSize());
        const m = new THREE.Matrix4().fromArray(pg.flatTransformation);
        const nm = new THREE.Matrix3().getNormalMatrix(m);
        const base = g.pos.length / 3;
        const p = new THREE.Vector3(), q = new THREE.Vector3();
        for (let k = 0; k < v.length; k += 6) {
          p.set(v[k], v[k + 1], v[k + 2]).applyMatrix4(m);
          q.set(v[k + 3], v[k + 4], v[k + 5]).applyMatrix3(nm).normalize();
          g.pos.push(p.x, p.y, p.z); g.nrm.push(q.x, q.y, q.z);
        }
        for (let k = 0; k < ix.length; k++) g.idx.push(ix[k] + base);
        gm.delete();
      }
    });
    await yieldCheck(token);
    // Read element data now: the model is closed when this function returns.
    progress("Reading element properties…");
    const descs = new Map();
    let n = 0;
    for (const id of geo.keys()) {
      descs.set(id, meta.describe(id));
      if (++n % 500 === 0) await yieldCheck(token);
    }
    return { format: "ifc", geo, describe: (i) => descs.get(i), classify, children: meta.children, elementQuantities: meta.elementQuantities, quantifiedElements: meta.quantifiedElements };
  } finally {
    api.CloseModel(mid);
  }
}

function meshStats(pos, idx) {
  let vol = 0, area = 0;
  const edges = new Map();
  const key = (i) => `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)}`;
  const vkeys = new Array(pos.length / 3);
  for (let i = 0; i < vkeys.length; i++) vkeys[i] = key(i);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
    const cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    area += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    for (const [p, q] of [[idx[t], idx[t + 1]], [idx[t + 1], idx[t + 2]], [idx[t + 2], idx[t]]]) {
      const k1 = vkeys[p], k2 = vkeys[q];
      if (k1 === k2) continue;
      const k = k1 < k2 ? k1 + "|" + k2 : k2 + "|" + k1;
      edges.set(k, (edges.get(k) || 0) + 1);
    }
  }
  let open = 0;
  for (const n of edges.values()) if (n % 2 === 1) open++;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) { if (pos[i + k] < min[k]) min[k] = pos[i + k]; if (pos[i + k] > max[k]) max[k] = pos[i + k]; }
  }
  return { volume: Math.abs(vol), area, openEdges: open, bbox: { min, max } };
}

async function calculate(model, factors, token, progress) {
  progress("Calculating embodied carbon…", `${fmt(model.geo.size)} elements with geometry`);
  await yieldCheck(token);
  const rows = [];
  let n = 0;
  for (const [id, g] of model.geo) {
    if (++n % 150 === 0) {
      progress("Calculating embodied carbon…", `${fmt(n)} / ${fmt(model.geo.size)} elements`);
      await yieldCheck(token);
    }
    const d = model.describe(id);
    const cls = model.classify(d);
    const st = meshStats(g.pos, g.idx);
    const row = { ...d, ...cls, volumeModel_m3: st.volume, area_m2: st.area, openEdges: st.openEdges, bbox: st.bbox, gwp: 0, gwpRebar: 0, flags: [...cls.flags] };

    // Containers whose parts carry their own geometry (e.g. IfcStair) are not counted twice.
    const kids = (model.children.get(id) || []).filter((k) => model.geo.has(k));
    if (row.status === "included" && kids.length) {
      row.status = "excluded";
      row.reason = "Container: its parts are counted individually";
      row.flags = [];
    }

    if (row.status === "included" && st.area === 0) {
      row.status = "excluded";
      row.reason = "No geometry could be generated from the model";
      row.flags = ["Missing data: element has no usable geometry, so its quantity is unknown"];
      row.noGeometry = true;
    }

    if (row.status === "included") {
      const f = factors[row.factorId];
      if (!f) throw new Error(`Factor '${row.factorId}' missing from default_factors.csv`);
      const open = st.openEdges > 0;
      // A solid (even one with small mesh gaps) has both sides in the mesh: one face = area / 2.
      // A genuinely flat sheet (e.g. a CAD 3D face used as a glass panel, < 1 mm thick) has one side.
      const thinnest = Math.min(...[0, 1, 2].map((k) => st.bbox.max[k] - st.bbox.min[k]));
      const flatSheet = row.method === "glass" && open && thinnest < 0.001;
      const face = flatSheet ? st.area : st.area / 2;
      let v = st.volume;
      if (row.method === "glass") {
        const t = face > 0 ? st.volume / face : 0;
        row.modelledThickness_m = t;
        let tUse = t;
        if (open || t < 0.001) {
          tUse = ASSUMED_GLASS_M;
          row.flags.push(`Glass modelled as an open surface (no thickness); ${ASSUMED_GLASS_M * 1000} mm of glass assumed over ${fmt(face, 1)} m²`);
        } else if (t > ASSUMED_GLASS_M) {
          tUse = ASSUMED_GLASS_M;
          row.flags.push(`Glass modelled ${fmt(t * 100, 1)} cm thick; ${ASSUMED_GLASS_M * 1000} mm of glass assumed over ${fmt(face, 1)} m²`);
          if (t > GLASS_MAX_MODELLED_M) row.thickGlass = true;
        }
        v = face * tUse;
      } else if (row.method === "mullion") {
        v = st.volume * MULLION_SOLID_FRACTION;
      } else if (row.method === "areaMass") {
        // e.g. metal deck: one face area x typical sheet weight, expressed as an equivalent volume
        v = (face * row.kgPerM2) / f.density;
      } else if (row.qtyVolume > 0) {
        // Quantity from the file (IFC BaseQuantities NetVolume/GrossVolume): preferred over the mesh.
        v = row.qtyVolume;
        row.volumeSource = "IFC BaseQuantities";
        if (!open && st.volume > 0 && Math.abs(st.volume - v) / v > 0.25) {
          row.flags.push(`Quantity set gives ${fmt(v, 3)} m³ but the geometry measures ${fmt(st.volume, 3)} m³ (quantity used)`);
          row.qtyMismatch = true;
        }
      } else if (row.modelledRebar && open) {
        // Swept bar exported as an open tube: lateral area = π·d·L, so volume = area · d / 4.
        const bar = /#(\d+)/.exec(row.typeName);
        const dims = [0, 1, 2].map((k) => st.bbox.max[k] - st.bbox.min[k]).sort((a, b) => a - b);
        const d = bar ? (parseInt(bar[1], 10) / 8) * 0.0254 : dims[0];
        v = (st.area * d) / 4;
        row.flags.push(`Bar mesh is an open tube; volume = surface ${fmt(st.area, 2)} m² × Ø${fmt(d * 1000, 1)} mm / 4`);
      } else if (open) {
        // Non-watertight mesh: the divergence-theorem volume is unreliable.
        // Fall back to face area x thickness from the type name (cm or inches), else the
        // smallest bounding-box side if that is plausible (rotated walls have large bbox sides).
        const cm = /(\d+(?:\.\d+)?)\s*cm/i.exec(row.typeName);
        const inch = /(\d+(?:\.\d+)?)\s*(?:"|”|in\b|inch)/i.exec(row.typeName);
        const dims = [0, 1, 2].map((k) => st.bbox.max[k] - st.bbox.min[k]).sort((a, b) => a - b);
        const named = cm ? parseFloat(cm[1]) / 100 : inch ? parseFloat(inch[1]) * 0.0254 : null;
        const tRef = row.ifcClass === "IFCSLAB" ? null : (named || (dims[0] <= 0.6 ? dims[0] : null));
        if (tRef) {
          const est = face * tRef;
          if (st.volume < 0.8 * est) {
            v = est;
            row.flags.push(`Mesh not closed (${st.openEdges} open edges): volume estimated as ${fmt(face, 1)} m² × ${fmt(tRef * 100, 0)} cm = ${fmt(est, 2)} m³ (mesh gave ${fmt(st.volume, 2)} m³)`);
            row.volumeFallback = true;
          }
        }
        if (!row.volumeFallback) {
          // An open mesh has no enclosed volume; the divergence formula then returns noise.
          // Reject it when the result is impossible (larger than its bounding box), and for
          // mesh-based formats (Rhino, SketchUp, CAD, OBJ…) whenever no thickness is known:
          // those are surfaces (façades, terrain, context massing), not solids.
          // IFC exports keep the measured volume (gaps there are usually tessellation slivers).
          const bboxVol = dims[0] * dims[1] * dims[2];
          const impossible = st.volume > bboxVol * 1.01;
          if (impossible || model.format !== "ifc") {
            row.surfaceOnly = true;
          } else {
            row.flags.push(`Mesh not closed (${st.openEdges} open edges); volume may be inaccurate`);
          }
        }
      }
      if (row.surfaceOnly) {
        row.status = "excluded";
        row.reason = "Open surface: no enclosed volume to calculate";
        row.flags = [`Missing data: open surface or shell (${st.openEdges} open edges, ${fmt(st.area, 1)} m²) with no thickness, so its volume is unknown. Model it as a closed solid (Rhino: Cap / Join / OffsetSrf with Solid=Yes; SketchUp: make the group solid) or give it a thickness.`];
        rows.push(row);
        continue;
      }
      row.materialVolume_m3 = v;
      row.mass_kg = v * f.density;
      row.gwpMaterial = row.mass_kg * f.gwp_per_kg;
      row.factorName = f.name; row.gwpPerKg = f.gwp_per_kg; row.factorSource = f.source;
      if (row.rebar) {
        const rb = factors[REBAR_FACTOR];
        row.rebar_kg = v * row.rebar;
        row.gwpRebar = row.rebar_kg * rb.gwp_per_kg;
      }
      row.gwp = row.gwpMaterial + row.gwpRebar;
    }
    rows.push(row);
  }

  await yieldCheck(token);
  geometryChecks(rows);

  const inc = rows.filter((r) => r.status === "included");
  const total = inc.reduce((s, r) => s + r.gwp, 0);
  const totalRebar = inc.reduce((s, r) => s + r.gwpRebar, 0);
  const byCat = {};
  for (const r of inc) {
    byCat[r.category] = (byCat[r.category] || 0) + r.gwpMaterial;
    if (r.gwpRebar) byCat.structural_steel = (byCat.structural_steel || 0) + r.gwpRebar;
  }
  const issues = [...(model.extraIssues || []), ...(model.infoOnly || !model.geo.size ? [] : projectIssues(rows, model, byCat))];
  return { cad: model.cad, format: model.format, total, totalRebar, byCat, rows, issues, counts: countBy(rows), info: model.info || null, infoOnly: !!model.infoOnly, noQuantities: !model.geo.size };
}

function geometryChecks(rows) {
  const conc = rows.filter((r) => r.status === "included" && r.category === "concrete");
  for (const r of conc) {
    const face = r.area_m2 / 2;
    const t = face > 0 ? r.volumeModel_m3 / face : 0;
    r.modelledThickness_m = t;
    const m = /(\d+(?:\.\d+)?)\s*cm/i.exec(r.typeName);
    // Slabs only: for short walls the end faces make the area-based thickness unreliable.
    if (m && r.ifcClass === "IFCSLAB") {
      const named = parseFloat(m[1]) / 100;
      if (Math.abs(t - named) / named > 0.25) {
        r.flags.push(`Type name says ${m[1]} cm but the geometry is ~${fmt(t * 100, 0)} cm thick (geometry used)`);
        r.thicknessMismatch = true;
      }
    }
    if (r.ifcClass === "IFCSLAB" && t > 0.6) {
      r.flags.push(`Unusually thick slab (~${fmt(t, 2)} m); check whether this is a solid fill or a modelling error`);
      r.outlier = true;
    }
  }
  // Slabs reaching far outside the building frame (columns + beams) are likely site hardscape.
  const frame = conc.filter((r) => r.ifcClass === "IFCCOLUMN" || r.ifcClass === "IFCBEAM");
  if (frame.length) {
    const fmin = [0, 2].map((k) => Math.min(...frame.map((r) => r.bbox.min[k])));
    const fmax = [0, 2].map((k) => Math.max(...frame.map((r) => r.bbox.max[k])));
    const fArea = (fmax[0] - fmin[0]) * (fmax[1] - fmin[1]);
    for (const r of conc.filter((x) => x.ifcClass === "IFCSLAB")) {
      const sArea = (r.bbox.max[0] - r.bbox.min[0]) * (r.bbox.max[2] - r.bbox.min[2]);
      if (sArea > 2 * fArea) {
        r.hardscape = true;
        r.flags.push(`Extends far beyond the building frame (${fmt(r.area_m2 / 2, 0)} m²): likely site hardscape (road/plaza) modelled as a floor slab. Counted as reinforced concrete with rebar; if it is asphalt or unreinforced paving, remap it`);
      }
    }
  }
  // Overlapping near-duplicates (same class, bounding boxes overlapping > 80%, similar volume).
  const bvol = (b) => Math.max(0, b.max[0] - b.min[0]) * Math.max(0, b.max[1] - b.min[1]) * Math.max(0, b.max[2] - b.min[2]);
  for (let i = 0; i < conc.length; i++) {
    for (let j = i + 1; j < conc.length; j++) {
      const a = conc[i], b = conc[j];
      if (a.ifcClass !== b.ifcClass) continue;
      const lo = [0, 1, 2].map((k) => Math.max(a.bbox.min[k], b.bbox.min[k]));
      const hi = [0, 1, 2].map((k) => Math.min(a.bbox.max[k], b.bbox.max[k]));
      if (hi.some((h, k) => h <= lo[k])) continue;
      const inter = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
      const ratio = inter / Math.min(bvol(a.bbox), bvol(b.bbox));
      const vr = Math.min(a.volumeModel_m3, b.volumeModel_m3) / Math.max(a.volumeModel_m3, b.volumeModel_m3);
      if (ratio > 0.8 && vr > 0.8 && a.volumeModel_m3 > 0.05) {
        a.flags.push(`Overlaps element #${b.id} (possible duplicate; both counted)`);
        b.flags.push(`Overlaps element #${a.id} (possible duplicate; both counted)`);
        a.duplicate = b.duplicate = true;
      }
    }
  }
}

function countBy(rows) {
  const c = { included: 0, excluded: 0, hidden: 0 };
  for (const r of rows) c[r.status]++;
  return c;
}

function projectIssues(rows, model, byCat) {
  const issues = [];
  const add = (text, n) => issues.push({ text, n });
  const inc = rows.filter((r) => r.status === "included");
  const countFlag = (re) => inc.filter((r) => r.flags.some((f) => re.test(f)));
  const isIfc = model.format === "ifc";

  const fromQty = inc.filter((r) => r.volumeSource);
  if (fromQty.length) add(`Volumes for ${fmt(fromQty.length)} elements were taken from the file's quantity sets (IFC BaseQuantities); the rest were measured from the 3D geometry.`, null);
  const qm = inc.filter((r) => r.qtyMismatch);
  if (qm.length) add("Elements whose quantity-set volume differs from the measured geometry by more than 25% (the quantity was used).", qm.length);
  if (isIfc && !model.elementQuantities) add("No quantity sets (IfcElementQuantity / BaseQuantities) in the export; all quantities were measured from the 3D geometry. Re-export with “Export base quantities” to cross-check.", null);
  if (["glb", "gltf", "obj", "stl"].includes(model.format)) add(`${model.format.toUpperCase()} test model: there are no IFC classes or properties, so elements were classified from object and material names, and model units are assumed to be metres.`, null);
  if (!isIfc) add("No quantity data in the file: all volumes were measured from the 3D geometry.", null);
  const render = countFlag(/render material/);
  if (render.length) add("Structural elements carry render/appearance materials (e.g. “Marmor”, “Paint - Grey”, “<Unnamed>”) instead of engineering materials. Reinforced concrete was assumed from the element class.", render.length);
  const nameOnly = countFlag(/assumed from the element name/);
  if (nameOnly.length) add("Elements whose names give an element type but no material; reinforced concrete was assumed.", nameOnly.length);
  const grade = countFlag(/grade not specified/);
  if (grade.length) add("Concrete strength class is not in the model; 280 kgf/cm² (~28 MPa) was assumed. Mix-specific EPDs would change the result significantly.", grade.length);
  const bars = inc.filter((r) => r.modelledRebar);
  if (grade.length) add(isIfc
    ? `Reinforcement is ${bars.length ? "only partly" : "not"} modelled; rebar was estimated at 80–200 kg/m³ by element type (columns 200, beams 160, slabs/stairs 90, walls 80).`
    : "Reinforcement is not modelled; rebar was estimated at a generic 100 kg/m³.", grade.length);
  if (bars.length) add(`${fmt(bars.length)} reinforcing bars are modelled (${fmt(bars.reduce((s, r) => s + r.mass_kg, 0))} kg, counted as rebar). The ratio estimate is still applied to all concrete, so rebar in the elements that contain these bars may be double-counted.`, bars.length);
  const deck = countFlag(/Metal deck modelled/);
  if (deck.length) add(`Metal deck is modelled as a solid layer; a typical sheet weight of 10 kg/m² was used instead of the solid volume.`, deck.length);
  const masonry = inc.filter((r) => r.reason === "Masonry wall");
  if (masonry.length) add("Masonry walls (concrete block / brick) are counted with masonry factors and no rebar; mortar and plaster are not modelled.", masonry.length);
  const skins = rows.filter((r) => /^Finish layer/.test(r.reason || ""));
  if (skins.length) add(`Wall types thinner than ${FINISH_MAX_MM} mm (paint / render skins modelled as walls) are finish layers and are not counted.`, skins.length);
  const thickGlass = inc.filter((r) => r.thickGlass);
  if (thickGlass.length) add(`Glass is modelled thicker than ${GLASS_MAX_MODELLED_M * 100} cm; glass was capped at ${ASSUMED_GLASS_M * 1000} mm (double glazing 6 + 6 mm) per m² of face area.`, thickGlass.length);
  const noGeo = rows.filter((r) => r.noGeometry);
  if (noGeo.length) add(`Elements with no usable geometry (not counted): ${noGeo.map((r) => `#${r.id} ${r.typeName}`).join("; ")}.`, noGeo.length);
  const fb = inc.filter((r) => r.volumeFallback);
  if (fb.length) add("Concrete elements with non-watertight meshes: volume was estimated as face area × wall thickness instead.", fb.length);
  const mull = countFlag(/Mullion/);
  if (mull.length) add(`Curtain wall mullions are modelled as solid aluminium sections; a hollow extrusion (${MULLION_SOLID_FRACTION * 100}% solid) was assumed.`, mull.length);
  const win = rows.filter((r) => r.ifcClass === "IFCWINDOW");
  if (win.length) add("Windows are not quantified: the frame and glass are not separated and have no material data, so this enclosure glazing is missing from the total.", win.length);
  const thk = inc.filter((r) => r.thicknessMismatch);
  if (thk.length) {
    const kg = thk.reduce((s, r) => s + r.gwp, 0);
    add(`Modelled slab thickness disagrees with the type name (e.g. “15cm” slabs that are ~29 cm thick in the geometry). The geometry was used; these elements account for ${fmt(kg / 1000, 0)} t CO₂e, so confirm the real thickness.`, thk.length);
  }
  const dup = inc.filter((r) => r.duplicate);
  if (dup.length) add(`Possible duplicate or overlapping elements (same class, overlapping bounding boxes, similar volume): ${dup.map((r) => "#" + r.id).join(", ")}. All are counted, so the total may be overstated.`, dup.length);
  const outl = inc.filter((r) => r.outlier);
  if (outl.length) add(`Unusual geometry: ${outl.map((r) => `#${r.id} ${r.typeName}`).join("; ")}.`, outl.length);
  const open = countFlag(/volume may be inaccurate/);
  if (open.length) add("Other elements with open (non-watertight) geometry; their volumes may be inaccurate.", open.length);
  const surf = rows.filter((r) => r.surfaceOnly);
  if (surf.length) add(`Open surfaces or shells with no thickness (e.g. single façade surfaces, terrain, context massing) have no enclosed volume, so they are excluded (${surf.map((r) => r.name).slice(0, 6).join(", ")}${surf.length > 6 ? "…" : ""}). To include them, model them as closed solids or give them a thickness.`, surf.length);
  const unc = rows.filter((r) => /Unclassified/.test(r.reason || ""));
  if (unc.length) add("Elements that could not be classified (shown grey).", unc.length);
  const hs = inc.filter((r) => r.hardscape);
  if (hs.length) add(`Site hardscape appears to be modelled as floor slabs (${hs.map((r) => `#${r.id} ${r.typeName}`).join("; ")}, ${fmt(hs.reduce((s, r) => s + r.gwp, 0) / 1000, 0)} t CO₂e). It is counted as reinforced concrete with rebar; the paving type (asphalt, concrete, permeable) is not in the model.`, hs.length);
  const missingCats = ["asphalt", "masonry", "insulation", "cladding"].filter((c) => !byCat[c]);
  if (missingCats.length) add(`No elements found for these MRp2 categories: ${missingCats.join(", ")}. Confirm these are truly absent.`, null);
  const part = rows.filter((r) => /partition/i.test(r.reason || ""));
  if (part.length) add("Interior light partitions are excluded as outside the MRp2 scope (not structure or enclosure).", part.length);
  return issues;
}


export { loadFactors, extractIfc, calculate, meshStats, buildMetadata, parseCsv, FACTORS_CSV };
