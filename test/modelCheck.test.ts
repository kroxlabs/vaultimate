import test from 'node:test';
import assert from 'node:assert/strict';
import { imageSide, inspectModel, modelReportText } from '../app/src/modelCheck';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
/** Un glb minimal : un maillage de `tris` triangles, avec ou sans normales, `extra` fusionné dans le JSON. */
function glb(opts: { tris?: number; normals?: boolean; materials?: boolean; extra?: Record<string, unknown>; png?: Uint8Array } = {}): ArrayBuffer {
  const tris = opts.tris ?? 2, bin = opts.png ?? new Uint8Array(0);
  const doc: Record<string, unknown> = {
    asset: { version: '2.0' },
    accessors: [{ count: tris * 3, min: [0, 0, 0], max: [2, 1, 0.5] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, ...(opts.normals === false ? {} : { NORMAL: 0 }) } }] }],
    ...(opts.materials === false ? {} : { materials: [{}] }),
    ...(opts.png ? { bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: opts.png.length }], images: [{ bufferView: 0 }] } : {}),
    ...opts.extra,
  };
  let json = enc(JSON.stringify(doc)); if (json.length % 4) { const p = new Uint8Array(json.length + (4 - (json.length % 4))).fill(0x20); p.set(json); json = p; }
  const binPad = bin.length % 4 ? new Uint8Array(bin.length + (4 - (bin.length % 4))) : bin; if (binPad !== bin) binPad.set(bin);
  const total = 12 + 8 + json.length + (binPad.length ? 8 + binPad.length : 0), out = new ArrayBuffer(total), dv = new DataView(out), u = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true); dv.setUint32(16, 0x4e4f534a, true); u.set(json, 20);
  if (binPad.length) { const o = 20 + json.length; dv.setUint32(o, binPad.length, true); dv.setUint32(o + 4, 0x004e4942, true); u.set(binPad, o + 8); }
  return out;
}
const png = (w: number, h: number): Uint8Array => { const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); const dv = new DataView(b.buffer); dv.setUint32(8, 13); b.set(enc('IHDR'), 12); dv.setUint32(16, w); dv.setUint32(20, h); return b; };

test('un glb propre : triangles, taille et matériau sont lus, rien à signaler', () => {
  const r = inspectModel('glb', glb({ tris: 100 }));
  assert.deepEqual([r.format, r.triangles, r.vertices, r.materials, r.errors.length, r.warnings.length], ['glb', 100, 300, 1, 0, 0]);
  assert.deepEqual(r.size, [2, 1, 0.5]);
  assert.match(modelReportText('a.glb', r), /100 triangles.*\n✔ rien à signaler/s);
});

test('un glb compressé en Draco est refusé avec une phrase claire, car la scène 3D ne sait pas le lire', () => {
  const r = inspectModel('glb', glb({ extra: { extensionsRequired: ['KHR_draco_mesh_compression'] } }));
  assert.equal(r.errors.length, 1); assert.match(r.errors[0]!, /Draco/);
  assert.match(modelReportText('a.glb', r), /✘/);
});

test('sans normales, sans matériau, trop de triangles, texture énorme : autant d\'avertissements', () => {
  const r = inspectModel('glb', glb({ tris: 600_000, normals: false, materials: false, png: png(8192, 4096) }));
  assert.equal(r.textures.maxSide, 8192); assert.equal(r.textures.count, 1);
  const w = r.warnings.join('|');
  assert.match(w, /normales/); assert.match(w, /matériau/); assert.match(w, /600\s?000 triangles/); assert.match(w, /8192 px/);
  assert.equal(r.errors.length, 0);
});

test('un gltf aux fichiers déjà glissés dans le JSON (data-URI) est lu aussi, texture comprise', () => {
  const p = png(512, 256), b64 = Buffer.from(p).toString('base64');
  const doc = { accessors: [{ count: 3 }], meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 0 } }] }], materials: [{}], images: [{ uri: `data:image/png;base64,${b64}` }] };
  const r = inspectModel('gltf', enc(JSON.stringify(doc)).buffer as ArrayBuffer);
  assert.deepEqual([r.format, r.triangles, r.textures.count, r.textures.maxSide], ['gltf', 1, 1, 512]);
});

test('obj : sommets, faces (quad = 2 triangles), .mtl non chargé signalé', () => {
  const r = inspectModel('obj', enc('mtllib a.mtl\nv 0 0 0\nv 4 0 0\nv 4 2 0\nv 0 2 1\nvn 0 0 1\nusemtl x\nf 1 2 3 4\n').buffer as ArrayBuffer);
  assert.deepEqual([r.triangles, r.vertices, r.size], [2, 4, [4, 2, 1]]);
  assert.match(r.warnings.join('|'), /\.mtl/);
});

test('stl binaire : le nombre de triangles est celui de l\'en-tête, vérifié sur la taille du fichier', () => {
  const n = 2, b = new ArrayBuffer(84 + n * 50), dv = new DataView(b); dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) dv.setFloat32(84 + t * 50 + 12 + k * 12, t + k, true);
  const r = inspectModel('stl', b);
  assert.deepEqual([r.triangles, r.errors.length], [2, 0]);
  const empty = inspectModel('stl', new ArrayBuffer(84)); assert.match(empty.errors.join('|'), /vide/);
});

test('un fichier illisible ou d\'un autre format donne une erreur, jamais une exception', () => {
  assert.equal(inspectModel('glb', enc('pas un glb du tout, vraiment pas').buffer as ArrayBuffer).errors.length, 1);
  assert.equal(inspectModel('gltf', enc('{ pas du json').buffer as ArrayBuffer).errors.length, 1);
  assert.match(inspectModel('zip', new ArrayBuffer(10)).errors[0]!, /format/);
  assert.match(inspectModel('fbx', enc('autre chose').buffer as ArrayBuffer).errors[0]!, /FBX/);
});

test('la taille d\'une image est lue dans l\'en-tête, PNG comme JPEG', () => {
  assert.equal(imageSide(png(300, 700)), 700);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x04, 0x00, 0x02, 0x00, 3, 0, 0, 0]);
  assert.equal(imageSide(jpg), 1024);
  assert.equal(imageSide(new Uint8Array(5)), 0);
});
