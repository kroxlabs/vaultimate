/**
 * Vue 3D du vault (three.js, embarqué dans le paquet : aucune ressource extérieure).
 * Cinq formes pour les mêmes données : Cerveau, Réseau, Galaxie, Constellation, Chronologie.
 * Une note = un point lumineux, un dossier = une région colorée, un lien = un filament parcouru d'impulsions.
 * Clic : sélectionner une note et ses voisines ; recherche : la caméra vole jusqu'à la note ; filtres par dossier ;
 * conflits de faits en orange et rouge.
 *
 * Performances : un seul appel de dessin par famille (notes, liens instanciés, poussière), les fondus d'une forme
 * à l'autre se font dans les shaders, rien n'est alloué à chaque image, et les liens au-delà du budget sont coupés
 * en commençant par les moins importants.
 */
import { locale } from './i18n';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Graph } from '../../src/core/graph';
import { computeNetwork, structureKey } from '../../src/visual/force';
import { isMode, layout3D, MODES, networkFrom, WORLD, DUST, type Layout3D, type Mode3D } from '../../src/visual/vault3d/layouts';
import {
  adjacency, edgeAlpha, edgeBudget, edgeOrder, edgeStates, folderColor, framing, hexRgb, HIDDEN, neighboursOf, nodeSize, nodeStates,
  searchNotes, soloFolder, toggleFolder, visibleCount, type Adjacency,
} from '../../src/visual/vault3d/select';

const NODE_VS = `
uniform float uMix, uTime, uScale, uFogNear, uFogFar, uConflicts, uNodeGain, uDensity;
attribute vec3 aTo; attribute vec3 aColor; attribute float aSize; attribute float aState; attribute float aAlert;
varying vec3 vColor; varying float vAlpha;
void main() {
  vec3 p = mix(position, aTo, uMix);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  if (aState > 3.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vColor = vec3(0.0); vAlpha = 0.0; return; }
  float s = aSize * uNodeGain; vec3 c = aColor; float a = 1.0;
  if (aState > 2.5) { s *= 1.8; c = mix(c, vec3(1.0), 0.6); }
  else if (aState > 1.5) { s *= 1.3; c = mix(c, vec3(1.0), 0.3); }
  else if (aState > 0.5) { s *= 0.85; a = 0.14; c = mix(c, vec3(0.5), 0.45); }
  else a = uDensity;
  if (uConflicts > 0.5) {
    if (aAlert > 0.5) { float pl = 0.5 + 0.5 * sin(uTime * 3.4 + p.x * 0.07 + p.z * 0.05); c = mix(vec3(1.0, 0.45, 0.1), vec3(1.0, 0.15, 0.12), pl); s = max(s, aSize) * (2.3 + 0.5 * pl); a = max(a, 1.0); }
    else { c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), 0.75); a *= 0.3; }
  }
  float depth = max(1.0, -mv.z);
  vColor = c; vAlpha = a * (1.0 - 0.8 * smoothstep(uFogNear, uFogFar, depth));
  gl_PointSize = clamp(s * uScale / depth, 2.0, 110.0);
}`;
const NODE_FS = `
varying vec3 vColor; varying float vAlpha;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float d = dot(q, q);
  if (d > 1.0) discard;
  float body = smoothstep(0.24, 0.13, d);
  float core = smoothstep(0.07, 0.0, d);
  float halo = exp(-d * 6.0) * 0.3;
  gl_FragColor = vec4(vColor * (body * 0.8 + halo) + vec3(core * 0.6), clamp(body * 0.9 + halo, 0.0, 1.0) * vAlpha);
}`;
const EDGE_VS = `
uniform float uMix, uFogNear, uFogFar, uBow0, uBow1, uLift0, uLift1;
attribute vec3 iA0; attribute vec3 iB0; attribute vec3 iA1; attribute vec3 iB1; attribute vec3 iCA; attribute vec3 iCB;
attribute float iState; attribute float iSeed;
varying vec3 vColor; varying float vFog; varying float vT; varying float vState; varying float vSeed;
void main() {
  float t = position.x;
  vec3 a = mix(iA0, iA1, uMix); vec3 b = mix(iB0, iB1, uMix);
  float bow = mix(uBow0, uBow1, uMix); float lift = mix(uLift0, uLift1, uMix);
  float len = length(b - a);
  vec3 ctrl = (a + b) * 0.5 * (1.0 - bow) + vec3(0.0, lift * len, 0.0);
  float u = 1.0 - t;
  vec3 p = u * u * a + 2.0 * u * t * ctrl + t * t * b;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = iState > 3.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
  vFog = 1.0 - 0.85 * smoothstep(uFogNear, uFogFar, max(1.0, -mv.z));
  vColor = mix(iCA, iCB, t); vT = t; vState = iState; vSeed = iSeed;
}`;
const EDGE_FS = `
uniform float uTime, uAlpha, uPulse, uShare, uEdgeGain, uConflicts;
varying vec3 vColor; varying float vFog; varying float vT; varying float vState; varying float vSeed;
void main() {
  float a = uAlpha * uEdgeGain * (uConflicts > 0.5 ? 0.35 : 1.0); vec3 c = vColor; float speed = 0.2; float share = uConflicts > 0.5 ? 0.0 : uShare;
  if (vState > 1.5 && vState < 2.5) { a = 0.75; c = mix(c, vec3(1.0), 0.45); speed = 0.55; share = 1.0; }
  else if (vState > 0.5 && vState < 1.5) { a *= 0.1; share = 0.0; }
  float on = step(fract(vSeed * 7.31), share);
  float ph = fract(uTime * speed + vSeed);
  float pulse = smoothstep(0.06, 0.0, abs(vT - ph)) * uPulse * on;
  gl_FragColor = vec4(c + vec3(pulse * 0.8), (a + pulse * 0.85) * vFog);
}`;
const DUST_VS = `
uniform float uMix, uTime, uScale, uFogNear, uFogFar, uDim, uDustGain;
attribute vec3 aTo; attribute vec3 aC0; attribute vec3 aC1; attribute float aSeed;
varying vec3 vColor; varying float vAlpha;
void main() {
  vec3 p = mix(position, aTo, uMix);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(1.0, -mv.z);
  float tw = 0.7 + 0.3 * sin(uTime * 0.8 + aSeed * 40.0);
  vColor = mix(aC0, aC1, uMix);
  vAlpha = 0.45 * uDustGain * tw * uDim * (1.0 - 0.85 * smoothstep(uFogNear, uFogFar, depth));
  gl_PointSize = clamp(0.95 * uScale / depth, 1.0, 5.0);
}`;
const DUST_FS = `
varying vec3 vColor; varying float vAlpha;
void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float d = dot(q, q); if (d > 1.0) discard; float k = (1.0 - d); gl_FragColor = vec4(vColor, k * k * vAlpha); }`;
const STAR_VS = `
attribute float aSeed; uniform float uTime; uniform float uPx; varying float vA;
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); vA = (0.25 + 0.5 * fract(aSeed * 13.7)) * (0.8 + 0.2 * sin(uTime * 0.6 + aSeed * 50.0)); gl_PointSize = (fract(aSeed * 3.1) > 0.93 ? 2.2 : 1.2) * uPx; }`;
const STAR_FS = `varying float vA; void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float d = dot(q, q); if (d > 1.0) discard; gl_FragColor = vec4(vec3(0.85, 0.88, 1.0), (1.0 - d) * vA); }`;
const RING_VS = `
uniform float uTime, uScale; attribute float aSize; attribute float aKind; varying float vKind;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = aSize > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
  vKind = aKind;
  float beat = aKind > 0.5 ? 1.0 + 0.12 * sin(uTime * 3.0) : 1.0;
  gl_PointSize = clamp(aSize * 2.6 * beat * uScale / max(1.0, -mv.z), 14.0, 84.0);
}`;
const RING_FS = `
varying float vKind;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float r = length(q);
  float w = vKind > 0.5 ? 0.06 : 0.045;
  float ring = smoothstep(w, 0.0, abs(r - 0.82));
  float tick = vKind > 0.5 ? step(0.92, abs(q.x)) * step(abs(q.y), 0.04) + step(0.92, abs(q.y)) * step(abs(q.x), 0.04) : 0.0;
  float a = max(ring, tick) * (vKind > 0.5 ? 0.95 : 0.55);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vec3(1.0), a);
}`;

