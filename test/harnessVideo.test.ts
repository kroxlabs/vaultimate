import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, addMark, cutRange, fromModel, fromScript, keepRange, ofTrack, parseVideos, pasteBlock, removeBlock, renderSpec, reorder, splitBlock, total, videoTool, type Video } from '../app/src/video';

const clips = (v: Video): [string, number, number][] => ofTrack(v, 'video').map((b) => [b.tag, b.start, b.dur]);

test('Vidéo : couper, coller, supprimer, déplacer gardent la piste bout à bout', () => {
  const v = fromModel('vide', 'V');
  const a = addBlock(v, { track: 'video', tag: 'a', dur: 4, src: 'a.mp4' });
  addBlock(v, { track: 'video', tag: 'b', dur: 2 });
  const right = splitBlock(v, a.id, 1)!;
  assert.deepEqual(clips(v), [['a', 0, 1], ['a-2', 1, 3], ['b', 4, 2]]);
  assert.equal(right.from, 1);
  assert.equal(splitBlock(v, a.id, 9), null);
  pasteBlock(v, a, 0, right.id);
  assert.deepEqual(clips(v).map((c) => c[0]), ['a', 'a-2', 'a-3', 'b']);
  removeBlock(v, right.id);
  reorder(v, ofTrack(v, 'video')[2].id, 0);
  assert.deepEqual(clips(v), [['b', 0, 2], ['a', 2, 1], ['a-3', 3, 1]]);
});

test('Vidéo : l’IA modifie tout ou rien, et reste dans le dossier', () => {
  const list: Video[] = [];
  const made = videoTool(list, 'video_edit', { name: 'Reel', model: 'reel' }, []);
  assert.equal(made.isError, false);
  const id = list[0].id, before = JSON.stringify(list);
  const bad = videoTool(list, 'video_edit', { id, operations: [{ op: 'delete', tag: 'action' }, { op: 'delete', tag: 'rien' }] }, []);
  assert.equal(bad.isError, true);
  assert.equal(JSON.stringify(list), before);
  assert.equal(videoTool(list, 'video_edit', { id, operations: [{ op: 'add', src: '../secret.mp4' }] }, []).isError, true);
  assert.equal(videoTool(list, 'video_edit', { id, operations: [{ op: 'add', src: 'rush/photo.heic' }] }, []).isError, true, 'un format refusé au rendu est refusé à l’ajout');
  assert.equal(JSON.stringify(list), before);
  for (const src of ['sons/memo.m4a', 'sons/a.aac', 'sons/a.ogg']) assert.equal(videoTool([fromModel('vide', 'S')], 'video_edit', { name: 'S', operations: [{ op: 'add', src }] }, []).isError, false, src);
  const ok = videoTool(list, 'video_edit', { id, operations: [{ op: 'update', tag: '#accroche', set: { text: 'Salut' } }, { op: 'move', tag: 'fin', before: 'accroche-fond' }, { op: 'add', src: 'Studio/sons/m.mp3' }] }, []);
  assert.equal(ok.isError, false);
  assert.equal(list[0].blocks.find((b) => b.tag === 'accroche')!.text, 'Salut');
  assert.equal(clips(list[0])[0][0], 'fin');
  assert.equal(ofTrack(list[0], 'son').length, 1);
  assert.equal(parseVideos(JSON.stringify(list))[0].blocks.length, list[0].blocks.length);
});

test('Vidéo : le plan de rendu comble le vide et place la musique', () => {
  const v = fromModel('vide', 'V');
  addBlock(v, { track: 'video', dur: 2 });
  addBlock(v, { track: 'texte', start: 1, dur: 3, text: 'x' });
  addBlock(v, { track: 'son', src: 'm.mp3', start: 1, dur: 60 });
  assert.equal(total(v), 4);
  const s = renderSpec(v, () => true, () => ({ png: 'p', x: 0, y: 0 }), 'n', 'n') as { clips: { color: string | null; end: number }[]; audio: { at: number; dur: number }[] };
  assert.deepEqual(s.clips.map((c) => [c.color, c.end]), [['#0a0a0a', 2], ['#000000', 2]]);
  assert.deepEqual(s.audio.map((a) => [a.at, a.dur]), [[1, 3]]);
  assert.equal(typeof renderSpec(fromModel('vide', 'V'), () => false, () => ({ png: '', x: 0, y: 0 }), 'n', 'n'), 'string');
});

