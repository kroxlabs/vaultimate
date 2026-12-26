import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readStore, saveLater } from '../app/src/disk';

test('Disque : un fichier abîmé lève une erreur au lieu de repartir à vide', async () => {
  const give = (text: string | null) => async () => text;
  assert.equal(await readStore(give(null), 'r', 'videos.json'), null);
  assert.equal(await readStore(give('[]'), 'r', 'videos.json'), '[]');
  await assert.rejects(readStore(give('[{"id":"v1",'), 'r', 'videos.json'), /abîmé/);
});

test('Disque : enregistrer un espace n’annule pas l’écriture d’un autre', async () => {
  const written: string[] = [];
  const invoke = async (_c: string, a?: Record<string, unknown>) => { written.push(`${a!.root}:${a!.text}`); return null; };
  saveLater(invoke, 'A', 'videos.json', () => 'a1', () => {}, 20);
  saveLater(invoke, 'A', 'videos.json', () => 'a2', () => {}, 20);
  saveLater(invoke, 'B', 'videos.json', () => 'b1', () => {}, 20);
  await new Promise((ok) => setTimeout(ok, 80));
  assert.deepEqual(written.sort(), ['A:a2', 'B:b1']);
});
