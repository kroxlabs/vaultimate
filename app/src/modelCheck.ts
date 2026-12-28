/** Contrôle d'un modèle 3D avant de le poser dans un film : taille, triangles, textures, matériaux, échelle, et surtout ce que la scène 3D ne sait PAS lire.
 *  Pur : il lit les octets du fichier (glb, gltf, obj, stl, fbx) et rend un rapport ; ni écran ni disque. */
import { locale } from './i18n';
export interface ModelReport {
  format: string; bytes: number;
  triangles?: number; vertices?: number; materials?: number; animations?: number;
  textures: { count: number; bytes: number; maxSide: number };
  /** dimensions (unités du fichier), approximatives : les échelles des nœuds d'un glb ne sont pas appliquées */
  size?: [number, number, number];
  /** problèmes qui empêchent de rendre le modèle */
  errors: string[];
  /** points d'attention (lourd, sans normales, sans matériau…) */
  warnings: string[];
}
const KB = 1024, MB = 1024 * 1024;
const fmtBytes = (n: number): string => (n >= MB ? `${(n / MB).toFixed(1)} Mo` : `${Math.round(n / KB)} Ko`);
const empty = (format: string, bytes: number): ModelReport => ({ format, bytes, textures: { count: 0, bytes: 0, maxSide: 0 }, errors: [], warnings: [] });

/** Côté le plus grand d'une image PNG ou JPEG (lu dans son en-tête), 0 si inconnu. */
export function imageSide(b: Uint8Array): number {
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) { const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); return Math.max(dv.getUint32(16), dv.getUint32(20)); }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return Math.max((b[i + 5]! << 8) | b[i + 6]!, (b[i + 7]! << 8) | b[i + 8]!);
      i += 2 + ((b[i + 2]! << 8) | b[i + 3]!);
    }
  }
  return 0;
}
const fromB64 = (uri: string): Uint8Array => { const s = atob(uri.slice(uri.indexOf(',') + 1)); const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; };

