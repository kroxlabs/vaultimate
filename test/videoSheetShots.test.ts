import test from 'node:test';
import assert from 'node:assert/strict';
import { videoTool, type Video } from '../app/src/video';
import { planSheet, shotTimes, sheetCaption } from '../app/src/videoSheet';

const film = (n: number, dur = 3): Video[] => { const l: Video[] = []; videoTool(l, 'video_edit', { name: 'F', model: 'vide', operations: Array.from({ length: n }, (_, i) => ({ op: 'add', track: 'video', fill: '#222222', dur, tag: `p${i + 1}` })) }, []); return l; };

test('planche par plans : un instant par plan, 12 au plus', () => {
  const l = film(4);
  const first = l[0].blocks.filter((b) => b.track === 'video')[0];
  const t = shotTimes(l[0]); assert.equal(t.length, l[0].blocks.filter((b) => b.track === 'video').length);
  assert.ok(t.every((x, i) => i === 0 || x > t[i - 1])); assert.equal(t[0], Math.round((first.start + 0.5) * 100) / 100);
  const many = film(30); const m = shotTimes(many[0]); assert.equal(m.length, 12);
  const vids = many[0].blocks.filter((b) => b.track === 'video'); assert.ok(m[0] < vids[1].start && m[11] >= vids[vids.length - 1].start);
});
test('planSheet : frames shots ignore n, valeurs refusées', () => {
  const l = film(5); const id = l[0].id;
  const p = planSheet(l, { id, frames: 'shots', n: 7 }); assert.ok(typeof p !== 'string'); if (typeof p !== 'string') { assert.equal(p.shots, true); assert.equal(p.times.length, p.n); assert.match(sheetCaption(p), /one per shot/); }
  assert.match(String(planSheet(l, { id, frames: 'x' })), /frames must be/);
  assert.match(String(planSheet(l, { id, n: 7 })), /n must be one of/);
  const e = planSheet(l, { id }); assert.ok(typeof e !== 'string' && !e.shots && e.n === 6);
});
