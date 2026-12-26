import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, answerFor, blank, handle, layoutFlow, parse, serialize } from '../app/src/plugins/rapports';
import { asked, askBanner, schemaScreen } from '../app/src/schemaAsk';

const NOW = 1_800_000_000_000;

test('schéma à valider : bannière, grand écran, puis l’IA sait que c’est validé', () => {
  const s = blank();
  handle(s, 'report_submit', { title: 'Structure', summary: 'Trois blocs.', nodes: ['A', 'B', 'C'] }, 'claude-code', NOW);
  const r = s.reports[0];
  const list = () => asked([{ space: 'sp', spaceLabel: 'Projet', plugin: 'rapports', reports: parse(serialize(s)).reports }]);
  assert.equal(list().length, 1);
  assert.match(askBanner(list()), /valider son schéma[\s\S]*Structure/);
  assert.match(schemaScreen(list()[0], '', ''), /Valider ce schéma/);
  assert.equal(act(s, 'validate', r.id, NOW + 1, ''), true);
  assert.equal(askBanner(list()), '');
  assert.match(handle(s, 'report_read', { id: r.id }, 'claude-code', NOW + 2).text, /VALIDATED by the user/);
});

test('schéma de haut en bas : une étape sous l’autre, rien hors du cadre', () => {
  const nodes = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id, kind: 'step' as const, note: '', by: 'x' }));
  const edge = (from: string, to: string) => ({ from, to, label: '', by: 'x' });
  const lay = layoutFlow(nodes, [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd'), edge('d', 'a')], true);
  const at = Object.fromEntries(lay.placed.map((p) => [p.id, p]));
  assert.ok(at.a.y < at.b.y && at.b.y === at.c.y && at.c.y < at.d.y && at.b.x !== at.c.x);
  assert.ok(lay.placed.every((p) => p.x >= 0 && p.x + p.w <= lay.width && p.y + p.h <= lay.height));
});

test('schéma retravaillé à la main : places gardées, bloc ajouté, renvoyé avec un mot, l’IA le reçoit une fois', () => {
  const s = blank();
  handle(s, 'report_submit', { title: 'S', summary: 'x', nodes: ['A', 'B'] }, 'claude-code', NOW);
  const r = s.reports[0]; s.open = r.id; const [a, b] = r.nodes.map((n) => n.id);
  assert.equal(answerFor(r, NOW), null);
  assert.equal(act(s, 'place', a, NOW + 1, JSON.stringify({ all: { [a]: [300, -40], [b]: [0, 200] } })), true);
  assert.equal(act(s, 'newnode', '', NOW + 2, JSON.stringify({ at: [0, 300] })), true);
  act(s, 'sendback', r.id, NOW + 3, JSON.stringify({ remark: 'Ajoute la sécurité.' }));
  const back = parse(serialize(s)).reports[0];
  assert.deepEqual([back.nodes[0].x, back.nodes[0].y, back.nodes.length], [300, -40, 3]);
  const svg = schemaScreen({ space: 'sp', spaceLabel: 'P', plugin: 'rapports', report: back }, a, '');
  assert.match(svg, /viewBox="-24 -64 /);
  assert.match(svg, /askhandle/);
  assert.match(svg, /data-edge=/);
  assert.deepEqual(answerFor(back, NOW + 4), { validated: false });
  assert.equal(answerFor(back, NOW + 5), null);
  assert.match(handle(s, 'report_read', { id: r.id }, 'claude-code', NOW + 4).text, /Ajoute la sécurité/);
  act(s, 'validate', r.id, NOW + 6, '');
  assert.deepEqual(answerFor(r, NOW + 7), { validated: true });
});
