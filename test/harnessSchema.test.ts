import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addEdge, addNode, depths, edgesOf, gap, nodesOf, parseSchema, removeNode, schemaBlank, schemaTool, serializeSchema } from '../app/src/schema';

const NOW = 1_800_000_000_000;

test('Schéma : nœuds retrouvés par nom, liens créent leurs extrémités', () => {
  const s = schemaBlank();
  addNode(s, { label: 'Base clients', layer: 'etat', by: 'Vous' }, NOW);
  addEdge(s, { from: 'base  CLIENTS', to: 'Site', layer: 'etat', by: 'Vous' }, NOW);
  assert.equal(s.nodes.length, 2, 'même nom sans casse ni espaces doubles');
  assert.equal(typeof addEdge(s, { from: 'Site', to: 'site', layer: 'etat', by: 'Vous' }, NOW), 'string', 'lien vers soi refusé');
  assert.equal(typeof addNode(s, { label: ' ', layer: 'etat', by: 'Vous' }, NOW), 'string');
  const d = depths(nodesOf(s, 'etat'), edgesOf(s, 'etat'));
  assert.equal(d.get(s.nodes[1].id), 1);
});

test('Schéma : cycles sans boucle infinie, suppression par couche', () => {
  const s = schemaBlank();
  addEdge(s, { from: 'A', to: 'B', layer: 'flux', by: 'Vous' }, NOW); addEdge(s, { from: 'B', to: 'A', layer: 'flux', by: 'Vous' }, NOW);
  assert.ok(depths(nodesOf(s, 'flux'), edgesOf(s, 'flux')).size === 2);
  addNode(s, { label: 'A', layer: 'etat', by: 'Vous' }, NOW);
  removeNode(s, s.nodes[0].id, 'flux');
  assert.equal(s.nodes.length, 2, 'A reste dans l\'état actuel'); assert.equal(s.edges.length, 0);
});

test('Schéma : écart état actuel / objectif', () => {
  const s = schemaBlank();
  addEdge(s, { from: 'Excel', to: 'Rapport', layer: 'etat', by: 'Vous' }, NOW);
  addEdge(s, { from: 'Base', to: 'Rapport', layer: 'objectif', by: 'Vous' }, NOW);
  addNode(s, { label: 'Rapport', layer: 'etat', by: 'Vous' }, NOW);
  const g = gap(s);
  assert.deepEqual(g.addNodes, ['Base']); assert.deepEqual(g.dropNodes, ['Excel']);
  assert.deepEqual(g.addEdges, ['Base → Rapport']); assert.deepEqual(g.dropEdges, ['Excel → Rapport']);
});

test('Schéma : analyse défensive, aller-retour, outils MCP', () => {
  assert.deepEqual(parseSchema('{oups').nodes, []);
  assert.deepEqual(parseSchema('{"nodes":[{"id":"a","label":"X"}],"edges":[{"id":"e","from":"a","to":"zz","layer":"etat"}]}').edges, [], 'lien orphelin ignoré');
  const s = schemaBlank();
  assert.equal(schemaTool(s, 'schema_add_edge', { layer: 'objectif', from: 'API', to: 'Appli' }, 'claude-code 2', NOW).dirty, true);
  assert.equal(schemaTool(s, 'schema_add_node', { layer: 'nimporte', label: 'X' }, 'a', NOW).isError, true);
  assert.equal(s.nodes[0].by, 'claude-code');
  const back = parseSchema(serializeSchema(s)); assert.equal(back.nodes.length, 2); assert.equal(back.edges.length, 1);
  assert.match(schemaTool(s, 'schema_read', {}, 'a', NOW).text, /Gap/);
});
