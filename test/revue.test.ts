import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, serialize, blank, handle, act, resultOf, evidence, unverified, tally, status, view2d, view3d, graph3, byFolder, colorOf, VCOL, type VState } from '../app/src/plugins/revue';
import { pluginByTool } from '../app/src/kit';

const NOW = 1_800_000_000_000;
const ctx = { space: 'x', now: NOW + 120000, agents: [], mode: '2d' as const };
const submit = (s: VState, client = 'codex 1.0') => handle(s, 'review_submit', {
  task: 'Pagination de l\'API',
  files_changed: [{ path: 'src/api/users.ts', why: 'curseur' }, 'src/api/pager.ts - nouveau module', { path: '.\\src\\ui\\list.ts', why: 'bouton suivant' }, { path: 'README.md', why: 'doc' }],
  tests_run: [{ name: 'test/pager.test.ts', result: 'passed' }, { name: 'npm test', result: '12 passed, 0 failed', covers: ['src/api/users.ts'] }, 'e2e liste: FAIL'],
  assumptions: ['Les clients ignorent le champ next'], not_done: [{ text: 'Migration des anciens liens', why: 'hors sujet' }],
  verdict: 'accepted',
}, client, NOW);

test('enregistré, outils routés', () => { assert.equal(pluginByTool('review_submit')?.id, 'revue'); });
test('résultats de test écrits librement', () => {
  assert.equal(resultOf('passed'), 'pass'); assert.equal(resultOf('OK'), 'pass'); assert.equal(resultOf(true), 'pass'); assert.equal(resultOf('12 passed, 0 failed'), 'pass');
  assert.equal(resultOf('3 failures'), 'fail'); assert.equal(resultOf('FAIL'), 'fail'); assert.equal(resultOf('skipped'), 'skip'); assert.equal(resultOf('???'), 'unknown');
});
test('lecture tolérante', () => {
  assert.deepEqual(parse(null), blank()); assert.deepEqual(parse('{'), blank());
  const s = parse(JSON.stringify({ open: 'v1', reviews: [{ id: 'v1', title: 'T', items: [{ id: 'i1', kind: 'file', text: 'a.ts', verdict: 'hack' }, { id: 'i1', kind: 'file', text: 'dup' }, { id: 'i2', kind: 'nope', text: 'x' }] }, { id: 'v1', title: 'dup' }] }));
  assert.equal(s.reviews.length, 1); assert.equal(s.open, 'v1'); assert.equal(s.reviews[0].items.length, 1); assert.equal(s.reviews[0].items[0].verdict, 'pending');
});
test('soumission et calcul du « non vérifié »', () => {
  const s = blank(); const o = submit(s); assert.equal(o.isError, false); assert.equal(o.dirty, true);
  const r = s.reviews[0]; assert.equal(r.title, 'Pagination de l\'API'); assert.equal(r.by, 'codex');
  const f = (p: string) => r.items.find((i) => i.text === p)!;
  assert.equal(f('src/ui/list.ts').note, 'bouton suivant'); assert.equal(f('src/api/pager.ts').note, 'nouveau module');
  assert.equal(evidence(r, f('src/api/pager.ts')), 'tested'); assert.equal(evidence(r, f('src/api/users.ts')), 'tested'); assert.equal(evidence(r, f('README.md')), 'none');
  const un = unverified(r).map((i) => i.text); assert.deepEqual(un.sort(), ['Les clients ignorent le champ next', 'README.md', 'e2e liste', 'src/ui/list.ts'].sort());
  const t = tally(r); assert.equal(t.files, 4); assert.equal(t.tests, 3); assert.equal(t.passed, 2); assert.equal(t.pending, r.items.length);
  assert.equal(handle(blank(), 'review_submit', { title: 'vide' }, 'a', NOW).isError, true);
  assert.equal(handle(blank(), 'review_submit', { files_changed: ['a'] }, 'a', NOW).isError, true);
});
test("un agent ne peut pas s'auto-valider", () => {
  const s = blank(); submit(s, 'Vous'); const r = s.reviews[0];
  assert.notEqual(r.by, 'Vous'); assert.ok(r.items.every((i) => i.verdict === 'pending'));
  assert.equal(handle(s, 'review_accept', { id: r.id }, 'a', NOW).isError, true);
  assert.match(handle(s, 'review_read', {}, 'a', NOW).text, /0 accepted/);
});
test('verdicts de l\'humain, puis lecture par l\'agent', () => {
  const s = blank(); submit(s); const r = s.reviews[0]; act(s, 'open', r.id, NOW, ''); assert.equal(status(r).text, `${r.items.length} à trancher`);
  const readme = r.items.find((i) => i.text === 'README.md')!;
  assert.equal(act(s, 'ko', readme.id, NOW, ''), true); assert.equal(s.ui.sel, readme.id); assert.equal(readme.by, 'Vous');
  assert.equal(act(s, 'comment', readme.id, NOW, '{"comment":"pas de doc dans ce lot"}'), true);
  assert.equal(act(s, 'okall', r.id, NOW, ''), true);
  assert.equal(r.items.filter((i) => i.verdict === 'accepted').length, 4); // 2 fichiers testés + 2 tests réussis
  assert.equal(act(s, 'okall', r.id, NOW, ''), false); assert.ok(s.ui.err);
  assert.equal(status(r).tone, 'bad');
  const txt = handle(s, 'review_read', { id: r.id }, 'a', NOW).text;
  assert.ok(txt.indexOf('REFUSED') < txt.indexOf('ACCEPTED')); assert.match(txt, /README.md \| user comment: pas de doc dans ce lot/);
  assert.match(txt, /e2e liste \(fail\)/); assert.match(handle(s, 'review_list', {}, 'a', NOW).text, /1 refused, 4 accepted/);
  act(s, 'ok', readme.id, NOW, ''); assert.equal(readme.verdict, 'accepted'); act(s, 'ok', readme.id, NOW, ''); assert.equal(readme.verdict, 'pending');
  assert.equal(act(s, 'remove', r.id, NOW, ''), false); assert.equal(act(s, 'remove', r.id, NOW, ''), true); assert.equal(s.reviews.length, 0);
});
test('carte 3D : déterministe, couleurs par verdict, points distincts', () => {
  const s = blank(); submit(s); const r = s.reviews[0];
  const g = graph3(r), g2 = graph3(r); assert.deepEqual(g, g2);
  const key = (p: { x: number; y: number; z: number }) => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`;
  assert.equal(new Set(g.points.map(key)).size, g.points.length);
  assert.equal(g.points.filter((p) => p.id.startsWith('dir:')).length, byFolder(r.items.filter((i) => i.kind === 'file')).length);
  const readme = r.items.find((i) => i.text === 'README.md')!; assert.equal(colorOf(r, readme), VCOL.unverified);
  readme.verdict = 'refused'; assert.equal(colorOf(r, readme), VCOL.refused);
  assert.ok(g.links.some((l) => l.from.startsWith('i') && l.to.startsWith('i')));
});
test('rendu échappé', () => {
  const s = blank(); const x = '<img src=x onerror=alert(1)>"\'';
  handle(s, 'review_submit', { title: x, files_changed: [{ path: `${x}/f.ts`, why: x }], tests_run: [{ name: x, result: x, output: x }], assumptions: [x], not_done: [x] }, x, NOW);
  const r = s.reviews[0]; act(s, 'open', r.id, NOW, ''); act(s, 'sel', r.items[0].id, NOW, ''); act(s, 'comment', r.items[0].id, NOW, JSON.stringify({ comment: x }));
  for (const h of [view2d(s, ctx), view3d(s, ctx)]) { assert.ok(!h.includes('<img'), h.slice(0, 300)); assert.ok(h.includes('&lt;img')); }
  assert.match(view2d(blank(), ctx), /Aucune revue/);
});
test('aller-retour serialize → parse', () => {
  const s = blank(); submit(s); act(s, 'open', s.reviews[0].id, NOW, ''); act(s, 'ko', s.reviews[0].items[0].id, NOW, ''); act(s, 'comment', s.reviews[0].items[0].id, NOW, '{"comment":"non"}');
  const t = serialize(s); const back = parse(t); assert.equal(serialize(back), t); assert.deepEqual(back.reviews, s.reviews);
});
