// Site context: SketchUp-style Line / Rectangle / Move tools for drawing neighbouring buildings
// (footprint on the ground + height), their geometry helpers, and analysis (distance, H/D, obstruction angle).
// Context buildings live in model.context = [{ name, poly: [[x,y]...] (E+ XY, CCW), base, height, enabled }].
import * as THREE from 'three';
import { polyArea } from './energy.js';

const E2T = (x, y, z) => new THREE.Vector3(x, z, -y);
const bi = (zh, en) => `<span class="i18n"><span class="zh">${zh}</span><span class="en">${en}</span></span>`;
const fmt = (x, d = 1) => (x == null || !isFinite(x) ? '–' : Number(x).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const round = (v, s = 0.1) => Math.round(v / s) * s;

// ------------------------------------------------------------------ geometry helpers
function segDist(a, b, c, d) {
  const pd = (p, s0, s1) => {
    const vx = s1[0] - s0[0], vy = s1[1] - s0[1], L2 = vx * vx + vy * vy || 1e-9;
    const t = Math.max(0, Math.min(1, ((p[0] - s0[0]) * vx + (p[1] - s0[1]) * vy) / L2));
    return Math.hypot(p[0] - (s0[0] + t * vx), p[1] - (s0[1] + t * vy));
  };
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const inter = cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
  return inter ? 0 : Math.min(pd(a, c, d), pd(b, c, d), pd(c, a, b), pd(d, a, b));
}
function inPoly([x, y], poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
export function polyDistance(A, B) {
  if (A.some((p) => inPoly(p, B)) || B.some((p) => inPoly(p, A))) return 0;
  let d = Infinity;
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) d = Math.min(d, segDist(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length]));
  return d;
}
// relation of a neighbour to the target building (all included zones)
export function contextMetrics(model, c) {
  const zones = model.zones.filter((z) => z.include);
  if (!zones.length) return null;
  let d = Infinity;
  for (const z of zones) d = Math.min(d, polyDistance(c.poly, z.poly));
  const groundZ = Math.min(...zones.map((z) => z.z0));
  const topZ = Math.max(...zones.map((z) => z.z1));
  const top = c.base + c.height;
  const rel = top - groundZ;
  return { distance: d, top, targetTop: topZ, HD: d > 0 ? rel / d : Infinity, angle: d > 0 ? (Math.atan2(rel, d) * 180) / Math.PI : 90, area: Math.abs(polyArea(c.poly)) };
}
// EnergyPlus shading surfaces (walls + roof) for a context building
export function contextShadingSurfaces(c, i) {
  const n = c.poly.length, z0 = c.base, z1 = c.base + c.height;
  const name = `Ctx${i + 1}_${String(c.name || 'Bldg').replace(/[^A-Za-z0-9_]/g, '_')}`;
  const out = [];
  for (let k = 0; k < n; k++) {
    const [x0, y0] = c.poly[k], [x1, y1] = c.poly[(k + 1) % n];
    out.push({ name: `${name}_W${k + 1}`, verts: [[x0, y0, z1], [x0, y0, z0], [x1, y1, z0], [x1, y1, z1]] });
  }
  out.push({ name: `${name}_Roof`, verts: c.poly.map(([x, y]) => [x, y, z1]) });
  return out;
}

