// IFC loading with web-ifc: geometry, spatial structure and properties.
import * as WebIFC from 'web-ifc';
import * as THREE from 'three';

export const WEB_IFC_VERSION = '0.0.57';

// IFC classes we name explicitly (others fall back to "IfcProduct").
const CLASS_NAMES = [
  'IfcWall', 'IfcWallStandardCase', 'IfcCurtainWall', 'IfcPlate', 'IfcMember', 'IfcWindow', 'IfcDoor',
  'IfcSlab', 'IfcRoof', 'IfcBeam', 'IfcColumn', 'IfcStair', 'IfcStairFlight', 'IfcRailing', 'IfcRamp',
  'IfcRampFlight', 'IfcCovering', 'IfcFooting', 'IfcPile', 'IfcBuildingElementProxy', 'IfcFurnishingElement',
  'IfcFlowTerminal', 'IfcFlowSegment', 'IfcFlowFitting', 'IfcSpace', 'IfcOpeningElement', 'IfcSite',
  'IfcBuildingStorey', 'IfcBuilding', 'IfcDistributionElement', 'IfcTransportElement'
];
const CODE_TO_CLASS = new Map();
for (const n of CLASS_NAMES) {
  const code = WebIFC[n.toUpperCase()];
  if (code !== undefined) CODE_TO_CLASS.set(code, n);
}

// Decode IFC STEP string escapes (\X2\...\X0\, \X\hh, \S\c)
export function decodeIfcString(s) {
  if (typeof s !== 'string') return s;
  return s
    .replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex) => {
      let out = '';
      for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.substr(i, 4), 16));
      return out;
    })
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 128));
}
const val = (v) => (v && typeof v === 'object' && 'value' in v ? decodeIfcString(v.value) : decodeIfcString(v));

// Classify how an element participates in the energy model.
export function energyRole(el) {
  const n = (el.name || '').toLowerCase();
  switch (el.type) {
    case 'IfcWindow':
      if (n.includes('shading') || n.includes('louver') || n.includes('遮陽')) return 'shading';
      return 'glazing';
    case 'IfcPlate':
      if (n.includes('玻璃') || n.includes('glass') || n.includes('glaz')) return 'glazing';
      return 'enclosure';
    case 'IfcWall': case 'IfcWallStandardCase': case 'IfcCurtainWall': case 'IfcMember':
    case 'IfcDoor': case 'IfcColumn':
      return 'enclosure';
    default: return 'other';
  }
}

