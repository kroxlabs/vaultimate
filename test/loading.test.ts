import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLoading, loadingView, type Screen } from '../app/src/loading';

test('écran de chargement : montré avant le travail, retiré après, même en cas d’échec', async () => {
  const seen: (string | null)[] = [];
  let painted = false;
  const loading = createLoading({ show: (s: Screen | null) => { seen.push(s?.title ?? null); }, paint: async () => { painted = true; } });
  assert.equal(await loading('Préparation', '', async () => { assert.ok(painted, 'peint avant le travail'); return 7; }), 7);
  await assert.rejects(loading('Ouverture', '', async () => { throw new Error('non'); }), /non/);
  assert.deepEqual(seen, ['Préparation', null, 'Ouverture', null]);
});

test('écran de chargement : deux travaux à la fois, l’écran reste jusqu’au dernier', async () => {
  let now: string | null = null;
  const loading = createLoading({ show: (s) => { now = s?.title ?? null; }, paint: async () => undefined });
  let endA = (): void => undefined, endB = (): void => undefined;
  const a = loading('A', '', () => new Promise<void>((ok) => { endA = ok; }));
  const b = loading('B', '', () => new Promise<void>((ok) => { endB = ok; }));
  await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(now, 'B');
  endA(); await a; assert.equal(now, 'B');
  endB(); await b; assert.equal(now, null);
});

test('écran de chargement : le texte est échappé', () => {
  assert.match(loadingView({ title: '<b>x</b>', detail: 'a&b' }), /&lt;b&gt;x.*a&amp;b/);
});