// ------------------------------------------------------------------ tools
export function initSiteTools(ctx) {
  // ctx: { viewer, state, hint, pushUndo, refresh(), select(sel), groundZ(): number }
  const { viewer, state } = ctx;
  const T = { pts: [], cur: null, snap: null, guide: null, rectA: null, move: null, lastCreated: null };
  const ui = { lastHeight: 20 };

  const groundPoint = (ev) => {
    const ray = viewer.ray(ev);
    const gz = ctx.groundZ();
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    const t = (gz - ray.origin.y) / ray.direction.y;
    if (t < 0) return null;
    const p = ray.origin.clone().addScaledVector(ray.direction, t);
    return [p.x, -p.z];
  };
  const screenOf = ([x, y]) => viewer.toScreen(E2T(x, y, ctx.groundZ()));
  const snapPoints = () => {
    const out = [];
    for (const z of state.model?.zones || []) if (z.include) for (const p of z.poly) out.push(p);
    for (const c of state.model?.context || []) for (const p of c.poly) out.push(p);
    for (const p of T.pts) out.push(p);
    return out;
  };
  const refDirs = () => {
    const dirs = [{ a: 0, col: '#d23c3c', name: 'X' }, { a: Math.PI / 2, col: '#2f9e44', name: 'Y' }];
    const z = state.model?.zones?.find((zz) => zz.include);
    if (z) {
      const seen = new Set();
      z.poly.forEach((p, k) => {
        const q = z.poly[(k + 1) % z.poly.length];
        let a = Math.atan2(q[1] - p[1], q[0] - p[0]); a = ((a % Math.PI) + Math.PI) % Math.PI;
        const key = Math.round((a * 180) / Math.PI);
        if (!seen.has(key) && key % 90 !== 0 && Math.hypot(q[0] - p[0], q[1] - p[1]) > 3) { seen.add(key); dirs.push({ a, col: '#b03bd6', name: '∥' }); dirs.push({ a: a + Math.PI / 2, col: '#b03bd6', name: '⊥' }); }
      });
    }
    return dirs;
  };

  // resolve the cursor into a snapped plan point
  function resolve(ev) {
    let p = groundPoint(ev);
    if (!p) return null;
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
    let best = null, bd = 12;
    for (const q of snapPoints()) { const s = screenOf(q); const d = Math.hypot(s.x - mx, s.y - my); if (d < bd) { bd = d; best = q; } }
    T.guide = null;
    if (best) { T.snap = { p: best, kind: T.pts.length > 2 && best === T.pts[0] ? 'close' : 'endpoint' }; return [...best]; }
    T.snap = null;
    const from = T.tool === 'rect' ? T.rectA : T.pts[T.pts.length - 1];
    if (from) {
      const dx = p[0] - from[0], dy = p[1] - from[1], L = Math.hypot(dx, dy);
      if (L > 0.2 && T.tool === 'line') {
        const a = Math.atan2(dy, dx);
        for (const d of refDirs()) {
          for (const off of [0, Math.PI]) {
            const da = Math.abs(((a - d.a - off + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
            if (da < (3 * Math.PI) / 180) {
              const ux = Math.cos(d.a + off), uy = Math.sin(d.a + off), t = round(dx * ux + dy * uy);
              T.guide = { from, dir: [ux, uy], col: d.col, name: d.name };
              return [from[0] + ux * t, from[1] + uy * t];
            }
          }
        }
        const t = round(L);
        return [from[0] + (dx / L) * t, from[1] + (dy / L) * t];
      }
    }
    return [round(p[0]), round(p[1])];
  }

  function finish(poly) {
    if (poly.length < 3 || Math.abs(polyArea(poly)) < 1) { ctx.hint('Footprint too small.'); return; }
    if (polyArea(poly) < 0) poly.reverse();
    state.model ||= { zones: [], shading: [], context: [] }; // neighbours may be drawn before zones exist
    ctx.pushUndo();
    state.model.context ||= [];
    const n = state.model.context.length + 1;
    const c = { name: `Neighbour ${n}`, poly: poly.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]), base: ctx.groundZ(), height: ui.lastHeight, enabled: true };
    state.model.context.push(c);
    T.lastCreated = state.model.context.length - 1;
    T.pts = []; T.rectA = null; T.cur = null;
    ctx.refresh();
    ctx.select({ kind: 'context', idx: T.lastCreated });
    $('#vcbLabel').textContent = 'Height';
    const m = contextMetrics(state.model, c);
    ctx.hint(`Created ${c.name}: ${fmt(m?.area ?? 0, 0)} m², height ${c.height} m${m ? `, ${fmt(m.distance)} m from the building` : ''}. Type a height + Enter, or Push/Pull its roof.`);
  }

  function onDown(ev) {
    if (ev.button !== 0) return false;
    if (T.tool === 'move') {
      const hit = viewer.pick(ev, (o) => o.userData.context);
      if (!hit) return true;
      const idx = hit.object.userData.idx, start = groundPoint(ev);
      if (!start) return true;
      T.move = { idx, start, snapshot: JSON.parse(JSON.stringify(state.model)), orig: state.model.context[idx].poly.map((p) => [...p]), d: [0, 0] };
      viewer.controls.enabled = false;
      viewer.renderer.domElement.setPointerCapture(ev.pointerId);
      return true;
    }
    return false;
  }
  function onMove(ev) {
    if (T.move) {
      const p = groundPoint(ev);
      if (!p) return true;
      const dx = round(p[0] - T.move.start[0]), dy = round(p[1] - T.move.start[1]);
      T.move.d = [dx, dy];
      state.model.context[T.move.idx].poly = T.move.orig.map(([x, y]) => [x + dx, y + dy]);
      ctx.refresh(true);
      $('#vcb').value = `${fmt(Math.hypot(dx, dy), 2)} m`;
      return true;
    }
    if (T.tool === 'line' || T.tool === 'rect') { T.cur = resolve(ev); updateVcb(); return true; }
    return false;
  }
  function onUp(ev, isClick) {
    if (T.move) {
      const m = T.move; T.move = null; viewer.controls.enabled = true;
      if (m.d[0] || m.d[1]) {
        state.undo.push(m.snapshot); state.redo = [];
        ctx.select({ kind: 'context', idx: m.idx });
        const met = contextMetrics(state.model, state.model.context[m.idx]);
        ctx.hint(`Moved ${fmt(Math.hypot(...m.d), 2)} m — now ${fmt(met?.distance)} m from the building.`);
      }
      return true;
    }
    if (!isClick || ev.button !== 0) return false;
    if (T.tool === 'line') {
      const p = resolve(ev);
      if (!p) return true;
      if (T.pts.length > 2 && T.snap?.kind === 'close') { finish(T.pts); return true; }
      const last = T.pts[T.pts.length - 1];
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.05) T.pts.push(p);
      ctx.hint(T.pts.length < 3 ? 'Line: click the next corner (or type a length + Enter).' : 'Line: click the first point, double-click or press Enter to close the footprint.');
      return true;
    }
    if (T.tool === 'rect') {
      const p = resolve(ev);
      if (!p) return true;
      if (!T.rectA) { T.rectA = p; ctx.hint('Rectangle: click the opposite corner, or type width,depth + Enter.'); }
      else if (Math.abs(p[0] - T.rectA[0]) > 0.3 && Math.abs(p[1] - T.rectA[1]) > 0.3) finish(rectPoly(T.rectA, p));
      return true;
    }
    return false;
  }
  const rectPoly = (a, b) => [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
  function onDblClick() { if (T.tool === 'line' && T.pts.length >= 3) { finish(T.pts); return true; } return false; }
  function updateVcb() {
    const v = $('#vcb');
    if (T.tool === 'line' && T.pts.length && T.cur) { const l = T.pts[T.pts.length - 1]; v.value = `${fmt(Math.hypot(T.cur[0] - l[0], T.cur[1] - l[1]), 2)} m`; }
    if (T.tool === 'rect' && T.rectA && T.cur) v.value = `${fmt(Math.abs(T.cur[0] - T.rectA[0]), 2)}, ${fmt(Math.abs(T.cur[1] - T.rectA[1]), 2)}`;
  }
  // typed values: Line length, Rectangle "w,d", or the height of the just-created building
  function onVcb(raw) {
    const nums = raw.split(/[,;\s]+/).map((s) => parseFloat(s)).filter((x) => isFinite(x));
    if (!nums.length) return false;
    if (T.tool === 'line' && T.pts.length && T.cur) {
      const l = T.pts[T.pts.length - 1], dx = T.cur[0] - l[0], dy = T.cur[1] - l[1], L = Math.hypot(dx, dy) || 1;
      T.pts.push([l[0] + (dx / L) * nums[0], l[1] + (dy / L) * nums[0]]);
      return true;
    }
    if (T.tool === 'rect' && T.rectA && nums.length >= 2) {
      const sx = T.cur && T.cur[0] < T.rectA[0] ? -1 : 1, sy = T.cur && T.cur[1] < T.rectA[1] ? -1 : 1;
      finish(rectPoly(T.rectA, [T.rectA[0] + sx * nums[0], T.rectA[1] + sy * nums[1]]));
      return true;
    }
    if (T.lastCreated != null && state.model?.context?.[T.lastCreated]) {
      ctx.pushUndo();
      state.model.context[T.lastCreated].height = Math.max(0.5, nums[0]);
      ui.lastHeight = state.model.context[T.lastCreated].height;
      ctx.refresh(); ctx.select({ kind: 'context', idx: T.lastCreated });
      ctx.hint(`Height set to ${nums[0]} m.`);
      return true;
    }
    return false;
  }
  function onKey(e) {
    if (!['line', 'rect'].includes(T.tool)) return false;
    if (e.key === 'Escape') { T.pts = []; T.rectA = null; ctx.hint('Drawing cancelled.'); return true; }
    if (e.key === 'Enter' && T.tool === 'line' && T.pts.length >= 3) { finish(T.pts); return true; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && T.pts.length) { T.pts.pop(); return true; }
    return false;
  }
  function setTool(t) {
    T.tool = t; T.pts = []; T.rectA = null; T.cur = null; T.snap = null; T.guide = null;
    if (t === 'line' || t === 'rect' || t === 'move') { T.lastCreated = null; }
  }

  // SVG overlay (rubber band, snaps, labels)
  function overlay() {
    if (!['line', 'rect'].includes(T.tool)) return '';
    let h = '';
    const S = (p) => screenOf(p);
    const poly = T.tool === 'rect' ? (T.rectA && T.cur ? rectPoly(T.rectA, T.cur) : []) : [...T.pts, ...(T.cur ? [T.cur] : [])];
    if (poly.length >= 2) {
      const pts = poly.map((p) => { const s = S(p); return `${s.x},${s.y}`; }).join(' ');
      h += `<polygon points="${pts}" fill="rgba(42,120,214,.12)" stroke="none"/>`;
      h += `<polyline points="${pts}${T.tool === 'rect' ? ' ' + pts.split(' ')[0] : ''}" fill="none" stroke="#111" stroke-width="1.6"/>`;
    }
    if (T.guide && T.cur) {
      const a = S(T.guide.from), b = S([T.guide.from[0] + T.guide.dir[0] * 200, T.guide.from[1] + T.guide.dir[1] * 200]), c = S([T.guide.from[0] - T.guide.dir[0] * 200, T.guide.from[1] - T.guide.dir[1] * 200]);
      h += `<line x1="${c.x}" y1="${c.y}" x2="${b.x}" y2="${b.y}" stroke="${T.guide.col}" stroke-width="1" stroke-dasharray="5 4"/>`;
    }
    for (const p of T.pts) { const s = S(p); h += `<circle cx="${s.x}" cy="${s.y}" r="3.5" fill="#111"/>`; }
    if (T.rectA) { const s = S(T.rectA); h += `<circle cx="${s.x}" cy="${s.y}" r="3.5" fill="#111"/>`; }
    if (T.cur) {
      const s = S(T.cur);
      const col = T.snap?.kind === 'close' ? '#1a9e3a' : T.snap ? '#1a9e3a' : T.guide ? T.guide.col : '#2a78d6';
      h += `<circle cx="${s.x}" cy="${s.y}" r="5" fill="${col}" stroke="#fff" stroke-width="1.5"/>`;
      const label = T.snap?.kind === 'close' ? 'Close' : T.snap ? 'Endpoint' : T.guide ? `On ${T.guide.name} axis` : '';
      if (label) h += `<text class="lbl" x="${s.x + 10}" y="${s.y - 10}">${label}</text>`;
      const from = T.tool === 'line' ? T.pts[T.pts.length - 1] : null;
      if (from) { const a = S(from); h += `<text class="lbl" x="${(a.x + s.x) / 2 + 6}" y="${(a.y + s.y) / 2 + 14}">${fmt(Math.hypot(T.cur[0] - from[0], T.cur[1] - from[1]), 2)} m</text>`; }
      if (T.tool === 'rect' && T.rectA) h += `<text class="lbl" x="${s.x + 10}" y="${s.y + 18}">${fmt(Math.abs(T.cur[0] - T.rectA[0]), 2)} × ${fmt(Math.abs(T.cur[1] - T.rectA[1]), 2)} m</text>`;
    }
    return h;
  }

  // ---------------------------------------------------------------- Entity Info + neighbour list
  function entityHtml(idx) {
    const c = state.model.context[idx];
    if (!c) return '';
    const m = contextMetrics(state.model, c);
    return `<div class="sub" style="margin-top:0">${bi('鄰棟建築', 'Neighbouring building')}</div><div class="kv">
      <div>${bi('名稱', 'Name')}</div><div><input type="text" data-cx="name" value="${esc(c.name)}"></div>
      <div>${bi('高度 (m)', 'Height (m)')}</div><div><input type="number" step="0.5" min="0.5" data-cx="height" value="${c.height}"></div>
      <div>${bi('基地高程 (m)', 'Base level (m)')}</div><div><input type="number" step="0.1" data-cx="base" value="${c.base}"></div>
      <div>${bi('納入模擬', 'Simulate')}</div><div><label><input type="checkbox" data-cx="enabled" ${c.enabled !== false ? 'checked' : ''}> ${bi('作為遮蔽物', 'as shading')}</label></div>
      <div>${bi('平面面積', 'Footprint')}</div><div>${fmt(m?.area, 0)} m² · ${c.poly.length} ${bi('頂點', 'vertices')}</div>
      <div>${bi('與目標建築距離', 'Distance to target')}</div><div><b>${fmt(m?.distance, 2)} m</b>${m?.distance === 0 ? ` <span class="badge err">${bi('重疊', 'overlaps')}</span>` : ''}</div>
      <div>${bi('高度／距離 H/D', 'Height / distance H/D')}</div><div>${m && isFinite(m.HD) ? fmt(m.HD, 2) : '–'}</div>
      <div>${bi('遮蔽仰角', 'Obstruction angle')}</div><div>${fmt(m?.angle, 1)}° ${bi('（由目標建築地面層量測）', '(from the target building’s ground level)')}</div>
      <div>${bi('頂部 vs 目標頂部', 'Top vs target top')}</div><div>${fmt(m?.top, 1)} m / ${fmt(m?.targetTop, 1)} m</div></div>
      <div class="sub">${bi('移動', 'Move')}</div>
      <div class="row nowrap"><span class="small">ΔX</span><input type="number" step="0.5" data-mv="x" value="0" style="width:70px"><span class="small">ΔY</span><input type="number" step="0.5" data-mv="y" value="0" style="width:70px"><button class="btn small" data-mvgo>${bi('套用', 'Apply')}</button></div>
      <div class="row"><button class="btn small" data-cxdup>${bi('複製', 'Duplicate')}</button><button class="btn small" data-cxdel>${bi('刪除', 'Delete')}</button></div>
      <p class="muted small">${bi('以推/拉 (P) 拖曳屋頂可改變高度、拖曳牆面可移動立面；移動工具 (M) 可拖曳整棟。', 'Push/Pull (P) the roof to change the height or a wall to move that facade; Move (M) drags the whole building.')}</p>`;
  }
  function bindEntity(box, idx) {
    const c = state.model.context[idx];
    const commit = (fn) => { ctx.pushUndo(); fn(); ctx.refresh(); ctx.select({ kind: 'context', idx }); };
    box.querySelectorAll('[data-cx]').forEach((el) => (el.onchange = () => commit(() => {
      const k = el.dataset.cx;
      c[k] = el.type === 'checkbox' ? el.checked : k === 'name' ? el.value : Math.max(k === 'height' ? 0.5 : -100, +el.value);
      if (k === 'height') ui.lastHeight = c.height;
    })));
    box.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
    const go = box.querySelector('[data-mvgo]');
    if (go) go.onclick = () => commit(() => { const dx = +box.querySelector('[data-mv="x"]').value, dy = +box.querySelector('[data-mv="y"]').value; c.poly = c.poly.map(([x, y]) => [x + dx, y + dy]); });
    box.querySelector('[data-cxdup]').onclick = () => { ctx.pushUndo(); const d = JSON.parse(JSON.stringify(c)); d.name += ' copy'; d.poly = d.poly.map(([x, y]) => [x + 5, y - 5]); state.model.context.push(d); ctx.refresh(); ctx.select({ kind: 'context', idx: state.model.context.length - 1 }); };
    box.querySelector('[data-cxdel]').onclick = () => { ctx.pushUndo(); state.model.context.splice(idx, 1); ctx.refresh(); ctx.select(null); };
  }
  function listHtml() {
    const list = state.model?.context || [];
    if (!list.length) return `<p class="muted small">${bi('尚無鄰棟建築。使用工具列的「線條 (L)」或「矩形 (R)」在地面繪製平面，再設定高度。', 'No neighbouring buildings yet. Draw a footprint on the ground with Line (L) or Rectangle (R) in the toolbar, then set its height.')}</p>`;
    return `<table class="mat"><thead><tr><th></th><th>${bi('名稱', 'Name')}</th><th class="n">H m</th><th class="n">${bi('距離', 'Dist.')} m</th><th class="n">H/D</th><th class="n">${bi('仰角', 'Angle')}</th></tr></thead><tbody>${list.map((c, i) => {
      const m = contextMetrics(state.model, c);
      return `<tr data-ci="${i}"><td><input type="checkbox" data-cen="${i}" ${c.enabled !== false ? 'checked' : ''}></td><td>${esc(c.name)}</td><td class="n">${fmt(c.height, 1)}</td><td class="n">${fmt(m?.distance, 1)}</td><td class="n">${m && isFinite(m.HD) ? fmt(m.HD, 2) : '–'}</td><td class="n">${fmt(m?.angle, 0)}°</td></tr>`;
    }).join('')}</tbody></table>`;
  }
  function bindList(box) {
    box.querySelectorAll('[data-cen]').forEach((cb) => (cb.onchange = () => { ctx.pushUndo(); state.model.context[+cb.dataset.cen].enabled = cb.checked; ctx.refresh(); }));
    box.querySelectorAll('tr[data-ci]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.matches('input')) ctx.select({ kind: 'context', idx: +tr.dataset.ci }); }));
  }

  return { setTool, onDown, onMove, onUp, onDblClick, onKey, onVcb, overlay, entityHtml, bindEntity, listHtml, bindList, get drawing() { return T.pts.length > 0 || !!T.rectA; } };
}
const $ = (s) => document.querySelector(s);
