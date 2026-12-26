/** Scène 3D générique pour les plugins : des points (avec étiquette, couleur, taille), des liens, un clic qui zoome et sélectionne, orbite à la souris. three.js, étiquettes en HTML (compatible CSP). */
import * as THREE from 'three';
import { dust } from './glow';
import { createStage, orb, dropOrb, mist } from './stage3d';
import { declutter, governor, textWidth, type LabelBox } from './perf3d';
export interface P3 { id: string; label: string; x: number; y: number; z: number; color?: number; size?: number; sub?: string }
export interface L3 { from: string; to: string; color?: number }
export interface Graph3 { points: P3[]; links: L3[]; selected?: string }
export interface Handle3 { set(g: Graph3): void; focus(id: string | null): void; dispose(): void }
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

/** Cadrage : centre et rayon d'un nuage de points. */
export function bounds(pts: { x: number; y: number; z: number }[]): { c: [number, number, number]; r: number } {
  if (!pts.length) return { c: [0, 0, 0], r: 5 };
  const n = pts.length, c: [number, number, number] = [pts.reduce((a, p) => a + p.x, 0) / n, pts.reduce((a, p) => a + p.y, 0) / n, pts.reduce((a, p) => a + p.z, 0) / n];
  return { c, r: Math.max(3, ...pts.map((p) => Math.hypot(p.x - c[0], p.y - c[1], p.z - c[2]))) };
}
export function mount3(host: HTMLElement, g0: Graph3, onPick: (id: string) => void): Handle3 {
  let g = g0;
  const w = (): number => Math.max(200, host.clientWidth), h = (): number => Math.max(200, host.clientHeight);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(w(), h());
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';
  const labels = document.createElement('div'); labels.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;font:12px "VA Mono",monospace;letter-spacing:.04em';
  if (!host.style.position) host.style.position = 'relative'; host.append(renderer.domElement, labels);
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x000000, 0.03);
  const cam = new THREE.PerspectiveCamera(50, w() / h(), 0.1, 400);
  const fx = createStage(host, renderer, scene, cam);
  const target = new THREE.Vector3(), tTarget = new THREE.Vector3(); let dist = 20, tDist = 20, yaw = 0.6, pitch = 0.35;
  const group = new THREE.Group(); scene.add(group); const geo = new THREE.SphereGeometry(1, 18, 12);
  let meshes = new Map<string, THREE.Mesh>(), els = new Map<string, HTMLDivElement>(), lines: THREE.LineSegments | null = null, mists: THREE.Sprite[] = [], hover = '', sel = g.selected ?? '';
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), proj = new THREE.Vector3();
  function build(): void {
    for (const o of [...group.children]) if (o.userData.dust) { group.remove(o); (o as THREE.Points).geometry.dispose(); ((o as THREE.Points).material as THREE.Material).dispose(); }
    for (const m of meshes.values()) { group.remove(m); dropOrb(m); } meshes = new Map(); els = new Map(); labels.textContent = '';
    for (const m of mists) { group.remove(m); m.material.dispose(); } mists = [];
    const degree = new Map<string, number>(); for (const l of g.links) for (const id of [l.from, l.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
    for (const p of [...g.points].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)).slice(0, 6)) { const m = mist(p.color ?? 0xdddddd, 6 + Math.min(8, degree.get(p.id) ?? 0)); m.position.set(p.x, p.y, p.z); group.add(m); mists.push(m); }
    for (const p of g.points) {
      const m = orb(geo, p.color ?? 0xdddddd); m.position.set(p.x, p.y, p.z); m.scale.setScalar(p.size ?? 0.5); m.userData.id = p.id; group.add(m); meshes.set(p.id, m);
      const e = document.createElement('div'); e.style.cssText = 'position:absolute;white-space:nowrap;transform:translate(-50%,0);text-shadow:0 0 4px #000,0 0 4px #000;color:#fff'; labels.append(e); els.set(p.id, e);
    }
    wire();
    if (g.points.length) { const b = bounds(g.points); const d = dust(b.c, b.r); d.userData.dust = true; group.add(d); }
  }
  /** Les liens : ceux du point sélectionné s'allument, les autres s'effacent. */
  function wire(): void {
    if (lines) { group.remove(lines); lines.geometry.dispose(); (lines.material as THREE.Material).dispose(); }
    const pos = new Map(g.points.map((p) => [p.id, p])), list = [];
    for (const l of g.links) { const a = pos.get(l.from), b = pos.get(l.to); if (a && b) list.push({ a: [a.x, a.y, a.z] as [number, number, number], b: [b.x, b.y, b.z] as [number, number, number], color: l.color ?? 0xb4c0dc, hot: l.from === sel || l.to === sel, alpha: sel ? 0.09 : 0.34 }); }
    lines = fx.filaments(list); group.add(lines);
  }
  /** Cadre tout : la distance est calculée pour que chaque point tienne dans l'image vue sous l'angle courant (une scène allongée remplit l'écran au lieu d'y flotter, petite). */
  function frameAll(): void {
    const b = bounds(g.points); tTarget.set(...b.c); if (!g.points.length) { tDist = 20; return; }
    const f = new THREE.Vector3(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)), rt = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), up = new THREE.Vector3().crossVectors(f, rt);
    const tv = Math.tan((cam.fov * Math.PI) / 360) * 0.9, th = tv * (w() / h()) * 0.86, q = new THREE.Vector3(); let d = 6;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; // centre de l'image = milieu de l'emprise vue de face (pas le barycentre)
    for (const p of g.points) { q.set(p.x - b.c[0], p.y - b.c[1], p.z - b.c[2]); const x = q.dot(rt), y = q.dot(up); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    tTarget.addScaledVector(rt, (x0 + x1) / 2).addScaledVector(up, (y0 + y1) / 2); b.c = [tTarget.x, tTarget.y, tTarget.z];
    for (const p of g.points) { q.set(p.x - b.c[0], p.y - b.c[1], p.z - b.c[2]); const z = q.dot(f); d = Math.max(d, z + Math.abs(q.dot(rt)) / th + 1, z + Math.abs(q.dot(up)) / tv + 1); }
    tDist = Math.min(120, d + 2);
  }
  function focus(id: string | null): void {
    sel = id ?? ''; wire(); const p = id ? g.points.find((x) => x.id === id) : undefined;
    if (!p) { frameAll(); return; } tTarget.set(p.x, p.y, p.z);
    // zoom : assez près pour lire le point, assez loin pour voir ses voisins directs
    const near = g.links.filter((l) => l.from === p.id || l.to === p.id).map((l) => g.points.find((q) => q.id === (l.from === p.id ? l.to : l.from))).filter((q): q is P3 => !!q).map((q) => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z));
    tDist = Math.max(7, Math.min(40, near.length ? Math.max(...near) * 2.2 + 2 : 7));
  }
  const gov = governor((r) => fx.ratio(r), Math.min(2, window.devicePixelRatio || 1));
  function frame(): void {
    if (!host.isConnected) { raf = requestAnimationFrame(frame); return; }
    yaw += fx.drift(!!sel || !!hover || !!drag);
    const near = new Set<string>(sel ? [sel] : []); if (sel) for (const l of g.links) { if (l.from === sel) near.add(l.to); if (l.to === sel) near.add(l.from); }
    target.lerp(tTarget, 0.09); dist += (tDist - dist) * 0.09; (scene.fog as THREE.FogExp2).density = 0.6 / Math.max(12, dist); // le brouillard suit le cadrage : une grande scène vue de loin ne disparaît pas dans le noir
    cam.position.set(target.x + dist * Math.cos(pitch) * Math.sin(yaw), target.y + dist * Math.sin(pitch), target.z + dist * Math.cos(pitch) * Math.cos(yaw)); cam.lookAt(target);
    const boxes: LabelBox[] = [];
    for (const p of g.points) {
      const m = meshes.get(p.id) as THREE.Mesh, el = els.get(p.id) as HTMLDivElement; const on = p.id === sel, hv = p.id === hover;
      (m.material as THREE.MeshBasicMaterial).color.setHex(hv ? 0xffffff : p.color ?? 0xdddddd); m.scale.setScalar((p.size ?? 0.5) * (on ? 1.5 : 1)); (m.material as THREE.MeshBasicMaterial).opacity = !sel || near.has(p.id) || hv ? 1 : 0.22;
      proj.copy(m.position).project(cam); if (proj.z > 1) { el.style.display = 'none'; continue; }
      el.style.display = 'block'; el.style.left = `${(proj.x * 0.5 + 0.5) * w()}px`; el.style.top = `${(-proj.y * 0.5 + 0.5) * h() + 6 + (m.scale.x / Math.max(0.1, cam.position.distanceTo(m.position) * Math.tan((cam.fov * Math.PI) / 360))) * h() / 2}px`; el.style.fontWeight = on ? '700' : '400'; el.style.opacity = on || hv || !sel ? '1' : '.55'; // étiquette sous la sphère, quelle que soit sa taille à l'écran
      el.innerHTML = esc(p.label) + (p.sub ? `<span style="opacity:.6"> ${esc(p.sub)}</span>` : '');
      boxes.push({ el, x: parseFloat(el.style.left), y: parseFloat(el.style.top), w: textWidth(p.label + (p.sub ? ` ${p.sub}` : '')), h: 14, prio: (on ? 3 : hv ? 2 : 0) + 1 / (1 + cam.position.distanceTo(m.position)) });
    }
    declutter(boxes); gov(performance.now());
    const ms = meshes.get(sel), mh = hover !== sel ? meshes.get(hover) : undefined; fx.mark(0, ms ? ms.position : null, ms?.scale.x); fx.mark(1, mh ? mh.position : null, mh?.scale.x);
    fx.render(target); raf = requestAnimationFrame(frame);
  }
  let raf = 0, drag: { x: number; y: number; moved: number } | null = null; const dom = renderer.domElement;
  const pick = (ev: PointerEvent): string | null => { const r = dom.getBoundingClientRect(); mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, cam); const hit = ray.intersectObjects([...meshes.values()])[0]; return hit ? (hit.object.userData.id as string) : null; };
  dom.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; dom.setPointerCapture(e.pointerId); });
  dom.addEventListener('pointermove', (e) => { if (drag) { yaw -= (e.clientX - drag.x) * 0.006; pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - drag.y) * 0.006)); drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; } else { hover = pick(e) ?? ''; dom.style.cursor = hover ? 'pointer' : 'grab'; } });
  dom.addEventListener('pointerup', (e) => { const moved = drag?.moved ?? 0; drag = null; if (moved < 5) { const p = pick(e); if (p) { focus(p); onPick(p); } } });
  dom.addEventListener('wheel', (e) => { e.preventDefault(); tDist = Math.max(2.5, Math.min(150, tDist * (e.deltaY > 0 ? 1.12 : 0.89))); }, { passive: false });
  dom.addEventListener('dblclick', () => { focus(null); onPick(''); });
  const ro = new ResizeObserver(() => { renderer.setSize(w(), h()); cam.aspect = w() / h(); cam.updateProjectionMatrix(); fx.size(w(), h()); }); ro.observe(host);
  build(); frameAll(); target.copy(tTarget); dist = tDist * 1.45; if (sel) focus(sel); raf = requestAnimationFrame(frame);
  return {
    set(next) { g = next; build(); if (sel && !g.points.some((p) => p.id === sel)) sel = ''; if (g.selected !== undefined && g.selected !== sel) focus(g.selected || null); },
    focus,
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); for (const m of meshes.values()) dropOrb(m); for (const m of mists) m.material.dispose(); if (lines) { lines.geometry.dispose(); (lines.material as THREE.Material).dispose(); } fx.dispose(); geo.dispose(); renderer.dispose(); dom.remove(); labels.remove(); },
  };
}
