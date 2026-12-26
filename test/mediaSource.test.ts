import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, type Video } from '../app/src/video';
import { missing, parseSources, serializeSources, setSource, sourceLines, sourcesText, usedMedia, type Source } from '../app/src/mediaSource';

const film = (): Video => {
  const v: Video = { id: 'v1', name: 'Édit', w: 1080, h: 1920, blocks: [] };
  addBlock(v, { track: 'video', tag: 'a', src: 'discours.mp4', dur: 3 });
  addBlock(v, { track: 'video', tag: 'b', fill: '#000000', dur: 2 });
  addBlock(v, { track: 'son', tag: 'm', src: 'musique.mp3', dur: 5 });
  return v;
};
const KNOWN = ['discours.mp4', 'musique.mp3', 'autre.mp4'];

test('médias utilisés : fichiers seulement, une fois chacun', () => assert.deepEqual(usedMedia(film()).sort(), ['discours.mp4', 'musique.mp3']));

test('un média de tiers exige source, auteur et fondement', () => {
  const list: Source[] = [];
  const r = setSource(list, { path: 'discours.mp4', origin: 'third_party', source: 'https://exemple.org/v' }, KNOWN, 'claude-code', 1);
  assert.equal(r.dirty, true); assert.match(r.text, /license or legal basis/); assert.match(r.text, /author/);
  setSource(list, { path: 'discours.mp4', origin: 'third_party', author: 'Mme X', license: 'citation' }, KNOWN, 'claude-code', 2);
  assert.deepEqual(missing(list[0]), [], 'source gardée à la mise à jour');
  assert.equal(list.length, 1); assert.equal(list[0].by, 'claude-code');
});
test('export : tout média utilisé doit être en règle', () => {
  const v = film(), list: Source[] = [];
  assert.equal(sourceLines(v, list).every((l) => !l.ok), true);
  setSource(list, { path: 'musique.mp3', origin: 'licensed', license: 'Pro, 2026' }, KNOWN, 'moi', 1);
  setSource(list, { path: 'discours.mp4', origin: 'own' }, KNOWN, 'moi', 1);
  const lines = sourceLines(v, list);
  assert.ok(lines.every((l) => l.ok)); assert.match(sourcesText(v, lines), /export is allowed/);
  list[1].origin = 'third_party';
  assert.match(sourcesText(v, sourceLines(v, list)), /REFUSED/);
});
test('refus : chemin inconnu, origine inconnue ; couleurs et textes seuls : rien à déclarer', () => {
  assert.equal(setSource([], { path: 'x.mp4', origin: 'own' }, KNOWN, 'a', 1).isError, true);
  assert.equal(setSource([], { path: 'discours.mp4', origin: 'volé' }, KNOWN, 'a', 1).isError, true);
  const v: Video = { id: 'v2', name: 'Z', w: 1080, h: 1920, blocks: [] }; addBlock(v, { track: 'video', tag: 'a', fill: '#ffffff', dur: 1 });
  assert.match(sourcesText(v, sourceLines(v, [])), /nothing to declare/);
});
test('fichier : aller-retour, fiches invalides ignorées, fichier abîmé signalé', () => {
  const list: Source[] = []; setSource(list, { path: 'musique.mp3', origin: 'licensed', license: 'L' }, KNOWN, 'a', 1);
  assert.deepEqual(parseSources(serializeSources(list)), list);
  assert.equal(parseSources(JSON.stringify({ items: [{ path: 'a', origin: 'x' }, 3] })).length, 0);
  assert.throws(() => parseSources('{pas du json'));
  assert.deepEqual(parseSources(null), []);
});
