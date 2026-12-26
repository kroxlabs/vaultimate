import test from 'node:test';
import assert from 'node:assert/strict';
import { declutter, governor, perfNow } from '../app/src/perf3d';

const box = (x: number, y: number, prio: number) => ({ el: { style: {} as Record<string, string> } as unknown as HTMLElement, x, y, w: 60, h: 14, prio });

test('declutter garde la plus prioritaire des étiquettes qui se recouvrent', () => {
  const a = box(100, 100, 1), b = box(120, 104, 3), c = box(400, 100, 0);
  const hidden = declutter([a, b, c]);
  assert.equal(hidden, 1);
  assert.equal(b.el.style.visibility, 'visible');
  assert.equal(a.el.style.visibility, 'hidden');
  assert.equal(c.el.style.visibility, 'visible');
});

test('governor baisse la résolution quand ça rame, puis la remonte', () => {
  const seen: number[] = []; const tick = governor((r) => seen.push(r), 2);
  let t = 1000; for (let i = 0; i < 60; i++) { t += 50; tick(t); }
  assert.ok(seen.length > 0 && seen[0] < 2 && Math.min(...seen) >= 0.6);
  for (let i = 0; i < 400; i++) { t += 10; tick(t); }
  assert.equal(seen[seen.length - 1], 2);
  assert.ok(perfNow().fps > 0);
});
