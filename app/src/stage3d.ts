/**
 * Le rendu de la vue 3D du vault, partagé par toutes les autres vues 3D : fond d'étoiles, points lumineux,
 * liens courbes parcourus d'impulsions, anneaux de sélection et de survol, halo (bloom), vignette,
 * et une caméra qui tourne doucement quand on ne touche à rien.
 * Les réglages « impulsions » et « rotation automatique » de la vue du vault s'appliquent partout.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

const BACKGROUND = 0x020204;

const STAR_VS = `
attribute float aSeed; uniform float uTime, uPx; varying float vA;
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); vA = (0.25 + 0.5 * fract(aSeed * 13.7)) * (0.8 + 0.2 * sin(uTime * 0.6 + aSeed * 50.0)); gl_PointSize = (fract(aSeed * 3.1) > 0.93 ? 2.2 : 1.2) * uPx; }`;
const STAR_FS = `varying float vA; void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float d = dot(q, q); if (d > 1.0) discard; gl_FragColor = vec4(vec3(0.85, 0.88, 1.0), (1.0 - d) * vA); }`;
const LINK_VS = `
uniform float uFogNear, uFogFar;
attribute vec3 aColor; attribute float aT, aSeed, aAlpha, aHot;
varying vec3 vColor; varying float vT, vSeed, vAlpha, vHot, vFog;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vFog = 1.0 - 0.8 * smoothstep(uFogNear, uFogFar, max(1.0, -mv.z));
  vColor = aColor; vT = aT; vSeed = aSeed; vAlpha = aAlpha; vHot = aHot;
}`;
const LINK_FS = `
uniform float uTime, uPulse;
varying vec3 vColor; varying float vT, vSeed, vAlpha, vHot, vFog;
void main() {
  float speed = vHot > 0.5 ? 0.55 : 0.22;
  vec3 c = vHot > 0.5 ? mix(vColor, vec3(1.0), 0.35) : vColor;
  float a = vHot > 0.5 ? 0.85 : vAlpha;
  float ph = fract(uTime * speed + vSeed);
  float pulse = smoothstep(0.07, 0.0, abs(vT - ph)) * uPulse * min(1.0, a * 3.0);
  gl_FragColor = vec4(c + vec3(pulse * 0.8), (a + pulse * 0.85) * vFog);
}`;
const RING_VS = `
uniform float uTime, uScale; attribute float aSize, aKind; varying float vKind;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = aSize > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
  vKind = aKind;
  float beat = aKind > 0.5 ? 1.0 + 0.1 * sin(uTime * 3.0) : 1.0;
  gl_PointSize = clamp(aSize * beat * uScale / max(1.0, -mv.z), 18.0, 150.0);
}`;
const RING_FS = `
varying float vKind;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float r = length(q);
  float ring = smoothstep(vKind > 0.5 ? 0.05 : 0.04, 0.0, abs(r - 0.82));
  float tick = vKind > 0.5 ? step(0.9, abs(q.x)) * step(abs(q.y), 0.025) + step(0.9, abs(q.y)) * step(abs(q.x), 0.025) : 0.0;
  float a = max(ring, tick) * (vKind > 0.5 ? 0.95 : 0.5);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vec3(1.0), a);
}`;

const textures = new Map<string, THREE.CanvasTexture>();
function radial(key: string, alpha: (d: number) => [number, number]): THREE.CanvasTexture {
  const hit = textures.get(key); if (hit) return hit;
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d') as CanvasRenderingContext2D;
  const img = x.createImageData(128, 128);
  for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
    const u = (i + 0.5) / 64 - 1, v = (j + 0.5) / 64 - 1, d = u * u + v * v, o = (j * 128 + i) * 4;
    const [light, a] = d > 1 ? [0, 0] : alpha(d);
    img.data[o] = img.data[o + 1] = img.data[o + 2] = Math.round(255 * Math.min(1, light)); img.data[o + 3] = Math.round(255 * Math.min(1, a));
  }
  x.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); textures.set(key, t); return t;
}
const step = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** La note de la vue du vault : un disque net, un cœur blanc, un halo. */
const orbTexture = (): THREE.CanvasTexture => radial('orb', (d) => { const body = step(0.24, 0.13, d), core = step(0.07, 0, d), halo = Math.exp(-d * 6) * 0.3; return [body * 0.72 + halo + core * 0.6, body * 0.88 + halo]; });
const mistTexture = (): THREE.CanvasTexture => radial('mist', (d) => [1, Math.pow(1 - d, 2.4)]);

/**
 * Un point lumineux. Le maillage rendu sert à viser à la souris (invisible) ; ce qu'on voit est un disque lumineux
 * qui reprend sa couleur, son opacité et sa taille : on le pilote comme un maillage ordinaire.
 */
