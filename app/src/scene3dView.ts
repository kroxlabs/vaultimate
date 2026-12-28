/** Dessin d'une scène 3D (three), chargé à la demande : le Studio ne lit three que si un film contient un modèle. */
import { locale } from './i18n';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { animTime, camPosition, envAngle, fovOf, lightOf, materialKey, orbitPose, stageKey, type Material, type ModelBlock, type Stage } from './scene3d';

interface Parsed { obj: THREE.Object3D; clips: THREE.AnimationClip[]; gltf?: boolean }
async function parse(ext: string, buf: ArrayBuffer): Promise<Parsed> {
  if (ext === 'glb' || ext === 'gltf') return new Promise((res, rej) => new GLTFLoader().parse(ext === 'gltf' ? new TextDecoder('utf-8').decode(buf) : buf, '', (g) => res({ obj: g.scene, clips: g.animations, gltf: true }), (e) => rej(new Error(e.message || 'glb illisible'))));
  if (ext === 'obj') return { obj: new OBJLoader().parse(new TextDecoder('utf-8').decode(buf)), clips: [] };
  if (ext === 'stl') return { obj: new THREE.Mesh(new STLLoader().parse(buf), new THREE.MeshStandardMaterial({ color: 0xb8b8b8, roughness: 0.6, metalness: 0.1 })), clips: [] };
  if (ext === 'fbx') { const o = new FBXLoader().parse(buf, ''); return { obj: o, clips: o.animations }; }
  throw new Error(`format 3D non pris en charge : .${ext}`);
}

/** Éclairage d'ambiance de type studio, calculé une fois par rendu (pas de fichier à fournir). */
/** Un fondu rond : opaque au centre, transparent sur le bord, pour que le sol n'ait pas de bord net quand il n'y a pas de fond uni. */
function fadeTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, '#fff'); g.addColorStop(0.55, '#fff'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
/** Matière du sol d'un décor : sa couleur, d'autant plus miroir que `gloss` est grand. */
function stageFloor(st: Stage): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: st.floor, roughness: 1 - 0.85 * (st.gloss ?? 0.2), metalness: 0.1 * (st.gloss ?? 0.2), alphaMap: fadeTexture(), transparent: true });
}
function studioEnv(r: THREE.WebGLRenderer): THREE.Texture {
  const gen = new THREE.PMREMGenerator(r); const room = new RoomEnvironment(); const t = gen.fromScene(room, 0.04).texture; room.dispose(); gen.dispose(); return t;
}
/** Visualiseur : le modèle dans `host`, qu'on tourne à la souris (glisser), qu'on approche à la molette. Renvoie de quoi le fermer. */
export async function showModel(ext: string, buf: ArrayBuffer, host: HTMLElement): Promise<{ close: () => void; info: string }> {
  const { obj, clips } = await parse(ext.toLowerCase(), buf);
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) throw new Error('le modèle est vide');
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { throw new Error('la 3D (WebGL) n\'est pas disponible sur cet ordinateur'); }
  const scene = new THREE.Scene(); scene.add(new THREE.HemisphereLight(0xffffff, 0x555566, 0.5));
  scene.environment = studioEnv(renderer); scene.environmentIntensity = 1; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const key = new THREE.DirectionalLight(0xffffff, 1.6); scene.add(key);
  obj.position.sub(box.getCenter(new THREE.Vector3())); scene.add(obj);
  const size = box.getSize(new THREE.Vector3()), r = Math.max(size.length() / 2, 1e-6);
  const cam = new THREE.PerspectiveCamera(35, 1, r / 50, r * 60); key.position.set(r, r * 1.5, r * 2);
  const mixer = clips.length ? new THREE.AnimationMixer(obj) : null; mixer?.clipAction(clips[0]!).play();
  let yaw = 0.6, pitch = 0.3, dist = 3.6, auto = true, drag = false, lx = 0, ly = 0, last = performance.now(), raf = 0, alive = true;
  const el = renderer.domElement; el.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;cursor:grab';
  host.appendChild(el);
  const fit = (): void => { const w = Math.max(host.clientWidth, 1), h = Math.max(host.clientHeight, 1); renderer.setPixelRatio(window.devicePixelRatio || 1); renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  const ro = new ResizeObserver(fit); ro.observe(host); fit();
  const down = (e: PointerEvent): void => { drag = true; auto = false; lx = e.clientX; ly = e.clientY; el.setPointerCapture(e.pointerId); el.style.cursor = 'grabbing'; };
  const move = (e: PointerEvent): void => { if (!drag) return; yaw -= (e.clientX - lx) * 0.01; pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - ly) * 0.01)); lx = e.clientX; ly = e.clientY; };
  const up = (): void => { drag = false; el.style.cursor = 'grab'; };
  const wheel = (e: WheelEvent): void => { e.preventDefault(); dist = Math.max(0.8, Math.min(12, dist * Math.exp(e.deltaY * 0.001))); };
  const dbl = (): void => { auto = true; yaw = 0.6; pitch = 0.3; dist = 3.6; };
  el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('wheel', wheel, { passive: false }); el.addEventListener('dblclick', dbl);
  const loop = (now: number): void => {
    if (!alive) return; const dt = Math.min((now - last) / 1000, 0.1); last = now;
    if (auto) yaw += dt * 0.5; mixer?.update(dt);
    const R = r * dist, cp = Math.cos(pitch);
    cam.position.set(R * cp * Math.sin(yaw), R * Math.sin(pitch), R * cp * Math.cos(yaw)); cam.lookAt(0, 0, 0);
    renderer.render(scene, cam); raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  let tris = 0; obj.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g) tris += g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3; });
  const dims = [size.x, size.y, size.z].map((v) => (Math.round(v * 100) / 100).toLocaleString(locale())).join(' × ');
  const info = `${dims} (unités du modèle) · ${Math.round(tris).toLocaleString(locale())} triangles${clips.length ? ` · animation « ${clips[0]!.name || 'sans nom'} »` : ''}`;
  return { info, close: () => { alive = false; cancelAnimationFrame(raf); ro.disconnect(); el.remove(); obj.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); }); renderer.dispose(); } };
}