const CAMERAS: Record<Mode3D, [number, number, number]> = {
  cerveau: [-1.8, 0.55, 0.8], reseau: [0.25, 0.35, 2.75], galaxie: [0, 2.0, 2.5], constellation: [0.3, 0.65, 3.2], chronologie: [0.2, 0.3, 2.7],
  spheres: [0.25, 0.3, 2.85], coquilles: [-1.8, 0.7, 2.65], mosaique: [0, 0, 2.85], roue: [0, 0, 3.7], vagues: [-0.35, 1.5, 2.55], cordes: [0, 0, 3.75], ruban: [0.45, 0.55, 3.35],
};
/** Hauteur visée : positive, la forme descend à l'écran et laisse la place à la barre des formes. */
const AIM: Partial<Record<Mode3D, number>> = { spheres: 3, coquilles: 8, mosaique: 3, roue: 10, vagues: 0, cordes: 10, ruban: 8 };
/** Formes qui se lisent de face : elles ne tournent pas toutes seules. */
const STILL: ReadonlySet<Mode3D> = new Set<Mode3D>(['chronologie', 'spheres', 'mosaique', 'roue', 'vagues', 'cordes']);
const PREFS_KEY = 'vh-3d';
interface Prefs { mode: Mode3D; pulses: boolean; rotate: boolean; conflicts: boolean }
const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const fmt = (n: number): string => n.toLocaleString(locale());

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.35, 'rgba(255,255,255,.35)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); return t;
}

