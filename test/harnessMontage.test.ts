import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCut, exportCuts, montageBlank, montageTool, move, parseMontage, parseTime, serializeMontage, setTimes, timecode, validate } from '../app/src/montage';

test('Montage : temps en secondes ou hh:mm:ss, refus des valeurs absurdes', () => {
  assert.equal(parseTime('1:02.5'), 62.5); assert.equal(parseTime('01:00:00'), 3600); assert.equal(parseTime('12,5'), 12.5);
  assert.equal(parseTime('abc'), null); assert.equal(parseTime(-1), null); assert.equal(parseTime('1:2:3:4'), null);
  assert.equal(timecode(3725.5), '01:02:05.50');
});
test('Montage : l\'humain valide d\'office, l\'agent propose, retouches et export', () => {
  const m = montageBlank();
  const h = addCut(m, { src: 'a.mp4', start: 0, end: 10, by: 'Vous' }, 1); assert.equal(typeof h, 'object');
  assert.equal(typeof addCut(m, { src: 'a.mp4', start: 5, end: 5, by: 'Vous' }, 2), 'string', 'fin après début');
  const r = montageTool(m, 'montage_propose', { cuts: [{ src: 'b.mp4', start: '0:10', end: '0:20', label: 'Intro' }, { src: '', start: 0, end: 1 }, { src: 'c.mp4', start: 3, end: 2 }] }, 'claude-code 2', 3);
  assert.equal(r.dirty, true); assert.match(r.text, /1 cut\(s\) proposed.*Rejected/);
  assert.equal(m.cuts.length, 2); assert.equal(m.cuts[1].status, 'proposé'); assert.equal(m.cuts[1].by, 'claude-code');
  assert.ok(!exportCuts(m.cuts).includes('b.mp4'), 'une coupe non validée n\'est pas exportée');
  move(m, m.cuts[1].id, -1); assert.equal(m.cuts[0].src, 'b.mp4');
  assert.equal(setTimes(m, m.cuts[0].id, '0:12', '0:30'), null); assert.equal(setTimes(m, m.cuts[0].id, '0:30', '0:12') !== null, true);
  validate(m, 'all'); const out = exportCuts(m.cuts); assert.match(out, /b\.mp4\s+Intro/); assert.match(out, /Durée totale : 00:00:28\.00/);
  assert.equal(parseMontage(serializeMontage(m.cuts)).length, 2);
  assert.deepEqual(parseMontage('[{"id":"x","src":"a","start":5,"end":1}]'), []);
  assert.equal(montageTool(m, 'montage_propose', { cuts: [] }, 'a', 4).isError, true);
});
