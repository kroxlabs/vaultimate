/** La carte à l'écran et pour les IA : une couche courte, des preuves, et rien qui change sans l'accord de l'utilisateur. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMap } from '../app/src/codeMap';
import { answer, askOf, askText, keyFiles, mapBlank, mapText, nameOf, noteOf, parseKeep, propose, prune, serializeKeep } from '../app/src/mapStore';
import { crumbs, detailBox, drawLayer, layerSvg, screenBlank, sidePanel } from '../app/src/mapView';

const M = buildMap('Boutique', [['web/main.ts', "// Démarre <le> site.\nimport './cart';\nimport '../server/api';\n"], ['web/cart.ts', "import '../server/api';\nexport const cart = 1;\n"], ['server/api.ts', 'export const api = 1;\n'], ['server/db.ts', '']].map(([path, text]) => ({ path: path!, text: text! })));

test('Une IA propose, l’utilisateur décide : rien ne change avant son oui', () => {
  const k = mapBlank(), web = M.nodes.get('d:web')!; const r = propose(k, M, [{ label: 'd:web', name: 'Le site', sentence: 'Ce que voient les clients.' }, { label: 'd:rien', sentence: 'x' }, { label: 'd:server' }], 'claude-code');
  assert.deepEqual(r, { kept: ['d:web'], unknown: ['d:rien'] }); assert.equal(nameOf(k, web), 'web'); assert.match(sidePanel(M, k, drawLayer(M, k, '')!, screenBlank(), []), /À valider[\s\S]*Le site[\s\S]*au lieu de « web »/);
  assert.equal(answer(k, ['d:web'], true), 1); assert.equal(nameOf(k, web), 'Le site'); assert.equal(noteOf(k, web), 'Ce que voient les clients.'); assert.deepEqual(k.asks, {});
  assert.equal(propose(k, M, [{ label: 'd:web', name: 'Le site', sentence: 'Ce que voient les clients.' }], 'x').kept.length, 0, 'redire la même chose ne redemande rien');
  propose(k, M, [{ label: 'd:web', sentence: 'Autre.' }], 'x'); answer(k, ['d:web'], false); assert.equal(noteOf(k, web), 'Ce que voient les clients.'); propose(k, M, [{ label: 'd:web', sentence: 'Autre.' }], 'x'); answer(k, ['d:web'], true); assert.equal(nameOf(k, web), 'Le site', 'un nom non donné reste');
});
test('Ce qui est gardé fait l’aller-retour ; un fichier abîmé ne casse rien ; ce qui a disparu s’oublie', () => {
  const k = mapBlank(); k.pos['.'] = { 'd:web': [10, 20] }; k.pos['d:vieux'] = { x: [1, 2] }; k.names['d:web'] = { label: 'Site', note: '', by: 'x' }; k.asks['d:vieux'] = { label: 'V', note: '', by: 'x' };
  assert.deepEqual(parseKeep(serializeKeep(k)), k); prune(k, M); assert.deepEqual(Object.keys(k.pos), ['.']); assert.deepEqual(k.asks, {}); assert.equal(k.names['d:web']!.label, 'Site');
  for (const bad of [null, '{', '[]', '{"pos":{".":{"a":[1,"x"]}},"names":3}']) assert.deepEqual(parseKeep(bad), mapBlank());
});
test('Une place donnée par l’utilisateur est respectée au dessin suivant', () => { const k = mapBlank(); k.pos['.'] = { 'd:web': [400, 300], 'd:server': [0, 0] }; const b = drawLayer(M, k, '')!.boxes; assert.deepEqual([b.get('d:web')!.x, b.get('d:web')!.y], [400, 300]); });
test('Pour une IA : la vue d’ensemble tient en quelques lignes, puis on descend', () => {
  const k = mapBlank(), top = mapText(M, k); assert.match(top, /^# Boutique · 4 files, 3 links/); assert.match(top, /- web \[d:web\] 2 fichiers.*→ server ×2/); assert.match(top, /Read first: .*server\/api\.ts/); assert.match(top, /project_structure \{at:/);
  const web = mapText(M, k, 'd:web'); assert.match(web, /- main\.ts \[f:web\/main\.ts\].*→ cart\.ts/); assert.match(web, /Uses elsewhere: server \(web\/cart\.ts:1\)/); assert.match(mapText(M, k, 'd:server'), /Used by: web/); assert.match(mapText(M, k, 'f:web/cart.ts'), /File: web\/cart\.ts\n- cart .*line 2/);
  assert.equal(keyFiles(M, 'd:server')[0], 'server/api.ts');
});
test('L’écran : noms échappés, fil d’Ariane, preuve cliquable, double-clic annoncé', () => {
  const k = mapBlank(), d = drawLayer(M, k, 'd:web')!, s = { ...screenBlank(), at: 'd:web', sel: 'f:web/main.ts' }, svg = layerSvg(M, k, d, d.boxes, s), side = sidePanel(M, k, d, s, []);
  assert.match(svg, /Démarre &lt;le&gt; site/); assert.ok(!svg.includes('<le>')); assert.match(svg, /cm-l on/); assert.match(crumbs(k, d.layer.trail), /data-arg=""[^>]*>Boutique[\s\S]*aria-current="page"[^>]*>web/); assert.match(side, /data-ide="file" data-arg="web\/main\.ts" data-line="2"/); assert.match(side, /Voir le fichier/);
});
test('« Détailler » : sans IA on le dit ; une IA locale se branche à côté des abonnements', () => {
  const s = { ...screenBlank(), pick: true }; assert.match(detailBox(s, [], 3), /Aucune IA n’est connectée[\s\S]*marche sans IA/); const both = detailBox(s, [{ id: 'local', label: 'Petite IA', local: true }, { id: 'c', label: 'claude' }], 3); assert.match(both, /Petite IA<small>sur ton ordinateur/); assert.match(both, /claude<small>ton abonnement/);
  assert.equal(detailBox(s, [], 0), ''); const a = askOf(M, mapBlank(), 'd:web')!, t = askText(a, 'Boutique'); assert.deepEqual(a.boxes.map((b) => b.id), ['f:web/cart.ts', 'f:web/main.ts']); assert.match(t, /project_describe/); assert.match(t, /f:web\/main\.ts/); assert.match(t, /main\.ts -> cart\.ts \(1\)/); assert.match(t, /N’invente rien/);
});
