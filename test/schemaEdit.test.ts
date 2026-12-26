import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addComment, addEdge, addNode, AUTO, clearLayer, edgesOf, loadInto, mergeGenerated, nodesOf, parseSchema, removeEdge, removeNode, schemaBlank, schemaTool, serializeSchema, setPos, snapshot, updateEdge, updateNode } from '../app/src/schema';
import { diff, diffCount, diffText } from '../app/src/schemaDiff';
import { fromNote } from '../app/src/schemaGen';

const NOW = 1_800_000_000_000;

test('Compatibilité : un ancien schema.json se charge, les nouveaux champs font l\'aller-retour', () => {
  const old = '{"nodes":[{"id":"a","label":"Excel","kind":"outil","layers":["etat"],"by":"Vous","note":""},{"id":"b","label":"Rapport","layers":["etat","objectif"]}],"edges":[{"id":"e","from":"a","to":"b","label":"","layer":"etat","by":"Vous"}]}';
  const r = parseSchema(old);
  assert.equal(r.nodes.length, 2); assert.equal(r.edges.length, 1); assert.deepEqual(r.types, { etat: 'flux', objectif: 'flux', flux: 'flux' }); assert.equal(r.baseline, null);
  const s = schemaBlank(); loadInto(s, old);
  s.types.etat = 'archi'; addComment(s, 'n:a', 'j\'imagine que ça passe par là', 'Vous', NOW); setPos(s, 'a', 'etat', 40, 50); s.baseline = snapshot(s, NOW, 'claude');
  const back = parseSchema(serializeSchema(s));
  assert.equal(back.types.etat, 'archi'); assert.equal(back.nodes[0].comments?.[0].text, 'j\'imagine que ça passe par là'); assert.deepEqual(back.nodes[0].pos, { 'etat:archi': [40, 50] }); assert.equal(back.baseline?.nodes.length, 2);
  const bad = parseSchema('{"nodes":[{"id":"x","label":"X","comments":[{"text":5}],"pos":{"k":[1]}}],"types":{"etat":"n\'importe"},"baseline":{"nodes":"no"}}');
  assert.equal(bad.nodes[0].comments, undefined); assert.equal(bad.nodes[0].pos, undefined); assert.equal(bad.types.etat, 'flux'); assert.equal(bad.baseline, null);
});

test('Régénération : garde les modifications humaines, ne ressuscite pas ce qui a été supprimé', () => {
  const s = schemaBlank();
  const v1 = fromNote('p.md', '# P\n1. Un\n2. Deux\n3. Trois\n4. Quatre\n');
  const m1 = mergeGenerated(s, 'flux', v1, NOW);
  assert.equal(m1.added, 5); assert.equal(m1.edgesAdded, 4); assert.equal(s.types.flux, 'flux'); assert.ok(s.baseline, 'référence posée à la première génération');
  assert.ok(nodesOf(s, 'flux').every((n) => n.by === AUTO && n.key?.startsWith('note:p.md|')));
  const deux = s.nodes.find((n) => n.label === 'Deux')!, trois = s.nodes.find((n) => n.label === 'Trois')!, quatre = s.nodes.find((n) => n.label === 'Quatre')!;
  updateNode(s, deux.id, { label: 'Deux (revu)' }, 'Vous'); assert.equal(deux.edited, true);
  removeNode(s, trois.id, 'flux');
  addComment(s, `n:${quatre.id}`, 'garder', 'Vous', NOW);
  addNode(s, { label: 'Mon ajout', layer: 'flux', by: 'Vous' }, NOW);
  setPos(s, quatre.id, 'flux', 10, 20);
  const m2 = mergeGenerated(s, 'flux', fromNote('p.md', '# P\n1. Un\n2. Deux\n3. Trois\n5. Cinq\n'), NOW);
  const labels = nodesOf(s, 'flux').map((n) => n.label).sort();
  assert.deepEqual(labels, ['Cinq', 'Deux (revu)', 'Mon ajout', 'P', 'Quatre', 'Un'], 'renommage gardé, suppression respectée, commenté gardé, nouveau ajouté');
  assert.equal(m2.added, 1); assert.ok(m2.skipped >= 1); assert.ok(m2.kept >= 2);
  assert.deepEqual(s.nodes.find((n) => n.label === 'Quatre')?.pos, { 'flux:flux': [10, 20] });
  const before = JSON.stringify(s.nodes.map((n) => [n.id, n.label]));
  mergeGenerated(s, 'flux', fromNote('p.md', '# P\n1. Un\n2. Deux\n3. Trois\n5. Cinq\n'), NOW);
  assert.equal(JSON.stringify(s.nodes.map((n) => [n.id, n.label])), before, 'idempotent');
  const hand = schemaBlank(); addNode(hand, { label: 'Un', layer: 'flux', by: 'Vous' }, NOW);
  mergeGenerated(hand, 'flux', v1, NOW); assert.equal(hand.nodes.filter((n) => n.label === 'Un').length, 1, 'élément du même nom réutilisé'); assert.equal(hand.nodes.find((n) => n.label === 'Un')?.by, 'Vous');
});

