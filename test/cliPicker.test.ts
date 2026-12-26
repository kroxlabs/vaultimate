import test from 'node:test';
import assert from 'node:assert/strict';
import { pickerKey, renderPicker, runPicker, startAt, type Item, type Key } from '../app/cli/picker';
import { makeTheme } from '../app/cli/ui';

const t = makeTheme(false, false);
const items: Item[] = [{ label: 'claude-api', hint: 'anthropic', current: false }, { label: 'gpt', current: true }, { label: 'claude-pro' }];

test('le sélecteur part de la ligne courante et tourne en boucle', () => {
  let s = startAt(items); assert.equal(s.index, 1);
  s = pickerKey(s, { name: 'down' }); assert.equal(s.index, 2);
  s = pickerKey(s, { name: 'down' }); assert.equal(s.index, 0);
  s = pickerKey(s, { name: 'up' }); assert.equal(s.index, 2);
  assert.equal(pickerKey(s, { name: 'home' }).index, 0); assert.equal(pickerKey(s, { name: 'end' }).index, 2);
});

test('Entrée choisit, Échap / q / Ctrl+C renoncent, un chiffre saute à la ligne et valide', () => {
  const s = startAt(items);
  assert.equal(pickerKey(s, { name: 'return' }).done, 'pick');
  for (const k of [{ name: 'escape' }, { name: 'q' }, { name: 'c', ctrl: true }] as Key[]) assert.equal(pickerKey(s, k).done, 'cancel');
  const n = pickerKey(s, { name: '3', sequence: '3' }); assert.deepEqual([n.index, n.done], [2, 'pick']);
  assert.equal(pickerKey(s, { name: '9', sequence: '9' }).index, 1, 'un chiffre hors liste ne fait rien');
  assert.equal(pickerKey({ ...s, done: 'pick' }, { name: 'down' }).index, 1, 'plus rien ne bouge une fois fini');
  assert.equal(pickerKey({ index: 0, count: 0, done: null }, { name: 'down' }).done, 'cancel', 'une liste vide se ferme');
});

test('le dessin : ligne choisie marquée, courante repérée, aide des touches ; longue liste fenêtrée', () => {
  const L = renderPicker(t, 'Connexion', items, 0);
  assert.match(L[0], /◆ Connexion/);
  assert.match(L.join('\n'), /❯ {3}1\. claude-api {2}anthropic/); assert.match(L.join('\n'), / ● 2\. gpt/);
  assert.match(L.at(-1)!, /↑↓ choisir · Entrée valider · Échap annuler/);
  const many = Array.from({ length: 40 }, (_, i) => ({ label: `m${i}` }));
  const W = renderPicker(t, 'Modèle', many, 20, 10).join('\n');
  assert.match(W, /↑ 15 de plus/); assert.match(W, /↓ 15 de plus/); assert.match(W, /❯ {3}m20/); assert.doesNotMatch(W, /m0\b/);
});

test('runPicker : redessine sur place, se replie, rend l\'indice choisi ou null, et libère les touches', async () => {
  let out = ''; let handler: (k: Key) => void = () => {}; let released = false;
  const io = { write: (s: string) => { out += s; }, keys: (on: (k: Key) => void) => { handler = on; return () => { released = true; }; } };
  const p = runPicker(t, 'Connexion', items, io);
  handler({ name: 'down' }); handler({ name: 'return' });
  assert.equal(await p, 2); assert.ok(released);
  assert.match(out, /\x1b\[\d+A\r\x1b\[J/, 'les lignes sont réécrites sur place');
  const q = runPicker(t, 'x', items, { ...io, keys: (on) => { handler = on; return () => {}; } });
  handler({ name: 'escape' }); assert.equal(await q, null);
});
