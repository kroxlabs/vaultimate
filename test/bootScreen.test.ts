import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advanceBoot, bootFailureNote, bootPercent, bootView, startBoot, vaultName } from '../app/src/bootScreen';

test('chargement : le nom d’un vault est son dernier dossier, sous Windows comme ailleurs', () => {
  assert.equal(vaultName('C:\\Users\\moi\\Brain'), 'Brain');
  assert.equal(vaultName('/home/moi/Brain/'), 'Brain');
});

test('chargement : la progression avance vault par vault jusqu’à 100 %', () => {
  let b = startBoot(['/a/Un', '/a/Deux']);
  assert.deepEqual([b.done, b.total, b.current, bootPercent(b)], [0, 2, 'Un', 0]);
  b = advanceBoot(b, '/a/Deux');
  assert.deepEqual([b.done, b.current, bootPercent(b)], [1, 'Deux', 50]);
  b = advanceBoot(b, undefined);
  assert.deepEqual([b.done, b.current, bootPercent(b)], [2, '', 100]);
  assert.equal(advanceBoot(b, undefined).done, 2, 'ne dépasse jamais le total');
});

test('chargement : l’écran dit où on en est et nomme le vault en cours', () => {
  const html = bootView(advanceBoot(startBoot(['/a/Un', '/a/Deux']), '/a/Deux'));
  assert.match(html, /1 sur 2/); assert.match(html, /« Deux »/); assert.match(html, /aria-valuenow="50"/);
  assert.match(bootView(startBoot(['/a/Un'])), /« Un »/);
});

test('chargement : un nom de dossier piégé est échappé', () => {
  const html = bootView(startBoot(['/a/<img onerror=1>']));
  assert.doesNotMatch(html, /<img onerror/); assert.match(html, /&lt;img/);
});

test('chargement : les vaults qui n’ont pas pu s’ouvrir sont signalés à la fin, et seulement eux', () => {
  let b = startBoot(['/a/Un', '/a/Deux', '/a/Trois']);
  b = advanceBoot(b, '/a/Deux'); b = advanceBoot(b, '/a/Trois', 'Deux'); b = advanceBoot(b, undefined);
  assert.equal(bootFailureNote(b), 'Ce vault n’a pas pu s’ouvrir : Deux.');
  assert.equal(bootFailureNote(advanceBoot(startBoot(['/a/Un']), undefined)), '');
});