test('Diff : ajouts, suppressions, renommages, liens déplacés, commentaires ; les actions d\'agent n\'y comptent pas', () => {
  const s = schemaBlank();
  addEdge(s, { from: 'API', to: 'Base', layer: 'etat', by: 'Vous' }, NOW); addEdge(s, { from: 'Front', to: 'API', layer: 'etat', by: 'Vous' }, NOW);
  s.baseline = snapshot(s, NOW, 'claude');
  assert.equal(diffCount(diff(s)), 0);
  const api = s.nodes.find((n) => n.label === 'API')!, base = s.nodes.find((n) => n.label === 'Base')!, front = s.nodes.find((n) => n.label === 'Front')!;
  updateNode(s, api.id, { label: 'API REST', kind: 'service' }, 'Vous');
  addNode(s, { label: 'Cache', layer: 'etat', by: 'Vous' }, NOW);
  const cache = s.nodes.find((n) => n.label === 'Cache')!;
  const e = s.edges.find((x) => x.from === front.id)!;
  assert.equal(typeof updateEdge(s, e.id, { to: cache.id }, 'Vous'), 'object');
  addComment(s, `n:${cache.id}`, 'j\'imagine que ça passe par là', 'Vous', NOW);
  removeNode(s, base.id, 'etat');
  const d = diff(s, 'etat');
  assert.deepEqual(d.added.map((n) => n.label), ['Cache']); assert.deepEqual(d.removed.map((n) => n.label), ['Base']);
  assert.deepEqual(d.renamed, [{ id: api.id, from: 'API', to: 'API REST' }]); assert.equal(d.retyped[0].to, 'service');
  assert.deepEqual(d.relinked.map((r) => r.after), ['Front → Cache']); assert.deepEqual(d.edgesRemoved.map((r) => r.text), ['API → Base']);
  assert.equal(d.comments[0].text, 'j\'imagine que ça passe par là');
  assert.equal(diffCount(diff(s, 'objectif')), 0, 'filtre par couche');
  const t = diffText(d); assert.match(t, /Comments[\s\S]*Added[\s\S]*Removed by the user[\s\S]*Links moved/);
  // l'agent ajoute : pas compté
  schemaTool(s, 'schema_add_node', { layer: 'etat', label: 'Queue' }, 'claude-code 2', NOW);
  assert.ok(!diff(s).added.some((n) => n.label === 'Queue'));
  // lire le diff marque comme vu
  const r = schemaTool(s, 'schema_diff', {}, 'claude-code 2', NOW); assert.match(r.text, /Cache/); assert.equal(r.dirty, true);
  assert.match(schemaTool(s, 'schema_diff', { peek: true }, 'claude-code 2', NOW).text, /No change/);
});

