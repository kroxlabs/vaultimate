/** Petite scène 3D partagée par les plugins « brief » et « decisions » : points cliquables (couleur, taille, pulsation), liens colorés, repères (anneaux, couloirs), textes fixes. Clic = zoom + sélection ; double-clic = vue d'ensemble. three.js, étiquettes en HTML (compatible CSP). */
import * as THREE from 'three';
import { createStage, orb, dropOrb, mist } from '../stage3d';
import { clipLabel } from './label';

export interface SPoint { id: string; label: string; sub?: string; x: number; y: number; z: number; color: number; size: number; pulse?: boolean; big?: boolean; quiet?: boolean; up?: boolean }
export interface SLink { from: string; to: string; color: number; opacity?: number }
export interface SGuide { pts: [number, number, number][]; color: number; opacity: number; closed?: boolean }
export interface SText { text: string; x: number; y: number; z: number; color?: string }
export interface SGraph { points: SPoint[]; links: SLink[]; guides: SGuide[]; texts: SText[]; view?: { yaw: number; pitch: number } }
export interface SHandle { set(g: SGraph): void; dispose(): void }

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

/** Cadrage : centre et rayon. */
export function frameOf(pts: { x: number; y: number; z: number }[]): { c: [number, number, number]; r: number } {
  if (!pts.length) return { c: [0, 0, 0], r: 5 };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) { const v = [p.x, p.y, p.z]; for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], v[i]); hi[i] = Math.max(hi[i], v[i]); } }
  const c: [number, number, number] = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  return { c, r: Math.max(3, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2) };
}

