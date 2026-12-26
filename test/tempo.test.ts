import test from 'node:test';
import assert from 'node:assert/strict';
import { filmBeats, parseTempo, tempoText } from '../app/src/tempo';

const t = parseTempo({ bpm: 120, confidence: 0.8, first_beat: 0.3, beats: [0.3, 0.8, 1.3, 1.8, 2.3, 2.8, 3.3], duration: 3.6 })!;
test('parseTempo refuse le vide', () => { assert.equal(parseTempo(null), null); assert.equal(parseTempo({ bpm: 'x' }), null); assert.ok(t); });
test('temps forts convertis en temps de film', () => {
  assert.deepEqual(filmBeats(t, 0, 0, 10).slice(0, 2), [0.3, 0.8]);
  assert.deepEqual(filmBeats(t, 2, 0.8, 4), [2, 2.5, 3, 3.5, 4]);
});
test('texte : grille de coupes et avertissement si pulsation faible', () => {
  const s = tempoText('m.mp3', t, { every: 2 });
  assert.match(s, /120 BPM/); assert.match(s, /every 2 beat\(s\) = 1 s/); assert.match(s, /0\.3, 1\.3, 2\.3, 3\.3/);
  const weak = tempoText('p.mp3', { ...t, confidence: 0.1 });
  assert.match(weak, /weak pulse/); assert.match(weak, /Warning/);
});