export function orb(geo: THREE.BufferGeometry, color: number): THREE.Mesh {
  const hit = new THREE.MeshBasicMaterial({ color, transparent: true, colorWrite: false, depthWrite: false });
  const mesh = new THREE.Mesh(geo, hit);
  const skin = new THREE.SpriteMaterial({ map: orbTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  const sprite = new THREE.Sprite(skin); sprite.scale.setScalar(4.8 * (geo.boundingSphere?.radius ?? 1)); sprite.raycast = () => undefined; sprite.renderOrder = 2;
  sprite.onBeforeRender = () => { skin.color.copy(hit.color); skin.opacity = hit.opacity; };
  mesh.add(sprite); return mesh;
}
const outlines = new WeakMap<THREE.BufferGeometry, THREE.EdgesGeometry>();
/** Un bloc de verre aux arêtes lumineuses (modules et étapes des schémas) ; sa couleur se pilote comme celle d'un maillage. */
export function glass(geo: THREE.BufferGeometry, color: number): THREE.Mesh {
  const face = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.17, depthWrite: false, blending: THREE.AdditiveBlending });
  const mesh = new THREE.Mesh(geo, face);
  let edges = outlines.get(geo); if (!edges) { edges = new THREE.EdgesGeometry(geo); outlines.set(geo, edges); }
  const line = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  const frame = new THREE.LineSegments(edges, line); frame.raycast = () => undefined;
  frame.onBeforeRender = () => { line.color.copy(face.color); };
  mesh.add(frame); return mesh;
}
/** Libère un point créé par `orb` (ou tout objet avec des enfants à matériau). */
export function dropOrb(m: THREE.Object3D): void {
  m.traverse((o) => { const mat = (o as THREE.Mesh).material as THREE.Material | undefined; mat?.dispose(); });
}
/** Brume colorée derrière un groupe de points (les « nébuleuses » de la vue du vault). */
export function mist(color: number, size: number, opacity = 0.085): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: mistTexture(), color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.scale.setScalar(size); s.raycast = () => undefined; s.renderOrder = -1; return s;
}

export interface Filament { a: [number, number, number]; b: [number, number, number]; color: number; alpha?: number; hot?: boolean }
const SEG = 28;
/** Points d'un lien courbe (Bézier) : `lift` est la hauteur de la courbe, en part de la longueur ; 0 = droit. */
export function curve(a: [number, number, number], b: [number, number, number], lift: number, segments = SEG): [number, number, number][] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + lift * len, (a[2] + b[2]) / 2];
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments, u = 1 - t;
    return [0, 1, 2].map((k) => u * u * a[k] + 2 * u * t * c[k] + t * t * b[k]) as [number, number, number];
  });
}

export interface Stage {
  /** Tous les liens en un seul objet : à ajouter à la scène ; libérer sa géométrie et son matériau ensuite. */
  filaments(list: Filament[], lift?: number): THREE.LineSegments;
  /** Anneau 0 = sélection (battant, avec repères), 1 = survol. `null` l'efface. */
  mark(slot: 0 | 1, at: THREE.Vector3 | null, radius?: number): void;
  /** Rotation à ajouter à l'angle de la caméra : tour lent (`turn`) ou léger balancement (`sway`, pour les vues avec un sens de lecture). */
  drift(busy: boolean, kind?: 'turn' | 'sway'): number;
  size(w: number, h: number): void;
  ratio(r: number): void;
  render(focus: THREE.Vector3): void;
  dispose(): void;
}

function prefs(): { pulses: boolean; rotate: boolean } {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  try {
    const raw = JSON.parse(localStorage.getItem('vh-3d') || '{}') as { pulses?: unknown; rotate?: unknown };
    return { pulses: typeof raw.pulses === 'boolean' ? raw.pulses : !reduced, rotate: typeof raw.rotate === 'boolean' ? raw.rotate : !reduced };
  } catch { return { pulses: !reduced, rotate: !reduced }; }
}

