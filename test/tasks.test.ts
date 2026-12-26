import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Tasks, type Out } from '../app/src/tasks';

const later = (ms: number, text: string): Promise<Out> => new Promise((r) => setTimeout(() => r({ text, isError: false }), ms));

test('un appel rapide répond tout de suite', async () => {
  const t = new Tasks();
  assert.equal((await t.run('video_view', () => later(5, 'image'), 200)).text, 'image');
});
test('un appel lent répond « en cours » puis donne son résultat', async () => {
  const t = new Tasks();
  const a = await t.run('video_listen', () => later(120, 'chiffres'), 20);
  const id = /task (t\w+)/.exec(a.text)![1];
  assert.match(a.text, /still running/); assert.match(a.text, /task_result/);
  const b = await t.result(id, 0.01);
  assert.match(b.text, /still running/, 'pas encore prêt');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal((await t.result(id, 0)).text, 'chiffres');
  assert.equal((await t.result(id, 0)).text, 'chiffres', 'relisible');
});
test('une erreur de la tâche est rendue comme erreur, pas perdue', async () => {
  const t = new Tasks();
  const o = await t.run('video_sheet', () => Promise.reject(new Error('boum')), 100);
  assert.equal(o.isError, true); assert.match(o.text, /boum/);
});
test('tâche inconnue', async () => {
  const o = await new Tasks().result('zzz', 0);
  assert.equal(o.isError, true);
});
test('au plus 20 tâches gardées, les finies et lues d\'abord', async () => {
  const t = new Tasks();
  for (let i = 0; i < 30; i++) await t.run('video_view', () => later(0, 'x' + i), 50);
  assert.equal(((t as unknown) as { list: Map<string, unknown> }).list.size, 20);
});
