/** Scène 3D dans la timeline : un modèle (glb, obj, stl, fbx du dossier du Studio) posé comme un calque, qui tourne pendant le plan.
 *  Pur : la pose de la caméra et la place du calque. Le dessin (three) est dans `scene3dView.ts`, chargé à la demande. */
export const MODEL_RE = /\.(glb|gltf|obj|stl|fbx)$/i;
export interface Pose { az: number; el: number; dist: number }
/** Matière imposée au modèle (par-dessus celle du fichier) : couleur, métal, rugosité, vernis (reflets nets), lueur. */
export interface Material { tint?: string; metal?: number; rough?: number; clear?: number; emissive?: string; glow?: number; /** image de texture (png, jpg, webp) du dossier du Studio, posée sur le modèle */ map?: string }
/** Décor partagé de la scène : un sol (couleur, brillance) et un fond. Le sol se fond dans le fond au loin (brume), l'horizon reste net quand la caméra tourne. */
export interface Stage { floor?: string; gloss?: number; backdrop?: string }
export interface ModelBlock { full?: boolean; stage?: Stage; spin?: number; tilt?: number; dist?: number; push?: number; anim?: number; light?: string; ground?: boolean; env?: number; /** carte d'éclairage `.hdr` du dossier du Studio : l'éclairage et les reflets viennent d'elle */ hdri?: string; az?: number; fov?: number; envspin?: number; mat?: Material; dur: number }

const HEX = /^#[0-9a-f]{6}$/i;
/** Chemin d'un fichier du dossier du Studio donné par une IA : relatif, sans « .. », avec l'une des extensions voulues ; sinon ''. */
export function assetPath(raw: unknown, ext: RegExp): string {
  if (typeof raw !== 'string') return '';
  const p = raw.trim().replace(/\\/g, '/');
  return p.length < 200 && ext.test(p) && !p.startsWith('/') && !p.includes(':') && !p.split('/').some((x) => x === '..' || x === '') ? p : '';
}
export const MAP_RE = /\.(png|jpe?g|webp)$/i, HDRI_RE = /\.hdr$/i;
const unit = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 100) / 100 : undefined);
/** Nettoie une matière donnée par une IA : seuls les réglages connus et valides restent, bornés. `undefined` si rien ne reste. */
export function cleanMaterial(raw: unknown): Material | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>, m: Material = {};
  if (typeof r.tint === 'string' && HEX.test(r.tint)) m.tint = r.tint.toLowerCase();
  if (typeof r.emissive === 'string' && HEX.test(r.emissive)) m.emissive = r.emissive.toLowerCase();
  const map = assetPath(r.map, MAP_RE); if (map) m.map = map;
  const metal = unit(r.metal, 0, 1), rough = unit(r.rough, 0, 1), clear = unit(r.clear, 0, 1), glow = unit(r.glow, 0, 3);
  if (metal !== undefined) m.metal = metal; if (rough !== undefined) m.rough = rough; if (clear !== undefined) m.clear = clear; if (glow !== undefined) m.glow = glow;
  return Object.keys(m).length ? m : undefined;
}
/** Nettoie un décor donné par une IA : couleurs #rrggbb et brillance 0 à 1 ; `undefined` si rien ne reste. */
export function cleanStage(raw: unknown): Stage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>, st: Stage = {};
  if (typeof r.floor === 'string' && HEX.test(r.floor)) st.floor = r.floor.toLowerCase();
  if (typeof r.backdrop === 'string' && HEX.test(r.backdrop)) st.backdrop = r.backdrop.toLowerCase();
  const gloss = unit(r.gloss, 0, 1); if (gloss !== undefined && st.floor) st.gloss = gloss;
  return Object.keys(st).length ? st : undefined;
}
export const stageKey = (st: Stage | undefined): string => (st ? JSON.stringify([st.floor, st.gloss, st.backdrop]) : '');
/** Identifiant stable d'une matière : le rendu ne refait le travail que si elle change. */
export const materialKey = (m: Material | undefined): string => (m ? JSON.stringify([m.tint, m.metal, m.rough, m.clear, m.emissive, m.glow, m.map]) : '');
/** Champ de vision (degrés) : 35 par défaut ; grand angle jusqu'à 90, téléobjectif jusqu'à 15. */
export const fovOf = (b: { fov?: number }): number => (Number.isFinite(b.fov) ? Math.min(90, Math.max(15, b.fov as number)) : 35);
/** Rotation des reflets (radians) à l'instant `t` : `envspin` degrés par seconde, les reflets glissent sur le modèle. */
export const envAngle = (b: { envspin?: number }, t: number): number => (Number.isFinite(b.envspin) ? ((b.envspin as number) * Math.max(0, t) * Math.PI) / 180 : 0);

/** Éclairages : intensité ambiante (hémisphère), lumière principale, d'appoint (côté opposé, faible) et de contre-jour. Positions en multiples du rayon. */
export interface LightRig { hemi: number; key: [number, number, number, number]; fill: [number, number, number, number]; rim: [number, number, number, number] }
export const LIGHTS: Record<string, LightRig> = {
  soft: { hemi: 1.6, key: [3, 5, 4, 2], fill: [0, 0, 0, 0], rim: [0, 0, 0, 0] },
  studio: { hemi: 0.7, key: [4, 5, 3, 2.6], fill: [-4, 1, 3, 0.9], rim: [-2, 3, -5, 1.6] },
  dramatic: { hemi: 0.15, key: [5, 2, 1, 3.4], fill: [-5, 0, 2, 0.12], rim: [-3, 4, -4, 2.2] },
};
export const lightOf = (name: string | undefined): LightRig => LIGHTS[name ?? ''] ?? LIGHTS.soft!;
/** Temps dans l'animation embarquée du modèle (secondes) : `anim` est la vitesse (0 ou absent : pas d'animation). */
export const animTime = (b: { anim?: number }, t: number): number => (b.anim && Number.isFinite(b.anim) ? Math.max(0, t) * b.anim : 0);

