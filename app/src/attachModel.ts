/** Visionneuse 3D de l'aperçu d'une pièce jointe (glb, gltf, obj, stl, fbx). Chargée à la demande : three n'est lu qu'à l'ouverture d'un modèle. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

function parse(ext: string, buf: ArrayBuffer): Promise<THREE.Object3D> {
  const text = (): string => new TextDecoder('utf-8').decode(buf);
  if (ext === 'glb' || ext === 'gltf') return new Promise((res, rej) => new GLTFLoader().parse(ext === 'gltf' ? text() : buf, '', (g) => res(g.scene), (e) => rej(new Error(e.message || 'glTF illisible'))));
  if (ext === 'obj') return Promise.resolve(new OBJLoader().parse(text()));
  if (ext === 'stl') return Promise.resolve(new THREE.Mesh(new STLLoader().parse(buf), new THREE.MeshStandardMaterial({ color: 0xb8b8b8, roughness: 0.6, metalness: 0.1 })));
  if (ext === 'fbx') return Promise.resolve(new FBXLoader().parse(buf, ''));
  return Promise.reject(new Error(`format 3D non pris en charge : .${ext}`));
}

/** Affiche le modèle dans `host` (rotation à la souris, molette pour zoomer). Rend la fonction qui libère tout. */
export async function showModel(host: HTMLElement, ext: string, buf: ArrayBuffer, say: (m: string) => void): Promise<() => void> {
  const model = await parse(ext, buf);
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { throw new Error('la 3D (WebGL) n\'est pas disponible sur cet ordinateur'); }
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555566, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(3, 5, 4); scene.add(sun);
  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty()) { renderer.dispose(); throw new Error('le modèle est vide'); }
  const size = box.getSize(new THREE.Vector3()); const center = box.getCenter(new THREE.Vector3());
  model.position.sub(center); scene.add(model);
  const radius = Math.max(size.x, size.y, size.z) || 1;
  const camera = new THREE.PerspectiveCamera(45, 1, radius / 100, radius * 100);
  camera.position.set(radius * 1.4, radius * 0.9, radius * 1.8);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = 1.2;
  const stop = (): void => { controls.autoRotate = false; };
  renderer.domElement.addEventListener('pointerdown', stop);
  renderer.domElement.className = 'att-3d'; renderer.domElement.setAttribute('role', 'img'); renderer.domElement.setAttribute('aria-label', 'Modèle 3D : glisser pour tourner, molette pour zoomer');
  host.append(renderer.domElement);
  const fit = (): void => {
    const w = Math.max(host.clientWidth, 1); const h = Math.max(host.clientHeight, 1);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  fit();
  const ro = new ResizeObserver(fit); ro.observe(host);
  let raf = 0; let alive = true;
  const loop = (): void => { if (!alive) return; controls.update(); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
  loop();
  say('Glisser pour tourner, molette pour zoomer.');
  return () => {
    alive = false; cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
    scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose()); });
    renderer.dispose(); renderer.domElement.remove();
  };
}
