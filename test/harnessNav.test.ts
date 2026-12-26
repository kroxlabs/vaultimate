import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENVS, envOf, ICONS, LABELS, needsSpace, shownViews } from '../app/src/nav';
import { rows } from '../app/src/notesTree';

test('Navigation : chaque vue appartient à un seul environnement, chaque environnement a son picto', () => {
  const seen = new Set<string>();
  for (const e of ENVS) { assert.ok(ICONS[e.icon], e.id); for (const v of e.views) { assert.ok(!seen.has(v.view), `doublon ${v.view}`); seen.add(v.view); } }
  for (const v of ['flux', 'agent', 'missions', 'activite', 'connecteurs', 'equipe', 'travaux', 'agents', 'ia'] as const) assert.equal(envOf(v).side, 'right', `${v} à droite, avec les IA`);
  for (const [v, id] of [['univers', 'general'], ['features', 'general'], ['command', 'vault'], ['plugins', 'store']] as const) assert.equal(envOf(v).id, id);
  for (const [v, id] of [['code', 'ide'], ['video', 'studio'], ['taches', 'projet'], ['etat', 'schema'], ['notes', 'vault']] as const) assert.equal(envOf(v).id, id);
  assert.ok(Object.keys(LABELS).length === seen.size);
  assert.equal(needsSpace('espaces'), false); assert.equal(needsSpace('git'), true);
});
test('Navigation : les vues secondaires attendent derrière « Plus »', () => {
  const ide = ENVS.find((e) => e.id === 'ide')!;
  const few = shownViews(ide, 'code', false), all = shownViews(ide, 'code', true);
  assert.ok(few.hidden > 0 && all.hidden === 0 && all.shown.length === few.shown.length + few.hidden);
  assert.ok(shownViews(ide, 'env', false).shown.some((v) => v.view === 'env'), 'la vue ouverte reste visible');
  for (const e of ENVS.filter((x) => x.views.length)) assert.ok(shownViews(e, '', false).shown.length <= 6, `${e.id} : trop d’onglets`);
});
test('Notes : arborescence par dossier, repli et filtre', () => {
  const p = ['a/x.md', 'a/b/y.md', 'a/b/z.md', 'c.md'];
  const all = rows(p, '', new Set());
  assert.deepEqual(all.map((r) => `${r.depth}${r.kind[0]}:${r.name}`), ['0d:a', '1d:b', '2f:y.md', '2f:z.md', '1f:x.md', '0f:c.md']);
  assert.equal(all[0].count, 3);
  assert.deepEqual(rows(p, '', new Set(['a/b'])).map((r) => r.name), ['a', 'b', 'x.md', 'c.md'], 'dossier replié');
  assert.deepEqual(rows(p, 'Z.MD', new Set(['a'])).map((r) => r.name), ['a', 'b', 'z.md'], 'le filtre déplie et ignore la casse');
  assert.deepEqual(rows([], '', new Set()), []);
});
