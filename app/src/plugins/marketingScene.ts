/** Galaxie de contenu (3D) : x = temps, une allée par plateforme, hauteur = vues (log) pour les contenus publiés ; contours = pas encore publiés, par étape.
 *  Campagnes = constellations colorées, forme = format, orange = trou de cadence. three.js, étiquettes en HTML (compatible CSP). */
import * as THREE from 'three';
import { createStage, mist } from '../stage3d';
import type { Scene3 } from '../kit';
import { layout3, views, whenOf, kfmt, dayNum, addDays, STATUS_LABEL, PLATFORM_LABEL, STAGE_Y, X_PER_DAY, type MktState, type Pt3, type Format, type Piece } from './marketing';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
export const CAMPAIGN_COLORS = [0x8fb8ff, 0x8fe3c0, 0xd3a8ff, 0xf2df9a, 0xff9fbf, 0x9fe8f2];
const ORANGE = 0xff8a1f;
const short = (s: string, n = 40): string => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function mountMarketing(host: HTMLElement, s0: MktState, act: (action: string, arg: string) => void): Scene3 {
  let st = s0;
  const w = (): number => Math.max(200, host.clientWidth), h = (): number => Math.max(200, host.clientHeight);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(w(), h());
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';
  const labels = document.createElement('div'); labels.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;font:12px "VA Mono",monospace;letter-spacing:.03em';
  if (!host.style.position) host.style.position = 'relative'; host.append(renderer.domElement, labels);
  const scene = new THREE.Scene(); scene.fog = new THREE.Fog(0x000000, 40, 110);
  scene.add(new THREE.AmbientLight(0xffffff, 0.75)); const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(6, 14, 10); scene.add(sun); const rim = new THREE.DirectionalLight(0x9fb4ff, 0.5); rim.position.set(-8, 4, -10); scene.add(rim);
  const cam = new THREE.PerspectiveCamera(42, w() / h(), 0.1, 400);
  const fx = createStage(host, renderer, scene, cam, { bloom: 0.55 });
  const target = new THREE.Vector3(), tTarget = new THREE.Vector3(); let dist = 40, tDist = 40, yaw = -0.05, pitch = 0.3;
  const GEO: Record<Format, THREE.BufferGeometry> = { 'face-camera': new THREE.SphereGeometry(1, 24, 16), ecran: new THREE.BoxGeometry(1.45, 1.45, 1.45), montage: new THREE.OctahedronGeometry(1.3), tendance: new THREE.TetrahedronGeometry(1.45), carrousel: new THREE.CylinderGeometry(1.1, 1.1, 0.55, 6), autre: new THREE.DodecahedronGeometry(1.15) };
  const EDGE: Record<string, THREE.EdgesGeometry> = {}; for (const k of Object.keys(GEO)) EDGE[k] = new THREE.EdgesGeometry(GEO[k as Format], 1);
  const echoGeo = new THREE.SphereGeometry(1, 12, 8);
  let group = new THREE.Group(); scene.add(group);
  let pickables: THREE.Object3D[] = [], spin: THREE.Object3D[] = [], byPiece = new Map<string, { obj: THREE.Object3D; pt: Pt3 }>();
  type Lab = { pos: THREE.Vector3; el: HTMLDivElement; piece?: string; always?: boolean; prio?: number; bw?: number; bh?: number };
  let labs: Lab[] = []; let hover = '', lastSel = '\u0000'; let L = layout3(st, Date.now()); let pieceOf = new Map<string, Piece>();
  const colorOf = (campaign: string): number => { const i = st.campaigns.findIndex((c) => c.id === campaign); return i < 0 ? 0xf2f2f2 : CAMPAIGN_COLORS[i % CAMPAIGN_COLORS.length]; };
  const disposeGroup = (g: THREE.Object3D): void => { g.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry && !Object.values(GEO).includes(m.geometry) && !Object.values(EDGE).includes(m.geometry as THREE.EdgesGeometry) && m.geometry !== echoGeo) m.geometry.dispose(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => x.dispose()); }); };
  const line = (pts: number[], color: number, opacity: number, dashed = false): THREE.Line => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const m = dashed ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.35, gapSize: 0.25 }) : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    const l = new THREE.Line(g, m); if (dashed) l.computeLineDistances(); group.add(l); return l;
  };
  const segs = (pts: number[], color: number, opacity: number): void => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity }))); };
  const label = (x: number, y: number, z: number, html: string, css: string, extra: Partial<Lab> = {}): void => { const el = document.createElement('div'); el.style.cssText = `position:absolute;white-space:nowrap;transform:translate(-50%,-50%);text-shadow:0 0 4px #000,0 0 6px #000;${css}`; el.innerHTML = html; labels.append(el); labs.push({ pos: new THREE.Vector3(x, y, z), el, ...extra }); };

  function build(): void {
    disposeGroup(group); scene.remove(group); group = new THREE.Group(); scene.add(group); labels.textContent = ''; labs = []; pickables = []; spin = []; byPiece = new Map();
    const now = Date.now(); L = layout3(st, now); pieceOf = new Map(st.pieces.map((p) => [p.id, p]));
    const zs = L.lanes.map((l) => l.z), zMin = Math.min(...zs) - 2.2, zMax = Math.max(...zs) + 2.2, x0 = L.minX - 1.5, x1 = L.backlogX + 5.5;
    // sol : allées, semaines, aujourd'hui
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, zMax - zMin), new THREE.MeshBasicMaterial({ color: 0x0b0b0b, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    floor.rotation.x = -Math.PI / 2; floor.position.set((x0 + x1) / 2, -0.02, (zMin + zMax) / 2); group.add(floor);
    const lane: number[] = []; for (const l of L.lanes) { lane.push(x0, 0, l.z, x1, 0, l.z); label(x0 - 0.4, 0, l.z, esc(PLATFORM_LABEL[l.platform]), 'color:#cfcfcf;font-size:12px;text-transform:uppercase;letter-spacing:.12em;transform:translate(-100%,-50%)', { always: true, prio: 1 }); }
    segs(lane, 0x3a3a3a, 0.9);
    const wk: number[] = []; const today = L.today; const dow = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7;
    for (let d = -dow - 7 * 12; d <= Math.ceil(L.maxX / X_PER_DAY) + 7; d += 7) { const x = d * X_PER_DAY; if (x < x0 || x > L.maxX + 0.5) continue; wk.push(x, 0, zMin, x, 0, zMax); const dd = addDays(today, d); const dt = new Date(dd + 'T00:00:00Z'); label(x, 0, zMax + 0.9, `${dt.getUTCDate()}/${dt.getUTCMonth() + 1}`, 'color:#6a6a6a;font-size:10px', { always: true, prio: 5 }); }
    segs(wk, 0x222222, 1);
    line([0, 0, zMin, 0, 0, zMax], 0xffffff, 0.8); line([0, 0, zMin, 0, 12.5, zMin], 0xffffff, 0.35, true);
    label(0, 12.9, zMin, 'AUJOURD\'HUI', 'color:#fff;font-size:11px;letter-spacing:.14em', { always: true, prio: 1 });
    // axe des vues (au fond)
    const yt: number[] = []; for (const v of L.vTicks) { const y = L.yOfViews(v); yt.push(x0, y, zMin, 0, y, zMin); label(x0 - 0.3, y, zMin, `${esc(kfmt(v))} vues`, 'color:#8a8a8a;font-size:11px;transform:translate(-100%,-50%)', { always: true }); }
    segs(yt, 0x2c2c2c, 1);
    // étapes du pipeline (repères à droite d'aujourd'hui)
    for (const [k, y] of Object.entries(STAGE_Y)) label(L.backlogX + 5.6, y as number, zMin, esc(STATUS_LABEL[k as keyof typeof STATUS_LABEL]), 'color:#6f6f6f;font-size:10px;text-transform:uppercase;letter-spacing:.1em;transform:translate(0,-50%)', { always: true });
    label(L.backlogX + 1.6, 0, zMax + 0.9, 'SANS DATE', 'color:#7a7a7a;font-size:11px;letter-spacing:.12em', { always: true });
    // trous de cadence (orange)
    for (const g of L.gaps) {
      const a = L.xOf(g.from), b = L.xOf(g.to); if (b - a < 0.1) continue;
      const band = new THREE.Mesh(new THREE.PlaneGeometry(b - a, zMax - zMin), new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: g.future ? 0.16 : 0.09, side: THREE.DoubleSide, depthWrite: false })); band.rotation.x = -Math.PI / 2; band.position.set((a + b) / 2, 0.005, (zMin + zMax) / 2); group.add(band);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(b - a, 0.08, 0.22), new THREE.MeshBasicMaterial({ color: ORANGE })); bar.position.set((a + b) / 2, 0.04, zMax); group.add(bar);
      label((a + b) / 2, 0.1, zMax + 2.4, g.future ? `${g.days} j sans rien de prévu` : `${g.days} j sans publier`, `color:#ff8a1f;font-size:11px;font-weight:600`, { always: true, prio: 1 });
    }
    // contenus
    const main = new Map<string, Pt3>(); for (const p of L.points) if (p.kind !== 'echo') main.set(p.piece, p);
    const stems: number[] = [], echoes: number[] = [];
    for (const pt of L.points) {
      const piece = pieceOf.get(pt.piece); if (!piece) continue; const col = colorOf(pt.campaign);
      if (pt.kind === 'pub') {
        const m = new THREE.Mesh(GEO[pt.format], new THREE.MeshStandardMaterial({ color: col, roughness: 0.35, metalness: 0.15, emissive: new THREE.Color(col).multiplyScalar(0.28) }));
        m.position.set(pt.x, pt.y, pt.z); m.scale.setScalar(pt.r); m.rotation.set(0.4, (pt.x * 7) % 3, 0.2); m.userData.piece = pt.piece; m.userData.r = pt.r; group.add(m); pickables.push(m); spin.push(m); byPiece.set(pt.piece, { obj: m, pt });
        stems.push(pt.x, 0, pt.z, pt.x, pt.y - pt.r, pt.z);
        const glow = mist(col, pt.r * 8, 0.13); glow.position.copy(m.position); group.add(glow);
      } else if (pt.kind === 'pipe') {
        const stage = (STAGE_Y[piece.status] ?? 1) / 3; const hot = piece.status === 'programmé';
        const e = new THREE.LineSegments(EDGE[pt.format], new THREE.LineBasicMaterial({ color: hot ? 0xffffff : col, transparent: true, opacity: 0.35 + stage * 0.55 }));
        e.position.set(pt.x, pt.y, pt.z); e.scale.setScalar(pt.r); e.userData.piece = pt.piece; group.add(e); spin.push(e);
        const hit = new THREE.Mesh(echoGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })); hit.position.copy(e.position); hit.scale.setScalar(pt.r * 1.3); hit.userData.piece = pt.piece; hit.userData.r = pt.r; group.add(hit); pickables.push(hit); byPiece.set(pt.piece, { obj: e, pt });
        if (whenOf(piece)) stems.push(pt.x, 0, pt.z, pt.x, pt.y - pt.r, pt.z);
      } else {
        const m = new THREE.Mesh(echoGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: piece.status === 'publié' ? 0.55 : 0.25 })); m.position.set(pt.x, pt.y, pt.z); m.scale.setScalar(pt.r); m.userData.piece = pt.piece; m.userData.r = pt.r * 2.2; group.add(m); pickables.push(m);
        const mp = main.get(pt.piece); if (mp) echoes.push(mp.x, mp.y, mp.z, pt.x, pt.y, pt.z);
      }
    }
    segs(stems, 0x5a5a5a, 0.55); segs(echoes, 0x777777, 0.22);
    // constellations de campagne
    st.campaigns.forEach((c, i) => {
      const pts = [...main.values()].filter((p) => p.campaign === c.id).sort((a, b) => a.x - b.x || a.id.localeCompare(b.id)); if (pts.length < 2) return;
      group.add(fx.filaments(pts.slice(1).map((p, k) => ({ a: [pts[k].x, pts[k].y, pts[k].z] as [number, number, number], b: [p.x, p.y, p.z] as [number, number, number], color: CAMPAIGN_COLORS[i % CAMPAIGN_COLORS.length], alpha: 0.5 }))));
      const last = pts[pts.length - 1]; label(last.x + 0.5, last.y + 0.2, last.z, `◆ ${esc(c.name)}`, `color:#${CAMPAIGN_COLORS[i % CAMPAIGN_COLORS.length].toString(16).padStart(6, '0')};font-size:11px;letter-spacing:.06em;transform:translate(0,-50%)`, { always: true, prio: 1 });
    });
    // étiquettes de contenus : meilleurs vus, programmés, sélection et survol
    const pub = st.pieces.filter((p) => p.status === 'publié' && p.metrics).sort((a, b) => views(b) - views(a)); const top = new Set(pub.slice(0, 3).map((p) => p.id));
    for (const [id, { pt }] of byPiece) {
      const p = pieceOf.get(id) as Piece; const always = top.has(id) || p.status === 'programmé';
      label(pt.x, pt.y + pt.r + 0.55, pt.z, `${esc(short(p.hook || p.title))}${p.metrics ? `<span style="opacity:.6"> ${esc(kfmt(p.metrics.views))}</span>` : `<span style="opacity:.6"> ${esc(STATUS_LABEL[p.status])}</span>`}`, 'color:#fff;font-size:12px', { piece: id, always, prio: top.has(id) ? 1.5 : 2.5 });
    }
  }
  /** Cadrage : la plus petite distance où tout le sol (allées, dates, étiquettes à gauche) et le point le plus haut tiennent dans l'image. */
  function frameAll(): void {
    const zs = L.lanes.map((l) => l.z), z0 = Math.min(...zs) - 2.2, z1 = Math.max(...zs) + 3.6, x0 = L.minX - 3, x1 = L.backlogX + 5.5, yTop = Math.max(6, ...L.points.map((p) => p.y + 1));
    tTarget.set((x0 + x1) / 2, yTop * 0.42, (z0 + z1) / 2);
    const c = new THREE.PerspectiveCamera(cam.fov, cam.aspect, 0.1, 400), v = new THREE.Vector3(); const corners: number[][] = [];
    for (const x of [x0, x1]) for (const y of [0, yTop]) for (const z of [z0, z1]) corners.push([x, y, z]);
    for (let d = 12; d < 160; d += 1.5) {
      c.position.set(tTarget.x + d * Math.cos(pitch) * Math.sin(yaw), tTarget.y + d * Math.sin(pitch), tTarget.z + d * Math.cos(pitch) * Math.cos(yaw)); c.lookAt(tTarget); c.updateMatrixWorld(); c.updateProjectionMatrix();
      if (corners.every(([x, y, z]) => { v.set(x, y, z).project(c); return Math.abs(v.x) < 0.99 && Math.abs(v.y) < 0.86 && v.z < 1; })) { tDist = d; return; }
    }
    tDist = 150;
  }
  /** Zoom sur un contenu, décalé vers la gauche : le panneau de détail occupe la droite de la scène. */
  function focus(id: string): void { const b = byPiece.get(id); if (!b) { frameAll(); return; } tDist = 14; const off = tDist * Math.tan((cam.fov * Math.PI) / 360) * cam.aspect * 0.42; tTarget.set(b.pt.x + Math.cos(yaw) * off, b.pt.y, b.pt.z - Math.sin(yaw) * off); }
  const proj = new THREE.Vector3(); let raf = 0;
  function frame(): void {
    const sel = st.ui.sel; yaw += fx.drift(!!sel || !!hover || !!drag, 'sway'); if (sel !== lastSel) { lastSel = sel; focus(sel); }
    target.lerp(tTarget, 0.08); dist += (tDist - dist) * 0.08;
    cam.position.set(target.x + dist * Math.cos(pitch) * Math.sin(yaw), target.y + dist * Math.sin(pitch), target.z + dist * Math.cos(pitch) * Math.cos(yaw)); cam.lookAt(target);
    for (const o of spin) o.rotation.y += 0.004;
    for (const [id, { obj, pt }] of byPiece) { const k = (id === hover ? 1.3 : 1) * (id === sel ? 1.25 : 1); obj.scale.setScalar(pt.r * k); }
    const bs = byPiece.get(sel), bh = hover !== sel ? byPiece.get(hover) : undefined; fx.mark(0, bs ? bs.obj.position : null, bs?.pt.r); fx.mark(1, bh ? bh.obj.position : null, bh?.pt.r);
    const W = w(), H = h(); const boxes: [number, number, number, number][] = [];
    const rank = (l: Lab): number => (l.piece && (l.piece === sel || l.piece === hover) ? 0 : l.prio ?? (l.piece ? 2 : 3));
    for (const l of labs.slice().sort((a, b) => rank(a) - rank(b))) {
      const show = l.always || (l.piece !== undefined && (l.piece === hover || l.piece === sel));
      if (!show) { l.el.style.display = 'none'; continue; }
      proj.copy(l.pos).project(cam); if (proj.z > 1 || proj.z < -1) { l.el.style.display = 'none'; continue; }
      const x0 = (proj.x * 0.5 + 0.5) * W, y = (-proj.y * 0.5 + 0.5) * H;
      l.el.style.display = 'block'; if (l.bw === undefined) { l.bw = l.el.offsetWidth; l.bh = l.el.offsetHeight; }
      const tf = l.el.style.transform; const bw = l.bw as number; const x = l.piece ? Math.max(bw / 2 + 4, Math.min(W - bw / 2 - 4, x0)) : x0; const left = tf.includes('-100%,') ? x - (l.bw as number) : tf.includes('(0') ? x : x - (l.bw as number) / 2; const top = y - (l.bh as number) / 2;
      const r: [number, number, number, number] = [left - 3, top - 1, left + (l.bw as number) + 3, top + (l.bh as number) + 1];
      if (rank(l) > 0 && boxes.some((b) => r[0] < b[2] && r[2] > b[0] && r[1] < b[3] && r[3] > b[1])) { l.el.style.display = 'none'; continue; }
      boxes.push(r); l.el.style.left = `${x}px`; l.el.style.top = `${y}px`;
      if (l.piece) { const on = l.piece === sel || l.piece === hover; l.el.style.fontWeight = on ? '700' : '400'; l.el.style.opacity = on || !sel ? '1' : '.5'; l.el.style.zIndex = on ? '2' : '1'; }
    }
    fx.render(target); raf = requestAnimationFrame(frame);
  }
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let drag: { x: number; y: number; moved: number } | null = null; const dom = renderer.domElement;
  const pick = (ev: PointerEvent): string | null => { const r = dom.getBoundingClientRect(); mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, cam); const hit = ray.intersectObjects(pickables, false)[0]; return hit ? (hit.object.userData.piece as string) : null; };
  dom.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; dom.setPointerCapture(e.pointerId); });
  dom.addEventListener('pointermove', (e) => { if (drag) { yaw -= (e.clientX - drag.x) * 0.005; pitch = Math.max(-0.2, Math.min(1.4, pitch + (e.clientY - drag.y) * 0.005)); drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; } else { hover = pick(e) ?? ''; dom.style.cursor = hover ? 'pointer' : 'grab'; } });
  dom.addEventListener('pointerup', (e) => { const moved = drag?.moved ?? 0; drag = null; if (moved < 5) { const p = pick(e); if (p) act('sel', p); } });
  dom.addEventListener('wheel', (e) => { e.preventDefault(); tDist = Math.max(4, Math.min(160, tDist * (e.deltaY > 0 ? 1.12 : 0.89))); }, { passive: false });
  dom.addEventListener('dblclick', () => { act('close', ''); frameAll(); });
  const ro = new ResizeObserver(() => { renderer.setSize(w(), h()); cam.aspect = w() / h(); cam.updateProjectionMatrix(); fx.size(w(), h()); if (!st.ui.sel) frameAll(); }); ro.observe(host);
  build(); frameAll(); target.copy(tTarget); dist = tDist * 1.35; raf = requestAnimationFrame(frame);
  return {
    update(next) { st = next as MktState; build(); lastSel = '\u0000'; },
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); disposeGroup(group); for (const g of Object.values(GEO)) g.dispose(); for (const g of Object.values(EDGE)) g.dispose(); echoGeo.dispose(); fx.dispose(); renderer.dispose(); dom.remove(); labels.remove(); },
  };
}