interface Gltf {
  extensionsRequired?: string[]; extensionsUsed?: string[];
  accessors?: { count: number; min?: number[]; max?: number[] }[];
  bufferViews?: { byteLength: number; byteOffset?: number; buffer: number }[];
  buffers?: { uri?: string }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  materials?: unknown[]; animations?: unknown[];
  images?: { uri?: string; bufferView?: number }[];
}
const UNSUPPORTED: Record<string, string> = {
  KHR_draco_mesh_compression: 'maillage compressé en Draco',
  EXT_meshopt_compression: 'maillage compressé en Meshopt',
  KHR_texture_basisu: 'textures compressées en Basis (KTX2)',
};
function inspectGltf(doc: Gltf, bytes: number, glbBin: Uint8Array | null, format: string): ModelReport {
  const r = empty(format, bytes);
  for (const x of doc.extensionsRequired ?? []) if (UNSUPPORTED[x]) r.errors.push(`${UNSUPPORTED[x]} (${x}) : la scène 3D ne sait pas le lire. Réexporte le modèle sans compression.`);
  const acc = doc.accessors ?? []; let tris = 0, verts = 0, noNormal = 0; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of doc.meshes ?? []) for (const p of m.primitives) {
    const pos = acc[p.attributes.POSITION ?? -1]; if (!pos) continue;
    const n = p.indices !== undefined ? (acc[p.indices]?.count ?? 0) : pos.count, mode = p.mode ?? 4;
    tris += mode === 4 ? Math.floor(n / 3) : mode === 5 || mode === 6 ? Math.max(0, n - 2) : 0; verts += pos.count;
    if (p.attributes.NORMAL === undefined) noNormal++;
    if (pos.min && pos.max) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, pos.min[k]!); hi[k] = Math.max(hi[k]!, pos.max[k]!); }
  }
  r.triangles = tris; r.vertices = verts; r.materials = doc.materials?.length ?? 0; r.animations = doc.animations?.length ?? 0;
  if (Number.isFinite(lo[0]!)) r.size = [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
  const views = doc.bufferViews ?? [];
  for (const im of doc.images ?? []) {
    r.textures.count++;
    let data: Uint8Array | null = null;
    if (im.uri?.startsWith('data:')) data = fromB64(im.uri);
    else if (im.bufferView !== undefined && glbBin) { const v = views[im.bufferView]; if (v) data = glbBin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); }
    if (data) { r.textures.bytes += data.length; r.textures.maxSide = Math.max(r.textures.maxSide, imageSide(data)); }
    else if (im.bufferView !== undefined) r.textures.bytes += views[im.bufferView]?.byteLength ?? 0;
  }
  if (noNormal) r.warnings.push(`${noNormal} partie(s) sans normales : l'éclairage donnera un aspect plat ou sombre. Réexporte avec les normales.`);
  if (!r.materials) r.warnings.push('aucun matériau : le modèle sera gris uni.');
  return r;
}
function inspectObj(text: string, bytes: number): ModelReport {
  const r = empty('obj', bytes); let v = 0, vn = 0, tris = 0; let mtl = false, usemtl = false;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const raw of text.split('\n')) {
    const l = raw.trimStart();
    if (l.startsWith('v ')) { v++; const p = l.slice(2).trim().split(/\s+/).map(Number); for (let k = 0; k < 3; k++) if (Number.isFinite(p[k])) { lo[k] = Math.min(lo[k]!, p[k]!); hi[k] = Math.max(hi[k]!, p[k]!); } }
    else if (l.startsWith('vn ')) vn++;
    else if (l.startsWith('f ')) tris += Math.max(1, l.slice(2).trim().split(/\s+/).length - 2);
    else if (l.startsWith('mtllib')) mtl = true; else if (l.startsWith('usemtl')) usemtl = true;
  }
  r.triangles = tris; r.vertices = v; if (Number.isFinite(lo[0]!)) r.size = [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
  if (mtl || usemtl) r.warnings.push('le fichier .mtl (couleurs et textures) n\'est pas chargé : le modèle sera gris. Pour garder les couleurs, utilise un .glb.');
  if (!vn && tris) r.warnings.push('sans normales : l\'éclairage donnera un aspect facetté.');
  return r;
}
function inspectStl(b: Uint8Array): ModelReport {
  const r = empty('stl', b.length); r.warnings.push('le STL n\'a ni couleur ni texture : le modèle sera gris.');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = b.length >= 84 ? dv.getUint32(80, true) : 0;
  if (b.length >= 84 && 84 + n * 50 === b.length) {
    r.triangles = n; r.vertices = n * 3; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) { const x = dv.getFloat32(84 + t * 50 + 12 + k * 12 + a * 4, true); if (x < lo[a]!) lo[a] = x; if (x > hi[a]!) hi[a] = x; }
    if (n) r.size = [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
  } else {
    const t = new TextDecoder().decode(b); r.triangles = (t.match(/^\s*facet\s+normal/gm) ?? []).length; r.vertices = r.triangles * 3;
  }
  return r;
}
function inspectFbx(b: Uint8Array): ModelReport {
  const r = empty('fbx', b.length); const head = new TextDecoder().decode(b.subarray(0, 18));
  if (!head.startsWith('Kaydara FBX')) r.errors.push('ce fichier n\'est pas un FBX binaire valide.');
  else r.warnings.push('FBX : triangles et textures non lus ici ; les textures intégrées peuvent manquer. Un .glb est plus sûr.');
  return r;
}

