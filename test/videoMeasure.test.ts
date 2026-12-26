import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, type Video } from '../app/src/video';
import { measureVideo, videoMeasuresText } from '../app/src/videoMeasure';
import { checkVideo, videoCheckText, videoRules } from '../app/src/videoCheck';

const film = (): Video => {
  const v: Video = { id: 'v1', name: 'Reel', w: 1080, h: 1920, blocks: [] };
  addBlock(v, { track: 'video', tag: 'a', fill: '#000000', dur: 2 });
  addBlock(v, { track: 'video', tag: 'b', fill: '#ffffff', dur: 4 });
  addBlock(v, { track: 'texte', tag: 'titre', text: 'Bonjour le monde', start: 0, dur: 2, color: '#ffffff', bg: '', size: 0.1, y: 0.4 });
  return v;
};

test('vidéo : rythme et textes en chiffres', () => {
  const m = measureVideo(film());
  assert.equal(m.duration, 6); assert.equal(m.shots.count, 2); assert.equal(m.shots.minS, 2); assert.equal(m.shots.maxS, 4); assert.equal(m.shots.avgS, 3);
  assert.equal(m.shots.cutsPer10s, 1.67);
  const t = m.texts[0]; assert.equal(t.chars, 16); assert.equal(t.cps, 8); assert.equal(t.sizePx, 108); assert.equal(t.sizePct, 10);
  assert.equal(t.contrast, 21); // blanc sur le plan noir
  assert.match(videoMeasuresText(m, film()), /#titre "Bonjour le monde" 0s-2s: 16 chars = 8 chars\/s/);
});

test('vidéo : sur un média le contraste est inconnu, sur un texte à deux plans aussi', () => {
  const v = film(); v.blocks.find((b) => b.tag === 'a')!.src = 'clip.mp4';
  assert.equal(measureVideo(v).texts[0].contrast, null);
  const w = film(); w.blocks.find((b) => b.tag === 'titre')!.dur = 5;
  assert.equal(measureVideo(w).texts[0].contrast, null); // couvre un plan noir puis un plan blanc
  const p = film(); Object.assign(p.blocks.find((b) => b.tag === 'titre')!, { bg: '#000000' });
  assert.equal(measureVideo(p).texts[0].contrast, 21);
});

test('vidéo : textes qui se recouvrent, sons hors film', () => {
  const v = film();
  addBlock(v, { track: 'texte', tag: 'autre', text: 'Collision', start: 1, dur: 2, size: 0.1, y: 0.41 });
  addBlock(v, { track: 'texte', tag: 'bas', text: 'Plus bas', start: 1, dur: 2, size: 0.05, y: 0.9 });
  addBlock(v, { track: 'son', tag: 'tard', src: 'a.mp3', start: 6, dur: 3 });
  const m = measureVideo(v);
  assert.deepEqual(m.overlaps.map((o) => [o.a, o.b]), [['#titre', '#autre']]);
  assert.deepEqual(m.soundPastEnd, ['#tard']);
});

test('vidéo : critères du Brief lus sur les mesures', () => {
  const b = { id: 'b', title: 'Reel', status: 'valide', criteria: [{ text: 'duree_max_s <= 5' }, { text: 'plan_min_s >= 2,5' }, { text: 'lecture_max_cps <= 17' }, { text: 'Ambiance dynamique' }], constraints: ['contraste_texte >= 4.5'] };
  const { rules, manual } = videoRules(b);
  assert.equal(rules.length, 4); assert.deepEqual(manual, ['Ambiance dynamique']);
  const v = checkVideo(rules, measureVideo(film()));
  assert.deepEqual(v.map((x) => x.status), ['echoue', 'echoue', 'reussi', 'reussi']);
  assert.equal(v[0].gap, 1); assert.equal(v[1].gap, 0.5);
  assert.match(videoCheckText(b, rules, manual, v), /2 of 4 checkable[\s\S]*FAILED  ?duree_max_s <= 5s: measured 6s \(off by 1s\)/);
  assert.match(videoCheckText({ ...b, criteria: [], constraints: [] }, [], [], []), /No checkable rule/);
  assert.equal(checkVideo(videoRules({ ...b, criteria: [{ text: 'lecture_max_cps <= 17' }], constraints: [] }).rules, measureVideo({ id: 'x', name: 'x', w: 1080, h: 1920, blocks: [] }))[0].status, 'inconnu');
});

import { videoTool } from '../app/src/video';
import { diffVideos } from '../app/src/videoDiff';

test('vidéo : touches refuse tout ce qui change hors de ce qui est déclaré, et ne change rien', () => {
  const list = [film()]; const id = list[0].id; const before = JSON.stringify(list);
  const ok = videoTool(list, 'video_edit', { id, touches: ['titre'], operations: [{ op: 'update', tag: 'titre', set: { text: 'Neuf' } }] }, []);
  assert.equal(ok.isError, false); assert.equal(list[0].blocks.find((b) => b.tag === 'titre')!.text, 'Neuf');
  const mid = JSON.stringify(list);
  const bad = videoTool(list, 'video_edit', { id, touches: ['titre'], operations: [{ op: 'update', tag: 'titre', set: { text: 'X' } }, { op: 'update', tag: 'b', set: { fill: '#ff0000' } }] }, []);
  assert.equal(bad.isError, true); assert.match(bad.text, /#b \(changed: fill\)/); assert.equal(JSON.stringify(list), mid);
  // Supprimer un plan décale les suivants : seuls le plan supprimé (et l'ordre) comptent, pas les `start` dérivés.
  const del = videoTool(list, 'video_edit', { id, touches: ['a'], operations: [{ op: 'delete', tag: 'a' }] }, []);
  assert.equal(del.isError, false);
  assert.equal(videoTool(list, 'video_edit', { id, touches: 'a', operations: [{ op: 'delete', tag: 'b' }] }, []).isError, true);
  assert.notEqual(before, mid);
});

test('vidéo : sans touches rien ne change ; diff par bloc ; mesures par l’outil', () => {
  const list = [film()]; const id = list[0].id;
  assert.equal(videoTool(list, 'video_edit', { id, operations: [{ op: 'update', tag: 'b', set: { fill: '#ff0000' } }] }, []).isError, false);
  assert.match(videoTool(list, 'video_measures', { id }, []).text, /SHOTS: 2/);
  assert.equal(videoTool(list, 'video_measures', { id: 'x' }, []).isError, true);
  const a = film(), b = JSON.parse(JSON.stringify(a)) as Video;
  assert.deepEqual(diffVideos(a, b), { blocks: [], order: false, marks: [] });
  b.blocks.reverse(); b.blocks = [b.blocks.find((x) => x.tag === 'b')!, b.blocks.find((x) => x.tag === 'a')!, b.blocks.find((x) => x.tag === 'titre')!];
  assert.equal(diffVideos(a, b).order, true);
});

import { frameCaption, planFrame } from '../app/src/videoView';

test('video_view : instant, taille paire, refus, légende de ce qui est à l’écran', () => {
  const list = [film()]; const id = list[0].id;
  const p = planFrame(list, { id, t: 1, max: 480 }) as Exclude<ReturnType<typeof planFrame>, string>;
  assert.equal(p.h, 480); assert.equal(p.w, 270); assert.equal(p.w % 2, 0);
  assert.equal(planFrame(list, { id }) !== 'string' && (planFrame(list, { id }) as { t: number }).t, 0);
  assert.equal((planFrame(list, { id, t: 6 }) as { t: number }).t, 5.95); // dernière image, jamais « après la fin »
  for (const bad of [{ id: 'x' }, { id, t: -1 }, { id, t: 7 }, { id, t: 'a' }, { id, max: 100 }, { id, max: 5000 }]) assert.equal(typeof planFrame(list, bad), 'string', JSON.stringify(bad));
  assert.equal(typeof planFrame([{ id: 'e', name: 'e', w: 1080, h: 1920, blocks: [] }], { id: 'e' }), 'string');
  const c1 = frameCaption(p, 'Studio/rendus/a.png');
  assert.match(c1, /frame at 1s[\s\S]*shot #a 0s-2s \(solid #000000\)[\s\S]*#titre "Bonjour le monde"/); assert.match(c1, /Studio\/rendus\/a.png/);
  assert.match(frameCaption(planFrame(list, { id, t: 3 }) as never), /shot #b[\s\S]*Texts visible: none/);
});
