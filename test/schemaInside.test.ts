/** Cartes dans les cases : une case s'ouvre sur sa propre sous-carte, et les anciens schémas ne bougent pas. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addEdge, addNode, AUTO, behind, clearLayer, contentOf, loadInto, mergeGenerated, nodesOf, openAt, openBox, parseSchema, pathOf, readText, removeNode, schemaBlank, schemaTool, serializeSchema, updateNode, viewOf, type GenResult, type SNode, type SchemaState } from '../app/src/schema';
import { modelOf } from '../app/src/schemaCtl';
import { schemaView } from '../app/src/schemaViews';
import { drawSchema } from '../app/src/schemaCanvas';
import { thumb } from '../app/src/schemaGallery';

const NOW = 1_800_000_000_000;
const put = (s: SchemaState, label: string, inside?: SNode): SNode => { const r = addNode(s, { label, layer: 'etat', by: 'Vous', inside: inside?.id }, NOW); assert.ok(typeof r !== 'string', String(r)); return r as SNode; };
function shop(): { s: SchemaState; site: SNode; api: SNode; page: SNode; cart: SNode; pay: SNode } {
  const s = schemaBlank(), site = put(s, 'Site'), api = put(s, 'Serveur'), page = put(s, 'Pages', site), cart = put(s, 'Panier', page), pay = put(s, 'Paiement', api);
  addEdge(s, { from: cart.id, to: pay.id, layer: 'etat', by: 'Vous', label: 'règle' }, NOW); return { s, site, api, page, cart, pay };
}

test('Un étage à la fois : le lien entre deux contenus se voit entre leurs cases', () => {
  const { s, site, api, page, cart, pay } = shop();
  const top = viewOf(s, 'etat', ''); assert.deepEqual(top.nodes.map((n) => n.label), ['Site', 'Serveur']); assert.equal(top.inner.get(site.id), 1);
  assert.deepEqual(top.edges.map((e) => [e.from, e.to, e.label, e.by]), [[site.id, api.id, 'règle', AUTO]]);
  assert.equal(behind(s, 'etat', top.edges[0]!.id).length, 1);
  addEdge(s, { from: page.id, to: pay.id, layer: 'etat', by: 'Vous' }, NOW); assert.equal(viewOf(s, 'etat', '').edges[0]!.label, '2');
  addEdge(s, { from: site.id, to: api.id, layer: 'etat', by: 'Vous', label: 'appelle' }, NOW); assert.deepEqual(viewOf(s, 'etat', '').edges.map((e) => e.label), ['appelle'], 'un vrai lien l’emporte');
  const inPage = viewOf(s, 'etat', page.id); assert.deepEqual(inPage.nodes.map((n) => n.label), ['Panier']); assert.deepEqual(inPage.out, [{ mine: cart.id, other: pay.id, to: true }]);
  assert.deepEqual(pathOf(s, 'etat', cart.id).map((n) => n.label), ['Site', 'Pages', 'Panier']);
});

test('Le même nom peut vivre dans deux cases, pas deux fois dans la même', () => {
  const { s, site, api } = shop(); const a = put(s, 'Réglages', site), b = put(s, 'Réglages', api);
  assert.notEqual(a.id, b.id); assert.equal(put(s, 'réglages', site).id, a.id);
  assert.match(String(updateNode(s, b.id, { inside: site.id }, 'Vous')), /existe déjà/);
  assert.match(String(updateNode(s, site.id, { inside: contentOf(s, 'etat', site.id)[0]!.id }, 'Vous')), /elle-même/);
  assert.equal(typeof updateNode(s, b.id, { inside: '' }, 'Vous'), 'object'); assert.equal(b.inside, undefined);
});

test('Retirer une case retire son contenu, et rien d’autre ; la case ouverte se referme', () => {
  const { s, site } = shop(); openBox(s, 'etat', site.id); assert.equal(openAt(s, 'etat'), site.id);
  removeNode(s, site.id, 'etat'); assert.deepEqual(nodesOf(s, 'etat').map((n) => n.label), ['Serveur', 'Paiement']); assert.equal(s.edges.length, 0); assert.equal(openAt(s, 'etat'), '');
});

test('Vider une couche ne laisse pas une case orpheline dans une autre', () => {
  const { s, cart } = shop(); cart.layers.push('objectif'); clearLayer(s, 'etat');
  assert.deepEqual(viewOf(s, 'objectif', '').nodes.map((n) => n.label), ['Panier']);
});

test('Aller-retour du fichier ; un ancien schéma se lit au premier niveau ; une boucle ne bloque rien', () => {
  const { s } = shop(), t = schemaBlank(); loadInto(t, serializeSchema(s)); assert.deepEqual(viewOf(t, 'etat', '').nodes.map((n) => n.label), ['Site', 'Serveur']);
  const old = parseSchema('{"nodes":[{"id":"a","label":"Excel","layers":["etat"]},{"id":"b","label":"Rapport","layers":["etat"]}],"edges":[{"id":"e","from":"a","to":"b","layer":"etat"}]}');
  assert.ok(old.nodes.every((n) => n.inside === undefined));
  const loop = parseSchema('{"nodes":[{"id":"a","label":"A","layers":["etat"],"inside":"b"},{"id":"b","label":"B","layers":["etat"],"inside":"a"},{"id":"c","label":"C","layers":["etat"],"inside":"zz"}],"edges":[]}');
  const u = schemaBlank(); u.nodes = loop.nodes; const seen = new Set(viewOf(u, 'etat', '').nodes.flatMap((n) => [n.id, ...contentOf(u, 'etat', n.id).map((x) => x.id)])); assert.equal(seen.size, 3);
});

test('Régénérer une carte à étages garde ce que l’humain a rangé dedans', () => {
  const g = (mods: string[]): GenResult => ({ type: 'archi', source: { kind: 'code', path: '' }, summary: '', edges: [], nodes: mods.flatMap((m) => [{ key: m, label: m, kind: 'module' }, { key: `${m}/x`, label: 'index', kind: 'fichier', inside: m }]) });
  const s = schemaBlank(); mergeGenerated(s, 'etat', g(['a', 'b']), NOW); assert.equal(s.nodes.length, 4, '« index » existe dans chaque module');
  const b = s.nodes.find((n) => n.label === 'b')!; put(s, 'Ma note', b);
  const st = mergeGenerated(s, 'etat', g(['a']), NOW + 1); assert.equal(st.removed, 2);
  assert.deepEqual(viewOf(s, 'etat', '').nodes.map((n) => n.label), ['a', 'Ma note']); assert.equal(mergeGenerated(s, 'etat', g(['a']), NOW + 2).added, 0);
});

test('Outils : l’IA range dans une case, lit étage par étage, relie par chemin', () => {
  const { s, site } = shop(), run = (t: string, a: Record<string, unknown>) => schemaTool(s, t, a, 'agent', NOW);
  assert.equal(run('schema_add_node', { layer: 'etat', label: 'Accueil', inside: 'Site > Pages' }).isError, false); assert.equal(s.nodes.at(-1)!.inside, s.nodes.find((n) => n.label === 'Pages')!.id);
  assert.equal(run('schema_add_node', { layer: 'etat', label: 'X', inside: 'inconnu' }).isError, true);
  assert.match(run('schema_read', { layer: 'etat' }).text, /- \[système\] Site\n {2}- \[système\] Pages\n {4}- \[système\] Panier/);
  assert.match(run('schema_read', { inside: 'Site' }).text, /Inside "Site"\n- \[système\] Pages · contains 2/);
  assert.equal(run('schema_add_edge', { layer: 'etat', from: 'Site > Pages > Accueil', to: 'Paiement' }).isError, false); assert.equal(s.nodes.filter((n) => n.label.includes('>')).length, 0);
  for (let i = 0; i < 90; i++) put(s, `Pièce ${i}`, site); const text = readText(s, 'etat'); assert.ok(text.length < 600, text); assert.match(text, /Site.*contains 91/);
});

test('Écran : fil d’Ariane, retour, nombre d’éléments dedans ; la miniature montre la carte entière', () => {
  const { s, site, page } = shop(), m = modelOf(s, 'etat'), svg = drawSchema({ ...m, sel: null });
  assert.match(svg, />1 dedans</); assert.ok(!schemaView(s, 'etat', '').includes('class="sc-path"'));
  openBox(s, 'etat', page.id); const html = schemaView(s, 'etat', '');
  assert.match(html, /data-sc="open:">Carte entière/); assert.ok(html.includes(`data-sc="open:${site.id}">Retour`)); assert.match(html, /aria-current="page">Pages/); assert.match(html, /Utilise : Paiement/);
  assert.equal((thumb(s, 'etat').match(/<rect/g) ?? []).length, 2);
});