/** Rapport d'un modèle d'après son extension et ses octets. */
export function inspectModel(ext: string, buf: ArrayBuffer): ModelReport {
  const b = new Uint8Array(buf), e = ext.toLowerCase();
  let r: ModelReport;
  try {
    if (e === 'glb') {
      const dv = new DataView(buf);
      if (b.length < 20 || dv.getUint32(0, true) !== 0x46546c67) { r = empty('glb', b.length); r.errors.push('ce fichier n\'est pas un glb valide.'); }
      else {
        const jl = dv.getUint32(12, true); const doc = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + jl))) as Gltf;
        let bin: Uint8Array | null = null; const o = 20 + jl;
        if (o + 8 <= b.length && dv.getUint32(o + 4, true) === 0x004e4942) bin = b.subarray(o + 8, o + 8 + dv.getUint32(o, true));
        r = inspectGltf(doc, b.length, bin, 'glb');
      }
    } else if (e === 'gltf') r = inspectGltf(JSON.parse(new TextDecoder().decode(b)) as Gltf, b.length, null, 'gltf');
    else if (e === 'obj') r = inspectObj(new TextDecoder().decode(b), b.length);
    else if (e === 'stl') r = inspectStl(b);
    else if (e === 'fbx') r = inspectFbx(b);
    else { r = empty(e, b.length); r.errors.push(`format non pris en charge : .${e} (glb, gltf, obj, stl, fbx)`); }
  } catch (x) { r = empty(e, b.length); r.errors.push(`fichier illisible : ${x instanceof Error ? x.message : String(x)}`); }
  if (r.triangles === 0 && !r.errors.length && e !== 'fbx') r.errors.push('aucun triangle : le modèle est vide.');
  const t = r.triangles ?? 0;
  if (t > 2_000_000) r.warnings.push(`${t.toLocaleString(locale())} triangles : trop lourd, l'export image par image sera très lent. Vise moins de 500 000.`);
  else if (t > 500_000) r.warnings.push(`${t.toLocaleString(locale())} triangles : lourd, l'export sera lent. Vise moins de 500 000.`);
  if (r.textures.maxSide > 4096) r.warnings.push(`texture de ${r.textures.maxSide} px : au-delà de 4096 px, la mémoire graphique peut manquer. Réduis-la.`);
  if (r.textures.bytes > 40 * MB) r.warnings.push(`textures de ${fmtBytes(r.textures.bytes)} en tout : très lourd.`);
  if (r.size) { const m = Math.max(...r.size); if (m > 0 && (m < 1e-3 || m > 1e5)) r.warnings.push(`échelle inhabituelle (${m.toPrecision(3)} unités de large) : le cadrage s'adapte tout seul, mais vérifie l'unité à l'export.`); if (m === 0) r.errors.push('le modèle n\'a aucune étendue (tous les points au même endroit).'); }
  return r;
}

const n = (x: number): string => Math.round(x).toLocaleString(locale());
/** Le rapport en quelques lignes pour l'IA et pour la visionneuse. */
export function modelReportText(path: string, r: ModelReport): string {
  const L = [`MODÈLE ${path} (${r.format}, ${fmtBytes(r.bytes)})`];
  const facts: string[] = [];
  if (r.triangles !== undefined) facts.push(`${n(r.triangles)} triangles`);
  if (r.vertices) facts.push(`${n(r.vertices)} sommets`);
  if (r.materials !== undefined) facts.push(`${r.materials} matériau(x)`);
  if (r.textures.count) facts.push(`${r.textures.count} texture(s), ${fmtBytes(r.textures.bytes)}${r.textures.maxSide ? `, jusqu'à ${r.textures.maxSide} px` : ''}`);
  if (r.animations) facts.push(`${r.animations} animation(s)`);
  if (r.size) facts.push(`taille ${r.size.map((x) => +x.toPrecision(3)).join(' × ')}`);
  if (facts.length) L.push(facts.join(' · '));
  for (const e of r.errors) L.push(`✘ ${e}`);
  for (const w of r.warnings) L.push(`⚠ ${w}`);
  if (!r.errors.length && !r.warnings.length) L.push('✔ rien à signaler.');
  else if (!r.errors.length) L.push('Utilisable, avec les réserves ci-dessus.');
  return L.join('\n');
}
