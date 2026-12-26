import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, type Video } from '../app/src/video';
import { listenText, parseListen } from '../app/src/videoListen';
import { checkVideo, videoRules } from '../app/src/videoCheck';
import { measureVideo } from '../app/src/videoMeasure';

const LOG = `[silencedetect @ 0x1] silence_start: 1.99998
[Parsed_ebur128_3 @ 0x2] Summary:
  Integrated loudness:
    I:         -22.1 LUFS
    Threshold: -32.3 LUFS
  Loudness range:
    LRA:        20.0 LU
  True peak:
    Peak:      -18.1 dBFS
[silencedetect @ 0x1] silence_end: 3 | silence_duration: 1.00002
[silencedetect @ 0x1] silence_start: 5`;
const film = (): Video => { const v: Video = { id: 'v1', name: 'Reel', w: 1080, h: 1920, blocks: [] }; addBlock(v, { track: 'video', tag: 'a', fill: '#000000', dur: 6 }); return v; };

test('le journal ffmpeg devient des chiffres', () => {
  const m = parseListen(LOG, 6);
  assert.equal(m.lufs, -22.1); assert.equal(m.lra, 20); assert.equal(m.peak, -18.1);
  assert.deepEqual(m.silences, [{ from: 2, to: 3 }, { from: 5, to: 6 }], 'un silence resté ouvert court jusqu\'à la fin');
  assert.equal(m.longestSilence, 1); assert.equal(m.silentShare, 0.33);
});
test('journal vide : inconnu, pas inventé', () => {
  const m = parseListen('', 6);
  assert.equal(m.lufs, null); assert.equal(m.peak, null); assert.deepEqual(m.silences, []);
  assert.match(listenText(film(), m), /unknown/);
  assert.match(listenText(film(), parseListen(LOG, 6), 'Studio/rendus/x.png'), /Studio\/rendus\/x\.png/);
});
test('« -inf » n\'est pas un nombre', () => {
  assert.equal(parseListen('    I:         -inf LUFS\n    Peak:      -inf dBFS', 3).lufs, null);
});
test('règles de son du Brief', () => {
  const brief = { id: 'b1', title: 'Reel', status: 'validé', criteria: [{ text: 'niveau_max_lufs <= -14' }, { text: 'silence_max_s <= 0.5' }, { text: 'crete_max_dbfs <= -1' }, { text: 'niveau_min_lufs >= -20' }], constraints: [] } as never;
  const { rules } = videoRules(brief);
  assert.equal(rules.length, 4); assert.equal(rules[0].value, -14);
  const m = measureVideo(film()), ear = parseListen(LOG, 6);
  const v = checkVideo(rules, m, ear);
  assert.deepEqual(v.map((x) => x.status), ['reussi', 'echoue', 'reussi', 'echoue']);
  assert.equal(v[1].gap, 0.5);
  assert.ok(checkVideo(rules, m).every((x) => x.status === 'inconnu' && /video_listen/.test(x.note)), 'sans écoute : inconnu');
});
