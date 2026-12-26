import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, type Video } from '../app/src/video';
import { planSheet, sheetCaption } from '../app/src/videoSheet';

const film = (): Video => {
  const v: Video = { id: 'v1', name: 'Reel', w: 1080, h: 1920, blocks: [] };
  addBlock(v, { track: 'video', tag: 'a', fill: '#ff0000', dur: 3 });
  addBlock(v, { track: 'video', tag: 'b', fill: '#0000ff', dur: 3 });
  addBlock(v, { track: 'texte', tag: 't', text: 'Salut', start: 0, dur: 2, color: '#ffffff', bg: '', size: 0.1, y: 0.4 });
  return v;
};
test('planche : validation et tailles', () => {
  const v = film();
  const p = planSheet([v], { id: 'v1' }) as Exclude<ReturnType<typeof planSheet>, string>;
  assert.equal(p.n, 6); assert.deepEqual(p.times, [0, 1, 2, 3, 4, 5]); assert.equal(p.w, 320); assert.equal(p.h, 568);
  assert.match(planSheet([v], { id: 'v1', n: 5 }) as string, /n must be one of/);
  assert.match(planSheet([v], { id: 'v1', max: 9999 }) as string, /max must be/);
  assert.match(planSheet([v], { id: 'zz' }) as string, /unknown/);
  assert.match(planSheet([{ ...v, blocks: [] }], { id: 'v1' }) as string, /empty/);
});
test('légende : instant, plan et texte de chaque vignette', () => {
  const p = planSheet([film()], { id: 'v1' }) as Exclude<ReturnType<typeof planSheet>, string>;
  const c = sheetCaption(p, 'Studio/rendus/p.png').split('\n');
  assert.match(c[0], /6 frames/); assert.match(c[0], /Studio\/rendus\/p\.png/);
  assert.match(c[1], /^1\. 0s: shot #a, text "Salut"/); assert.match(c[3], /^3\. 2s: shot #a$/); assert.match(c[4], /^4\. 3s: shot #b/);
});
