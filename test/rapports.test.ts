import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, serialize, blank, handle, act, layoutFlow, flowFromArgs, diffFlow, diffCount, view2d, view3d, flowSvg, graph3, wrap, kindOf, NW, NH, type RState } from '../app/src/plugins/rapports';
import { pluginById, pluginByTool } from '../app/src/kit';

const NOW = 1_800_000_000_000;
const ctx = { space: 'x', now: NOW + 60000, agents: [], mode: '2d' as const };
const submit = (s: RState, extra: Record<string, unknown> = {}, client = 'claude-code 2.0') => handle(s, 'report_submit', {
  title: 'Migration API v1 → v2', summary: 'Ligne 1\nLigne 2',
  nodes: [{ id: 'a', label: 'Inventaire' }, { id: 'b', label: 'Proxy', kind: 'risk' }, { id: 'c', label: 'Bascule' }],
  edges: [{ from: 'a', to: 'b' }, 'Proxy -> Bascule', ['c', 'a', 'retour']],
  decisions_needed: [{ question: 'Couper v1 quand ?', options: ['Mars', 'Juin'], decided: true, answer: 'Mars' }, 'Garder le cache ?'],
  doubts: ['Le client mobile suit', { text: 'Quota OK', state: 'ok' }], tested: ['contrat OpenAPI', { what: 'charge', result: '2x OK' }], ...extra,
}, client, NOW);

