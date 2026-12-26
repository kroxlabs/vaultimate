/** Le schéma en 3D (three.js) : mêmes éléments et liens qu'en 2D, placés selon le type (étages, amas, couloirs). Glisser = tourner, molette = zoom, clic sur un élément = zoom dessus et détail ; double-clic dans le vide = tout voir. Étiquettes en HTML (compatible CSP). */
import * as THREE from 'three';
import { createStage, orb, glass, mist, curve, dropOrb } from './stage3d';
import { declutter, governor, textWidth, type LabelBox } from './perf3d';
import { AUTO, type SEdge, type SNode, type SType } from './schema';
import type { Lay } from './schemaLayout';
import { DATE_HEAD } from './schemaCanvas';

export interface SceneModel { type: SType; nodes: SNode[]; edges: SEdge[]; pos: Map<string, [number, number, number]>; lay: Lay; sel: string | null; sig: string }
export interface Scene3d { set(m: SceneModel): void; dispose(): void }
const C_HUMAN = 0xf2f2f2, C_AUTO = 0x7d7d7d, C_AGENT = 0xbdbdbd, C_SEL = 0xff8a1f;

export function mount3d(host: HTMLElement, onSelect: (sel: string | null) => void): Scene3d {
  const w = (): number => Math.max(200, host.clientWidth), h = (): number => Math.max(200, host.clientHeight);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(w(), h());
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab';
  const labels = document.createElement('div'); labels.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;font:12px "VA Sans",sans-serif';
  if (!host.style.position) host.style.position = 'relative'; host.style.background = '#000'; host.append(renderer.domElement, labels);
  const scene = new THREE.Scene(); scene.fog = new THREE.Fog(0x000000, 60, 160);
  const cam = new THREE.PerspectiveCamera(48, w() / h(), 0.1, 400);
  scene.add(new THREE.AmbientLight(0xffffff, 0.55)); const sun = new THREE.DirectionalLight(0xffffff, 0.9); sun.position.set(8, 14, 10); scene.add(sun);
  const fx = createStage(host, renderer, scene, cam, { bloom: 0.45 }); let wires: THREE.LineSegments | null = null;
  const target = new THREE.Vector3(), tTarget = new THREE.Vector3(); let dist = 30, tDist = 30, yaw = 0.5, pitch = 0.42, model: SceneModel | null = null, lastType = '';
  const group = new THREE.Group(); scene.add(group);
  const meshes = new Map<string, THREE.Mesh>(), els = new Map<string, HTMLDivElement>(), extras: THREE.Object3D[] = [], extraEls: { el: HTMLDivElement; p: THREE.Vector3 }[] = [];
  const geos = { box: new THREE.BoxGeometry(2.2, 0.9, 1.1), cube: new THREE.BoxGeometry(1.8, 0.8, 1.8), ball: new THREE.SphereGeometry(0.5, 22, 16), cone: new THREE.ConeGeometry(0.16, 0.5, 10), dot: new THREE.SphereGeometry(0.2, 10, 8) };
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let hover = '';
  const clear = (): void => {
    for (const m of meshes.values()) { group.remove(m); dropOrb(m); } meshes.clear();
    if (wires) { group.remove(wires); wires.geometry.dispose(); (wires.material as THREE.Material).dispose(); wires = null; }
    for (const o of extras) { group.remove(o); o.traverse((q) => { const g = (q as THREE.Mesh).geometry; if (g && !Object.values(geos).includes(g as never)) g.dispose(); const mt = (q as THREE.Mesh).material as THREE.Material | undefined; mt?.dispose?.(); }); } extras.length = 0;
    labels.textContent = ''; els.clear(); extraEls.length = 0;
  };
  const colorOf = (n: SNode): number => (n.by === 'Vous' ? C_HUMAN : n.by === AUTO ? C_AUTO : C_AGENT);
  const label = (text: string, p: THREE.Vector3, css: string): void => { const el = document.createElement('div'); el.style.cssText = `position:absolute;white-space:nowrap;transform:translate(-50%,-50%);${css}`; el.textContent = text; labels.append(el); extraEls.push({ el, p }); };
  const liftOf = (type: SType): number => (type === 'carte' ? 0.12 : 0);
  /** Les liens : ceux de l'élément sélectionné s'allument, les autres s'effacent. */
  function wire(m: SceneModel): void {
    if (wires) { group.remove(wires); wires.geometry.dispose(); (wires.material as THREE.Material).dispose(); }
    const sel = m.sel ?? '', list = [];
    for (const e of m.edges) {
      const a = m.pos.get(e.from), b = m.pos.get(e.to); if (!a || !b) continue;
      const chosen = sel === `e:${e.id}`, hot = chosen || sel === `n:${e.from}` || sel === `n:${e.to}`;
      list.push({ a, b, color: chosen ? C_SEL : 0xcfd4e0, hot, alpha: sel ? 0.16 : e.by === AUTO ? 0.28 : 0.55 });
    }
    wires = fx.filaments(list, liftOf(m.type)); group.add(wires);
  }
  function build(m: SceneModel): void {
    clear();
    const geo = m.type === 'carte' ? geos.ball : m.type === 'archi' ? geos.cube : geos.box;
    for (const n of m.nodes) {
      const p = m.pos.get(n.id); if (!p) continue;
      const mesh = m.type === 'carte' ? orb(geo, colorOf(n)) : glass(geo, colorOf(n)); mesh.position.set(p[0], p[1], p[2]); mesh.userData.id = n.id; group.add(mesh); meshes.set(n.id, mesh);
      const glow = mist(colorOf(n), m.type === 'carte' ? 5 : 6.5, n.by === AUTO ? 0.07 : 0.11); glow.position.copy(mesh.position); group.add(glow); extras.push(glow);
      if (n.comments?.length) { const dot = new THREE.Mesh(geos.dot, new THREE.MeshBasicMaterial({ color: C_SEL })); dot.position.set(p[0] + 0.9, p[1] + 0.7, p[2]); group.add(dot); extras.push(dot); }
      const el = document.createElement('div'); el.style.cssText = 'position:absolute;white-space:nowrap;transform:translate(-50%,0);color:#fff;text-shadow:0 0 4px #000,0 0 4px #000,0 0 2px #000'; const txt = m.type === 'sequence' ? n.label.replace(DATE_HEAD, '') || n.label : n.label; el.textContent = txt.length > 34 ? txt.slice(0, 33) + '…' : txt; labels.append(el); els.set(n.id, el);
      if (m.type === 'flux') { const xs = [...new Set([...m.pos.values()].map((q) => q[0]))].sort((a, b) => a - b); if (xs.indexOf(p[0]) % 2) el.dataset.up = '1'; } // étiquettes alternées dessus / dessous
    }
    for (const e of m.edges) {
      const a = m.pos.get(e.from), b = m.pos.get(e.to); if (!a || !b) continue;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); if (len < 0.01) continue;
      // la flèche est posée sur la courbe, un peu avant l'arrivée, et orientée comme elle
      const pts = curve(a, b, liftOf(m.type), 40), i = Math.min(39, Math.round(40 * Math.max(0.5, 1 - 1.3 / len)));
      const cone = new THREE.Mesh(geos.cone, new THREE.MeshBasicMaterial({ color: m.sel === `e:${e.id}` ? C_SEL : 0xbbbbbb })); cone.position.set(...pts[i]); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...pts[i + 1]).sub(cone.position).normalize()); group.add(cone); extras.push(cone);
    }
    wire(m);
    // repères propres au type : étages (architecture), couloirs et axe du temps (séquence), noms des amas (carte)
    const pts = [...m.pos.values()]; if (!pts.length) return;
    const min = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i]))), max = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i])));
    const plane = (cx: number, y: number, cz: number, sx: number, sz: number, op: number): void => { const pl = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false })); pl.rotation.x = -Math.PI / 2; pl.position.set(cx, y, cz); group.add(pl); extras.push(pl); };
    if (m.type === 'archi') { const ys = [...new Set(pts.map((p) => p[1]))].sort((a, b) => b - a); ys.forEach((y, i) => { plane((min[0] + max[0]) / 2, y - 0.5, (min[2] + max[2]) / 2, max[0] - min[0] + 5, max[2] - min[2] + 5, 0.05); label(i === 0 ? 'ENTRÉES' : i === ys.length - 1 ? 'FONDATIONS' : `NIVEAU ${i + 1}`, new THREE.Vector3(min[0] - 5.5, y, (min[2] + max[2]) / 2), 'font:10px "VA Mono",monospace;letter-spacing:.14em;color:#8a8a8a'); }); }
    if (m.type === 'sequence') {
      const zs = [...new Set(pts.map((p) => p[2]))].sort((a, b) => a - b), laneNames = m.lay.lanes.map((l) => l.label);
      zs.forEach((z, i) => { plane((min[0] + max[0]) / 2, min[1] - 0.7, z, max[0] - min[0] + 6, 3.6, i % 2 ? 0.035 : 0.07); label(laneNames[i] ?? '', new THREE.Vector3(min[0] - 6.5, min[1] - 0.7, z), 'font:11px "VA Mono",monospace;letter-spacing:.08em;color:#bdbdbd'); });
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(min[0] - 1.5, min[1] - 0.7, max[2] + 3), new THREE.Vector3(max[0] + 2, min[1] - 0.7, max[2] + 3)]); const axis = new THREE.Line(g, new THREE.LineBasicMaterial({ color: C_SEL })); group.add(axis); extras.push(axis);
      label('TEMPS →', new THREE.Vector3(max[0] + 3.5, min[1] - 0.7, max[2] + 3), `font:10px "VA Mono",monospace;letter-spacing:.14em;color:#ff8a1f`);
      const xs = [...new Set(pts.map((p) => p[0]))].sort((a, b) => a - b); const T = m.lay.ticks.length; xs.forEach((x) => label(m.lay.ticks[Math.round(x / 6.5 + (T - 1) / 2)]?.label ?? '', new THREE.Vector3(x, min[1] - 0.7, max[2] + 4.2), 'font:10px "VA Mono",monospace;letter-spacing:.06em;color:#8a8a8a'));
    }
    if (m.type === 'carte') { const groups = new Map<string, number[][]>(); for (const n of m.nodes) { const p = m.pos.get(n.id); if (p && n.group) groups.set(n.group, [...(groups.get(n.group) ?? []), p]); } if (groups.size > 1) for (const [g, ps] of groups) { const c = [0, 1, 2].map((i) => ps.reduce((a, p) => a + p[i], 0) / ps.length); const top = Math.max(...ps.map((p) => p[1])); label(g.toUpperCase(), new THREE.Vector3(c[0], top + 2.2, c[2]), 'font:10px "VA Mono",monospace;letter-spacing:.14em;color:#8a8a8a'); } }
  }
  const bounds = (): { c: THREE.Vector3; r: number } => { const pts = [...meshes.values()].map((m) => m.position); if (!pts.length) return { c: new THREE.Vector3(), r: 8 }; const b = new THREE.Box3().setFromPoints(pts); const c = b.getCenter(new THREE.Vector3()); return { c, r: Math.max(5, b.getSize(new THREE.Vector3()).length() / 2) }; };
  /** Distance qui fait tenir tous les éléments dans le cadre, vus sous l'angle courant (étiquettes comprises, avec une marge). */
  const fitAll = (instant = false): void => {
    const { c } = bounds(); tTarget.copy(c);
    const back = new THREE.Vector3(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)), fwd = back.clone().negate();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(right, fwd);
    const tv = Math.tan((cam.fov * Math.PI) / 360) * 0.82, th = tv * (w() / h()) * 0.88; let need = 8;
    for (const m of meshes.values()) { const d = m.position.clone().sub(c); const z = d.dot(back); need = Math.max(need, z + (Math.abs(d.dot(right)) + 1.5) / th, z + (Math.abs(d.dot(up)) + 1.2) / tv); }
    tDist = Math.min(220, need); if (instant) { target.copy(tTarget); dist = tDist; }
  };
  const focusOn = (id: string): void => { const m = meshes.get(id); if (!m) return; tTarget.copy(m.position); tDist = 13; };
  const proj = new THREE.Vector3();
  let raf = 0;
  const gov = governor((r) => fx.ratio(r), Math.min(2, window.devicePixelRatio || 1));
  function frame(): void {
    yaw += fx.drift(!!model?.sel || !!hover || !!drag, model?.type === 'carte' ? 'turn' : 'sway');
    target.lerp(tTarget, 0.1); dist += (tDist - dist) * 0.1;
    cam.position.set(target.x + dist * Math.cos(pitch) * Math.sin(yaw), target.y + dist * Math.sin(pitch), target.z + dist * Math.cos(pitch) * Math.cos(yaw)); cam.lookAt(target);
    const sel = model?.sel ?? '', many = meshes.size > 70;
    const near = new Set<string>(); if (sel.startsWith('n:')) { const id = sel.slice(2); near.add(id); for (const e of model?.edges ?? []) { if (e.from === id) near.add(e.to); if (e.to === id) near.add(e.from); } }
    const boxes: LabelBox[] = [];
    for (const [id, m] of meshes) {
      const n = model?.nodes.find((x) => x.id === id); const mat = m.material as THREE.MeshBasicMaterial; const isSel = sel === `n:${id}`;
      mat.color.setHex(isSel ? C_SEL : id === hover ? 0xffffff : n ? colorOf(n) : C_AUTO); m.scale.setScalar(isSel ? 1.25 : 1);
      const el = els.get(id) as HTMLDivElement; proj.copy(m.position).project(cam);
      const d = cam.position.distanceTo(m.position); const show = proj.z < 1 && (!many || near.has(id) || id === hover || d < 24);
      if (!show) { el.style.display = 'none'; continue; }
      el.style.display = 'block'; el.style.left = `${(proj.x * 0.5 + 0.5) * w()}px`; el.style.top = `${(-proj.y * 0.5 + 0.5) * h() + (el.dataset.up ? -36 : model?.type === 'carte' ? 6 + (0.6 / (d * Math.tan((cam.fov * Math.PI) / 360))) * h() / 2 : 16)}px`;
      boxes.push({ el, x: parseFloat(el.style.left), y: parseFloat(el.style.top), w: textWidth(el.textContent ?? '', isSel ? 14 : 12), h: 15, prio: (isSel ? 3 : id === hover ? 2 : 0) + 1 / (1 + d) });
      el.style.opacity = String(Math.max(0.35, Math.min(1, 1.6 - d / 60))); el.style.fontWeight = isSel ? '700' : '400'; el.style.color = isSel ? '#ff8a1f' : '#fff'; el.style.fontSize = isSel ? '14px' : '12px';
    }
    for (const x of extraEls) { proj.copy(x.p).project(cam); if (proj.z > 1) { x.el.style.display = 'none'; continue; } x.el.style.display = 'block'; x.el.style.left = `${(proj.x * 0.5 + 0.5) * w()}px`; x.el.style.top = `${(-proj.y * 0.5 + 0.5) * h()}px`; }
    declutter(boxes); gov(performance.now());
    const ms = sel.startsWith('n:') ? meshes.get(sel.slice(2)) : undefined, mh = sel !== `n:${hover}` ? meshes.get(hover) : undefined; fx.mark(0, ms ? ms.position : null, 1.25); fx.mark(1, mh ? mh.position : null, 1.1);
    fx.render(target); raf = requestAnimationFrame(frame);
  }
  const dom = renderer.domElement; let drag: { x: number; y: number; moved: number } | null = null;
  const pick = (ev: PointerEvent | MouseEvent): string | null => { const r = dom.getBoundingClientRect(); mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, cam); const hit = ray.intersectObjects([...meshes.values()])[0]; return hit ? (hit.object.userData.id as string) : null; };
  dom.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; dom.setPointerCapture(e.pointerId); dom.style.cursor = 'grabbing'; });
  dom.addEventListener('pointermove', (e) => {
    if (drag) { yaw -= (e.clientX - drag.x) * 0.006; pitch = Math.max(-1.45, Math.min(1.45, pitch + (e.clientY - drag.y) * 0.006)); drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; }
    else { hover = pick(e) ?? ''; dom.style.cursor = hover ? 'pointer' : 'grab'; }
  });
  dom.addEventListener('pointerup', (e) => { const moved = drag?.moved ?? 0; drag = null; dom.style.cursor = 'grab'; if (moved < 5) { const p = pick(e); if (p) { focusOn(p); onSelect(`n:${p}`); } } });
  dom.addEventListener('dblclick', (e) => { if (!pick(e)) { fitAll(); onSelect(null); } });
  dom.addEventListener('wheel', (e) => { e.preventDefault(); tDist = Math.max(3, Math.min(220, tDist * (e.deltaY > 0 ? 1.12 : 0.89))); }, { passive: false });
  const ro = new ResizeObserver(() => { renderer.setSize(w(), h()); cam.aspect = w() / h(); cam.updateProjectionMatrix(); fx.size(w(), h()); }); ro.observe(host);
  raf = requestAnimationFrame(frame);
  return {
    set(m) {
      const rebuild = !model || model.sig !== m.sig || (model.sel !== m.sel && (model.sel?.startsWith('e:') || m.sel?.startsWith('e:')));
      const prevSel = model?.sel; model = m; if (rebuild) build(m); else if (prevSel !== m.sel) wire(m);
      if (lastType !== m.type) { lastType = m.type; yaw = m.type === 'sequence' ? 0.12 : m.type === 'flux' ? 0.08 : m.type === 'archi' ? 0.4 : 0.5; pitch = m.type === 'archi' ? 0.5 : m.type === 'carte' ? 0.42 : m.type === 'flux' ? 0.85 : 0.7; fitAll(true); }
      else if (m.sel !== prevSel && m.sel?.startsWith('n:')) focusOn(m.sel.slice(2));
    },
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); clear(); fx.dispose(); for (const g of Object.values(geos)) g.dispose(); renderer.dispose(); host.textContent = ''; },
  };
}
