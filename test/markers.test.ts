import test from 'node:test';
import assert from 'node:assert/strict';
import { addMarker, parseMarkers, serializeMarkers, titlesAt, openCount, markerTool, toggleDone, sorted } from '../app/src/markers';

test('ajouter, trier, sérialiser, relire', () => {
  const ms: ReturnType<typeof parseMarkers> = [];
  addMarker(ms, { src: 'a.mp4', t0: 12, kind: 'retravailler', text: 'son trop bas' }, 1);
  addMarker(ms, { src: 'a.mp4', t0: 3, t1: 6, kind: 'titre', text: 'Intro', pos: 'haut' }, 2);
  assert.deepEqual(sorted(ms, 'a.mp4').map((m) => m.t0), [3, 12]);
  assert.equal(parseMarkers(serializeMarkers(ms)).length, 2);
  assert.equal(addMarker(ms, { src: '', t0: 1, kind: 'note' }, 3), 'Ouvre d\'abord une vidéo.');
});
test('titres visibles à l\'instant t', () => {
  const ms: ReturnType<typeof parseMarkers> = [];
  addMarker(ms, { src: 'a.mp4', t0: 3, t1: 6, kind: 'titre', text: 'Intro' }, 1);
  assert.equal(titlesAt(ms, 'a.mp4', 4).length, 1);
  assert.equal(titlesAt(ms, 'a.mp4', 9).length, 0);
  assert.equal(titlesAt(ms, 'b.mp4', 4).length, 0);
});
test('l\'IA lit les repères et répond ; rien d\'autre ne change', () => {
  const ms: ReturnType<typeof parseMarkers> = [];
  const m = addMarker(ms, { src: 'a.mp4', t0: 12, kind: 'retravailler', text: 'son trop bas' }, 1) as { id: string };
  assert.match(markerTool(ms, 'marker_list', {}, 'claude').text, /son trop bas/);
  const r = markerTool(ms, 'marker_reply', { id: m.id, text: 'Normaliser à -14 LUFS' }, 'claude code 2');
  assert.equal(r.dirty, true); assert.equal(ms[0].replyBy, 'claude'); assert.equal(ms[0].done, false);
  assert.equal(markerTool(ms, 'marker_reply', { id: 'zz', text: 'x' }, 'claude').isError, true);
  assert.equal(openCount(ms, 'a.mp4'), 1); toggleDone(ms, m.id); assert.equal(openCount(ms, 'a.mp4'), 0);
  assert.match(markerTool(ms, 'marker_list', {}, 'claude').text, /Aucun repère ouvert/);
});
