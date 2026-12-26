import { test } from 'node:test'; import assert from 'node:assert/strict';
import { addAsk, answer, askCard, details, waiting, type Ask } from '../app/src/approvals';
import { works, type Src } from '../app/src/works';
import type { Line } from '../app/src/flux';

const H = 3600_000, now = 100 * H, line = (verb: string, target: string, ago: number, s = 's1'): Line => ({ t: now - ago, s, who: 'ai', verb, target, meta: '', files: [], key: `${verb}${ago}` });
const src = (lines: Line[]): Src => ({ id: 'a', label: 'Atelier', methods: undefined, sessions: [{ session: 's1', agent: 'claude-code' }], lines });
const v = (args: Record<string, unknown>) => ({ agent: 'codex', tool: 'idea_bank', args, client: 'codex', why: 'Supprime quelque chose', title: 'veut supprimer', space: 'Atelier' });

test('objectif, étape, dernier résultat et raison : les plus récents, déclarés par l’IA', () => {
  const [w] = works([src([line('Étape', 'Ancienne', 9000), line('Étape', 'Écrire', 50), line('Objectif', 'Refaire le menu', 10000), line('Raison', 'Plus lisible', 40), line('Terminé', 'Plan', 100)])], now);
  assert.deepEqual([w.agent, w.goal, w.step, w.last, w.why], ['Claude', 'Refaire le menu', 'Écrire', 'Plan', 'Plus lisible']);
});
test('sans déclaration, aucun objectif inventé ; une vieille session disparaît', () => {
  assert.equal(works([src([line('L’IA lit', 'note.md', 10)])], now).length, 0); assert.equal(works([src([line('Objectif', 'Vieux', 7 * H)])], now).length, 0);
});
test('une demande ne s’accepte qu’une fois, et pas après deux heures', () => {
  const l: Ask[] = [], a = addAsk(l, v({ action: 'remove', id: 'i1' }), now); assert.equal(addAsk(l, v({ action: 'remove', id: 'i1' }), now + 1).id, a.id); assert.equal(l.length, 1);
  assert.notEqual(addAsk(l, v({ action: 'remove', id: 'i2' }), now).id, a.id);
  assert.equal(answer(l, a.id, true, ' ok ', now)?.word, 'ok'); assert.equal(answer(l, a.id, false, '', now), null);
  assert.equal(waiting(l, now + 3 * H).length, 0); assert.equal(answer(l, l[0].id, true, '', now + 3 * H), null);
});
test('ce qui est autorisé est ce qui a été montré : l’appel est copié', () => {
  const args = { action: 'remove', id: 'i1' }, l: Ask[] = [], a = addAsk(l, v(args), now); args.id = 'autre'; assert.equal(a.args.id, 'i1');
});
test('la carte montre les réglages en mots simples, sans texte brut', () => {
  assert.deepEqual(details({ action: 'remove', id: 'i1', space: 'x', paths: ['a', 'b'], bizarre: { x: 1 } }), ['Référence : i1', '2 éléments : a, b', 'et 1 autre réglage']);
  const c = askCard(addAsk([], v({ title: '<script>' }), now)), h = c.body + c.actions; assert.ok(!h.includes('<script>')); assert.doesNotMatch(h, /idea_bank/);
});
