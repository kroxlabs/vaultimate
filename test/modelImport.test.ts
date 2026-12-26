import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHOTO_TOOLS, modelImportText, parseModelImport, type ModelImported } from '../app/src/photo';

test('model_import : la provenance est obligatoire, l’origine par défaut est « généré »', () => {
  assert.match(String(parseModelImport({})), /full path/);
  assert.match(String(parseModelImport({ from: 'C:/x/robot.glb' })), /source/);
  assert.match(String(parseModelImport({ from: 'C:/x/robot.glb', source: 'Astra', origin: 'pirate' })), /origin must be/);
  assert.deepEqual(parseModelImport({ from: '  C:/x/robot.glb ', source: 'Astra / text-to-3D', name: 'Robot' }), { from: 'C:/x/robot.glb', name: 'Robot', origin: 'generated', source: 'Astra / text-to-3D', author: undefined, license: undefined });
  assert.equal((parseModelImport({ from: 'a.glb', source: 's', origin: 'licensed', license: 'CC-BY-4.0', author: 'Dana' }) as { origin: string }).origin, 'licensed');
  assert.ok(PHOTO_TOOLS.includes('model_import') && PHOTO_TOOLS.includes('model_check'));
});

test('model_import : la réponse dit où est le modèle, ce qui manque, et la suite pour le montage', () => {
  const done: ModelImported = { rel: 'modeles/robot/robot.obj', files: ['m.mtl', 'peau.png'], missing: ['bosse.png'], bytes: 2_400_000, reused: false };
  const a = parseModelImport({ from: 'C:/x/robot.obj', source: 'Astra' }) as Exclude<ReturnType<typeof parseModelImport>, string>;
  const t = modelImportText(done, a, 'Model report: 1200 triangles', 'Provenance recorded: generated.');
  assert.match(t, /Model imported: modeles\/robot\/robot\.obj \(2\.4 MB, with 2 file\(s\): m\.mtl, peau\.png\)/);
  assert.match(t, /WARNING.*bosse\.png/);
  assert.match(t, /1200 triangles/); assert.match(t, /Provenance recorded/);
  assert.match(t, /READY/); assert.match(t, /op:'shots', model:'modeles\/robot\/robot\.obj'/); assert.match(t, /render_job/); assert.match(t, /message_post/);
  const deja = modelImportText({ ...done, reused: true, files: [], missing: [] }, a, 'r', 'p');
  assert.match(deja, /already in the Studio folder/); assert.doesNotMatch(deja, /WARNING/);
});