export async function loadIfc(buffer, onProgress = () => {}) {
  const api = new WebIFC.IfcAPI();
  // wasm is served locally (app/lib) — no CDN at runtime. The standalone file:// build embeds it and sets
  // globalThis.__BES_WASM_URL to a blob: URL (import.meta.url is a blob there, so relative paths cannot work).
  const wasmUrl = globalThis.__BES_WASM_URL || new URL('../lib/web-ifc.wasm', import.meta.url).href;
  await api.Init((path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path));
  if (!api.wasmModule) throw new Error(`web-ifc ${WEB_IFC_VERSION} could not start (wasm not loaded from ${wasmUrl})`);
  onProgress('Parsing IFC…');
  const modelID = api.OpenModel(new Uint8Array(buffer), { COORDINATE_TO_ORIGIN: false });

  // ---------- spatial structure ----------
  const storeys = [];
  const storeyIds = api.GetLineIDsWithType(modelID, WebIFC.IFCBUILDINGSTOREY);
  for (let i = 0; i < storeyIds.size(); i++) {
    const s = api.GetLine(modelID, storeyIds.get(i));
    storeys.push({ id: s.expressID, name: val(s.Name) || val(s.LongName) || `Storey ${i + 1}`, elevationRaw: Number(val(s.Elevation) ?? 0) });
  }
  const storeyOf = new Map();
  const rels = api.GetLineIDsWithType(modelID, WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE);
  for (let i = 0; i < rels.size(); i++) {
    const r = api.GetLine(modelID, rels.get(i));
    const sid = r.RelatingStructure?.value;
    for (const e of r.RelatedElements || []) storeyOf.set(e.value, sid);
  }
  // propagate through aggregation (curtain wall -> plates/members, stairs -> flights)
  const aggs = api.GetLineIDsWithType(modelID, WebIFC.IFCRELAGGREGATES);
  const parentOf = new Map();
  for (let i = 0; i < aggs.size(); i++) {
    const r = api.GetLine(modelID, aggs.get(i));
    for (const e of r.RelatedObjects || []) parentOf.set(e.value, r.RelatingObject?.value);
  }
  const findStorey = (id) => {
    let cur = id, guard = 0;
    while (cur !== undefined && guard++ < 10) {
      if (storeyOf.has(cur)) return storeyOf.get(cur);
      cur = parentOf.get(cur);
    }
    return undefined;
  };

  // length unit scale (geometry from web-ifc is already in metres; storey elevations are raw)
  let unitScale = 1;
  const units = api.GetLineIDsWithType(modelID, WebIFC.IFCSIUNIT);
  for (let i = 0; i < units.size(); i++) {
    const u = api.GetLine(modelID, units.get(i));
    if (val(u.UnitType) === 'LENGTHUNIT') {
      const pre = val(u.Prefix);
      unitScale = pre === 'MILLI' ? 0.001 : pre === 'CENTI' ? 0.01 : pre === 'DECI' ? 0.1 : 1;
    }
  }

  // property set relations (element -> pset ids)
  const psetsOf = new Map();
  const pr = api.GetLineIDsWithType(modelID, WebIFC.IFCRELDEFINESBYPROPERTIES);
  for (let i = 0; i < pr.size(); i++) {
    const r = api.GetLine(modelID, pr.get(i));
    const pd = r.RelatingPropertyDefinition?.value;
    for (const e of r.RelatedObjects || []) {
      if (!psetsOf.has(e.value)) psetsOf.set(e.value, []);
      psetsOf.get(e.value).push(pd);
    }
  }

  // material layers per element (IfcRelAssociatesMaterial -> layer set usage / layer set / material / list)
  const materialsOf = new Map();
  const matCache = new Map();
  const resolveMat = (id, depth = 0) => {
    if (!id || depth > 4) return [];
    if (matCache.has(id)) return matCache.get(id);
    let out = [];
    try {
      const m = api.GetLine(modelID, id);
      const t = api.GetLineType(modelID, id);
      if (t === WebIFC.IFCMATERIAL) out = [{ name: val(m.Name) || '', t: 0 }];
      else if (t === WebIFC.IFCMATERIALLAYERSETUSAGE) out = resolveMat(m.ForLayerSet?.value, depth + 1);
      else if (t === WebIFC.IFCMATERIALLAYERSET) {
        out = (m.MaterialLayers || []).map((lr) => {
          const L = api.GetLine(modelID, lr.value);
          const mat = L.Material?.value ? api.GetLine(modelID, L.Material.value) : null;
          return { name: mat ? val(mat.Name) || '' : '', t: Number(val(L.LayerThickness) || 0) * unitScale };
        });
      } else if (t === WebIFC.IFCMATERIALLIST) out = (m.Materials || []).flatMap((x) => resolveMat(x.value, depth + 1));
      else if (t === WebIFC.IFCMATERIALLAYER) out = [{ name: val(api.GetLine(modelID, m.Material?.value)?.Name) || '', t: Number(val(m.LayerThickness) || 0) * unitScale }];
    } catch { out = []; }
    matCache.set(id, out);
    return out;
  };
  const ram = api.GetLineIDsWithType(modelID, WebIFC.IFCRELASSOCIATESMATERIAL);
  for (let i = 0; i < ram.size(); i++) {
    const r = api.GetLine(modelID, ram.get(i));
    const mats = resolveMat(r.RelatingMaterial?.value);
    if (mats.length) for (const e of r.RelatedObjects || []) materialsOf.set(e.value, mats);
  }

  // ---------- geometry ----------
  onProgress('Tessellating geometry…');
  const elements = [];
  const m4 = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const n3 = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  let count = 0;
  api.StreamAllMeshes(modelID, (mesh) => {
    const id = mesh.expressID;
    const pos = [], nrm = [], idx = [];
    let color = null;
    const geoms = mesh.geometries;
    for (let g = 0; g < geoms.size(); g++) {
      const pg = geoms.get(g);
      const geom = api.GetGeometry(modelID, pg.geometryExpressID);
      const verts = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize());
      const inds = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize());
      m4.fromArray(pg.flatTransformation);
      nm.getNormalMatrix(m4);
      const base = pos.length / 3;
      for (let k = 0; k < verts.length; k += 6) {
        v.set(verts[k], verts[k + 1], verts[k + 2]).applyMatrix4(m4);
        pos.push(v.x, v.y, v.z);
        n3.set(verts[k + 3], verts[k + 4], verts[k + 5]).applyMatrix3(nm).normalize();
        nrm.push(n3.x, n3.y, n3.z);
      }
      for (let k = 0; k < inds.length; k++) idx.push(inds[k] + base);
      if (!color || pg.color.w < color.w) color = { r: pg.color.x, g: pg.color.y, b: pg.color.z, a: pg.color.w };
      geom.delete();
    }
    if (!pos.length) return;
    const typeCode = api.GetLineType(modelID, id);
    let type = CODE_TO_CLASS.get(typeCode) || 'IfcProduct';
    if (type === 'IfcOpeningElement' || type === 'IfcSpace') return;
    const line = api.GetLine(modelID, id);
    elements.push({
      id, type, name: val(line.Name) || '', gid: val(line.GlobalId) || '', objectType: val(line.ObjectType) || '',
      storeyId: findStorey(id), color: color || { r: .8, g: .8, b: .8, a: 1 },
      positions: new Float32Array(pos), normals: new Float32Array(nrm), indices: new Uint32Array(idx),
      placementId: line.ObjectPlacement?.value, materials: materialsOf.get(id) || [],
    });
    if (++count % 300 === 0) onProgress(`Tessellating geometry… ${count} elements`);
  });

  const placementFixes = fixHostedPlacements(api, modelID, elements, unitScale);

  // ---------- recentre horizontally (keep elevations) ----------
  const box = new THREE.Box3();
  for (const el of elements) {
    for (let k = 0; k < el.positions.length; k += 3) box.expandByPoint(v.set(el.positions[k], el.positions[k + 1], el.positions[k + 2]));
  }
  const offset = new THREE.Vector3((box.min.x + box.max.x) / 2, 0, (box.min.z + box.max.z) / 2);
  for (const el of elements) {
    const p = el.positions;
    const b = new THREE.Box3();
    for (let k = 0; k < p.length; k += 3) {
      p[k] -= offset.x; p[k + 2] -= offset.z;
      b.expandByPoint(v.set(p[k], p[k + 1], p[k + 2]));
    }
    el.bbox = b;
    el.role = energyRole(el);
  }
  box.min.sub(offset); box.max.sub(offset);

  const storeyMap = new Map(storeys.map((s) => [s.id, s]));
  for (const s of storeys) s.elevation = s.elevationRaw * unitScale;
  storeys.sort((a, b) => a.elevation - b.elevation);
  for (const el of elements) el.storey = storeyMap.get(el.storeyId)?.name || '(none)';

  // ---------- property access (lazy) ----------
  function getProperties(id) {
    const out = [];
    try {
      const line = api.GetLine(modelID, id);
      const attrs = {};
      for (const k of ['Name', 'ObjectType', 'Tag', 'GlobalId', 'OverallHeight', 'OverallWidth', 'PredefinedType']) {
        if (line[k] != null) attrs[k] = val(line[k]);
      }
      out.push({ name: 'Attributes', props: attrs });
      for (const pid of psetsOf.get(id) || []) {
        const ps = api.GetLine(modelID, pid);
        const props = {};
        for (const h of ps.HasProperties || []) {
          const p = api.GetLine(modelID, h.value);
          const nv = p.NominalValue ? val(p.NominalValue) : undefined;
          if (nv !== undefined && nv !== '') props[val(p.Name)] = typeof nv === 'number' ? +nv.toFixed(4) : nv;
        }
        for (const q of ps.Quantities || []) {
          const p = api.GetLine(modelID, q.value);
          const key = Object.keys(p).find((k) => k.endsWith('Value'));
          if (key) props[val(p.Name)] = val(p[key]);
        }
        if (Object.keys(props).length) out.push({ name: val(ps.Name) || 'Properties', props });
      }
    } catch (e) { console.warn(e); }
    return out;
  }

  const project = api.GetLineIDsWithType(modelID, WebIFC.IFCPROJECT);
  const projectName = project.size() ? (val(api.GetLine(modelID, project.get(0)).LongName) || val(api.GetLine(modelID, project.get(0)).Name)) : '';

  return { api, modelID, elements, storeys, bbox: box, offset, unitScale, getProperties, projectName, placementFixes };
}