/** Un modèle chargé et prêt à être photographié, à n'importe quel instant, dans un canevas transparent. */
export class Rig {
  private renderer: THREE.WebGLRenderer; private scene = new THREE.Scene(); private camera: THREE.PerspectiveCamera; private radius: number;
  size = '';
  private mixer: THREE.AnimationMixer | null = null; private lightKey = ''; private lights: THREE.Light[] = []; private hemi = new THREE.HemisphereLight(0xffffff, 0x555566, 1.6);
  /** Le modèle a une animation embarquée (marche, battement…) que `anim` peut jouer. */
  hasAnimation = false;
  private maps = new Map<string, THREE.Texture>(); private hdris = new Map<string, THREE.Texture>(); private gltf = false;
  private stageSeen = ''; private envKey = ''; private matKey = ''; private originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private env: THREE.Texture | null = null; private envOn = -1; private model: THREE.Object3D; private floor: THREE.Mesh | null = null; private floorY = 0; private castOn = false;
  private constructor(p: Parsed) {
    const model = p.obj; this.model = model; this.gltf = !!p.gltf;
    try { this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); } catch { throw new Error('la 3D (WebGL) n\'est pas disponible sur cet ordinateur'); }
    this.renderer.setClearColor(0x000000, 0); this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.add(this.hemi);
    if (p.clips.length) { this.mixer = new THREE.AnimationMixer(model); this.mixer.clipAction(p.clips[0]!).play(); this.hasAnimation = true; }
    const box = new THREE.Box3().setFromObject(model);
    if (box.isEmpty()) { this.renderer.dispose(); throw new Error('le modèle est vide'); }
    model.position.sub(box.getCenter(new THREE.Vector3())); this.scene.add(model);
    const s = box.getSize(new THREE.Vector3()); this.radius = Math.max(s.length() / 2, 1e-6); this.floorY = -s.y / 2;
    this.camera = new THREE.PerspectiveCamera(35, 1, this.radius / 50, this.radius * 60);
    this.setLight('soft');
  }
  /** Les fichiers d'habillage (texture, carte `.hdr`) que ce bloc demande et que le modèle n'a pas encore. */
  missing(b: ModelBlock): string[] { return [b.mat?.map && !this.maps.has(b.mat.map) ? b.mat.map : '', b.hdri && !this.hdris.has(b.hdri) ? b.hdri : ''].filter(Boolean); }
  /** Pose une image de texture lue sur le disque. */
  async addMap(path: string, bytes: ArrayBuffer): Promise<void> {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart])); const tex = new THREE.Texture(bmp as unknown as HTMLImageElement);
    tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = !this.gltf; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = 8; tex.needsUpdate = true; this.maps.set(path, tex);
  }
  /** Pose une carte d'éclairage `.hdr` lue sur le disque : l'éclairage et les reflets en viennent. */
  async addHdri(path: string, bytes: ArrayBuffer): Promise<void> {
    const d = new RGBELoader().parse(bytes); if (!d || !d.data) throw new Error('carte .hdr illisible'); if (d.width < 64) throw new Error('carte .hdr trop petite (64 pixels de large au moins)');
    const eq = new THREE.DataTexture(d.data as unknown as BufferSource, d.width, d.height, THREE.RGBAFormat, d.type); eq.colorSpace = THREE.LinearSRGBColorSpace; eq.minFilter = eq.magFilter = THREE.LinearFilter; eq.generateMipmaps = false; eq.flipY = true; eq.needsUpdate = true;
    const gen = new THREE.PMREMGenerator(this.renderer); this.hdris.set(path, gen.fromEquirectangular(eq).texture); eq.dispose(); gen.dispose();
  }
  /** Change l'éclairage (positions en multiples du rayon du modèle). */
  private setLight(name: string): void {
    if (name === this.lightKey) return; this.lightKey = name;
    for (const l of this.lights) this.scene.remove(l); this.lights = [];
    const rig = lightOf(name); this.hemi.intensity = rig.hemi * (this.envOn > 0 ? 0.3 : 1);
    for (const [x, y, z, i] of [rig.key, rig.fill, rig.rim]) { if (i <= 0) continue; const l = new THREE.DirectionalLight(0xffffff, i); l.position.set(x * this.radius, y * this.radius, z * this.radius); this.scene.add(l); this.lights.push(l); }
    const key = this.lights[0];
    const sh = (key as THREE.DirectionalLight | undefined)?.shadow;
    if (key && sh) { key.castShadow = true; sh.mapSize.set(1024, 1024); const c = sh.camera as THREE.OrthographicCamera; const e = this.radius * 2.5; c.left = -e; c.right = e; c.top = e; c.bottom = -e; c.near = this.radius * 0.1; c.far = this.radius * 14; sh.bias = -0.0005; sh.radius = 4; }
  }
  /** Éclairage d'ambiance (0 = éteint) : réflexions réalistes ; la lumière d'hémisphère baisse et les couleurs passent par un mappage de tons.
   *  Une carte `.hdr` chargée remplace la pièce de studio fournie. */
  private setEnv(k: number, hdri?: string): void {
    const tex = hdri ? this.hdris.get(hdri) : undefined, key = `${k}|${tex ? hdri : ''}`;
    if (key === this.envKey) return; this.envKey = key; this.envOn = k;
    if (k > 0 && !tex && !this.env) this.env = studioEnv(this.renderer);
    this.scene.environment = k > 0 ? tex ?? this.env : null; this.scene.environmentIntensity = k;
    this.renderer.toneMapping = k > 0 ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.hemi.intensity = lightOf(this.lightKey).hemi * (k > 0 ? 0.3 : 1);
  }
  /** Matière imposée : chaque maillage reçoit un matériau physique copié de celui du fichier, repris tel quel quand la matière est retirée. */
  private setMaterial(m: Material | undefined): void {
    const loaded = m?.map ? this.maps.has(m.map) : false, key = materialKey(m) + (loaded ? '+map' : ''); if (key === this.matKey) return; this.matKey = key;
    this.model.traverse((o) => {
      const mesh = o as THREE.Mesh; if (!mesh.isMesh) return;
      if (!this.originals.has(mesh)) this.originals.set(mesh, mesh.material);
      const base = this.originals.get(mesh)!;
      if (!m) { mesh.material = base; return; }
      const list = Array.isArray(base) ? base : [base];
      const out = list.map((src) => {
        const mat = new THREE.MeshPhysicalMaterial();
        if ((src as THREE.MeshStandardMaterial).isMeshStandardMaterial || (src as THREE.MeshBasicMaterial).isMeshBasicMaterial || (src as THREE.MeshPhongMaterial).isMeshPhongMaterial) {
          const s2 = src as THREE.MeshStandardMaterial; mat.color.copy(s2.color); mat.map = s2.map ?? null; mat.normalMap = s2.normalMap ?? null; mat.side = s2.side; mat.transparent = s2.transparent; mat.opacity = s2.opacity;
          if (s2.isMeshStandardMaterial) { mat.metalness = s2.metalness; mat.roughness = s2.roughness; mat.metalnessMap = s2.metalnessMap; mat.roughnessMap = s2.roughnessMap; mat.emissive.copy(s2.emissive); mat.emissiveMap = s2.emissiveMap; mat.emissiveIntensity = s2.emissiveIntensity; }
        }
        if (m.map && this.maps.has(m.map)) { mat.map = this.maps.get(m.map)!; if (!m.tint) mat.color.set(0xffffff); }
        if (m.tint) mat.color.set(m.tint);
        if (m.metal !== undefined) { mat.metalness = m.metal; mat.metalnessMap = null; }
        if (m.rough !== undefined) { mat.roughness = m.rough; mat.roughnessMap = null; }
        if (m.clear !== undefined) { mat.clearcoat = m.clear; mat.clearcoatRoughness = 0.05; }
        if (m.emissive) { mat.emissive.set(m.emissive); mat.emissiveMap = null; mat.emissiveIntensity = m.glow ?? 1; } else if (m.glow !== undefined) mat.emissiveIntensity = m.glow;
        mat.needsUpdate = true; return mat;
      });
      mesh.material = Array.isArray(base) ? out : out[0]!;
    });
  }
  /** Sol invisible sous le modèle : seule l'ombre portée se voit (le fond reste transparent). */
  private setGround(on: boolean): void {
    if (on !== this.castOn) { this.castOn = on; this.model.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = on; }); }
    if (on && !this.floor) {
      this.floor = new THREE.Mesh(new THREE.PlaneGeometry(this.radius * 12, this.radius * 12), new THREE.ShadowMaterial({ opacity: 0.4 }));
      this.floor.rotation.x = -Math.PI / 2; this.floor.position.y = this.floorY - this.radius * 0.002; this.floor.receiveShadow = true; this.scene.add(this.floor);
    }
    if (this.floor) this.floor.visible = on;
  }
  /** Décor partagé : un sol (couleur, brillance) qui se fond au loin dans le fond (couleur unie). Sans décor, seul l'ombre du sol `ground` se voit. */
  private setStage(st: Stage | undefined, ground: boolean): void {
    const key = `${stageKey(st)}|${ground}`; if (key === this.stageSeen) return; this.stageSeen = key;
    this.setGround(ground || !!st?.floor);
    if (this.floor) {
      const old = this.floor.material as THREE.Material; this.floor.material = st?.floor ? stageFloor(st) : new THREE.ShadowMaterial({ opacity: 0.4 }); old.dispose();
      this.floor.scale.setScalar(st?.floor ? 6 : 1);
    }
    const back = st?.backdrop ? new THREE.Color(st.backdrop) : null;
    this.scene.background = back; this.scene.fog = back ? new THREE.Fog(back, this.radius * 14, this.radius * 40) : null;
  }
  static async load(ext: string, buf: ArrayBuffer): Promise<Rig> { return new Rig(await parse(ext.toLowerCase(), buf)); }
  /** L'image à l'instant `t` du calque (secondes depuis son début) : `w` pixels de large, `h` de haut (carrée si `h` manque). */
  frame(b: ModelBlock, t: number, w: number, h = w): HTMLCanvasElement {
    if (`${w}x${h}` !== this.size) { this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); this.size = `${w}x${h}`; this.camera.aspect = w / h; }
    this.setLight(b.light ?? 'soft'); this.setEnv(b.env ?? (b.hdri ? 1 : 0), b.hdri); this.setStage(b.stage, !!b.ground); this.setMaterial(b.mat);
    this.scene.environmentRotation.y = envAngle(b, t);
    const fov = fovOf(b); if (this.camera.fov !== fov) this.camera.fov = fov;
    if (this.mixer) this.mixer.setTime(animTime(b, t));
    const [x, y, z] = camPosition(orbitPose(b, t), this.radius);
    this.camera.position.set(x, y, z); this.camera.lookAt(0, 0, 0); this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }
  dispose(): void {
    this.scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
    this.originals.forEach((m) => (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose()));
    this.maps.forEach((t) => t.dispose()); this.hdris.forEach((t) => t.dispose());
    this.env?.dispose(); this.renderer.dispose();
  }
}
