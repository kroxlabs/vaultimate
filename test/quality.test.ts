import test from 'node:test';
import assert from 'node:assert/strict';
import { qualityText } from '../app/src/quality';

const q = { duration: 12, width: 1920, height: 1080, scenes: [[3.2, 18.5], [8, 40]] as [number, number][], blur: 4.3, bars: null };

test('un rush à plusieurs plans dit où le couper, un plan unique le dit aussi', () => {
  assert.match(qualityText('a.mp4', q), /2 cut\(s\).*3\.2s \(18\.5\).*8s \(40\)/);
  assert.match(qualityText('a.mp4', { ...q, scenes: [] }), /one continuous shot/);
});

test('une photo trop petite pour le film est signalée avec le grossissement', () => {
  const small = { ...q, width: 600, height: 400, scenes: [], bars: null };
  assert.match(qualityText('p.jpg', small, { w: 1080, h: 1920 }, true), /Too small.*4\.8x/);
  assert.match(qualityText('p.jpg', { ...small, width: 3000, height: 4000 }, { w: 1080, h: 1920 }, true), /Large enough/);
  assert.doesNotMatch(qualityText('p.jpg', small, undefined, true), /enlarged/);
});

test('les bandes noires et le flou sont rapportés sans seuil inventé', () => {
  const t = qualityText('a.mp4', { ...q, bars: { w: 1920, h: 800, x: 0, y: 140 } });
  assert.match(t, /BLACK BARS.*1920x800 at 0,140.*cover/);
  assert.match(t, /Blur 4\.3.*no absolute threshold/);
  assert.doesNotMatch(qualityText('a.mp4', { ...q, blur: null }), /Blur/);
});

import { syncText } from '../app/src/quality';
test('synchro : le décalage est dit dans les deux sens, et un résultat peu fiable est annoncé', () => {
  assert.match(syncText('a.mp4', 'b.mp4', { offset: 2.5, confidence: 0.9, ratio: 2, seconds: 90 }), /2\.5s later in a\.mp4 than in b\.mp4[\s\S]*Reliable/);
  assert.match(syncText('a.mp4', 'b.mp4', { offset: -1, confidence: 0.9, ratio: 2, seconds: 90 }), /earlier in[\s\S]*a\.mp4 starts 1s AFTER b\.mp4/);
  assert.match(syncText('a.mp4', 'b.mp4', { offset: 1, confidence: 0.2, ratio: 2, seconds: 90 }), /LOW confidence/);
  assert.match(syncText('a.mp4', 'b.mp4', { offset: 1, confidence: 0.8, ratio: 1.05, seconds: 90 }), /AMBIGUOUS/);
});
