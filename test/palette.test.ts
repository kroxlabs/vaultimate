import test from 'node:test';
import assert from 'node:assert/strict';
import { search, score } from '../app/src/palette';
import { HELP } from '../app/src/help';
import { LABELS } from '../app/src/nav';

const it = (kind: 'vue' | 'note' | 'fait' | 'espace' | 'action', label: string, hint = '') => ({ kind, label, hint, data: {} });
test('score : accents ignorés, début de mot préféré', () => {
  assert.ok(score('Échéance', 'echea') > score('Prochaine échéance', 'chea'));
  assert.equal(score('Galaxie', 'zzz'), 0);
});
test('search classe et limite par type', () => {
  const items = [it('note', 'trades/EURUSD.md'), it('vue', 'Galaxie'), it('fait', 'EURUSD'), ...Array.from({ length: 30 }, (_, i) => it('note', `eur${i}.md`))];
  const r = search(items, 'eur');
  assert.equal(r.filter((x) => x.kind === 'note').length <= 12, true);
  assert.equal(search(items, 'gal')[0].label, 'Galaxie');
});
test('chaque vue du menu a son explication', () => {
  const missing = Object.keys(LABELS).filter((v) => !HELP[v] && !v.startsWith('plug:'));
  assert.deepEqual(missing, []);
});