export function createStage(host: HTMLElement, renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, opts: { bloom?: number } = {}): Stage {
  THREE.ColorManagement.enabled = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(BACKGROUND, 1);
  const p = prefs();
  const u = { uTime: { value: 0 }, uPx: { value: renderer.getPixelRatio() }, uScale: { value: 600 }, uFogNear: { value: 20 }, uFogFar: { value: 200 }, uPulse: { value: p.pulses ? 1 : 0 } };
  const material = (vs: string, fs: string, more: Partial<THREE.ShaderMaterialParameters> = {}): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...more });

  // Étoiles : une sphère autour de la caméra, toujours au fond.
  const N = 900, pos = new Float32Array(N * 3), seed = new Float32Array(N);
  let s = 11; const rnd = (): number => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < N; i++) { const y = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = cam.far * (0.5 + rnd() * 0.35), k = Math.sqrt(1 - y * y); pos.set([r * k * Math.cos(a), r * y, r * k * Math.sin(a)], i * 3); seed[i] = rnd(); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const stars = new THREE.Points(sg, material(STAR_VS, STAR_FS)); stars.frustumCulled = false; stars.renderOrder = -2; scene.add(stars);

  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)); rg.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(2), 1)); rg.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array([1, 0]), 1));
  const rings = new THREE.Points(rg, material(RING_VS, RING_FS, { depthTest: false })); rings.frustumCulled = false; rings.renderOrder = 4; scene.add(rings);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, cam));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), opts.bloom ?? 0.5, 0.45, 0.3);
  composer.addPass(bloom);

  const vignette = document.createElement('div');
  vignette.style.cssText = 'position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 75% 70% at 50% 50%,transparent 55%,rgba(0,0,0,.6) 100%)';
  renderer.domElement.after(vignette);

  let idleUntil = performance.now() + 2500, last = performance.now(), phase = 0, step_ = 0;
  const touch = (): void => { idleUntil = performance.now() + 7000; };
  const move = (e: PointerEvent): void => { if (e.buttons) touch(); else idleUntil = Math.max(idleUntil, performance.now() + 1500); };
  const dom = renderer.domElement;
  dom.addEventListener('pointerdown', touch); dom.addEventListener('wheel', touch, { passive: true }); dom.addEventListener('pointermove', move);

  const size = (w: number, h: number): void => {
    composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); bloom.resolution.set(w / 2, h / 2);
    u.uPx.value = renderer.getPixelRatio();
    u.uScale.value = (h * renderer.getPixelRatio()) / (2 * Math.tan((cam.fov * Math.PI) / 360));
  };
  size(Math.max(200, host.clientWidth), Math.max(200, host.clientHeight));

  return {
    filaments(list, lift = 0.12) {
      const verts = list.length * SEG * 2;
      const at = new Float32Array(verts * 3), col = new Float32Array(verts * 3), t = new Float32Array(verts), sd = new Float32Array(verts), al = new Float32Array(verts), hot = new Float32Array(verts);
      const c = new THREE.Color(); let v = 0;
      list.forEach((f, n) => {
        const pts = curve(f.a, f.b, lift); c.setHex(f.color);
        for (let i = 0; i < SEG; i++) for (const e of [i, i + 1]) {
          at.set(pts[e], v * 3); col.set([c.r, c.g, c.b], v * 3); t[v] = e / SEG; sd[v] = ((n * 7919) % 1000) / 1000; al[v] = f.alpha ?? 0.34; hot[v] = f.hot ? 1 : 0; v++;
        }
      });
      const g = new THREE.BufferGeometry();
      for (const [name, arr, k] of [['position', at, 3], ['aColor', col, 3], ['aT', t, 1], ['aSeed', sd, 1], ['aAlpha', al, 1], ['aHot', hot, 1]] as [string, Float32Array, number][]) g.setAttribute(name, new THREE.BufferAttribute(arr, k));
      const lines = new THREE.LineSegments(g, material(LINK_VS, LINK_FS)); lines.frustumCulled = false; lines.renderOrder = 1; return lines;
    },
    mark(slot, at, radius = 1) {
      const a = rg.getAttribute('position') as THREE.BufferAttribute, sz = rg.getAttribute('aSize') as THREE.BufferAttribute;
      sz.setX(slot, at ? radius * 4.4 : 0); if (at) a.setXYZ(slot, at.x, at.y, at.z);
      a.needsUpdate = true; sz.needsUpdate = true;
    },
    drift(busy, kind = 'turn') {
      if (!p.rotate || busy || performance.now() < idleUntil) return 0;
      if (kind === 'turn') return step_ * 0.045;
      const before = Math.sin(phase * 0.22); phase += step_; return (Math.sin(phase * 0.22) - before) * 0.07;
    },
    size,
    ratio(r) { renderer.setPixelRatio(r); size(Math.max(200, host.clientWidth), Math.max(200, host.clientHeight)); },
    render(focus) {
      const now = performance.now(); step_ = Math.min(0.1, (now - last) / 1000); last = now;
      u.uTime.value += step_;
      stars.position.copy(cam.position);
      const d = cam.position.distanceTo(focus); u.uFogNear.value = Math.max(1, d * 0.85); u.uFogFar.value = d * 2.2 + 25;
      composer.render(step_);
    },
    dispose() {
      dom.removeEventListener('pointerdown', touch); dom.removeEventListener('wheel', touch); dom.removeEventListener('pointermove', move);
      for (const o of [stars, rings]) { scene.remove(o); o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      bloom.dispose(); composer.dispose(); vignette.remove();
      // Le navigateur limite le nombre de contextes 3D : on rend celui-ci tout de suite.
      renderer.forceContextLoss();
    },
  };
}
