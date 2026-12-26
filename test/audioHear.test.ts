import test from 'node:test';
import assert from 'node:assert/strict';
import { hearText } from '../app/src/audioHear';
import { kindOf } from '../app/src/rights';
import { SLOW_TOOLS } from '../app/src/tasks';
import { VIDEO_TOOLS } from '../app/src/video';

test('écoute : parts, parts de temps, extrait optionnel et prudence', () => {
  const h = { from: 0, to: 24, parts: [{ from: 0, to: 8, kind: 'speech' }, { from: 8, to: 16, kind: 'music' }, { from: 16, to: 24, kind: 'silence' }], speech_share: 0.33, music_share: 0.33, silence_share: 0.34, spectrogram: 'Studio/rendus/spectre-m.png', excerpt: null };
  const t = hearText('m.wav', h);
  assert.match(t, /33% speech-like, 33% steady sound, 34% silence/); assert.match(t, /- 8s to 16s: steady sound/); assert.match(t, /estimate/); assert.match(t, /excerpt:true/);
  assert.match(hearText('m.wav', { ...h, excerpt: 'Studio/rendus/extrait-m.wav' }), /Excerpt for transcription: Studio\/rendus\/extrait-m.wav/);
  assert.match(hearText('m.wav', { ...h, parts: Array.from({ length: 70 }, (_, i) => ({ from: i, to: i + 1, kind: 'music' })) }), /10 more parts/);
});
test('audio_inspect : lecture, longue tâche, outil du Studio', () => { assert.equal(kindOf('audio_inspect'), 'read'); assert.ok(SLOW_TOOLS.includes('audio_inspect') && VIDEO_TOOLS.includes('audio_inspect')); });