/** `padRight` : largeur (px) couverte à droite par un panneau posé sur la scène ; le cadrage se fait dans le reste. */
export function mountScene(host: HTMLElement, g0: SGraph, onPick: (id: string) => void, getSel: () => string, padRight = 0): SHandle {
  let g = g0;
  const w = (): number => Math.max(200, host.clientWidth), h = (): number => Math.max(200, host.clientHeight);
  const pad = (): number => (w() > padRight * 2.2 ? padRight : 0);
  const offset = (): void => { const p = pad(); if (p) cam.setViewOffset(w(), h(), p / 2, 0, w(), h()); else cam.clearViewOffset(); };
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(w(), h());
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';
  const labels = document.createElement('div'); labels.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;font:12px "VA Mono",monospace;letter-spacing:.04em';
  if (!host.style.position) host.style.position = 'relative'; host.append(renderer.domElement, labels);
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x000000, 0.018);
  const cam = new THREE.PerspectiveCamera(48, w() / h(), 0.1, 500);
  const fx = createStage(host, renderer, scene, cam);
  let lines: THREE.LineSegments | null = null, mists: THREE.Sprite[] = [];
  const target = new THREE.Vector3(), tTarget = new THREE.Vector3(); let dist = 30, tDist = 30, yaw = g.view?.yaw ?? 0.5, pitch = g.view?.pitch ?? 0.45;
  const group = new THREE.Group(); scene.add(group); const geo = new THREE.SphereGeometry(1, 22, 14), ringGeo = new THREE.RingGeometry(1.25, 1.45, 40);
  let meshes = new Map<string, THREE.Mesh>(), halos = new Map<string, THREE.Mesh>(), els = new Map<string, HTMLDivElement>(), txt: HTMLDivElement[] = [], extra: THREE.Object3D[] = [];
  let hover = '', sel = getSel();
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), proj = new THREE.Vector3(), t0 = performance.now();
  const lbl = (): HTMLDivElement => { const e = document.createElement('div'); e.style.cssText = 'position:absolute;white-space:nowrap;transform:translate(-50%,0);text-shadow:0 0 4px #000,0 0 4px #000,0 0 2px #000;color:#fff'; labels.append(e); return e; };
  function clear(): void {
    for (const m of meshes.values()) { group.remove(m); dropOrb(m); }
    for (const m of mists) { group.remove(m); m.material.dispose(); } mists = [];
    if (lines) { group.remove(lines); lines.geometry.dispose(); (lines.material as THREE.Material).dispose(); lines = null; }
    for (const m of halos.values()) { group.remove(m); (m.material as THREE.Material).dispose(); }
    for (const o of extra) { group.remove(o); const l = o as THREE.Line; l.geometry.dispose(); (l.material as THREE.Material).dispose(); }
    meshes = new Map(); halos = new Map(); els = new Map(); txt = []; extra = []; labels.textContent = '';
  }
  function build(): void {
    clear();
    for (const gd of g.guides) {
      const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(gd.pts.flat(), 3));
      const mat = new THREE.LineBasicMaterial({ color: gd.color, transparent: true, opacity: gd.opacity }); const l = gd.closed ? new THREE.LineLoop(bg, mat) : new THREE.Line(bg, mat); group.add(l); extra.push(l);
    }
    wire();
    for (const p of g.points) {
      const m = orb(geo, p.color); if (p.big || p.pulse) { const n = mist(p.color, p.size * 14, 0.11); n.position.set(p.x, p.y, p.z); group.add(n); mists.push(n); } m.position.set(p.x, p.y, p.z); m.scale.setScalar(p.size); m.userData.id = p.id; group.add(m); meshes.set(p.id, m);
      if (p.pulse) { const hm = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: p.color, transparent: true, side: THREE.DoubleSide, depthWrite: false })); hm.position.copy(m.position); group.add(hm); halos.set(p.id, hm); }
      els.set(p.id, lbl());
    }
    for (const t of g.texts) { const e = lbl(); e.style.color = t.color ?? '#8a8a8a'; e.style.fontSize = '11px'; e.style.letterSpacing = '.14em'; e.textContent = t.text; e.dataset.x = String(t.x); e.dataset.y = String(t.y); e.dataset.z = String(t.z); txt.push(e); }
  }
  function wire(): void {
    if (lines) { group.remove(lines); lines.geometry.dispose(); (lines.material as THREE.Material).dispose(); }
    const pos = new Map(g.points.map((p) => [p.id, p])), list = [];
    for (const l of g.links) { const a = pos.get(l.from), b = pos.get(l.to); if (!a || !b) continue; list.push({ a: [a.x, a.y, a.z] as [number, number, number], b: [b.x, b.y, b.z] as [number, number, number], color: l.color, hot: l.from === sel || l.to === sel, alpha: (l.opacity ?? 1) * (sel ? 0.14 : 0.48) }); }
    lines = fx.filaments(list); group.add(lines);
  }
  /** Tout voir : la plus petite distance à laquelle chaque point (et chaque texte) tient dans la partie visible, vue sous l'angle courant. */
  function frameAll(): void {
    const all = [...g.points, ...g.texts]; const b = frameOf(all); tTarget.set(...b.c);
    const back = new THREE.Vector3(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)), right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), back).normalize(), up = new THREE.Vector3().crossVectors(back, right);
    const tv = Math.tan((24 * Math.PI) / 180) * 0.86, th = tv * ((w() - pad()) / h()) * 0.92; let d = 6; const v = new THREE.Vector3();
    for (const p of all) { v.set(p.x - b.c[0], p.y - b.c[1], p.z - b.c[2]); const zb = v.dot(back); d = Math.max(d, zb + Math.abs(v.dot(right)) / th + 1, zb + Math.abs(v.dot(up)) / tv + 1); }
    tDist = Math.min(200, d);
  }
  function focus(id: string): void {
    sel = id; wire(); const p = id ? g.points.find((x) => x.id === id) : undefined;
    if (!p) { frameAll(); return; } tTarget.set(p.x, p.y, p.z); tDist = Math.max(15, Math.min(24, frameOf(g.points).r));
  }
  const place = (el: HTMLDivElement, v: THREE.Vector3, dy: number): boolean => {
    proj.copy(v).project(cam); if (proj.z > 1 || Math.abs(proj.x) > 1.2 || Math.abs(proj.y) > 1.2) { el.style.display = 'none'; return false; }
    el.style.display = 'block'; el.style.left = `${(proj.x * 0.5 + 0.5) * w()}px`; el.style.top = `${(-proj.y * 0.5 + 0.5) * h() + dy}px`; return true;
  };
  /** Rayon d'un point à l'écran, en pixels : l'étiquette se pose juste à côté, quelle que soit sa taille. */
  const onScreen = (m: THREE.Mesh): number => (m.scale.x / Math.max(0.1, cam.position.distanceTo(m.position) * Math.tan((cam.fov * Math.PI) / 360))) * h() / 2;
  function frame(): void {
    const want = getSel(); if (want !== sel) focus(want);
    target.lerp(tTarget, 0.09); dist += (tDist - dist) * 0.09; (scene.fog as THREE.FogExp2).density = 0.5 / Math.max(18, dist);
    cam.position.set(target.x + dist * Math.cos(pitch) * Math.sin(yaw), target.y + dist * Math.sin(pitch), target.z + dist * Math.cos(pitch) * Math.cos(yaw)); cam.lookAt(target);
    yaw += fx.drift(!!sel || !!hover || !!drag, g.view ? 'sway' : 'turn');
    const k = (performance.now() - t0) / 1000;
    for (const p of g.points) {
      const m = meshes.get(p.id) as THREE.Mesh, el = els.get(p.id) as HTMLDivElement, on = p.id === sel, hv = p.id === hover;
      (m.material as THREE.MeshBasicMaterial).color.setHex(hv ? 0xffffff : p.color); (m.material as THREE.MeshBasicMaterial).opacity = sel && !on && p.quiet ? 0.35 : 1;
      m.scale.setScalar(p.size * (on ? 1.35 : 1));
      const hm = halos.get(p.id); if (hm) { const f = (k * 0.9 + p.x * 0.01) % 1; hm.scale.setScalar(p.size * (1 + f * 1.6)); (hm.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - f); hm.quaternion.copy(cam.quaternion); }
      const show = !p.quiet || on || hv || p.big;
      if (!show || !place(el, m.position, p.up ? -(20 + onScreen(m)) : 5 + onScreen(m))) { el.style.display = 'none'; continue; }
      el.style.fontWeight = on || p.big ? '700' : '400'; el.style.fontSize = p.big ? '15px' : '12px'; el.style.opacity = on || hv || !sel ? '1' : '.6';
      const html = esc(p.label) + (p.sub ? `<span style="opacity:.6"> ${esc(p.sub)}</span>` : ''); if (el.innerHTML !== html) el.innerHTML = html;
    }
    for (const e of txt) place(e, new THREE.Vector3(Number(e.dataset.x), Number(e.dataset.y), Number(e.dataset.z)), 0);
    const ms = meshes.get(sel), mh = hover !== sel ? meshes.get(hover) : undefined; fx.mark(0, ms ? ms.position : null, ms?.scale.x); fx.mark(1, mh ? mh.position : null, mh?.scale.x);
    fx.render(target); raf = requestAnimationFrame(frame);
  }
  let raf = 0, drag: { x: number; y: number; moved: number } | null = null; const dom = renderer.domElement;
  const pick = (ev: PointerEvent): string | null => { const r = dom.getBoundingClientRect(); mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, cam); const hit = ray.intersectObjects([...meshes.values()])[0]; return hit ? (hit.object.userData.id as string) : null; };
  dom.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; dom.setPointerCapture(e.pointerId); });
  dom.addEventListener('pointermove', (e) => { if (drag) { yaw -= (e.clientX - drag.x) * 0.006; pitch = Math.max(-1.3, Math.min(1.4, pitch + (e.clientY - drag.y) * 0.006)); drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; } else { hover = pick(e) ?? ''; dom.style.cursor = hover ? 'pointer' : 'grab'; } });
  dom.addEventListener('pointerup', (e) => { const moved = drag?.moved ?? 0; drag = null; if (moved < 5) { const p = pick(e); if (p) { focus(p); onPick(p); } } });
  dom.addEventListener('wheel', (e) => { e.preventDefault(); tDist = Math.max(3, Math.min(180, tDist * (e.deltaY > 0 ? 1.12 : 0.89))); }, { passive: false });
  dom.addEventListener('dblclick', () => { focus(''); onPick(''); });
  const ro = new ResizeObserver(() => { renderer.setSize(w(), h()); cam.aspect = w() / h(); offset(); cam.updateProjectionMatrix(); fx.size(w(), h()); }); ro.observe(host);
  offset(); cam.updateProjectionMatrix();
  build(); frameAll(); if (sel) focus(sel); target.copy(tTarget); dist = tDist * 1.45; raf = requestAnimationFrame(frame);
  return {
    set(next) { g = next; build(); if (sel && !g.points.some((p) => p.id === sel)) { sel = ''; frameAll(); } },
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); clear(); fx.dispose(); geo.dispose(); ringGeo.dispose(); renderer.dispose(); dom.remove(); labels.remove(); },
  };
}