test('le plugin est enregistré avec ses outils', () => {
  assert.equal(pluginById('rapports')?.env, 'ia-rapports');
  assert.equal(pluginByTool('report_read')?.id, 'rapports');
});
test('lecture tolérante', () => {
  assert.deepEqual(parse(null), blank()); assert.deepEqual(parse('pas du json'), blank()); assert.deepEqual(parse('[1,2]'), blank());
  const s = parse(JSON.stringify({ open: 'zz', reports: [{ id: 'r1', title: 'T', nodes: [{ id: 'a', label: 'A', kind: 'bizarre' }, { id: 'a', label: 'dup' }, { label: 'sans id' }], edges: [{ from: 'a', to: 'nope' }], decisions: [{ question: 'Q', options: ['x', 3] }, {}], doubts: [{ text: 'd', state: 'hack' }] }, { title: 'sans id' }, null] }));
  assert.equal(s.reports.length, 1); assert.equal(s.open, ''); const r = s.reports[0];
  assert.equal(r.nodes.length, 1); assert.equal(r.nodes[0].kind, 'step'); assert.equal(r.edges.length, 0);
  assert.deepEqual(r.decisions[0].options, ['x', '3']); assert.equal(r.decisions.length, 1); assert.equal(r.doubts[0].state, 'open');
  assert.equal(r.base.nodes.length, 1);
});
test('soumission : flux normalisé, résumé coupé à 10 lignes, chaînage par défaut', () => {
  const s = blank(); const o = submit(s); assert.equal(o.isError, false); assert.equal(o.dirty, true);
  const r = s.reports[0]; assert.equal(r.by, 'claude-code'); assert.equal(r.nodes[1].kind, 'risk');
  assert.deepEqual(r.edges.map((e) => `${e.from}>${e.to}`), ['a>b', 'b>c', 'c>a']); assert.equal(r.edges[2].label, 'retour');
  assert.deepEqual(r.tested, ['contrat OpenAPI', 'charge : 2x OK']);
  const s2 = blank(); handle(s2, 'report_submit', { title: 't', summary: Array.from({ length: 14 }, (_, i) => `l${i}`).join('\n'), steps: ['un', 'deux', 'trois'] }, 'a', NOW);
  assert.equal(s2.reports[0].summary.split('\n').length, 10); assert.equal(s2.reports[0].edges.length, 2);
  assert.equal(handle(blank(), 'report_submit', { title: 't' }, 'a', NOW).isError, true);
  assert.equal(handle(blank(), 'report_submit', { summary: 's' }, 'a', NOW).isError, true);
  const f = flowFromArgs({ nodes: ['A', 'B'], edges: ['A -> Z'] }, 'x'); assert.equal(f.edges.length, 0); assert.equal(f.warn.length, 1);
  assert.equal(kindOf('Risque'), 'risk'); assert.equal(kindOf('question'), 'decision');
});
test("un agent ne peut pas décider à la place de l'humain, ni se faire passer pour lui", () => {
  const s = blank(); submit(s, {}, 'Vous');
  const r = s.reports[0]; assert.notEqual(r.by, 'Vous');
  assert.ok(r.decisions.every((d) => !d.decided && !d.answer)); assert.ok(r.doubts.every((d) => d.state === 'open'));
  assert.equal(handle(s, 'report_decide', { id: r.id }, 'a', NOW).isError, true);
  assert.match(handle(s, 'report_read', {}, 'a', NOW).text, /PENDING: Couper v1 quand \?/);
});
test('actions humaines et lecture par l\'agent : corrections séparées de la version de l\'agent', () => {
  const s = blank(); submit(s); const r = s.reports[0];
  assert.equal(act(s, 'open', r.id, NOW, ''), true); assert.equal(r.seen, true);
  assert.equal(act(s, 'decide', 'd1~1', NOW, ''), true); assert.equal(r.decisions[0].answer, 'Juin'); assert.equal(r.decisions[0].by, 'Vous');
  assert.equal(act(s, 'answer', 'd2', NOW, '{"answer":""}'), false); assert.ok(s.ui.err);
  assert.equal(act(s, 'answer', 'd2', NOW, '{"answer":"Oui, 1 h"}'), true);
  assert.equal(act(s, 'doubt', 'u1~check', NOW, ''), true); assert.equal(r.doubts[0].state, 'check');
  act(s, 'edit', 'b', NOW, '{"label":"Passerelle","kind":"step"}');
  act(s, 'comment', 'b', NOW, '{"comment":"j\'imagine plutôt un feature flag"}');
  act(s, 'add', 'a', NOW, '{"newlabel":"Geler les schémas"}');
  act(s, 'unlink', 'c~a', NOW, '');
  const d = diffFlow(r.base, r); assert.equal(d.renamed.length, 1); assert.equal(d.added.length, 1); assert.equal(d.unlinked.length, 2); assert.equal(d.linked.length, 2);
  const txt = handle(s, 'report_read', { id: r.id }, 'a', NOW).text;
  assert.match(txt, /renamed "Proxy" -> "Passerelle"/); assert.match(txt, /added step "Geler les schémas"/); assert.match(txt, /on "Passerelle" \(Vous\): j'imagine plutôt un feature flag/);
  assert.match(txt, /DECIDED by Vous: Couper v1 quand \? => Juin/); assert.match(txt, /TO VERIFY/);
  assert.ok(txt.indexOf('YOUR SUMMARY') < txt.indexOf('WHAT THE USER CHANGED'));
  act(s, 'del', 'b', NOW, ''); assert.ok(r.edges.some((e) => e.to === 'c')); // la chaîne reste continue
  assert.equal(act(s, 'reset', r.id, NOW, ''), true); assert.equal(diffCount(diffFlow(r.base, r)), 0);
  assert.equal(act(s, 'remove', r.id, NOW, ''), false); assert.equal(s.reports.length, 1); // confirmation
  assert.equal(act(s, 'remove', r.id, NOW, ''), true); assert.equal(s.reports.length, 0);
  assert.match(handle(blank(), 'report_list', {}, 'a', NOW).text, /No report/);
});
test('mise en page : déterministe, sans chevauchement, couches de gauche à droite', () => {
  const s = blank(); handle(s, 'report_submit', { title: 't', summary: 's', nodes: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, label: `N${i}` })), edges: [['n0', 'n1'], ['n0', 'n2'], ['n0', 'n3'], ['n1', 'n4'], ['n2', 'n4'], ['n3', 'n5'], ['n4', 'n6'], ['n5', 'n6'], ['n6', 'n0'], ['n7', 'n8'], ['n9', 'n10'], ['n10', 'n11'], ['n11', 'n9']] }, 'a', NOW);
  const r = s.reports[0]; const a = layoutFlow(r.nodes, r.edges), b = layoutFlow(r.nodes, r.edges);
  assert.deepEqual(a.placed, b.placed);
  for (const p of a.placed) for (const q of a.placed) if (p !== q) assert.ok(p.x + NW <= q.x || q.x + NW <= p.x || p.y + NH <= q.y || q.y + NH <= p.y, `${p.id}/${q.id}`);
  const at = new Map(a.placed.map((p) => [p.id, p]));
  for (const e of r.edges) if (!a.back.has(`${e.from}>${e.to}`)) assert.ok((at.get(e.to)?.layer ?? 0) > (at.get(e.from)?.layer ?? 0));
  assert.ok(a.back.has('n6>n0'));
  for (const p of a.placed) assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= a.width && p.y + p.h <= a.height);
  assert.equal(layoutFlow([], []).placed.length, 0);
  const g = graph3(r); assert.equal(g.points.length, 12); assert.equal(new Set(g.points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`)).size, 12);
  assert.deepEqual(wrap('un deux trois quatre cinq six sept huit neuf dix onze', 12, 2).length, 2);
});
test('rendu : tout le texte est échappé', () => {
  const s = blank(); const x = '<img src=x onerror=alert(1)>"\'';
  handle(s, 'report_submit', { title: x, summary: x, source: x, nodes: [{ label: x }, { label: 'b' }], decisions_needed: [{ question: x, options: [x] }], doubts: [x], tested: [x] }, x, NOW);
  const r = s.reports[0]; act(s, 'open', r.id, NOW, ''); act(s, 'comment', r.nodes[0].id, NOW, JSON.stringify({ comment: x })); act(s, 'sel', r.nodes[0].id, NOW, '');
  for (const h of [view2d(s, ctx), view3d(s, ctx), flowSvg(r, r.nodes[0].id)]) { assert.ok(!h.includes('<img'), h.slice(0, 200)); assert.ok(h.includes('&lt;img')); }
  assert.match(view2d(blank(), ctx), /Aucun rapport/);
  assert.match(view2d(s, ctx), /Décisions à prendre/);
});
test('aller-retour serialize → parse', () => {
  const s = blank(); submit(s); act(s, 'open', s.reports[0].id, NOW, ''); act(s, 'decide', 'd1~0', NOW, ''); act(s, 'comment', 'a', NOW, '{"comment":"c"}'); act(s, 'add', '', NOW, '{"newlabel":"libre"}');
  const t = serialize(s); const back = parse(t); assert.equal(serialize(back), t);
  assert.deepEqual(back.reports, s.reports); assert.equal(back.open, s.open); assert.equal(back.ui.sel, '');
});
