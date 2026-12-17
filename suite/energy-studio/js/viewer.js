// three.js viewer with a SketchUp-like look and feel.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Bounding box of the building for zoom-to-fit: union of element boxes, ignoring elements whose centre lies far
// outside the bulk of the model (2nd–98th percentile of element centres per axis, widened by ½ the spread or 50 m).
export function robustBox(elements) {
  const els = (elements || []).filter((e) => e.bbox && !e.bbox.isEmpty() && [e.bbox.min.x, e.bbox.min.y, e.bbox.min.z, e.bbox.max.x, e.bbox.max.y, e.bbox.max.z].every(Number.isFinite));
  if (!els.length) return { box: new THREE.Box3(new THREE.Vector3(-20, 0, -20), new THREE.Vector3(20, 20, 20)), outliers: 0, empty: true };
  const cs = els.map((e) => e.bbox.getCenter(new THREE.Vector3()));
  const lim = ['x', 'y', 'z'].map((k) => {
    const v = cs.map((c) => c[k]).sort((a, b) => a - b), q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1)))];
    const lo = q(0.02), hi = q(0.98), pad = Math.max(0.5 * (hi - lo), 50);
    return [k, lo - pad, hi + pad];
  });
  const box = new THREE.Box3();
  let outliers = 0;
  els.forEach((e, i) => { if (lim.every(([k, lo, hi]) => cs[i][k] >= lo && cs[i][k] <= hi)) box.union(e.bbox); else outliers++; });
  return { box, outliers, empty: false };
}
import { edgeFrame, zoneWindows, computeBoundaries, PARTITION_CLASSES } from './energy.js';

export const E2T = (x, y, z) => new THREE.Vector3(x, z, -y); // EnergyPlus -> three
export const T2E = (v) => [v.x, -v.z, v.y];

const ENERGY_COLORS = {
  wall: 0xd9c27a, window: 0x6fb5d9, roof: 0xb35c5c, floorGround: 0x8f8f8f, floorOut: 0xa07a5a,
  interior: 0xcfcfcf, excluded: 0xbfbfbf, shading: 0x7a6aa8,
};