export class Vault3D {
  readonly element: HTMLDivElement;
  onPick: (path: string | null) => void = () => undefined;
  onOpen: (path: string) => void = () => undefined;
  private broken = false;
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 1, 6000);
  private controls: OrbitControls | null = null;
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private uniforms = {
    uMix: { value: 1 }, uTime: { value: 0 }, uScale: { value: 600 }, uFogNear: { value: 200 }, uFogFar: { value: 500 }, uConflicts: { value: 0 },
    uBow0: { value: 0.5 }, uBow1: { value: 0.5 }, uLift0: { value: 0 }, uLift1: { value: 0 }, uAlpha: { value: 0.2 }, uPulse: { value: 1 }, uShare: { value: 1 }, uDim: { value: 1 }, uPx: { value: 1 }, uEdgeGain: { value: 1 }, uDustGain: { value: 1 }, uNodeGain: { value: 1 }, uDensity: { value: 1 },
  };
  private nodes: THREE.Points | null = null;
  private edges: THREE.LineSegments | null = null;
  private dust: THREE.Points | null = null;
  private ring: THREE.Points | null = null;
  private nebulae: THREE.Sprite[] = [];
  private glow: THREE.Texture | null = null;
  // Données
  private graph: Graph = { nodes: [], edges: [], folders: [] };
  paths: string[] = [];
  private key = '';
  private adj: Adjacency = { offsets: new Int32Array(1), list: new Int32Array(0) };
  private folderOf = new Int32Array(0);
  private degree = new Int32Array(0);
  private names: string[] = [];
  private short: string[] = [];
  private hidden: Uint8Array = new Uint8Array(0);
  private nodeState = new Uint8Array(0);
  private edgeState = new Uint8Array(0);
  private order: Int32Array = new Int32Array(0);
  private drawn = 0;
  private sizes = new Float32Array(0);
  // Formes et fondus
  private layouts = new Map<Mode3D, Layout3D>();
  private mode: Mode3D = 'cerveau';
  private shown: Layout3D | null = null;
  private fromPos = new Float32Array(0);
  private toPos = new Float32Array(0);
  private curPos = new Float32Array(0);
  private fromAnchors = new Float32Array(0);
  private toAnchors = new Float32Array(0);
  private fromNeb = new Float32Array(0);
  private toNeb = new Float32Array(0);
  private nebSize = new Float32Array(0);
  private fromDust = new Float32Array(DUST * 3);
  private fromDustCol = new Float32Array(DUST * 3);
  private gains = [1, 1, 1, 1, 1, 1];
  private morphStart = 0;
  private morphDur = 0;
  private mix = 1;
  private busy = 0;
  // Caméra
  private fly = { on: false, t0: 0, dur: 1, ft: new THREE.Vector3(), tt: new THREE.Vector3(), fp: new THREE.Vector3(), tp: new THREE.Vector3() };
  private tmp = new THREE.Vector3();
  private vp = new THREE.Matrix4();
  private idleUntil = 0;
  // Interaction
  selected = -1;
  private hovered = -1;
  private pointer = { x: 0, y: 0, in: false, downX: 0, downY: 0, down: false, moved: false };
  private prefs: Prefs;
  private running = false;
  private raf = 0;
  private last = 0;
  private dirtyLabels = true;
  private frameNo = 0;
  private lastX = 0;
  private lastY = 0;
  private box = new Float32Array(48);
  /** Notes en conflit, les plus liées d'abord. */
  private alerts: number[] = [];
  private keepFocus = false;
  private suggest: number[] = [];
  private suggestAt = 0;
  private reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Interface
  private ui: Record<string, HTMLElement> = {};
  private labels: HTMLDivElement[] = [];
  private labelLayer: HTMLDivElement;
  private resize: ResizeObserver | null = null;
  private w = 1;
  private h = 1;

  constructor() {
    this.prefs = this.loadPrefs();
    this.mode = this.prefs.mode;
    this.element = document.createElement('div');
    this.element.className = 'vb-root';
    this.element.tabIndex = -1;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'vb-canvas'; this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'application');
    this.canvas.setAttribute('aria-label', 'Vue 3D du vault : glisser pour tourner, molette pour zoomer, cliquer une note pour la sélectionner');
    this.labelLayer = document.createElement('div'); this.labelLayer.className = 'vb-labels'; this.labelLayer.setAttribute('aria-hidden', 'true');
    const modes = MODES.map((m) => `<button type="button" data-vb-mode="${m.id}" title="${esc(m.hint)}">${esc(m.label)}</button>`).join('');
    this.element.innerHTML = `<div class="vb-vignette"></div>
      <div class="vb-left"><div class="vb-modes" role="group" aria-label="Forme de la vue 3D">${modes}</div><div class="vb-hint"></div>
      <div class="vb-side"><div class="vb-h">Dossiers <button type="button" class="vb-link" data-vb-all>Tout afficher</button></div><div class="vb-folders"></div>
        <div class="vb-h">Affichage</div><div class="vb-toggles">
          <button type="button" data-vb-toggle="conflicts" class="vb-tg vb-alert"><i></i>Conflits de faits <b class="vb-nconf"></b></button>
          <button type="button" data-vb-toggle="pulses" class="vb-tg"><i></i>Impulsions sur les liens</button>
          <button type="button" data-vb-toggle="rotate" class="vb-tg"><i></i>Rotation automatique</button>
          <button type="button" data-vb-reset class="vb-tg vb-plain">Recentrer la vue</button></div></div></div>
      <div class="vb-search"><input type="search" placeholder="Rechercher une note…" aria-label="Rechercher une note" autocomplete="off" spellcheck="false"><div class="vb-sugg" role="listbox"></div></div>
      <div class="vb-card" hidden></div>
      <div class="vb-legend"><div class="vb-stats"></div><div>Glisser : tourner · clic droit : déplacer · molette : zoom · clic : sélectionner · Échap : désélectionner</div></div>
      <div class="vb-tip" hidden></div><div class="vb-busy" hidden></div>`;
    this.element.prepend(this.canvas, this.labelLayer);
    for (const k of ['left', 'hint', 'search', 'sugg', 'side', 'folders', 'card', 'stats', 'tip', 'busy', 'nconf']) this.ui[k] = this.element.querySelector(`.vb-${k}`) as HTMLElement;
    this.bindUi();
  }

  get ok(): boolean { return !this.broken; }

  private loadPrefs(): Prefs {
    const d: Prefs = { mode: 'cerveau', pulses: true, rotate: true, conflicts: false };
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Partial<Prefs>;
      return { mode: isMode(raw.mode) ? raw.mode : d.mode, pulses: typeof raw.pulses === 'boolean' ? raw.pulses : !this.reduced, rotate: typeof raw.rotate === 'boolean' ? raw.rotate : !this.reduced, conflicts: !!raw.conflicts };
    } catch { return d; }
  }
  private savePrefs(): void { try { localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs)); } catch { /* stockage plein ou interdit */ } }

  /* ---------------- Montage ---------------- */

  private init(): boolean {
    if (this.renderer || this.broken) return !!this.renderer;
    try {
      THREE.ColorManagement.enabled = false;
      const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
      r.outputColorSpace = THREE.LinearSRGBColorSpace;
      r.setClearColor(0x020204, 1);
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer = r;
      const c = new OrbitControls(this.camera, this.canvas);
      c.enableDamping = true; c.dampingFactor = 0.07; c.rotateSpeed = 0.55; c.zoomSpeed = 0.9; c.panSpeed = 0.7;
      c.minDistance = 12; c.maxDistance = 1100; c.autoRotateSpeed = 0.45;
      c.addEventListener('start', () => { this.fly.on = false; this.idleUntil = performance.now() + 7000; });
      c.addEventListener('change', () => { this.dirtyLabels = true; });
      this.controls = c;
      this.composer = new EffectComposer(r);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.75, 0.5, 0.16);
      this.composer.addPass(this.bloom);
      this.glow = glowTexture();
      this.stars();
      this.resize = new ResizeObserver(() => this.fit());
      this.resize.observe(this.element);
      this.bindCanvas();
    } catch (err) {
      console.error(err); this.broken = true; this.renderer = null;
    }
    return !!this.renderer;
  }

  /** Monte la vue dans `host` ; même API que l'ancienne Galaxie. */
  show(host: Element, graph: Graph, paths: string[]): boolean {
    if (!this.init()) return false;
    host.appendChild(this.element);
    const key = `${structureKey(graph)}:${graph.nodes.reduce((a, n) => a + (n.issues.length ? 1 : 0), 0)}:${graph.folders.map((f) => f.name).join('|')}`;
    if (key !== this.key) { this.key = key; this.paths = paths; this.setGraph(graph); }
    this.fit();
    if (this.keepFocus) { const input = this.ui.search.querySelector('input') as HTMLInputElement; input.focus(); }
    this.start();
    return true;
  }
  hide(): void { this.stop(); this.element.remove(); }

  private start(): void { if (this.running) return; this.running = true; this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); }
  private stop(): void { this.running = false; cancelAnimationFrame(this.raf); }

  private fit(): void {
    const r = this.renderer; if (!r) return;
    const w = Math.max(1, this.element.clientWidth), h = Math.max(1, this.element.clientHeight);
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    r.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.bloom?.resolution.set(w / 2, h / 2);
    this.camera.aspect = w / h;
    // Le panneau des dossiers occupe la gauche : le centre de l'image glisse d'autant vers la droite.
    if (w > 900) this.camera.setViewOffset(w, h, -110, 0, w, h); else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    const px = r.getPixelRatio();
    this.uniforms.uScale.value = (h * px) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.uniforms.uPx.value = px;
    this.dirtyLabels = true;
  }

  private stars(): void {
    const n = 2600; const pos = new Float32Array(n * 3); const seed = new Float32Array(n);
    let s = 12345;
    const rnd = (): number => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, q = Math.sqrt(1 - u * u), r = 1500 + rnd() * 1800;
      pos[i * 3] = q * Math.cos(a) * r; pos[i * 3 + 1] = u * r; pos[i * 3 + 2] = q * Math.sin(a) * r; seed[i] = rnd();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({ vertexShader: STAR_VS, fragmentShader: STAR_FS, uniforms: { uTime: this.uniforms.uTime, uPx: this.uniforms.uPx }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = -2; this.scene.add(p);
  }

  /* ---------------- Données ---------------- */

  private setGraph(graph: Graph): void {
    this.graph = graph;
    const N = graph.nodes.length, F = Math.max(1, graph.folders.length);
    this.adj = adjacency(N, graph.edges);
    this.folderOf = new Int32Array(N); this.degree = new Int32Array(N);
    graph.nodes.forEach((n, i) => { this.folderOf[i] = Math.max(0, Math.min(F - 1, n.folder)); this.degree[i] = this.adj.offsets[i + 1] - this.adj.offsets[i]; });
    this.names = graph.nodes.map((n) => n.name);
    this.alerts = graph.nodes.map((n, i) => (n.issues.length ? i : -1)).filter((i) => i >= 0).sort((a, b) => this.degree[b] - this.degree[a] || a - b);
    this.short = graph.nodes.map((_, i) => this.shortPath(i));
    if (this.hidden.length !== F) this.hidden = new Uint8Array(F);
    this.nodeState = new Uint8Array(N); this.edgeState = new Uint8Array(graph.edges.length);
    this.sizes = new Float32Array(N); for (let i = 0; i < N; i++) this.sizes[i] = nodeSize(this.degree[i], N);
    // Un grand vault s'additionne vite jusqu'au blanc : chaque point éclaire moins, le halo aussi.
    const density = Math.min(1, Math.max(0.3, Math.sqrt(1200 / Math.max(1, N))));
    this.uniforms.uDensity.value = density;
    if (this.bloom) this.bloom.strength = 0.45 + 0.3 * density;
    this.selected = -1; this.hovered = -1;
    this.layouts.clear(); this.shown = null;
    this.fromPos = new Float32Array(N * 3); this.toPos = new Float32Array(N * 3); this.curPos = new Float32Array(N * 3);
    this.fromAnchors = new Float32Array(F * 3); this.toAnchors = new Float32Array(F * 3);
    this.fromNeb = new Float32Array(F * 3); this.toNeb = new Float32Array(F * 3); this.nebSize = new Float32Array(F);
    this.fromDust.fill(0); this.fromDustCol.fill(0);
    this.buildNodes(); this.buildEdges(); this.buildDust(); this.buildRing(); this.buildNebulae(); this.buildLabels();
    this.renderFolders(); this.renderStats(); this.renderCard(); this.applyStates();
    this.ui.nconf.textContent = String(graph.nodes.filter((n) => n.issues.length).length);
    this.syncButtons();
    this.goto(this.mode, 2.2);
  }

  private buildNodes(): void {
    if (this.nodes) { this.scene.remove(this.nodes); this.nodes.geometry.dispose(); (this.nodes.material as THREE.Material).dispose(); }
    const N = this.graph.nodes.length;
    const g = new THREE.BufferGeometry();
    const col = new Float32Array(N * 3), alert = new Float32Array(N);
    this.graph.nodes.forEach((n, i) => { const c = hexRgb(folderColor(this.folderOf[i])); col.set(c, i * 3); alert[i] = n.issues.length ? 1 : 0; });
    g.setAttribute('position', new THREE.BufferAttribute(this.fromPos, 3));
    g.setAttribute('aTo', new THREE.BufferAttribute(this.toPos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    g.setAttribute('aState', new THREE.BufferAttribute(new Float32Array(N), 1));
    g.setAttribute('aAlert', new THREE.BufferAttribute(alert, 1));
    const m = new THREE.ShaderMaterial({ vertexShader: NODE_VS, fragmentShader: NODE_FS, uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.nodes = new THREE.Points(g, m); this.nodes.frustumCulled = false; this.nodes.renderOrder = 2;
    this.scene.add(this.nodes);
  }

  private buildEdges(): void {
    if (this.edges) { this.scene.remove(this.edges); this.edges.geometry.dispose(); (this.edges.material as THREE.Material).dispose(); }
    const E = this.graph.edges.length;
    const { segments, drawn } = edgeBudget(E, this.graph.nodes.length > 5000 ? 160000 : 240000);
    this.order = edgeOrder(this.graph.edges, this.degree); this.drawn = drawn;
    const g = new THREE.InstancedBufferGeometry();
    const base = new Float32Array(segments * 2 * 3);
    for (let s = 0; s < segments; s++) { base[s * 6] = s / segments; base[s * 6 + 3] = (s + 1) / segments; }
    g.setAttribute('position', new THREE.BufferAttribute(base, 3));
    const inst = (size: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, drawn) * size), size);
    for (const k of ['iA0', 'iB0', 'iA1', 'iB1', 'iCA', 'iCB']) g.setAttribute(k, inst(3));
    g.setAttribute('iState', inst(1)); g.setAttribute('iSeed', inst(1));
    const ca = g.getAttribute('iCA').array as Float32Array, cb = g.getAttribute('iCB').array as Float32Array, seed = g.getAttribute('iSeed').array as Float32Array;
    for (let k = 0; k < drawn; k++) {
      const [a, b] = this.graph.edges[this.order[k]];
      ca.set(hexRgb(folderColor(this.folderOf[a])), k * 3); cb.set(hexRgb(folderColor(this.folderOf[b])), k * 3);
      seed[k] = ((a * 7919 + b * 104729) % 1000) / 1000;
    }
    g.instanceCount = drawn;
    this.uniforms.uAlpha.value = edgeAlpha(E);
    this.uniforms.uShare.value = Math.min(1, 260 / Math.max(1, drawn));
    const m = new THREE.ShaderMaterial({ vertexShader: EDGE_VS, fragmentShader: EDGE_FS, uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.edges = new THREE.LineSegments(g, m); this.edges.frustumCulled = false; this.edges.renderOrder = 1;
    this.scene.add(this.edges);
  }

  private buildDust(): void {
    if (this.dust) { this.scene.remove(this.dust); this.dust.geometry.dispose(); (this.dust.material as THREE.Material).dispose(); }
    const g = new THREE.BufferGeometry();
    const seed = new Float32Array(DUST); for (let i = 0; i < DUST; i++) seed[i] = ((i * 2654435761) % 4096) / 4096;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
    g.setAttribute('aTo', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
    g.setAttribute('aC0', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
    g.setAttribute('aC1', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({ vertexShader: DUST_VS, fragmentShader: DUST_FS, uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.dust = new THREE.Points(g, m); this.dust.frustumCulled = false; this.dust.renderOrder = 0;
    this.scene.add(this.dust);
  }

  private buildRing(): void {
    if (this.ring) { this.scene.remove(this.ring); this.ring.geometry.dispose(); (this.ring.material as THREE.Material).dispose(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(2), 1));
    g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array([1, 0]), 1));
    const m = new THREE.ShaderMaterial({ vertexShader: RING_VS, fragmentShader: RING_FS, uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
    this.ring = new THREE.Points(g, m); this.ring.frustumCulled = false; this.ring.renderOrder = 3;
    this.scene.add(this.ring);
  }

  private buildNebulae(): void {
    for (const s of this.nebulae) { this.scene.remove(s); s.material.dispose(); }
    this.nebulae = [];
    const F = Math.min(40, this.graph.folders.length);
    for (let f = 0; f < F; f++) {
      const m = new THREE.SpriteMaterial({ map: this.glow, color: new THREE.Color(folderColor(f)), transparent: true, opacity: 0.075, depthWrite: false, blending: THREE.AdditiveBlending });
      const s = new THREE.Sprite(m); s.renderOrder = -1; this.nebulae.push(s); this.scene.add(s);
    }
  }

  private buildLabels(): void {
    this.labelLayer.textContent = '';
    this.labels = [];
    const F = Math.min(24, this.graph.folders.length);
    const pool = F + 16 + 12;
    for (let i = 0; i < pool; i++) { const d = document.createElement('div'); d.className = 'vb-lab'; d.hidden = true; this.labelLayer.appendChild(d); this.labels.push(d); }
    for (let f = 0; f < F; f++) { const d = this.labels[f]; d.classList.add('vb-lab-folder'); d.innerHTML = `<i style="background:${folderColor(f)}"></i>${esc(this.folderName(f))}`; }
  }

  private folderName(f: number): string { return this.graph.folders[f]?.name ?? ''; }

  /* ---------------- Formes ---------------- */

  private layoutOf(mode: Mode3D): Layout3D | null {
    const cached = this.layouts.get(mode);
    if (cached) return cached;
    if (mode === 'reseau') return null;
    const l = layout3D(mode, this.graph); this.layouts.set(mode, l); return l;
  }

  /** Passe à une forme : fondu des positions dans les shaders, vol de la caméra vers le cadrage de la forme. */
  goto(mode: Mode3D, dur = 1.5): void {
    this.mode = mode; this.prefs.mode = mode; this.savePrefs(); this.syncButtons();
    const l = this.layoutOf(mode);
    if (!l) {
      const ticket = ++this.busy; const key = this.key;
      this.ui.busy.hidden = false; this.ui.busy.textContent = 'Calcul du réseau…';
      void computeNetwork(this.graph, () => new Promise((r) => setTimeout(r, 0)), (p) => { if (ticket === this.busy) this.ui.busy.textContent = `Calcul du réseau… ${Math.round(p * 100)} %`; }, () => ticket !== this.busy || key !== this.key)
        .then((raw) => {
          if (!raw || ticket !== this.busy || key !== this.key) return;
          this.ui.busy.hidden = true;
          const net = networkFrom(this.graph, raw); this.layouts.set('reseau', net);
          if (this.mode === 'reseau') this.morphTo(net, dur);
        });
      return;
    }
    this.busy++; this.ui.busy.hidden = true;
    this.morphTo(l, dur);
  }

  private morphTo(l: Layout3D, dur: number): void {
    const first = !this.shown;
    const N = this.graph.nodes.length, F = this.fromAnchors.length / 3;
    const e = ease(this.mix);
    // Point de départ : ce qui est à l'écran maintenant (le fondu en cours est figé).
    const nodeGeo = this.nodes?.geometry, dustGeo = this.dust?.geometry;
    const dFrom = dustGeo?.getAttribute('position').array as Float32Array, dTo = dustGeo?.getAttribute('aTo').array as Float32Array;
    const c0 = dustGeo?.getAttribute('aC0').array as Float32Array, c1 = dustGeo?.getAttribute('aC1').array as Float32Array;
    if (first) {
      // Entrée : tout part du centre.
      for (let i = 0; i < N * 3; i++) this.fromPos[i] = l.pos[i] * 0.04;
      for (let i = 0; i < DUST * 3; i++) { dFrom[i] = l.dust[i] * 0.3; }
      this.fromAnchors.set(l.anchors.subarray(0, F * 3));
    } else {
      for (let i = 0; i < N * 3; i++) this.fromPos[i] = this.fromPos[i] + (this.toPos[i] - this.fromPos[i]) * e;
      for (let i = 0; i < DUST * 3; i++) { dFrom[i] = dFrom[i] + (dTo[i] - dFrom[i]) * e; c0[i] = c0[i] + (c1[i] - c0[i]) * e; }
      for (let i = 0; i < F * 3; i++) this.fromAnchors[i] = this.fromAnchors[i] + (this.toAnchors[i] - this.fromAnchors[i]) * e;
      for (let i = 0; i < this.fromNeb.length; i++) this.fromNeb[i] = this.fromNeb[i] + (this.toNeb[i] - this.fromNeb[i]) * e;
    }
    this.toPos.set(l.pos); dTo.set(l.dust);
    this.toAnchors.set(l.anchors.subarray(0, F * 3));
    for (let s = 0; s < DUST; s++) { const c = hexRgb(folderColor(l.dustFolder[s])); const k = l.dustFolder[s] < 0 ? 0.55 : 1; c1[s * 3] = c[0] * k; c1[s * 3 + 1] = c[1] * k; c1[s * 3 + 2] = c[2] * k; }
    if (first) c0.set(c1);
    // Nébuleuses : centre et étendue de chaque dossier.
    const sum = new Float64Array(F * 4);
    for (let i = 0; i < N; i++) { const f = this.folderOf[i]; sum[f * 4] += l.pos[i * 3]; sum[f * 4 + 1] += l.pos[i * 3 + 1]; sum[f * 4 + 2] += l.pos[i * 3 + 2]; sum[f * 4 + 3]++; }
    for (let f = 0; f < F; f++) { const c = sum[f * 4 + 3] || 1; this.toNeb[f * 3] = sum[f * 4] / c; this.toNeb[f * 3 + 1] = sum[f * 4 + 1] / c; this.toNeb[f * 3 + 2] = sum[f * 4 + 2] / c; }
    for (let f = 0; f < F; f++) this.nebSize[f] = 0;
    for (let i = 0; i < N; i++) { const f = this.folderOf[i]; const d = Math.hypot(l.pos[i * 3] - this.toNeb[f * 3], l.pos[i * 3 + 1] - this.toNeb[f * 3 + 1], l.pos[i * 3 + 2] - this.toNeb[f * 3 + 2]); this.nebSize[f] += d * d; }
    for (let f = 0; f < F; f++) this.nebSize[f] = Math.min(WORLD * 1.1, Math.max(WORLD * 0.14, Math.sqrt(this.nebSize[f] / Math.max(1, sum[f * 4 + 3])) * 2.6));
    if (first) this.fromNeb.set(this.toNeb.map((v) => v * 0.1));
    this.uniforms.uBow0.value = this.shown ? this.shown.bow : l.bow; this.uniforms.uLift0.value = this.shown ? this.shown.lift : l.lift;
    this.uniforms.uBow1.value = l.bow; this.uniforms.uLift1.value = l.lift;
    this.gains[0] = this.shown ? this.uniforms.uEdgeGain.value : l.edgeGain; this.gains[1] = l.edgeGain;
    this.gains[2] = this.shown ? this.uniforms.uDustGain.value : l.dustGain; this.gains[3] = l.dustGain;
    this.gains[4] = this.shown ? this.uniforms.uNodeGain.value : l.nodeGain; this.gains[5] = l.nodeGain;
    this.shown = l;
    if (nodeGeo) { (nodeGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true; (nodeGeo.getAttribute('aTo') as THREE.BufferAttribute).needsUpdate = true; }
    if (dustGeo) for (const k of ['position', 'aTo', 'aC0', 'aC1']) (dustGeo.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
    this.fillEdges();
    this.mix = 0; this.uniforms.uMix.value = 0;
    this.morphStart = performance.now(); this.morphDur = this.reduced ? 1 : dur * 1000;
    if (this.selected >= 0) this.focus(this.selected, false, dur);
    else this.home(dur);
    this.dirtyLabels = true;
  }

  private fillEdges(): void {
    const g = this.edges?.geometry; if (!g) return;
    const a0 = g.getAttribute('iA0').array as Float32Array, b0 = g.getAttribute('iB0').array as Float32Array;
    const a1 = g.getAttribute('iA1').array as Float32Array, b1 = g.getAttribute('iB1').array as Float32Array;
    const f = this.fromPos, t = this.toPos;
    for (let k = 0; k < this.drawn; k++) {
      const [a, b] = this.graph.edges[this.order[k]];
      const o = k * 3, ia = a * 3, ib = b * 3;
      a0[o] = f[ia]; a0[o + 1] = f[ia + 1]; a0[o + 2] = f[ia + 2]; b0[o] = f[ib]; b0[o + 1] = f[ib + 1]; b0[o + 2] = f[ib + 2];
      a1[o] = t[ia]; a1[o + 1] = t[ia + 1]; a1[o + 2] = t[ia + 2]; b1[o] = t[ib]; b1[o + 1] = t[ib + 1]; b1[o + 2] = t[ib + 2];
    }
    for (const k of ['iA0', 'iB0', 'iA1', 'iB1']) (g.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
  }

  /* ---------------- Caméra ---------------- */

  private flyTo(target: [number, number, number], pos: [number, number, number], dur: number): void {
    const c = this.controls; if (!c) return;
    this.fly.ft.copy(c.target); this.fly.fp.copy(this.camera.position);
    this.fly.tt.set(target[0], target[1], target[2]); this.fly.tp.set(pos[0], pos[1], pos[2]);
    this.fly.t0 = performance.now(); this.fly.dur = this.reduced ? 1 : Math.max(0.2, dur) * 1000; this.fly.on = true;
  }

  /** Cadrage d'ensemble de la forme courante. */
  home(dur = 1.2): void {
    const d = CAMERAS[this.mode];
    const k = WORLD * Math.max(1, 1.45 / Math.max(0.6, this.camera.aspect));
    const first = this.camera.position.lengthSq() === 0;
    if (first) this.camera.position.set(d[0] * k * 1.6, d[1] * k * 1.6, d[2] * k * 1.6);
    this.flyTo([0, AIM[this.mode] ?? (STILL.has(this.mode) ? 0 : -4), 0], [d[0] * k, d[1] * k, d[2] * k], dur);
  }

  /** Vol vers une note : elle et ses voisines tiennent dans le champ. */
  focus(i: number, select = true, dur = 1.1): void {
    if (i < 0 || i >= this.graph.nodes.length) return;
    if (select) this.select(i);
    const near = [i, ...neighboursOf(this.adj, i, this.degree, 24)];
    const fr = framing(this.toPos, near);
    const t: [number, number, number] = [this.toPos[i * 3], this.toPos[i * 3 + 1], this.toPos[i * 3 + 2]];
    const dist = Math.min(WORLD * 2.6, Math.max(WORLD * 0.35, fr.radius * 2.3 + WORLD * 0.25));
    const c = this.controls; if (!c) return;
    this.tmp.copy(this.camera.position).sub(c.target);
    if (this.tmp.lengthSq() < 1e-6) this.tmp.set(0, 0.3, 1);
    this.tmp.normalize().multiplyScalar(dist);
    this.flyTo(t, [t[0] + this.tmp.x, t[1] + this.tmp.y, t[2] + this.tmp.z], dur);
  }

  /** Vol vers un dossier : toutes ses notes dans le champ. */
  frameFolder(f: number, dur = 1.1): void {
    const members: number[] = [];
    for (let i = 0; i < this.folderOf.length; i++) if (this.folderOf[i] === f) members.push(i);
    if (!members.length || !this.controls) return;
    const fr = framing(this.toPos, members);
    const dist = Math.min(WORLD * 3, Math.max(WORLD * 0.5, fr.radius * 2.6));
    this.tmp.copy(this.camera.position).sub(this.controls.target).normalize().multiplyScalar(dist);
    this.flyTo(fr.center, [fr.center[0] + this.tmp.x, fr.center[1] + this.tmp.y, fr.center[2] + this.tmp.z], dur);
  }

  /* ---------------- Sélection et filtres ---------------- */

  select(i: number): void {
    if (i >= 0 && this.hidden[this.folderOf[i]]) this.hidden = toggleFolder(this.hidden, this.folderOf[i]);
    this.selected = i;
    this.applyStates(); this.renderCard(); this.renderFolders();
    this.onPick(i >= 0 ? this.paths[i] ?? null : null);
  }

  private applyStates(): void {
    nodeStates(this.folderOf, this.adj, this.selected, this.hidden, this.nodeState);
    edgeStates(this.graph.edges, this.nodeState, this.selected, this.edgeState);
    const ns = this.nodes?.geometry.getAttribute('aState') as THREE.BufferAttribute | undefined;
    if (ns) { const a = ns.array as Float32Array; for (let i = 0; i < a.length; i++) a[i] = this.nodeState[i]; ns.needsUpdate = true; }
    const es = this.edges?.geometry.getAttribute('iState') as THREE.InstancedBufferAttribute | undefined;
    if (es) { const a = es.array as Float32Array; for (let k = 0; k < this.drawn; k++) a[k] = this.edgeState[this.order[k]]; es.needsUpdate = true; }
    this.uniforms.uDim.value = this.selected >= 0 ? 0.45 : 1;
    this.nebulae.forEach((s, f) => { s.visible = !this.hidden[f]; });
    this.dirtyLabels = true;
    this.renderStats();
  }

  private toggle(k: 'pulses' | 'rotate' | 'conflicts'): void {
    this.prefs[k] = !this.prefs[k]; this.savePrefs(); this.syncButtons(); this.dirtyLabels = true;
  }

  private syncButtons(): void {
    this.element.querySelectorAll<HTMLElement>('[data-vb-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vbMode === this.mode)));
    for (const k of ['pulses', 'rotate', 'conflicts'] as const) this.element.querySelector(`[data-vb-toggle="${k}"]`)?.setAttribute('aria-pressed', String(this.prefs[k]));
    this.ui.hint.textContent = MODES.find((m) => m.id === this.mode)?.hint ?? '';
    const hudTitle = document.querySelector('.hud h1'); if (hudTitle) hudTitle.textContent = MODES.find((m) => m.id === this.mode)?.label ?? hudTitle.textContent;
    this.uniforms.uPulse.value = this.prefs.pulses ? 1 : 0;
    this.uniforms.uConflicts.value = this.prefs.conflicts ? 1 : 0;
    this.element.classList.toggle('vb-conf-on', this.prefs.conflicts);
  }

  /* ---------------- Interface ---------------- */

  private renderFolders(): void {
    const F = this.graph.folders.length;
    const rows = this.graph.folders.map((f, i) => `<div class="vb-frow${this.hidden[i] ? ' off' : ''}"><button type="button" class="vb-fname" data-vb-folder="${i}" aria-pressed="${!this.hidden[i]}" title="Afficher ou masquer ce dossier"><i style="background:${folderColor(i)}"></i><span translate="no">${esc(f.name)}</span><b>${fmt(f.count)}</b>${f.flagged ? `<em title="Notes en conflit"><u class="vb-adot"></u>${f.flagged}</em>` : ''}</button><button type="button" class="vb-solo" data-vb-solo="${i}" title="N'afficher que ce dossier" aria-label="N'afficher que ${esc(f.name)}">◎</button></div>`).join('');
    this.ui.folders.innerHTML = F ? rows : '<div class="vb-empty">Aucun dossier</div>';
  }

  private renderStats(): void {
    const N = this.graph.nodes.length, E = this.graph.edges.length;
    const vis = visibleCount(this.folderOf, this.hidden);
    const conf = this.graph.nodes.filter((n) => n.issues.length).length;
    const cut = this.drawn < E ? ` · <span>${fmt(this.drawn)} liens dessinés</span>` : '';
    this.ui.stats.innerHTML = `<b>${fmt(vis)}</b>${vis !== N ? ` / ${fmt(N)}` : ''} <span>notes</span> · <b>${fmt(E)}</b> <span>${E > 1 ? 'liens' : 'lien'}</span>${cut} · ${conf ? `<span class="vb-a"><u class="vb-adot"></u>${fmt(conf)} en conflit</span>` : '<span>aucun conflit</span>'}`;
  }

  private shortPath(i: number): string { const p = this.paths[i] ?? ''; const k = p.indexOf('\u0001'); return k >= 0 ? p.slice(k + 1) : p; }

  private renderCard(): void {
    const i = this.selected, card = this.ui.card;
    if (i < 0 || i >= this.graph.nodes.length) { card.hidden = true; card.textContent = ''; return; }
    const n = this.graph.nodes[i];
    const near = neighboursOf(this.adj, i, this.degree, 10);
    const more = this.degree[i] - near.length;
    const date = n.mtime ? new Date(n.mtime).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
    card.hidden = false;
    card.innerHTML = `<div class="vb-ck">Nœud sélectionné</div><div class="vb-ch"><span class="vb-dot" style="background:${folderColor(this.folderOf[i])}"></span><span class="vb-cf">${esc(this.folderName(this.folderOf[i]))}</span><button type="button" class="vb-x" data-vb-close aria-label="Désélectionner">×</button></div>
      <div class="vb-ct" translate="no">${esc(n.name)}</div><div class="vb-cp">${esc(this.shortPath(i))}</div>
      <div class="vb-cm">${fmt(this.degree[i])} lien${this.degree[i] > 1 ? 's' : ''}${date ? ` · ${esc(date)}` : ''}${n.issues.length ? ' · <span class="vb-a"><u class="vb-adot"></u>conflit de faits</span>' : ''}</div>
      ${near.length ? `<div class="vb-cn">${near.map((j) => `<button type="button" data-vb-node="${j}"><i style="background:${this.graph.nodes[j].issues.length ? '#F5B14C' : folderColor(this.folderOf[j])}"></i>${esc(this.names[j])}</button>`).join('')}${more > 0 ? `<span>+ ${fmt(more)} autres</span>` : ''}</div>` : '<div class="vb-cm">Aucun lien : note isolée.</div>'}
      <div class="vb-cb"><button type="button" class="vb-btn vb-fill" data-vb-open>Ouvrir la note</button><button type="button" class="vb-btn" data-vb-center>Centrer</button></div>`;
  }

  private renderSuggest(): void {
    const box = this.ui.sugg;
    if (!this.suggest.length) { box.textContent = ''; box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = this.suggest.map((i, k) => `<button type="button" role="option" aria-selected="${k === this.suggestAt}" data-vb-node="${i}"><i style="background:${folderColor(this.folderOf[i])}"></i><span>${esc(this.names[i])}</span><em>${esc(this.folderName(this.folderOf[i]))}</em></button>`).join('');
  }

  private bindUi(): void {
    const input = this.ui.search.querySelector('input') as HTMLInputElement;
    input.addEventListener('focus', () => { this.keepFocus = true; });
    input.addEventListener('blur', () => { queueMicrotask(() => { if (this.element.isConnected) this.keepFocus = false; }); setTimeout(() => { if (document.activeElement !== input && this.element.isConnected) { this.suggest = []; this.renderSuggest(); } }, 150); });
    input.addEventListener('input', () => { this.suggest = searchNotes(this.names, this.short, input.value, 8); this.suggestAt = 0; this.renderSuggest(); });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); if (this.suggest.length) { this.suggestAt = (this.suggestAt + (ev.key === 'ArrowDown' ? 1 : -1) + this.suggest.length) % this.suggest.length; this.renderSuggest(); } }
      else if (ev.key === 'Enter') { ev.preventDefault(); const i = this.suggest[this.suggestAt]; if (i !== undefined) { this.focus(i); this.suggest = []; this.renderSuggest(); input.blur(); this.keepFocus = false; } }
      else if (ev.key === 'Escape') { input.value = ''; this.suggest = []; this.renderSuggest(); input.blur(); this.keepFocus = false; }
      ev.stopPropagation();
    });
    this.element.addEventListener('click', (ev) => {
      const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-vb-mode],[data-vb-toggle],[data-vb-folder],[data-vb-solo],[data-vb-all],[data-vb-node],[data-vb-open],[data-vb-center],[data-vb-close],[data-vb-reset]');
      if (!el) return;
      ev.stopPropagation();
      const d = el.dataset;
      if (d.vbMode && isMode(d.vbMode) && d.vbMode !== this.mode) this.goto(d.vbMode);
      else if (d.vbToggle) this.toggle(d.vbToggle as 'pulses' | 'rotate' | 'conflicts');
      else if (d.vbFolder !== undefined) { this.hidden = toggleFolder(this.hidden, Number(d.vbFolder)); if (this.selected >= 0 && this.hidden[this.folderOf[this.selected]]) this.select(-1); else { this.applyStates(); this.renderFolders(); } }
      else if (d.vbSolo !== undefined) {
        this.hidden = soloFolder(this.hidden, Number(d.vbSolo));
        if (this.selected >= 0 && this.hidden[this.folderOf[this.selected]]) this.select(-1); else { this.applyStates(); this.renderFolders(); }
        if (this.hidden.some((h) => h)) this.frameFolder(Number(d.vbSolo)); else this.home();
      }
      else if ('vbAll' in d) { this.hidden = new Uint8Array(this.hidden.length); this.applyStates(); this.renderFolders(); if (this.selected < 0) this.home(); }
      else if (d.vbNode !== undefined) { this.focus(Number(d.vbNode)); this.suggest = []; this.renderSuggest(); (this.ui.search.querySelector('input') as HTMLInputElement).value = ''; this.keepFocus = false; }
      else if ('vbOpen' in d) { const p = this.paths[this.selected]; if (p) this.onOpen(p); }
      else if ('vbCenter' in d) this.focus(this.selected, false);
      else if ('vbClose' in d) { this.select(-1); }
      else if ('vbReset' in d) this.home();
    });
    this.element.addEventListener('keydown', (ev) => {
      if ((ev.target as HTMLElement).tagName === 'INPUT') return;
      if (ev.key === 'Escape' && this.selected >= 0) { this.select(-1); ev.stopPropagation(); }
      else if (ev.key === '/') { ev.preventDefault(); input.focus(); }
    });
  }

  private bindCanvas(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (ev) => { this.pointer.down = true; this.pointer.moved = false; this.pointer.downX = ev.clientX; this.pointer.downY = ev.clientY; });
    c.addEventListener('pointermove', (ev) => {
      const r = c.getBoundingClientRect();
      this.pointer.x = ev.clientX - r.left; this.pointer.y = ev.clientY - r.top; this.pointer.in = true;
      if (this.pointer.down && Math.hypot(ev.clientX - this.pointer.downX, ev.clientY - this.pointer.downY) > 4) this.pointer.moved = true;
    });
    c.addEventListener('pointerleave', () => { this.pointer.in = false; this.setHover(-1); });
    c.addEventListener('pointerup', (ev) => {
      const was = this.pointer.down && !this.pointer.moved && ev.button === 0; this.pointer.down = false;
      if (!was) return;
      const r = c.getBoundingClientRect();
      const i = this.pick(ev.clientX - r.left, ev.clientY - r.top);
      if (i >= 0) this.focus(i); else if (this.selected >= 0) this.select(-1);
    });
    c.addEventListener('dblclick', () => { if (this.hovered >= 0 && this.hovered === this.selected) { const p = this.paths[this.selected]; if (p) this.onOpen(p); } });
  }

  /** Note la plus proche du pointeur, à l'écran (-1 : aucune). */
  private pick(x: number, y: number): number {
    const N = this.graph.nodes.length; if (!N) return -1;
    this.camera.updateMatrixWorld();
    this.vp.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const m = this.vp.elements, P = this.curPos;
    const sc = this.uniforms.uScale.value / (this.renderer?.getPixelRatio() ?? 1);
    let best = -1, bestD = Infinity;
    for (let i = 0; i < N; i++) {
      if (this.nodeState[i] === HIDDEN) continue;
      const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2];
      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      if (w <= 0.5) continue;
      const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w * 0.5 + 0.5) * this.w;
      const sy = (0.5 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w * 0.5) * this.h;
      const d = Math.hypot(sx - x, sy - y);
      const r = Math.max(9, (this.sizes[i] * sc) / w * 0.4);
      // Une note estompée se laisse choisir, mais après les notes mises en avant.
      const score = d / r + (this.nodeState[i] === 1 ? 0.35 : 0) + w * 1e-5;
      if (d <= r && score < bestD) { bestD = score; best = i; }
    }
    return best;
  }

  private setHover(i: number): void {
    if (i === this.hovered) return;
    this.hovered = i;
    this.canvas.style.cursor = i >= 0 ? 'pointer' : '';
    const tip = this.ui.tip;
    if (i < 0) { tip.hidden = true; return; }
    const n = this.graph.nodes[i];
    tip.hidden = false;
    tip.innerHTML = `<b translate="no">${esc(n.name)}</b><span><i style="background:${folderColor(this.folderOf[i])}"></i>${esc(this.folderName(this.folderOf[i]))} · ${fmt(this.degree[i])} lien${this.degree[i] > 1 ? 's' : ''}${n.issues.length ? ' · <em><u class="vb-adot"></u>conflit</em>' : ''}</span>`;
  }

  /* ---------------- Boucle ---------------- */

  private frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    if (!this.element.isConnected) { this.stop(); return; }
    const r = this.renderer, c = this.controls, comp = this.composer;
    if (!r || !c || !comp) return;
    if (document.hidden) return;
    // Pendant le calcul du réseau, on dessine moins souvent pour lui laisser le processeur.
    if (!this.ui.busy.hidden && (this.frameNo++ % 8) !== 0) return;
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    this.uniforms.uTime.value += dt;
    // Fondu entre deux formes.
    let moving = false;
    if (this.mix < 1) {
      this.mix = Math.min(1, (now - this.morphStart) / Math.max(1, this.morphDur));
      moving = true;
    }
    const e = ease(this.mix);
    this.uniforms.uMix.value = e;
    this.uniforms.uEdgeGain.value = this.gains[0] + (this.gains[1] - this.gains[0]) * e;
    this.uniforms.uDustGain.value = this.gains[2] + (this.gains[3] - this.gains[2]) * e;
    this.uniforms.uNodeGain.value = this.gains[4] + (this.gains[5] - this.gains[4]) * e;
    if (moving) { const f = this.fromPos, t = this.toPos, cp = this.curPos; for (let i = 0; i < cp.length; i++) cp[i] = f[i] + (t[i] - f[i]) * e; }
    // Vol de la caméra.
    if (this.fly.on) {
      const k = Math.min(1, (now - this.fly.t0) / this.fly.dur), q = ease(k);
      c.target.lerpVectors(this.fly.ft, this.fly.tt, q);
      this.camera.position.lerpVectors(this.fly.fp, this.fly.tp, q);
      if (k >= 1) this.fly.on = false;
      this.dirtyLabels = true;
    }
    c.autoRotate = this.prefs.rotate && !STILL.has(this.mode) && !this.fly.on && this.selected < 0 && now > this.idleUntil && !this.pointer.down;
    c.update();
    // Distances du brouillard autour du point regardé.
    const dist = this.camera.position.distanceTo(c.target);
    this.uniforms.uFogNear.value = Math.max(1, dist - WORLD * 0.35);
    this.uniforms.uFogFar.value = dist + WORLD * 1.5;
    // Nébuleuses.
    for (let f = 0; f < this.nebulae.length; f++) {
      const s = this.nebulae[f];
      s.position.set(this.fromNeb[f * 3] + (this.toNeb[f * 3] - this.fromNeb[f * 3]) * e, this.fromNeb[f * 3 + 1] + (this.toNeb[f * 3 + 1] - this.fromNeb[f * 3 + 1]) * e, this.fromNeb[f * 3 + 2] + (this.toNeb[f * 3 + 2] - this.fromNeb[f * 3 + 2]) * e);
      const size = this.nebSize[f] * (0.4 + 0.6 * e);
      s.scale.set(size, size, 1);
      s.material.opacity = (this.selected >= 0 ? 0.03 : 0.075) * (this.prefs.conflicts ? 0.5 : 1);
    }
    // Anneaux de sélection et de survol.
    if (this.ring) {
      const g = this.ring.geometry, a = g.getAttribute('position').array as Float32Array, sz = g.getAttribute('aSize').array as Float32Array;
      const put = (slot: number, i: number): void => {
        if (i < 0) { sz[slot] = 0; return; }
        a[slot * 3] = this.curPos[i * 3]; a[slot * 3 + 1] = this.curPos[i * 3 + 1]; a[slot * 3 + 2] = this.curPos[i * 3 + 2]; sz[slot] = this.sizes[i];
      };
      put(0, this.selected); put(1, this.hovered !== this.selected ? this.hovered : -1);
      (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true; (g.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    }
    // Survol : une recherche par image au plus.
    if (this.pointer.in && !this.pointer.down) {
      const i = this.pick(this.pointer.x, this.pointer.y);
      this.setHover(i);
      if (i >= 0) { const tip = this.ui.tip; tip.style.transform = `translate(${Math.min(this.w - 240, this.pointer.x + 16)}px, ${this.pointer.y + 14}px)`; }
    }
    if (moving || this.dirtyLabels || c.autoRotate) this.placeLabels(e);
    comp.render(dt);
  };

  private placeLabels(e: number): void {
    this.dirtyLabels = false;
    this.camera.updateMatrixWorld();
    this.vp.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const m = this.vp.elements;
    const dist = this.camera.position.distanceTo(this.controls?.target ?? this.tmp.set(0, 0, 0));
    let used = 0;
    const put = (x: number, y: number, z: number, text: string | null, cls: string, alpha: number, dx = 0): void => {
      const d = this.labels[used++]; if (!d) return;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 1) { d.hidden = true; return; }
      const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * this.w;
      const sy = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * this.h;
      if (sx < -200 || sx > this.w + 200 || sy < -50 || sy > this.h + 50) { d.hidden = true; return; }
      if (text !== null && d.textContent !== text) d.textContent = text;
      if (cls && d.dataset.k !== cls) { d.className = `vb-lab ${cls}`; d.dataset.k = cls; }
      const fog = 1 - 0.7 * Math.min(1, Math.max(0, (w - (dist - WORLD * 0.3)) / (WORLD * 1.6)));
      d.hidden = alpha * fog < 0.04;
      d.style.opacity = (alpha * fog).toFixed(2);
      d.style.transform = `translate(${(sx + dx).toFixed(1)}px, ${sy.toFixed(1)}px)`;
      this.lastX = sx + dx; this.lastY = sy;
    };
    const F = Math.min(24, this.graph.folders.length);
    const busy = this.selected >= 0;
    for (let f = 0; f < F; f++) {
      const x = this.fromAnchors[f * 3] + (this.toAnchors[f * 3] - this.fromAnchors[f * 3]) * e;
      const y = this.fromAnchors[f * 3 + 1] + (this.toAnchors[f * 3 + 1] - this.fromAnchors[f * 3 + 1]) * e;
      const z = this.fromAnchors[f * 3 + 2] + (this.toAnchors[f * 3 + 2] - this.fromAnchors[f * 3 + 2]) * e;
      put(x, y, z, null, '', this.hidden[f] || !this.graph.folders[f].count ? 0 : busy ? 0.3 : 0.95);
    }
    // Graduations (chronologie, roue).
    const l = this.shown;
    const tickAlpha = l?.ticks.length || l?.undated ? Math.max(0, (e - 0.6) / 0.4) : 0;
    const ticks = l?.ticks ?? [];
    for (let k = 0; k < 12; k++) {
      const t = ticks[k];
      if (t && tickAlpha > 0) put(t.x, t.y, 0, t.label, 'vb-lab-tick', tickAlpha * 0.9);
      else if (k === 11 && l?.undated && tickAlpha > 0) put(l.undated[0], l.undated[1], l.undated[2], 'Sans date', 'vb-lab-tick', tickAlpha * 0.9);
      else { const d = this.labels[used++]; if (d) d.hidden = true; }
    }
    // Note sélectionnée et ses voisines ; sinon, avec les conflits affichés, les notes en conflit.
    const P = this.curPos;
    const sel = this.selected;
    const names = sel >= 0 ? [sel, ...neighboursOf(this.adj, sel, this.degree, 14)] : this.prefs.conflicts ? this.alerts : [];
    let boxes = 0;
    for (let k = 0; k < 16; k++) {
      const i = names[k];
      if (i === undefined || this.nodeState[i] === HIDDEN) { const d = this.labels[used++]; if (d) d.hidden = true; continue; }
      const alert = sel < 0;
      put(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], alert ? `▲ ${this.names[i]}` : this.names[i], i === sel ? 'vb-lab-sel' : alert ? 'vb-lab-alert' : 'vb-lab-near', i === sel ? 1 : 0.9, 10);
      // Pas d'étiquettes qui se chevauchent : la plus importante (la première) garde sa place.
      const d = this.labels[used - 1];
      if (d && !d.hidden) {
        const x = this.lastX, y = this.lastY, wd = (d.textContent?.length ?? 0) * 7 + 14;
        let hit = false;
        for (let b = 0; b < boxes && !hit; b++) { const o = b * 3; hit = Math.abs(this.box[o + 1] - y) < 18 && x < this.box[o] + this.box[o + 2] && this.box[o] < x + wd; }
        if (hit) d.hidden = true; else if (boxes < 16) { this.box[boxes * 3] = x; this.box[boxes * 3 + 1] = y; this.box[boxes * 3 + 2] = wd; boxes++; }
      }
    }
    for (; used < this.labels.length; used++) this.labels[used].hidden = true;
  }
}