test('Outils MCP : type, mise à jour (jamais sur un élément humain), commentaires, lecture', () => {
  const s = schemaBlank();
  addNode(s, { label: 'Facturation', layer: 'etat', by: 'Vous' }, NOW);
  schemaTool(s, 'schema_add_edge', { layer: 'etat', from: 'Facturation', to: 'Banque' }, 'codex 1', NOW);
  assert.equal(schemaTool(s, 'schema_set_type', { layer: 'etat', type: 'archi' }, 'codex', NOW).isError, false); assert.equal(s.types.etat, 'archi');
  assert.equal(schemaTool(s, 'schema_set_type', { layer: 'etat', type: 'camembert' }, 'codex', NOW).isError, true);
  const h = schemaTool(s, 'schema_update_node', { node: 'Facturation', label: 'Billing' }, 'codex', NOW); assert.equal(h.isError, true); assert.match(h.text, /schema_comment/);
  const ok = schemaTool(s, 'schema_update_node', { node: 'banque', kind: 'externe', group: 'tiers' }, 'codex', NOW); assert.equal(ok.isError, false);
  assert.equal(s.nodes.find((n) => n.label === 'Banque')?.kind, 'externe');
  assert.equal(schemaTool(s, 'schema_comment', { node: 'Facturation', text: 'Peut-être via un ERP ?' }, 'codex', NOW).isError, false);
  assert.equal(schemaTool(s, 'schema_comment', { from: 'Facturation', to: 'Banque', text: 'virement SEPA' }, 'codex', NOW).isError, false);
  assert.equal(schemaTool(s, 'schema_comment', { from: 'Banque', to: 'Facturation', text: 'x' }, 'codex', NOW).isError, true);
  const read = schemaTool(s, 'schema_read', { layer: 'etat' }, 'codex', NOW).text;
  assert.match(read, /type archi/); assert.match(read, /» codex: Peut-être via un ERP/); assert.match(read, /\{codex\}/);
  s.baseline = snapshot(s, NOW, 'codex'); removeEdge(s, s.edges[0].id);
  assert.match(schemaTool(s, 'schema_read', {}, 'codex', NOW).text, /1 change\(s\) by the user/);
  assert.equal(edgesOf(s, 'etat').length, 0);
});

test('Effacer la couche : retire ses éléments et liens, garde ce qui sert à une autre couche, et permet de régénérer', () => {
  const s = schemaBlank(); loadInto(s, '{"nodes":[{"id":"a","label":"A","layers":["etat"],"by":"Vous"},{"id":"b","label":"B","layers":["etat","objectif"],"by":"claude"},{"id":"c","label":"C","layers":["objectif"],"by":"Vous"}],"edges":[{"id":"e1","from":"a","to":"b","label":"","layer":"etat","by":"Vous"},{"id":"e2","from":"b","to":"c","label":"","layer":"objectif","by":"Vous"}],"tomb":["etat|x"]}');
  s.src.etat = { kind: 'note', path: 'n.md' }; setPos(s, 'b', 'etat', 10, 20);
  const r = clearLayer(s, 'etat');
  assert.deepEqual(r, { nodes: 2, edges: 1 }); assert.deepEqual(nodesOf(s, 'etat'), []); assert.deepEqual(edgesOf(s, 'etat'), []);
  assert.deepEqual(s.nodes.map((n) => n.id).sort(), ['b', 'c']); assert.deepEqual(nodesOf(s, 'objectif').map((n) => n.id).sort(), ['b', 'c']); assert.equal(edgesOf(s, 'objectif').length, 1);
  assert.equal(s.src.etat, undefined); assert.ok(!s.tomb.some((t) => t.startsWith('etat|'))); assert.equal(s.nodes.find((n) => n.id === 'b')?.pos, undefined);
});
