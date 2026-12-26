/** Scène 3D des fonctionnalités : un clic zoome sur un point et en détaille les sous-points ; un clic sur un sous-point recommence. three.js, étiquettes en HTML (compatible CSP). */
import * as THREE from 'three';
import { createStage, orb, dropOrb, mist } from './stage3d';
import { find, layout3d, progress, statusOf, type FNode, type FStatus, type Placed } from './features';

const COLOR: Record<FStatus, number> = { fait: 0xf2f2f2, partiel: 0xbdbdbd, 'en-cours': 0xff8a1f, 'a-faire': 0x555555, bloque: 0xff3b30 };
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export interface FeatScene { setRoot(r: FNode): void; focus(path: string, instant?: boolean): void; dispose(): void }
/** Chemins visibles quand on est sur `focus` : ses ancêtres, lui, ses enfants (étiquetés) et ses petits-enfants (points seuls). */
export function visibleSet(placed: Placed[], focus: string): Map<string, 'ancetre' | 'focus' | 'enfant' | 'petit'> {
  const m = new Map<string, 'ancetre' | 'focus' | 'enfant' | 'petit'>(); const fd = focus ? focus.split('/').length : 0;
  for (const p of placed) {
    if (p.path === focus) m.set(p.path, 'focus');
    else if (focus === '' ? false : focus.startsWith(p.path + '/') || p.path === '') m.set(p.path, 'ancetre');
    else if (p.path.startsWith(focus ? focus + '/' : '')) { const d = p.path.split('/').length - fd; if (d === 1) m.set(p.path, 'enfant'); else if (d === 2) m.set(p.path, 'petit'); }
  }
  return m;
}