export class Viewer {
  constructor(container) {
    this.container = container;
    const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, logarithmicDepthBuffer: false }));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = false;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    this.scene = new THREE.Scene();
    this.persp = new THREE.PerspectiveCamera(35, 1, 0.1, 5000);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -5000, 5000);
    this.camera = this.persp;
    this.persp.position.set(80, 60, 80);

    this.controls = this._makeControls(this.persp);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0xb8b0a0, 1.6);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.4);
    this.sun.position.set(50, 100, 30);
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    this.bimRoot = new THREE.Group(); this.bimRoot.name = 'BIM';
    this.energyRoot = new THREE.Group(); this.energyRoot.name = 'Energy';
    this.overlay = new THREE.Group(); this.overlay.name = 'Overlay';
    this.contextRoot = new THREE.Group(); this.contextRoot.name = 'Context';
    this.roomRoot = new THREE.Group(); this.roomRoot.name = 'Rooms';
    this.scene.add(this.bimRoot, this.energyRoot, this.contextRoot, this.roomRoot, this.overlay);

    this._makeAxes(60);
    this.groundMat = new THREE.MeshLambertMaterial({ color: 0xc9c3b2, transparent: true, opacity: 0.55, depthWrite: false });
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64).rotateX(-Math.PI / 2), this.groundMat);
    this.ground.receiveShadow = true;
    this.ground.renderOrder = -1;
    this.scene.add(this.ground);

    this.style = 'shaded-edges';
    this.section = { enabled: false, height: 10 };
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 10);
    this.bimGroups = [];
    this.raycaster = new THREE.Raycaster();
    this.box = new THREE.Box3(new THREE.Vector3(-20, 0, -20), new THREE.Vector3(20, 20, 20));

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => { requestAnimationFrame(loop); this.controls.update(); this.renderer.render(this.scene, this.camera); this.onFrame?.(); };
    loop();
  }

  _makeControls(cam) {
    const c = new OrbitControls(cam, this.renderer.domElement);
    c.enableDamping = true; c.dampingFactor = 0.15;
    c.zoomToCursor = true; c.screenSpacePanning = true;
    c.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN };
    if (this.controls) { c.target.copy(this.controls.target); c.mouseButtons = { ...this.controls.mouseButtons }; this.controls.dispose(); }
    return c;
  }

  _makeAxes(len) {
    const g = new THREE.Group();
    const mk = (color, dir, dashed) => {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), dir.clone().multiplyScalar(len)]);
      const mat = dashed ? new THREE.LineDashedMaterial({ color, dashSize: 1, gapSize: 0.8, transparent: true, opacity: 0.6 })
        : new THREE.LineBasicMaterial({ color });
      const l = new THREE.Line(geo, mat); if (dashed) l.computeLineDistances(); return l;
    };
    g.add(mk(0xd23c3c, new THREE.Vector3(1, 0, 0)), mk(0xd23c3c, new THREE.Vector3(-1, 0, 0), true));
    g.add(mk(0x2f9e44, new THREE.Vector3(0, 0, -1)), mk(0x2f9e44, new THREE.Vector3(0, 0, 1), true)); // green = north (+Y E+)
    g.add(mk(0x3156c8, new THREE.Vector3(0, 1, 0)), mk(0x3156c8, new THREE.Vector3(0, -1, 0), true));
    this.axes = g; this.scene.add(g);
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.persp.aspect = w / h; this.persp.updateProjectionMatrix();
    this._updateOrtho();
    // a fit requested while the viewport had no size (hidden pane / collapsed panel) is done once it is visible
    if (this._fitPending) { const v = this._fitPending; this._fitPending = null; this.setView(v); }
  }
  _updateOrtho() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const dist = this.ortho.position.distanceTo(this.controls.target) || 100;
    const half = Math.tan((this.persp.fov * Math.PI) / 360) * dist;
    this.ortho.left = (-half * w) / h; this.ortho.right = (half * w) / h; this.ortho.top = half; this.ortho.bottom = -half;
    this.ortho.updateProjectionMatrix();
  }

  setProjection(parallel) {
    const from = this.camera, to = parallel ? this.ortho : this.persp;
    if (from === to) return;
    to.position.copy(from.position); to.quaternion.copy(from.quaternion); to.up.copy(from.up);
    if (parallel) { this.ortho.zoom = 1; this._updateOrtho(); }
    this.camera = to;
    this.controls = this._makeControls(to);
    this.onControlsChanged?.(this.controls);
  }

  // ------------------------------------------------------------------ BIM
  setIfc(ifc) {
    this.bimRoot.clear();
    this.bimGroups = [];
    this.ifc = ifc;
    const groups = new Map();
    for (const el of ifc.elements) {
      const transp = el.color.a < 0.99 || el.role === 'glazing';
      const key = `${el.type}|${el.storey}|${transp ? 1 : 0}`;
      if (!groups.has(key)) groups.set(key, { type: el.type, storey: el.storey, transparent: transp, els: [] });
      groups.get(key).els.push(el);
    }
    for (const g of groups.values()) {
      let nv = 0, ni = 0;
      for (const el of g.els) { nv += el.positions.length / 3; ni += el.indices.length; }
      const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3), idx = new Uint32Array(ni);
      const ranges = [];
      let vo = 0, io = 0;
      for (const el of g.els) {
        pos.set(el.positions, vo * 3); nrm.set(el.normals, vo * 3);
        const c = el.color;
        for (let k = 0; k < el.positions.length / 3; k++) { col[(vo + k) * 3] = c.r; col[(vo + k) * 3 + 1] = c.g; col[(vo + k) * 3 + 2] = c.b; }
        for (let k = 0; k < el.indices.length; k++) idx[io + k] = el.indices[k] + vo;
        ranges.push({ tri0: io / 3, triN: el.indices.length / 3, el });
        el._group = g; el._range = ranges[ranges.length - 1];
        vo += el.positions.length / 3; io += el.indices.length;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeBoundingSphere(); geo.computeBoundingBox();
      const mat = new THREE.MeshLambertMaterial({
        vertexColors: true, side: THREE.DoubleSide, transparent: g.transparent, opacity: g.transparent ? 0.4 : 1,
        depthWrite: !g.transparent, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = !g.transparent; mesh.receiveShadow = true;
      mesh.userData = { bim: true, group: g, ranges };
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 35),
        new THREE.LineBasicMaterial({ color: 0x1a1a1a, transparent: true, opacity: g.transparent ? 0.25 : 0.55 }));
      edges.userData.isEdges = true;
      g.mesh = mesh; g.edges = edges; g.visible = true;
      this.bimRoot.add(mesh, edges);
      this.bimGroups.push(g);
    }
    // framing box: the building itself, without stray elements far away (survey points, site objects, export
    // errors) that would otherwise shrink the building to a dot after zoom-to-fit
    const fit = robustBox(ifc.elements);
    this.box = fit.box;
    this.fitInfo = { elements: ifc.elements.length, outliers: fit.outliers, empty: fit.empty };
    const size = this.box.getSize(new THREE.Vector3()).length();
    this.ground.position.y = this.box.min.y - 0.02;
    this.ground.scale.setScalar(Math.max(1, size / 200));
    this.axes.scale.setScalar(Math.max(1, size / 100));
    this.bimRoot.visible = true;
    this.applyStyle();
    this.applySection();
    this.setView('iso'); // centre and fit the whole model
    return this.fitInfo;
  }

  // near/far planes follow the model size (fixed 0.1/5000 m clipped very large models and wasted depth precision)
  _updateClip(dist, r) {
    for (const cam of [this.persp, this.ortho]) {
      cam.near = Math.max(0.01, Math.min(0.5, dist / 2000));
      cam.far = Math.max(5000, (dist + r) * 4);
      cam.updateProjectionMatrix();
    }
  }
  // camera distance that fits a sphere of radius r in both the vertical and the horizontal field of view
  _fitDistance(r) {
    const vf = (this.persp.fov * Math.PI) / 180;
    const hf = 2 * Math.atan(Math.tan(vf / 2) * (this.persp.aspect || 1));
    return (r / Math.sin(Math.min(vf, hf) / 2)) * 1.05;
  }

  elementFromHit(hit) {
    const ranges = hit.object.userData.ranges;
    if (!ranges) return null;
    let lo = 0, hi = ranges.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1, r = ranges[m];
      if (hit.faceIndex < r.tri0) hi = m - 1; else if (hit.faceIndex >= r.tri0 + r.triN) lo = m + 1; else return r.el;
    }
    return null;
  }

  setGroupVisibility(pred) {
    for (const g of this.bimGroups) {
      g.visible = pred(g);
      g.mesh.visible = g.visible;
      g.edges.visible = g.visible && (this.style === 'shaded-edges' || this.style === 'wire' || this.style === 'xray');
    }
  }

  // hide single elements by collapsing their triangles (eraser / hide tool)
  setElementHidden(el, hidden) {
    el.hidden = hidden;
    const g = el._group, r = el._range, idx = g.mesh.geometry.index;
    if (!g.origIndex) g.origIndex = idx.array.slice();
    const s = r.tri0 * 3, e = s + r.triN * 3;
    for (let k = s; k < e; k++) idx.array[k] = hidden ? g.origIndex[s] : g.origIndex[k];
    idx.needsUpdate = true;
    g.edges.geometry.dispose();
    g.edges.geometry = new THREE.EdgesGeometry(g.mesh.geometry, 35);
  }

  setStyle(style) { this.style = style; this.applyStyle(); }
  applyStyle() {
    const s = this.style;
    for (const g of this.bimGroups) {
      const m = g.mesh.material;
      m.wireframe = false;
      m.colorWrite = s !== 'wire';
      m.depthWrite = s === 'wire' ? false : !g.transparent && s !== 'xray';
      m.transparent = g.transparent || s === 'xray';
      m.opacity = s === 'xray' ? (g.transparent ? 0.12 : 0.22) : g.transparent ? 0.4 : 1;
      m.vertexColors = s !== 'mono';
      m.color.set(s === 'mono' ? 0xf2f2f2 : 0xffffff);
      m.needsUpdate = true;
      g.edges.visible = g.visible && (s === 'shaded-edges' || s === 'wire' || s === 'xray');
      g.edges.material.opacity = s === 'wire' ? 0.8 : g.transparent ? 0.25 : 0.55;
    }
  }

  setBimOpacityForEnergy(on) { this._bimGhost = on; if (on) { this.style = 'xray'; } this.applyStyle(); }

  setSection(enabled, height) {
    this.section = { enabled, height };
    this.applySection();
  }
  applySection() {
    this.clipPlane.constant = this.section.height;
    const planes = this.section.enabled ? [this.clipPlane] : [];
    for (const g of this.bimGroups) { g.mesh.material.clippingPlanes = planes; g.edges.material.clippingPlanes = planes; }
    this.energyRoot.traverse((o) => { if (o.material) o.material.clippingPlanes = planes; });
    this.contextRoot?.traverse((o) => { if (o.material) o.material.clippingPlanes = planes; });
    this.roomRoot?.traverse((o) => { if (o.material) o.material.clippingPlanes = planes; });
  }

  // ------------------------------------------------------------------ room-level thermal zones
  // boxes: [{room, corners: [[x,y]...] (E+ XY), z0, z1, storey}], walls: [{verts}] (outline lines),
  // color(roomId) -> 0xRRGGBB, storeys: Set of visible storey indices (null = all), selected: room id
  setRooms(boxes, { walls = [], color = () => 0xdddddd, storeys = null, selected = null, opacity = 0.92 } = {}) {
    this.roomRoot.traverse((o) => { o.geometry?.dispose?.(); });
    this.roomRoot.clear();
    if (!boxes?.length) return;
    const mats = new Map();
    const matFor = (id) => {
      if (mats.has(id)) return mats.get(id);
      const m = new THREE.MeshLambertMaterial({ color: color(id), transparent: opacity < 1, opacity, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      if (id === selected) { m.emissive = new THREE.Color(0x1d4f9c); m.emissiveIntensity = 0.55; }
      mats.set(id, m); return m;
    };
    for (const b of boxes) {
      if (storeys && !storeys.has(b.storey)) continue;
      const shape = new THREE.Shape(b.corners.map(([x, y]) => new THREE.Vector2(x, y)));
      const h = Math.max(0.2, b.z1 - b.z0 - 0.3);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2).translate(0, b.z0 + 0.05, 0);
      const m = new THREE.Mesh(geo, matFor(b.room));
      m.userData = { room: b.room };
      m.receiveShadow = true;
      this.roomRoot.add(m);
    }
    // room outlines at floor and ceiling height
    const pts = [];
    for (const w of walls) {
      if (storeys && !storeys.has(w.storey)) continue;
      const [a, , c] = w.verts; // (p, z1), (p, z0), (q, z0)
      for (const z of [w.verts[1][2] + 0.06, w.verts[0][2] - 0.24]) pts.push(a[0], z, -a[1], c[0], z, -c[1]);
      if (w.ext) pts.push(a[0], w.verts[1][2] + 0.06, -a[1], a[0], w.verts[0][2] - 0.24, -a[1]);
    }
    if (pts.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x2b2b2b }));
      l.raycast = () => {};
      this.roomRoot.add(l);
    }
    this.applySection();
  }

  // ------------------------------------------------------------------ energy model
  setEnergyModel(model, settings, opts = {}) {
    this.energyRoot.clear();
    if (!model) return;
    computeBoundaries(model.zones, settings);
    const heat = opts.heat; // optional map zoneName -> color
    const mkMat = (color, opacity = 0.85) => new THREE.MeshLambertMaterial({
      color, side: THREE.DoubleSide, transparent: opacity < 1, opacity, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x111111 });
    const addMesh = (geo, color, data, opacity) => {
      const m = new THREE.Mesh(geo, mkMat(color, opacity));
      m.userData = { energy: true, ...data };
      m.castShadow = true; m.receiveShadow = true;
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 20), edgeMat);
      e.userData.isEdges = true; e.raycast = () => {};
      this.energyRoot.add(m, e);
      return m;
    };
    model.zones.forEach((z, zi) => {
      const inc = z.include;
      const hc = heat?.get(z.name);
      const sc = (surf, k) => (inc ? opts.surfColor?.(z, surf, k) : undefined);
      const op = inc ? (opts.opacity ?? 0.85) : 0.25;
      // floor / ceiling
      const shape = new THREE.Shape(z.poly.map(([x, y]) => new THREE.Vector2(x, y)));
      const fGeo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
      const floorColor = !inc ? ENERGY_COLORS.excluded : z.bc.floor === 'Ground' ? ENERGY_COLORS.floorGround : z.bc.floor === 'OutdoorsFloor' ? ENERGY_COLORS.floorOut : ENERGY_COLORS.interior;
      addMesh(fGeo.clone().translate(0, z.z0 + 0.005, 0), hc ?? floorColor, { zone: zi, surf: 'floor' }, op);
      const ceilColor = !inc ? ENERGY_COLORS.excluded : z.bc.ceiling === 'Outdoors' ? ENERGY_COLORS.roof : ENERGY_COLORS.interior;
      addMesh(fGeo.clone().translate(0, z.z1 - 0.005, 0), (z.bc.ceiling === "Outdoors" ? sc("ceiling") : undefined) ?? hc ?? ceilColor, { zone: zi, surf: 'ceiling' }, op);
      // walls + windows
      const wins = zoneWindows(z, settings);
      z.poly.forEach((_, k) => {
        const f = edgeFrame(z.poly, k);
        const a = E2T(f.p0[0], f.p0[1], z.z0), b = E2T(f.p1[0], f.p1[1], z.z0), c = E2T(f.p1[0], f.p1[1], z.z1), d = E2T(f.p0[0], f.p0[1], z.z1);
        const geo = new THREE.BufferGeometry().setFromPoints([a, b, c, a, c, d]);
        geo.computeVertexNormals();
        addMesh(geo, sc("wall", k) ?? hc ?? (inc ? ENERGY_COLORS.wall : ENERGY_COLORS.excluded), { zone: zi, surf: "wall", edge: k }, op);
        if (!inc) return;
        wins[k].forEach((w, j) => {
          const off = 0.03;
          const P = (t, zz) => E2T(f.p0[0] + f.u[0] * t + f.n[0] * off, f.p0[1] + f.u[1] * t + f.n[1] * off, zz);
          const wa = P(w.t0, w.z0), wb = P(w.t1, w.z0), wc = P(w.t1, w.z1), wd = P(w.t0, w.z1);
          const wg = new THREE.BufferGeometry().setFromPoints([wa, wb, wc, wa, wc, wd]);
          wg.computeVertexNormals();
          addMesh(wg, ENERGY_COLORS.window, { zone: zi, surf: 'window', edge: k, win: j }, 0.75);
        });
      });
      // interior partitions (internal mass) — drawn on their centre line, coloured by class
      if (inc && settings.partitions && z.partitions?.length) {
        z.partitions.forEach((pt, pi) => {
          const a = E2T(pt.p0[0], pt.p0[1], pt.z0 + 0.01), b = E2T(pt.p1[0], pt.p1[1], pt.z0 + 0.01);
          const c = E2T(pt.p1[0], pt.p1[1], pt.z1 - 0.01), d = E2T(pt.p0[0], pt.p0[1], pt.z1 - 0.01);
          const g = new THREE.BufferGeometry().setFromPoints([a, b, c, a, c, d]);
          g.computeVertexNormals();
          addMesh(g, PARTITION_CLASSES[pt.cls]?.color ?? 0xaaaaaa, { zone: zi, surf: 'partition', idx: pi }, 0.9);
        });
      }
    });
    if (settings.shading && model.shading) {
      const pos = [];
      for (const sh of model.shading) {
        const v = sh.verts.map(([x, y, z]) => E2T(x, y, z));
        pos.push(v[0], v[1], v[2], v[0], v[2], v[3]);
      }
      if (pos.length) {
        const g = new THREE.BufferGeometry().setFromPoints(pos); g.computeVertexNormals();
        addMesh(g, ENERGY_COLORS.shading, { surf: 'shading' }, 0.7);
      }
    }
    // concrete columns exported to EnergyPlus (interior: thermal mass, perimeter: facade thermal bridge)
    if (settings.columns !== false) {
      const mats = { interior: new THREE.MeshLambertMaterial({ color: 0x9a9a9a }), perimeter: new THREE.MeshLambertMaterial({ color: 0x5f5f66 }) };
      for (const z of model.zones) {
        if (!z.include) continue;
        for (const c of z.columns || []) {
          if (!mats[c.kind]) continue;
          const geo = c.round ? new THREE.CylinderGeometry(c.w / 2, c.w / 2, c.z1 - c.z0, 20) : new THREE.BoxGeometry(c.x1 - c.x0, c.z1 - c.z0, c.y1 - c.y0);
          const m = new THREE.Mesh(geo, mats[c.kind]);
          m.position.set((c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2, -(c.y0 + c.y1) / 2);
          m.userData = { columnVis: true };
          m.raycast = () => {};
          this.energyRoot.add(m);
        }
      }
    }
    this.applySection();
  }

  // ------------------------------------------------------------------ neighbouring (context) buildings
  setContext(list = [], { selected = null } = {}) {
    this.contextRoot.clear();
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x2b2b2b });
    list.forEach((c, i) => {
      if (!c.poly || c.poly.length < 3) return;
      const shape = new THREE.Shape(c.poly.map(([x, y]) => new THREE.Vector2(x, y)));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.1, c.height), bevelEnabled: false });
      geo.rotateX(-Math.PI / 2).translate(0, c.base, 0); // (x, y, z) -> (x, z, -y): extrusion becomes +Y
      const on = c.enabled !== false;
      const mat = new THREE.MeshLambertMaterial({
        color: on ? 0xd9d2c3 : 0xcfcfcf, transparent: !on, opacity: on ? 1 : 0.35, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      if (i === selected) mat.emissive = new THREE.Color(0x1d4f9c);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = on; m.receiveShadow = true;
      m.userData = { context: true, idx: i };
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 20), edgeMat);
      e.raycast = () => {};
      this.contextRoot.add(m, e);
    });
    this.applySection();
  }

  // ------------------------------------------------------------------ views
  setView(name) {
    if (!this.container.clientWidth || !this.container.clientHeight) this._fitPending = name;
    else this.resize(); // the viewport may have changed size (dual panel, narrow window) since the last frame
    const c = this.box.getCenter(new THREE.Vector3());
    const rad = Math.max(1, this.box.getSize(new THREE.Vector3()).length() / 2);
    const r = this._fitDistance(rad);
    this._updateClip(r, rad);
    const dirs = {
      iso: new THREE.Vector3(1, 0.8, 1), top: new THREE.Vector3(0, 1, 0.0001), bottom: new THREE.Vector3(0, -1, 0.0001),
      front: new THREE.Vector3(0, 0, 1), back: new THREE.Vector3(0, 0, -1), left: new THREE.Vector3(-1, 0, 0), right: new THREE.Vector3(1, 0, 0),
    };
    const d = (dirs[name] || dirs.iso).clone().normalize();
    this.camera.position.copy(c).addScaledVector(d, r);
    this.camera.up.set(0, 1, 0);
    this.controls.target.copy(c);
    this.camera.lookAt(c);
    if (this.camera === this.ortho) { this.ortho.zoom = 1; this._updateOrtho(); }
  }
  zoomExtents() {
    this.resize();
    const c = this.box.getCenter(new THREE.Vector3());
    const r = Math.max(1, this.box.getSize(new THREE.Vector3()).length() / 2);
    let dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-9) dir.set(1, 0.8, 1);
    dir.normalize();
    const dist = this._fitDistance(r);
    this._updateClip(dist, r);
    this.controls.target.copy(c);
    this.camera.position.copy(c).addScaledVector(dir, dist);
    if (this.camera === this.ortho) { this.ortho.zoom = 1; this._updateOrtho(); }
  }

  // ------------------------------------------------------------------ sun & shadows
  setSun({ lat, lon, tz, month, day, hour, northAxis = 0 }, shadows) {
    const { alt, az } = solarPosition(lat, lon, tz, month, day, hour);
    // azimuth: clockwise from north. North = +Y (E+) = -Z (three), rotated by building north axis
    const a = ((az - northAxis) * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(alt * Math.PI / 180), Math.sin(alt * Math.PI / 180), -Math.cos(a) * Math.cos(alt * Math.PI / 180));
    const c = this.box.getCenter(new THREE.Vector3());
    const r = this.box.getSize(new THREE.Vector3()).length();
    this.sun.position.copy(c).addScaledVector(dir, r);
    this.sun.target.position.copy(c);
    const cam = this.sun.shadow.camera;
    cam.left = -r * 0.6; cam.right = r * 0.6; cam.top = r * 0.6; cam.bottom = -r * 0.6; cam.near = 1; cam.far = r * 3;
    cam.updateProjectionMatrix();
    const up = alt > 0;
    this.renderer.shadowMap.enabled = shadows && up;
    this.sun.castShadow = shadows && up;
    this.sun.intensity = up ? 1.4 : 0.2;
    this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    return { alt, az };
  }

  // ------------------------------------------------------------------ picking
  pick(ev, filter = () => true) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const objs = [];
    this.scene.traverse((o) => { if (o.isMesh && o.visible && filter(o) && isVisibleChain(o)) objs.push(o); });
    let hits = this.raycaster.intersectObjects(objs, false);
    if (this.section.enabled) hits = hits.filter((h) => h.point.y <= this.section.height + 1e-3);
    return hits[0] || null;
  }
  ray(ev) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.clone();
  }
  toScreen(v) {
    const p = v.clone().project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: ((p.x + 1) / 2) * rect.width, y: ((1 - p.y) / 2) * rect.height, visible: p.z < 1 };
  }
}

function isVisibleChain(o) { while (o) { if (!o.visible) return false; o = o.parent; } return true; }

// NOAA-style simplified solar position. Returns degrees (altitude, azimuth clockwise from north)
export function solarPosition(lat, lon, tz, month, day, hour) {
  const N = Math.floor((275 * month) / 9) - 2 * Math.floor((month + 9) / 12) + day - 30 + (month > 2 ? 0 : 0);
  const g = (2 * Math.PI / 365) * (N - 1 + (hour - 12) / 24);
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const tst = hour * 60 + eqt + 4 * lon - 60 * tz;
  const ha = ((tst / 4 - 180) * Math.PI) / 180;
  const phi = (lat * Math.PI) / 180;
  const cosZ = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha);
  const zen = Math.acos(Math.min(1, Math.max(-1, cosZ)));
  let az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi));
  az = ((az * 180) / Math.PI + 180 + 360) % 360;
  return { alt: 90 - (zen * 180) / Math.PI, az };
}