// Revit exporter bug: elements hosted on copied elements (e.g. railings on stairs that were
// copied to other levels) get a local placement that already cancels the host's offset, so the
// host offset is effectively subtracted twice and the element lands near the project origin.
// Signature: local offset L relative to host placement H with |L + H| << |L|.
// Correct position = buggy position + H (both placements unrotated).
function fixHostedPlacements(api, modelID, elements, unitScale) {
  // placements of the spatial structure (site/building/storey) are legitimate parents
  const spatial = new Set();
  for (const t of [WebIFC.IFCSITE, WebIFC.IFCBUILDING, WebIFC.IFCBUILDINGSTOREY, WebIFC.IFCPROJECT]) {
    const ids = api.GetLineIDsWithType(modelID, t);
    for (let i = 0; i < ids.size(); i++) { const pl = api.GetLine(modelID, ids.get(i)).ObjectPlacement?.value; if (pl) spatial.add(pl); }
  }
  const coords = (ptId) => (api.GetLine(modelID, ptId).Coordinates || []).map((c) => Number(c.value ?? c));
  // collect element-hosted, unrotated placements
  const hosted = [];
  for (const el of elements) {
    if (!el.placementId || !el.name) continue;
    try {
      const P = api.GetLine(modelID, el.placementId);
      const hostId = P.PlacementRelTo?.value;
      if (!hostId || spatial.has(hostId)) continue;
      const H = api.GetLine(modelID, hostId);
      const rp = api.GetLine(modelID, P.RelativePlacement.value);
      const hp = api.GetLine(modelID, H.RelativePlacement.value);
      if (rp.Axis || rp.RefDirection || hp.Axis || hp.RefDirection) continue;
      hosted.push({ el, L: coords(rp.Location.value), H: coords(hp.Location.value) });
    } catch { /* skip malformed placements */ }
  }
  // Copies of the same Revit element share a name. A copy is broken when a sibling has local
  // offset exactly L + H (i.e. the copy's offset had the host offset subtracted once more).
  const tol = 0.005 / unitScale; // 5 mm
  const near = (a, b) => Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol && Math.abs((a[2] || 0) - (b[2] || 0)) < tol;
  const groups = new Map();
  for (const h of hosted) { if (!groups.has(h.el.name)) groups.set(h.el.name, []); groups.get(h.el.name).push(h); }
  const fixes = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const h of group) {
      if (Math.hypot(h.H[0], h.H[1]) * unitScale < 0.5) continue;
      const target = [h.L[0] + h.H[0], h.L[1] + h.H[1], (h.L[2] || 0) + (h.H[2] || 0)];
      if (!group.some((o) => o !== h && near(o.L, target))) continue;
      // IFC (x, y, z) -> three (x, z, -y)
      const dx = h.H[0] * unitScale, dy = (h.H[2] || 0) * unitScale, dz = -h.H[1] * unitScale;
      const p = h.el.positions;
      for (let k = 0; k < p.length; k += 3) { p[k] += dx; p[k + 1] += dy; p[k + 2] += dz; }
      fixes.push({ id: h.el.id, type: h.el.type, name: h.el.name, shift: [+dx.toFixed(3), +(h.H[1] * unitScale).toFixed(3)] });
    }
  }
  if (fixes.length) console.info(`Corrected ${fixes.length} element placements (Revit hosted-copy offset bug)`, fixes);
  return fixes;
}