/** Caméra en orbite autour du modèle : `spin` degrés par seconde (négatif : sens inverse), `tilt` degrés d'élévation, `dist` multiplie la distance de cadrage. */
export function orbitPose(b: ModelBlock, t: number): Pose {
  const spin = Number.isFinite(b.spin) ? b.spin! : 40, tilt = Number.isFinite(b.tilt) ? b.tilt! : 15, dist = Number.isFinite(b.dist) ? b.dist! : 1;
  const tt = Math.min(Math.max(t, 0), Math.max(b.dur, 0));
  // `push` : la caméra se rapproche (négatif) ou s'éloigne (positif) de cette part de la distance, en douceur, sur la durée du bloc
  const k = b.dur > 0 ? tt / b.dur : 0, push = Number.isFinite(b.push) ? b.push! : 0, e = k * k * (3 - 2 * k);
  const az0 = Number.isFinite(b.az) ? b.az! : 30;
  return { az: ((az0 + spin * tt) * Math.PI) / 180, el: (Math.min(80, Math.max(-20, tilt)) * Math.PI) / 180, dist: Math.min(4, Math.max(0.5, dist * (1 + Math.max(-0.6, Math.min(1, push)) * e))) };
}
/** Position de la caméra pour un modèle de rayon `r` : sur une sphère, regardant le centre. */
export function camPosition(p: Pose, r: number): [number, number, number] {
  const d = r * 3.6 * p.dist; // la sphère englobante tient dans le champ de 35° (r / sin 17,5° ≈ 3,3 r) avec une marge
  return [d * Math.cos(p.el) * Math.sin(p.az), d * Math.sin(p.el), d * Math.cos(p.el) * Math.cos(p.az)];
}
/** Le carré occupé par le calque dans un film W x H : centré en (x, y), côté = scale x largeur ; pair, entre 64 et 1080. */
export function layerSquare(b: { x?: number; y: number; scale?: number }, W: number, H: number): { x: number; y: number; size: number } {
  const size = Math.min(1080, Math.max(64, Math.round(((b.scale ?? 0.5) * W) / 2) * 2));
  return { x: Math.round((b.x ?? 0.5) * W - size / 2), y: Math.round(b.y * H - size / 2), size };
}
/** Le calque d'une scène : un carré posé comme un calque, ou (`full`) tout le cadre du film pour que le décor couvre l'image. Côté le plus long limité à 1920 px. */
export function layerRect(b: { full?: boolean; x?: number; y: number; scale?: number }, W: number, H: number): { x: number; y: number; w: number; h: number } {
  if (!b.full) { const q = layerSquare(b, W, H); return { x: q.x, y: q.y, w: q.size, h: q.size }; }
  const k = Math.min(1, 1920 / Math.max(W, H)), w = Math.max(64, Math.round((W * k) / 2) * 2), h = Math.max(64, Math.round((H * k) / 2) * 2);
  return { x: 0, y: 0, w, h };
}
/** Nombre d'images à rendre pour un calque de `dur` secondes à `fps` images par seconde (au plus 20 s de scène 3D : 600 images à 30 i/s). */
export const frameCount = (dur: number, fps: number): number => Math.min(Math.round(fps * 20), Math.max(1, Math.round(dur * fps)));

/** Une scène qui ne bouge pas (ni tour, ni approche de caméra, ni animation, ni reflets qui glissent) : une seule image suffit pour tout le calque. */
export const isStill = (b: ModelBlock): boolean => (Number.isFinite(b.spin) ? b.spin : 40) === 0 && !(Number.isFinite(b.push) && b.push) && !(b.anim && Number.isFinite(b.anim)) && !(Number.isFinite(b.envspin) && b.envspin);
/** Empreinte courte d'un texte (FNV-1a 64 bits, en base 36) : sert à nommer le dossier d'images d'une scène. */
export function shortHash(text: string): string {
  let h = 0xcbf29ce484222325n; const prime = 0x100000001b3n, mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i++) h = ((h ^ BigInt(text.charCodeAt(i))) * prime) & mask;
  return h.toString(36);
}
/** Tout ce qui change une image de la scène : le modèle et sa lumière, la caméra, la matière, le décor, la durée, la taille, et l'empreinte des fichiers lus.
 *  Deux plans qui rendent les mêmes images partagent le même dossier ; un réglage ou un fichier changé en donne un autre. */
export function seqKey(b: ModelBlock & { model?: string; dur: number }, rect: { w: number; h: number }, fps: number, stamps: readonly string[]): string {
  const f = (x: unknown): unknown => (x === undefined ? null : x);
  const still = isStill(b);
  return `rendus/.seq-${shortHash(JSON.stringify([2, b.model, rect.w, rect.h, fps, still ? 1 : frameCount(b.dur, fps), still ? 0 : b.dur, f(b.az), f(b.spin), f(b.tilt), f(b.dist), f(b.push), f(b.fov), f(b.anim), f(b.light), f(b.ground), f(b.env), f(b.envspin), f(b.mat), f(b.hdri), f(b.stage), stamps]))}`;
}
