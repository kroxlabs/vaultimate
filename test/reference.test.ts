import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, type Video } from '../app/src/video';
import { measureVideo } from '../app/src/videoMeasure';
import { analyseRef, compareRef, parseRefs, putRef, refText, serializeRefs } from '../app/src/reference';

const LOG = `[silencedetect @ 0x1] silence_start: 1
[Parsed_showinfo_1 @ 0x2] n:   0 pts:  20480 pts_time:2       duration:   1024 duration_time:0.1     fmt:yuv420p
[Parsed_showinfo_1 @ 0x2] n:   1 pts:  40000 pts_time:3.5     duration:   1024
[silencedetect @ 0x1] silence_end: 5 | silence_duration: 4
    I:         -22.5 LUFS
    LRA:        10.0 LU
    Peak:      -17.7 dBFS`;
const probe = { duration: 5, width: 1080, height: 1920, fps: 30, audio: true };

test('fiche de référence : plans, rythme, accroche, son', () => {
  const s = analyseRef('ref.mp4', probe, LOG, 1);
  assert.deepEqual(s.cuts, [2, 3.5]); assert.equal(s.shots, 3);
  assert.equal(s.minS, 1.5); assert.equal(s.maxS, 2); assert.equal(s.avgS, 1.67); assert.equal(s.cutsPer10s, 4);
  assert.equal(s.firstCutS, 2); assert.equal(s.lufs, -22.5); assert.equal(s.firstSoundS, 0, 'le silence ne commence pas à 0');
  assert.match(refText(s), /First cut at 2s/);
});
test('silence initial : le premier son vient après', () => {
  const s = analyseRef('r.mp4', probe, '[silencedetect @ 1] silence_start: 0\n[silencedetect @ 1] silence_end: 1.2 | silence_duration: 1.2', 1);
  assert.equal(s.firstSoundS, 1.2);
});
test('sans son, sans coupe : inconnu, pas inventé', () => {
  const s = analyseRef('m.mp4', { ...probe, audio: false }, '', 1);
  assert.equal(s.shots, 1); assert.equal(s.firstCutS, null); assert.equal(s.lufs, null); assert.equal(s.firstSoundS, null);
  assert.match(refText(s), /Sound: none/); assert.match(refText(s), /First cut at unknown/);
});
test('coupes parasites (début, fin, doublons) écartées', () => {
  const s = analyseRef('r.mp4', probe, 'pts_time:0\npts_time:2\npts_time:2.001\npts_time:5', 1);
  assert.deepEqual(s.cuts, [2]);
});
test('comparaison : les deux valeurs et l\'écart, sans verdict', () => {
  const v: Video = { id: 'v', name: 'Reel', w: 1080, h: 1920, blocks: [] };
  addBlock(v, { track: 'video', tag: 'a', fill: '#000000', dur: 4 }); addBlock(v, { track: 'video', tag: 'b', fill: '#ffffff', dur: 2 });
  const t = compareRef('Reel', measureVideo(v), v.w, v.h, analyseRef('ref.mp4', probe, LOG, 1));
  assert.match(t, /Duration: yours 6s, reference 5s \(\+1s\)/); assert.match(t, /First cut: yours 4s, reference 2s \(\+2s\)/); assert.match(t, /Shots: yours 2, reference 3 \(-1\)/);
  assert.doesNotMatch(t, /better|worse|too /i);
});
test('fichier : aller-retour, remplacement par chemin, abîmé signalé', () => {
  const l = [analyseRef('a.mp4', probe, LOG, 1)]; putRef(l, analyseRef('a.mp4', probe, '', 2)); putRef(l, analyseRef('b.mp4', probe, '', 2));
  assert.equal(l.length, 2); assert.equal(l[0].t, 2);
  assert.deepEqual(parseRefs(serializeRefs(l)), l); assert.deepEqual(parseRefs(null), []); assert.throws(() => parseRefs('{x'));
});

test('fiche enrichie : look, mouvement, tempo, seuil ; ancienne fiche sans ces champs', async () => {
  const { suggestGrade } = await import('../app/src/reference');
  const look = { brightness: 0.4, contrast: 0.3, saturation: 0.6, warmth: 0.15, palette: [{ hex: '#f80808', share: 0.6 }, { hex: '#080808', share: 0.3 }], motion: 0.05, motion_high_share: 0.4, motion_peaks: [2.5, 9], jumps: 3 };
  const s = analyseRef('ref.mp4', probe, LOG, 1, { look, tempo: { bpm: 128, confidence: 0.7, first_beat: 0.4 }, threshold: 0.2 });
  const t = refText(s);
  assert.match(t, /Look: brightness 0\.4/); assert.match(t, /warm/); assert.match(t, /#f80808 60%/); assert.match(t, /lively/); assert.match(t, /strongest at 2\.5, 9 s/);
  assert.match(t, /128 BPM \(pulse clear/); assert.match(t, /threshold 0\.2/); assert.match(t, /Suggested starting grade/);
  const g = suggestGrade(s); assert.ok(g.saturation > 1.5 && g.warmth > 0.4 && g.contrast > 1.1, JSON.stringify(g));
  const old = analyseRef('o.mp4', probe, LOG, 1); assert.match(refText(old), /Look: not measured/); assert.equal(old.look, undefined);
  const back = parseRefs(serializeRefs([s]))[0]; assert.equal(back.tempo?.bpm, 128); assert.equal(back.look?.palette.length, 2);
});
test('comparaison : tempo contre le beat du film, étalonnages, look de la référence', () => {
  const v: Video = { id: 'v', name: 'Reel', w: 1080, h: 1920, blocks: [] };
  addBlock(v, { track: 'video', tag: 'a', fill: '#000000', dur: 4 });
  const m = measureVideo(v);
  const s = analyseRef('ref.mp4', probe, LOG, 1, { look: { brightness: 0.5, contrast: 0.2, saturation: 0.3, warmth: 0, palette: [], motion: 0.01, motion_high_share: 0, motion_peaks: [], jumps: 0 }, tempo: { bpm: 120, confidence: 0.8, first_beat: 0 } });
  assert.match(compareRef('Reel', m, v.w, v.h, s, { ...v, beat: { bpm: 126, first: 0, every: 1 } }), /Tempo: yours 126 BPM, reference 120 BPM \(\+6 BPM\)/);
  const none = compareRef('Reel', m, v.w, v.h, s, v); assert.match(none, /no beat set/); assert.match(none, /Grades on your shots: none/); assert.match(none, /Reference look/);
  assert.doesNotMatch(compareRef('Reel', m, v.w, v.h, analyseRef('ref.mp4', probe, LOG, 1)), /Reference look|Tempo/);
});