export function mountFeatures(host: HTMLElement, rootIn: FNode, onSelect: (path: string) => void, startPath = ''): FeatScene {
  let root = rootIn, focusPath = startPath, placed = layout3d(root);
  const w = (): number => Math.max(200, host.clientWidth), h = (): number => Math.max(200, host.clientHeight);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(w(), h());
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';
  const labels = document.createElement('div'); labels.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;font:12px "VA Mono",monospace;letter-spacing:.04em';
  if (!host.style.position) host.style.position = 'relative'; host.append(renderer.domElement, labels);
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x000000, 0.035);
  const cam = new THREE.PerspectiveCamera(50, w() / h(), 0.1, 300);
  const fx = createStage(host, renderer, scene, cam); let mists: THREE.Sprite[] = [];
  const target = new THREE.Vector3(), tTarget = new THREE.Vector3(); let dist = 22, tDist = 22, yaw = 0.6, pitch = 0.35;
  const group = new THREE.Group(); scene.add(group);
  const geo = new THREE.SphereGeometry(1, 20, 14); const meshes = new Map<string, THREE.Mesh>(); const els = new Map<string, HTMLDivElement>(); let lines: THREE.LineSegments | null = null;
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let hover = '';

  function build(): void {
    for (const m of meshes.values()) { group.remove(m); dropOrb(m); } meshes.clear(); labels.textContent = ''; els.clear();
    for (const m of mists) { group.remove(m); m.material.dispose(); } mists = [];
    for (const p of placed) {
      const n = find(root, p.path); if (!n) continue; const st = statusOf(n);
      const m = orb(geo, COLOR[st]); if (p.depth < 2) { const b = mist(COLOR[st], p.depth ? 8 : 15); b.position.set(p.x, p.y, p.z); group.add(b); mists.push(b); } m.position.set(p.x, p.y, p.z); m.scale.setScalar(p.r * (0.55 + 0.4 * progress(n))); m.userData.path = p.path; group.add(m); meshes.set(p.path, m);
      const e = document.createElement('div'); e.style.cssText = 'position:absolute;white-space:nowrap;transform:translate(-50%,0);text-shadow:0 0 4px #000,0 0 4px #000;color:#fff'; labels.append(e); els.set(p.path, e);
    }
    wire();
  }
  /** Les liens vers les sous-points du point courant s'allument ; le reste de l'arbre reste en fond. */
  function wire(): void {
    if (lines) { group.remove(lines); lines.geometry.dispose(); (lines.material as THREE.Material).dispose(); }
    const pos = new Map(placed.map((p) => [p.path, p])), vis = visibleSet(placed, focusPath), list = [];
    for (const p of placed) {
      if (p.path === '') continue; const parent = p.path.includes('/') ? p.path.slice(0, p.path.lastIndexOf('/')) : ''; const par = pos.get(parent); if (!par) continue;
      list.push({ a: [par.x, par.y, par.z] as [number, number, number], b: [p.x, p.y, p.z] as [number, number, number], color: 0xb8bcc8, hot: parent === focusPath && focusPath !== '', alpha: vis.has(p.path) ? (parent === focusPath ? 0.5 : 0.24) : 0.06 });
    }
    lines = fx.filaments(list); group.add(lines);
  }
  function focus(path: string, instant = false): void {
    focusPath = path; wire(); const p = placed.find((x) => x.path === path) ?? placed[0]; tTarget.set(p.x, p.y, p.z);
    const kids = placed.filter((x) => x.path.startsWith(path ? path + '/' : '') && x.path !== path && x.path.split('/').length - (path ? path.split('/').length : 0) <= 2);
    const rad = Math.max(3, ...kids.map((k) => Math.hypot(k.x - p.x, k.y - p.y, k.z - p.z))); tDist = Math.min(60, rad * 3.4 + 2);
    if (instant) { target.copy(tTarget); dist = tDist; } onSelect(path);
  }
  const proj = new THREE.Vector3();
  function frame(): void {
    yaw += fx.drift(!!hover || !!drag);
    target.lerp(tTarget, 0.09); dist += (tDist - dist) * 0.09; (scene.fog as THREE.FogExp2).density = 0.55 / Math.max(14, dist);
    cam.position.set(target.x + dist * Math.cos(pitch) * Math.sin(yaw), target.y + dist * Math.sin(pitch), target.z + dist * Math.cos(pitch) * Math.cos(yaw)); cam.lookAt(target);
    const vis = visibleSet(placed, focusPath);
    for (const [path, m] of meshes) {
      const k = vis.get(path); const mat = m.material as THREE.MeshBasicMaterial; m.visible = k !== undefined; mat.opacity = k === 'focus' || k === 'enfant' ? 1 : k === 'petit' ? 0.55 : 0.28; m.scale.setScalar(m.scale.x); mat.color.setHex(path === hover ? 0xffffff : COLOR[statusOf(find(root, path) as FNode)]);
      const el = els.get(path) as HTMLDivElement; const show = k === 'focus' || k === 'enfant' || k === 'ancetre' || path === hover;
      if (!show || !m.visible) { el.style.display = 'none'; continue; }
      proj.copy(m.position).project(cam); if (proj.z > 1) { el.style.display = 'none'; continue; }
      const n = find(root, path) as FNode; el.style.display = 'block'; el.style.left = `${(proj.x * 0.5 + 0.5) * w()}px`; el.style.top = `${(-proj.y * 0.5 + 0.5) * h() + 12 + m.scale.x * 8}px`; el.style.opacity = k === 'ancetre' ? '.45' : '1'; el.style.fontWeight = k === 'focus' ? '700' : '400'; el.style.fontSize = k === 'focus' ? '14px' : '12px';
      el.innerHTML = `${esc(n.title)}<span style="opacity:.6"> ${Math.round(progress(n) * 100)}%</span>`;
    }
    const ms = focusPath ? meshes.get(focusPath) : undefined, mh = hover !== focusPath ? meshes.get(hover) : undefined; fx.mark(0, ms ? ms.position : null, ms?.scale.x); fx.mark(1, mh?.visible ? mh.position : null, mh?.scale.x);
    fx.render(target); raf = requestAnimationFrame(frame);
  }
  let raf = 0, drag: { x: number; y: number; moved: number } | null = null;
  const dom = renderer.domElement;
  const pick = (ev: PointerEvent): string | null => {
    const r = dom.getBoundingClientRect(); mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, cam);
    const vis = visibleSet(placed, focusPath); const hit = ray.intersectObjects([...meshes.values()].filter((m) => m.visible && vis.has(m.userData.path as string)))[0];
    return hit ? (hit.object.userData.path as string) : null;
  };
  dom.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; dom.setPointerCapture(e.pointerId); });
  dom.addEventListener('pointermove', (e) => {
    if (drag) { yaw -= (e.clientX - drag.x) * 0.006; pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - drag.y) * 0.006)); drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; }
    else { hover = pick(e) ?? ''; dom.style.cursor = hover ? 'pointer' : 'grab'; }
  });
  dom.addEventListener('pointerup', (e) => { const moved = drag?.moved ?? 0; drag = null; if (moved < 5) { const p = pick(e); if (p !== null) focus(p); } });
  dom.addEventListener('wheel', (e) => { e.preventDefault(); tDist = Math.max(2.5, Math.min(70, tDist * (e.deltaY > 0 ? 1.12 : 0.89))); }, { passive: false });
  dom.addEventListener('dblclick', () => { const par = focusPath.includes('/') ? focusPath.slice(0, focusPath.lastIndexOf('/')) : ''; if (focusPath) focus(par); });
  const ro = new ResizeObserver(() => { renderer.setSize(w(), h()); cam.aspect = w() / h(); cam.updateProjectionMatrix(); fx.size(w(), h()); }); ro.observe(host);
  build(); focus(focusPath, true); dist = tDist * 1.45; raf = requestAnimationFrame(frame);
  return {
    setRoot(r) { root = r; placed = layout3d(root); build(); if (!find(root, focusPath)) focusPath = ''; focus(focusPath, true); },
    focus,
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); for (const m of meshes.values()) dropOrb(m); for (const m of mists) m.material.dispose(); if (lines) { lines.geometry.dispose(); (lines.material as THREE.Material).dispose(); } fx.dispose(); geo.dispose(); renderer.dispose(); dom.remove(); labels.remove(); },
  };
}
