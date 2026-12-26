import test from 'node:test';
import assert from 'node:assert/strict';
import { ocrText, ocrTimes, type RefSheet } from '../app/src/reference';
import { kindOf } from '../app/src/rights';
import { SLOW_TOOLS } from '../app/src/tasks';

const ref = (cuts: number[]): RefSheet => ({ path: 'r.mp4', duration: 20, cuts } as RefSheet);
test('instants : accroche puis milieu de chaque plan, 12 au plus', () => {
  assert.deepEqual(ocrTimes(undefined, 10), []);
  assert.deepEqual(ocrTimes(ref([4, 8]), 10), [0.3, 2, 6, 9]);
  const many = ocrTimes(ref(Array.from({ length: 40 }, (_, i) => 0.5 + i * 0.49)), 20);
  assert.equal(many.length, 12); assert.equal(many[0], 0.3); assert.ok(many.every((t, i) => i === 0 || t > many[i - 1]));
});
test('texte lu : sans Tesseract on explique, sinon liste datée', () => {
  assert.match(ocrText('r.mp4', { available: false, items: [] }), /Tesseract[\s\S]*brew install/);
  assert.match(ocrText('r.mp4', { available: true, items: [] }), /no readable text/);
  const t = ocrText('r.mp4', { available: true, items: [{ t: 0.3, text: 'STOP\nSCROLLING' }] });
  assert.match(t, /- 0.3s: STOP \/ SCROLLING/); assert.match(t, /never copy/);
});
test('droits : lecture, tâche longue', () => { assert.equal(kindOf('reference_text'), 'read'); assert.ok(SLOW_TOOLS.includes('reference_text')); });
