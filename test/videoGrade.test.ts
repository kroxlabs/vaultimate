import test from 'node:test';
import assert from 'node:assert/strict';
import { videoTool, renderSpec, type Video } from '../app/src/video';
import { gradeOf, isNeutral, badGrade } from '../app/src/videoGrade';

const film = (): Video[] => { const l: Video[] = []; videoTool(l, 'video_edit', { name: 'F', model: 'vide', operations: [{ op: 'add', track: 'video', fill: '#222222', dur: 3, tag: 'a' }, { op: 'add', track: 'video', fill: '#333333', dur: 3, tag: 'b' }] }, []); return l; };
const spec = (v: Video): { clips: { grade?: { warmth: number } }[] } => renderSpec(v, () => true, () => ({ png: '', x: 0, y: 0 }), 'x', '') as never;

test('looks de la bibliothèque et réglages bornés', () => {
  assert.equal(gradeOf('cinema').vignette, 0.35); assert.ok(isNeutral(gradeOf('neutre'))); assert.ok(isNeutral(gradeOf(undefined)));
  const g = gradeOf({ preset: 'chaud', warmth: 9, contrast: 0 }); assert.equal(g.warmth, 1); assert.equal(g.contrast, 0.5); assert.equal(g.name, 'perso'); assert.equal(gradeOf({ preset: 'chaud' }).name, 'chaud');
  assert.equal(gradeOf({ saturation: 0.5 }).name, 'perso');
  assert.match(String(badGrade('inconnu')), /unknown grade/); assert.equal(badGrade('froid'), null);
});
test('video_edit : étalonnage par plan, refus d’un look inconnu, transmis au moteur', () => {
  const l = film(); const id = l[0].id;
  assert.equal(videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { grade: 'secret' } }] }, []).isError, true);
  const r = videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { grade: 'chaud' } }, { op: 'update', tag: 'b', set: { grade: { warmth: -0.5 } } }], touches: ['a', 'b'] }, []);
  assert.equal(r.isError, false, r.text); assert.match(r.text, /grade=chaud/);
  const s = spec(l[0]); assert.equal(s.clips[0].grade?.warmth, 0.35); assert.equal(s.clips[1].grade?.warmth, -0.5);
  // un autre réglage du plan garde son look
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { dur: 2 } }] }, []);
  assert.equal(l[0].blocks.find((b) => b.tag === 'a')!.grade.name, 'chaud');
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { grade: 'neutre' } }] }, []);
  assert.equal(spec(l[0]).clips[0].grade, undefined);
});
test('la garantie de localité voit un changement d’étalonnage', () => {
  const l = film(); const id = l[0].id;
  const r = videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { grade: 'vif' } }], touches: ['b'] }, []);
  assert.equal(r.isError, true); assert.match(r.text, /grade/);
});

test('stabilisation, flou de mouvement et ralenti lissé : bornés, comptés comme un réglage, transmis au rendu', () => {
  const g = gradeOf({ stabilize: 5, mblur: -2, smooth: 0.5 });
  assert.equal(g.stabilize, 1); assert.equal(g.mblur, 0); assert.equal(g.smooth, 0.5);
  assert.equal(isNeutral(g), false);
  assert.equal(isNeutral(gradeOf({})), true);
  assert.equal(badGrade({ stabilize: 0.5 }), null);
});

test('courbe de tons : points rangés et bornés, une courbe droite ou invalide est ignorée', () => {
  assert.deepEqual(gradeOf({ curve: [[1, 1], [0, 0.1], [0.5, 0.4]] }).curve, [[0, 0.1], [0.5, 0.4], [1, 1]]);
  assert.equal(gradeOf({ curve: [[0, 0], [1, 1]] }).curve, undefined);
  assert.equal(gradeOf({ curve: [[0, 0], [0, 0.5], [1, 1]] }).curve, undefined);
  assert.equal(gradeOf({ curve: 'abc' }).curve, undefined);
  assert.equal(gradeOf({ curve: [[0, 0], [0.5, 0.7], [1, 1]] }).name, 'perso');
  assert.ok(!isNeutral(gradeOf({ curve: [[0, 0], [0.5, 0.7], [1, 1]] })));
});
