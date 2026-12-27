import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftsFor, filmNameOf, fitFor, formatFor, type DroppedMedia } from '../app/src/depot';
import { cutLines, cutsHtml, cutsOf, restoreCut } from '../app/src/cuts';
import { derushOps, planDerush } from '../app/src/derush';
import { filmWords, sentences } from '../app/src/transcript';
import { addBlock, fromModel, ofTrack, parseVideos, total, videoTool, type Video } from '../app/src/video';

const m = (rel: string, kind: string, width = 1080, height = 1920): DroppedMedia => ({ rel, name: rel, kind, duration: 5, width, height });

test('dépôt : un brouillon par vidéo ; des photos seules en font un ensemble ; un modèle 3D reste un média', () => {
  assert.deepEqual(draftsFor([m('a', 'video'), m('b', 'video'), m('c', 'image')]).map((g) => g.map((x) => x.rel)), [['a'], ['b']]);
  assert.deepEqual(draftsFor([m('c', 'image'), m('s', 'audio')]).length, 1); assert.deepEqual(draftsFor([m('o', 'modele')]), []);
});
test('dépôt : le format suit l’image, les bords ne sont jamais coupés en douce', () => {
  assert.deepEqual([[1080, 1920], [3840, 2160], [1000, 1000], [1200, 1500], [0, 0]].map(([w, h]) => formatFor(w!, h!)), ['vertical', 'paysage', 'carre', 'portrait', 'vertical']);
  assert.equal(fitFor({ width: 2160, height: 3840 }, { w: 1080, h: 1920 }), 'cover'); assert.equal(fitFor({ width: 1440, height: 1080 }, { w: 1080, h: 1080 }), 'contain'); assert.equal(fitFor({ width: 0, height: 0 }, { w: 1, h: 1 }), 'cover');
  assert.equal(filmNameOf('IMG_0012.MOV'), 'IMG 0012'); assert.equal(filmNameOf('.mp4'), 'Vidéo');
});

const facecam = (): Video => { const v = fromModel('vide', 'Facecam'); addBlock(v, { track: 'video', tag: 'plan', src: 'rush/f.mp4', dur: 20 }); return v; };
const derush = (v: Video): void => {
  const plan = planDerush(20, [{ from: 3, to: 5 }, { from: 10, to: 12 }], [], [], []), blocks = ofTrack(v, 'video'), cuts = cutsOf(blocks, 'rush/f.mp4', plan);
  const r = videoTool([v], 'video_edit', { id: v.id, operations: blocks.flatMap((b) => derushOps(b, plan)) }, []); assert.equal(r.isError, false, r.text); v.cuts = cuts;
};
test('chaque coupe garde sa raison, se relit, et se remet seule à sa place', () => {
  const v = facecam(); derush(v); const cutTotal = total(v);
  assert.equal(v.cuts!.length, 2); assert.match(cutLines(v), /1\. .*silence de 2 s/); assert.ok(cutTotal < 17);
  addBlock(v, { track: 'texte', text: 'fin', start: 14, dur: 1 });
  const again = parseVideos(JSON.stringify([v]))[0]!; assert.deepEqual(again.cuts, v.cuts);
  assert.equal(restoreCut(v, v.cuts![0]!.id), true); assert.equal(v.cuts!.length, 1);
  const clips = ofTrack(v, 'video'); assert.equal(clips.length, 4);
  for (let i = 1; i < 3; i++) assert.ok(Math.abs(clips[i - 1]!.from + clips[i - 1]!.dur - clips[i]!.from) < 0.02, 'ni trou ni répétition');
  assert.ok(v.blocks.find((b) => b.text === 'fin')!.start > 15.5, 'le texte qui suit s’est décalé');
  restoreCut(v, v.cuts![0]!.id); assert.equal(v.cuts, undefined); assert.ok(Math.abs(total(v) - 20) < 0.1);
});
test('une coupe dont les voisins ont disparu ne se remet pas au hasard', () => {
  const v = facecam(); derush(v); v.blocks = v.blocks.filter((b) => b.from > 11); const n = v.blocks.length;
  assert.equal(restoreCut(v, v.cuts![0]!.id), false); assert.equal(v.blocks.length, n); assert.equal(restoreCut(v, 'zz'), false);
});
test('la liste des coupes à l’écran échappe le texte entendu', () => {
  const v = facecam(); assert.equal(cutsHtml(v), ''); v.cuts = [{ id: 'c1', src: 'rush/f.mp4', from: 1, to: 2, why: 'reprise', note: '« <img onerror=1> »' }];
  assert.doesNotMatch(cutsHtml(v), /<img/); assert.match(cutsHtml(v), /Remettre/);
});
test('un film très découpé et très sous-titré se relit sans perdre un bloc', () => {
  const v = facecam(); for (let i = 0; i < 900; i++) v.blocks.push({ ...v.blocks[0]!, id: `s${i}`, track: 'texte', src: '', text: 'x', tag: `sub-${i}`, start: i, dur: 1 });
  assert.equal(parseVideos(JSON.stringify([v]))[0]!.blocks.length, 901);
});

const w = (t: number, text: string) => ({ w: text, t, end: t + 0.4 });
test('dérush : seulement ce qui est demandé', () => {
  const sil = [{ from: 3, to: 5 }], words = [{ start: 1, end: 1.4, text: 'euh' }];
  assert.deepEqual(planDerush(10, sil, [], [], words, { silences: false, retakes: false }).removed.map((r) => r.why), ['hésitation']);
  assert.deepEqual(planDerush(10, sil, [], [], words, { fillers: false }).removed.map((r) => r.why), ['silence']);
});
test('la transcription se coupe en phrases, et suit le montage', () => {
  assert.deepEqual(sentences([w(0, 'Bonjour.'), w(0.5, 'Je'), w(1, 'suis'), w(3, 'là')]).map((x) => x.text), ['Bonjour.', 'Je suis', 'là']);
  const heard = new Map([['f', [w(1, 'un'), w(6, 'coupé'), w(9, 'deux')]]]);
  const clips = [{ src: 'f', start: 0, from: 0, dur: 4, speed: 1 }, { src: 'f', start: 4, from: 8, dur: 1, speed: 2 }];
  assert.deepEqual(filmWords(clips, heard), [{ w: 'un', t: 1, end: 1.4 }, { w: 'deux', t: 4.5, end: 4.7 }]);
});
test('sous-titres : la transcription faite ici peut dépasser la limite d’un appel', () => {
  const v = facecam(), words = Array.from({ length: 900 }, (_, i) => ({ w: 'mot', t: i * 0.02 }));
  assert.equal(videoTool([v], 'video_captions', { id: v.id, words }, []).isError, true); assert.equal(videoTool([v], 'video_captions', { id: v.id, words, auto: true }, []).isError, false);
});
