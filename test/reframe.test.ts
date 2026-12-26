import test from 'node:test';
import assert from 'node:assert/strict';
import { planReframe, reframeOps, window } from '../app/src/reframe';

const src = { w: 1920, h: 1080 }, film = { w: 1080, h: 1920 };

test('un plan large dans un cadre vertical garde 32 % de la largeur, et un plan déjà à la bonne forme n\'est pas touché', () => {
  const w = window(src, film);
  assert.equal(w.axis, 'x'); assert.ok(Math.abs(w.w - 0.3164) < 0.001); assert.equal(w.h, 1);
  assert.equal(window({ w: 1080, h: 1920 }, film).axis, null);
  assert.equal(window({ w: 1080, h: 1920 }, { w: 1920, h: 1080 }).axis, 'y');
});

test('la caméra reste en place quand le sujet bouge peu, et change de morceau quand il traverse le cadre', () => {
  const still: [number, number, number][] = Array.from({ length: 24 }, (_, i) => [i * 0.5, 0.5 + (i % 2) * 0.01, 0.5]);
  const p1 = planReframe(still, 0, 12, src, film);
  assert.equal(p1.length, 1); assert.ok(Math.abs(p1[0]!.crop.x - (0.5 - p1[0]!.crop.w / 2)) < 0.02);
  const walk: [number, number, number][] = Array.from({ length: 24 }, (_, i) => [i * 0.5, 0.2 + (i / 23) * 0.6, 0.5]);
  const p2 = planReframe(walk, 0, 12, src, film);
  assert.ok(p2.length >= 3, `${p2.length} morceaux`);
  for (let i = 1; i < p2.length; i++) { assert.ok(p2[i]!.crop.x > p2[i - 1]!.crop.x, 'va vers la droite'); assert.equal(p2[i]!.from, p2[i - 1]!.to, 'sans trou ni recouvrement'); assert.ok(p2[i]!.to - p2[i]!.from >= 1.9 || i === p2.length - 1); }
  assert.equal(p2[0]!.from, 0); assert.equal(p2[p2.length - 1]!.to, 12);
  for (const p of p2) { assert.ok(p.crop.x >= 0 && p.crop.x + p.crop.w <= 1.0001); }
});

test('les opérations remplacent le plan par ses morceaux, à la suite, avec le même son et la durée du film', () => {
  const b = { tag: 'plan', src: 'a.mp4', from: 10, dur: 8, speed: 2, volume: 0.8, transition: 'fade', tdur: 0.5, motion: [], grade: { warmth: 0.2 } };
  const pieces = [{ from: 10, to: 14, at: 0.3, crop: { x: 0.1, y: 0, w: 0.3164, h: 1 } }, { from: 14, to: 26, at: 0.7, crop: { x: 0.5, y: 0, w: 0.3164, h: 1 } }];
  const ops = reframeOps(b, pieces);
  assert.equal(ops.length, 3);
  assert.deepEqual([ops[0]!.tag, ops[0]!.after, ops[1]!.tag, ops[1]!.after], ['plan-r1', 'plan', 'plan-r2', 'plan-r1']);
  assert.equal(ops[0]!.dur, 2); assert.equal(ops[1]!.dur, 6); // 4 s et 12 s de source à la vitesse 2
  assert.deepEqual(ops[0]!.transition, { name: 'fade', dur: 0.5 }); assert.equal(ops[1]!.transition, undefined);
  assert.equal(ops[0]!.fit, 'cover'); assert.equal(ops[1]!.speed, 2); assert.equal(ops[1]!.volume, 0.8);
  assert.deepEqual(ops[2], { op: 'delete', tag: 'plan' });
});
