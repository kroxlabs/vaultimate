import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describe, iaScene, type IaInput } from '../app/src/iaScene';

const base = (): IaInput => ({
  calls: [{ t: 1, tool: 'ask', client: 'claude-code 2.0', error: false, files: ['champs/nord.md'] }, { t: 2, tool: 'propose_edit', client: 'claude-code 2.0', error: true }, { t: 3, tool: 'ask', client: 'codex 1', error: false }],
  summaries: [{ agent: 'claude-code', goal: 'Mettre à jour les récoltes', tools: { top: [{ name: 'Read', count: 9 }] }, tasks: { open: ['Relire Nord'], done: ['Lire Sud'] } }],
  tasks: [{ id: 't1', title: 'Préparer', status: 'todo', owner: 'codex', due: '', notes: '', by: 'claude-code', created: 0, updated: 0 }, { id: 't2', title: 'Fini', status: 'done', owner: 'Vous', due: '', notes: '', by: 'Vous', created: 0, updated: 0 }],
  messages: [{ id: 'm1', t: 1, from: 'claude-code', to: 'codex', channel: 'general', text: 'salut' }, { id: 'm2', t: 2, from: 'codex', to: 'all', channel: 'general', text: 'ok' }, { id: 'm3', t: 3, from: 'Vous', to: 'all', channel: 'general', text: 'x' }],
  catalog: ['ask', 'propose_edit', 'task_list'], spaces: ['Ferme'],
});

test('Scène IA : les filtres choisissent ce qui apparaît', () => {
  const kinds = (f: Parameters<typeof iaScene>[1]): string[] => [...new Set([...iaScene(base(), f).nodes.values()].map((n) => n.kind))].sort();
  assert.deepEqual(kinds('missions'), ['agent', 'mission', 'tache']);
  assert.ok(kinds('flux').includes('fichier') && kinds('flux').includes('outil') && !kinds('flux').includes('mission'));
  assert.deepEqual(kinds('connexions'), ['agent', 'espace', 'hub', 'outil']);
  assert.ok(kinds('tout').includes('canal'));
});
test('Scène IA : liens, alertes et cohérence du graphe', () => {
  const s = iaScene(base(), 'tout');
  assert.equal(s.graph.nodes.length, s.paths.length);
  for (const [a, b] of s.graph.edges) assert.ok(a < s.graph.nodes.length && b < s.graph.nodes.length && a !== b);
  assert.ok(s.nodes.get('agent:claude-code')!.alert, 'un appel en erreur met l\'agent et l\'outil en alerte');
  assert.ok(s.graph.nodes.find((n) => n.path === 'outil:propose_edit')!.issues.length > 0);
  assert.ok(s.links.get('agent:claude-code')!.includes('agent:codex'), 'message agent → agent');
  assert.ok(![...s.nodes.keys()].some((k) => k.includes('Vous') && k.startsWith('agent')), 'l\'humain n\'est pas un agent');
  const conn = iaScene(base(), 'connexions');
  assert.ok(conn.nodes.has('outil:task_list') && conn.links.get('hub:mcp')!.length >= 5, 'tous les outils exposés sont reliés au serveur');
  assert.equal(describe(s, 'agent:codex')!.kind, 'Agent');
  assert.equal(describe(s, 'nope'), null);
});
test('Scène IA : entrées vides et plafond', () => {
  const e = iaScene({ calls: [], summaries: [], tasks: [], messages: [], catalog: [], spaces: [] }, 'tout');
  assert.deepEqual(e.graph.nodes, []);
  const big = base(); big.calls = Array.from({ length: 400 }, (_, i) => ({ t: i, tool: `t${i}`, client: `c${i}`, error: false }));
  assert.ok(iaScene(big, 'flux').graph.nodes.length <= 220);
});

test('Scène IA : serveurs MCP externes configurés et vus en session', () => {
  const i = base(); i.servers = ['cloudflare', 'collab'];
  i.summaries[0].tools.top.push({ name: 'mcp__cloudflare__search', count: 4 }, { name: 'mcp__github__list_prs', count: 2 });
  const s = iaScene(i, 'connexions');
  assert.ok(s.nodes.has('serveur:cloudflare') && s.nodes.has('serveur:collab') && s.nodes.has('serveur:github'), 'configurés et vus en session');
  assert.ok(s.links.get('agent:claude-code')!.includes('serveur:cloudflare'), 'l\'agent qui s\'en sert y est relié');
  assert.deepEqual(s.links.get('serveur:collab'), [], 'un serveur configuré mais inutilisé reste visible, sans lien');
  assert.ok(!iaScene(i, 'missions').nodes.has('serveur:cloudflare'));
});
