/** Apparence commune des vues 3D : halo lumineux autour des points et poussière d'étoiles, comme dans la vue du vault. */
import * as THREE from 'three';
let tex: THREE.CanvasTexture | null = null;
export function haloTexture(): THREE.CanvasTexture {
  if (tex) return tex;
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d') as CanvasRenderingContext2D;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,.55)'); g.addColorStop(0.5, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128); tex = new THREE.CanvasTexture(c); return tex;
}
/** Halo additif, enfant du maillage (suit sa taille). Non sélectionnable (pas dans la liste de picking). */
export const bright = (hex: number, k = 0.5): number => new THREE.Color(hex).lerp(new THREE.Color(0xffffff), k).getHex();
export function halo(color: number, scale = 3.4, opacity = 0.5): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), color: bright(color, 0.35), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
  s.scale.setScalar(scale); s.raycast = () => undefined; return s;
}
/** Poussière d'étoiles autour de la scène : donne de la profondeur sans bruit visuel. */
export function dust(center: [number, number, number], radius: number, count = 450): THREE.Points {
  const a = new Float32Array(count * 3); let seed = 7; const r = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < count; i++) { const u = r() * 2 - 1, t = r() * Math.PI * 2, k = Math.cbrt(r()) * radius * 2.2; const s = Math.sqrt(1 - u * u); a[i * 3] = center[0] + k * s * Math.cos(t); a[i * 3 + 1] = center[1] + k * u; a[i * 3 + 2] = center[2] + k * s * Math.sin(t); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9fb4ff, size: 0.09, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }));
}