test('Vidéo : couper un passage raccourcit tout, garder ne laisse que lui', () => {
  const v = fromModel('vide', 'V');
  addBlock(v, { track: 'video', tag: 'a', dur: 4, src: 'a.mp4' });
  addBlock(v, { track: 'video', tag: 'b', dur: 4, src: 'b.mp4' });
  addBlock(v, { track: 'texte', tag: 't', start: 5, dur: 2, text: 'x' });
  assert.equal(cutRange(v, 1, 3), true);
  assert.equal(total(v), 6);
  assert.deepEqual(clips(v).map((c) => [c[1], c[2]]), [[0, 1], [1, 1], [2, 4]]);
  assert.equal(ofTrack(v, 'video')[1].from, 3);
  assert.equal(ofTrack(v, 'texte')[0].start, 3);
  assert.equal(keepRange(v, 2, 4), true);
  assert.equal(total(v), 2);
  assert.equal(cutRange(v, 1, 1.02), false);
});

test('Vidéo : l’IA voit les passages marqués, anime à sa façon, et un nom inconnu est refusé', () => {
  const list: Video[] = [];
  assert.equal(videoTool(list, 'video_edit', { name: 'P', images: ['Studio/medias/1.png', 'Studio/medias/2.jpg', 'Studio/medias/3.png'] }, []).isError, false);
  const v = list[0], shots = ofTrack(v, 'video');
  assert.equal(shots.length, 3);
  assert.ok(shots.every((s) => s.motion.length && s.fit === 'cover'));
  assert.equal(shots[0].transition, '');
  assert.ok(shots[1].transition);
  addMark(v, 1, 3, 'plus rythmé');
  assert.match(videoTool(list, 'video_read', { id: v.id }, []).text, /passage-1 1s → 3s note="plus rythmé"/);
  const own = [{ t: 0, zoom: 1 }, { t: 1, zoom: 9, x: -3 }];
  assert.equal(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'update', tag: 'image-1', set: { motion: own, transition: { name: 'radial', dur: 0.8 } } }, { op: 'resolve', tag: 'passage-1' }] }, []).isError, false);
  const first = ofTrack(list[0], 'video')[0];
  assert.deepEqual([first.motion[1].zoom, first.motion[1].x, first.transition], [5, -1, 'radial']);
  assert.equal(list[0].marks!.length, 0);
  assert.equal(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'update', tag: 'image-2', set: { motion: 'tourbillon' } }] }, []).isError, true);
  assert.equal(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'update', tag: 'image-2', set: { transition: 'explosion' } }] }, []).isError, true);
  const spec = renderSpec(list[0], () => false, () => '', 'n', 'f');
  assert.equal(spec.clips[0].transition, '', 'rien avant le premier plan');
  assert.ok(spec.clips[1].transition_dur > 0);
  const back = parseVideos(JSON.stringify(list))[0];
  assert.deepEqual(ofTrack(back, 'video')[0].motion, ofTrack(list[0], 'video')[0].motion);
  assert.equal(ofTrack(back, 'video')[1].transition, ofTrack(list[0], 'video')[1].transition);
});

test('Vidéo : un contenu devient un montage, un plan et un texte par ligne', () => {
  const v = fromScript('Annonce', 'La bêta ouvre lundi', ['Plan 1 : écran noir', '', '- les trois agents travaillent ensemble sur le même projet sans se gêner']);
  assert.deepEqual(ofTrack(v, 'texte').map((b) => b.text), ['La bêta ouvre lundi', 'écran noir', 'les trois agents travaillent ensemble sur le même projet sans se gêner']);
  assert.deepEqual(ofTrack(v, 'video').map((b) => b.start), ofTrack(v, 'texte').map((b) => b.start));
  assert.equal(fromScript('Vide', '', []).blocks.length, 0);
});
