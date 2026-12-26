import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHUNK_BYTES, chunkRanges, summarizeRushes, type RushReport } from '../app/src/rushes';

const report = (over: Partial<RushReport>): RushReport => ({ name: 'a.mp4', rel: 'rush/a.mp4', assessment: { kind: 'video', duration: 5, width: 1080, height: 1920, warnings: [], long: false }, size: 10, thumbnail: null, error: null, ...over });

test('un fichier vide ou petit tient en un seul morceau', () => {
  assert.deepEqual(chunkRanges(0), [{ start: 0, end: 0 }]);
  assert.deepEqual(chunkRanges(100), [{ start: 0, end: 100 }]);
});

test('un gros fichier est découpé sans trou ni chevauchement', () => {
  const size = CHUNK_BYTES * 2 + 5;
  const ranges = chunkRanges(size);
  assert.equal(ranges.length, 3);
  assert.equal(ranges[0]!.start, 0);
  for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i]!.start, ranges[i - 1]!.end);
  assert.equal(ranges.at(-1)!.end, size);
});

test('le résumé compte les fichiers acceptés et refusés et donne la raison de chaque refus', () => {
  const s = summarizeRushes([report({}), report({ name: 'b.mp4', rel: null, assessment: null, error: 'Cette vidéo est vide ou abîmée' })]);
  assert.equal(s.imported, 1);
  assert.equal(s.failed, 1);
  assert.match(s.message, /1 fichier importé.*1 refusé/);
  assert.deepEqual(s.details, ['b.mp4 : Cette vidéo est vide ou abîmée']);
});

test('les avertissements du téléphone et le proxy conseillé remontent avec le nom du fichier', () => {
  const long = report({ name: 'long.mov', rel: 'rush/long.mov', assessment: { kind: 'video', duration: 3600, width: 1080, height: 1920, warnings: ['Vidéo tournée de 90°'], long: true } });
  const s = summarizeRushes([long]);
  assert.deepEqual(s.details, ['long.mov : Vidéo tournée de 90°']);
  assert.deepEqual(s.proxyAdvised, ['rush/long.mov']);
  assert.match(summarizeRushes([]).message, /Rien/);
});

import { transcriptText, CAPTION_BATCH } from '../app/src/transcript';
test('la transcription locale se donne en mots prêts pour video_captions, par paquets', () => {
  const word = (i: number) => ({ w: `m${i}`, t: i, end: i + 0.5 });
  const short = transcriptText({ words: [word(0), word(1)], language: 'fr', model: 'ggml-small.bin', seconds: 3 });
  assert.match(short, /2 mots jusqu'à 1\.5 s/);
  assert.match(short, /\[\{"w":"m0","t":0,"end":0\.5\}/);
  const big = transcriptText({ words: Array.from({ length: CAPTION_BATCH + 1 }, (_, i) => word(i)), language: 'fr', model: 'm', seconds: 1 });
  assert.match(big, /2 paquets/);
  assert.equal(big.split('\n').length, 2 + 2);
});
