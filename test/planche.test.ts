import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citedFiles, parsePlanches, plancheHtml, plancheTool, type Planches } from '../app/src/planche';
import { kindOf } from '../app/src/rights';

const run = (p: Planches, args: Record<string, unknown>, tool = 'storyboard_set') => plancheTool(p, tool, args, 'claude', 1);
const svg = '<svg viewBox="0 0 90 160"><rect width="90" height="160"/></svg>';

test('planche : un plan passe du croquis à l’image puis au clip', () => {
  const p = parsePlanches(null);
  assert.match(run(p, { film: 'Film', shots: [{ n: 2, title: 'B' }, { n: 1, title: 'A', sketch: svg }] }).text, /2 shot/);
  run(p, { film: 'Film', shots: [{ n: 1, image: 'medias/a.png' }] });
  run(p, { film: 'Film', shots: [{ n: 1, clip: 'medias/a.mp4' }, { n: 2, remove: true }] });
  const s = p.boards[0]!.shots;
  assert.equal(s.length, 1);
  assert.equal(s[0]!.title, 'A');
  assert.match(s[0]!.sketch, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.equal(s[0]!.clip, 'medias/a.mp4');
  assert.match(run(p, {}, 'storyboard_read').text, /1\. \[clip\] A/);
  assert.deepEqual(parsePlanches(JSON.stringify(p)), p);
});

test('planche : une demande refusée ne change rien', () => {
  const p = parsePlanches(null);
  run(p, { film: 'Film', shots: [{ n: 1, title: 'A' }] });
  const before = JSON.stringify(p);
  for (const shot of [{ n: 0 }, { n: 1, sketch: '<div></div>' }, { n: 1, image: 'a.mp4' }, { n: 1, clip: 'a.png' }]) assert.equal(run(p, { film: 'Film', shots: [{ n: 1, title: 'X' }, shot] }).isError, true);
  assert.equal(run(p, { shots: [{ n: 1 }] }).isError, true);
  assert.equal(JSON.stringify(p), before);
  assert.deepEqual(citedFiles({ shots: [{ image: 'a.png', clip: 'b.mp4' }, { image: 'a.png' }] }), ['a.png', 'b.mp4']);
});

test('planche : le croquis reste une image et les textes restent du texte', () => {
  const p = parsePlanches(null);
  run(p, { film: '<b>', shots: [{ n: 1, title: '<img src=x onerror=1>', sketch: '<svg><script>alert(1)</script></svg>' }] });
  const html = plancheHtml(p, '', () => '');
  assert.equal(html.includes('<script'), false);
  assert.equal(html.includes('<img src=x'), false);
  assert.match(html, /src="data:image\/svg\+xml;charset=utf-8,%3Csvg/);
});

test('planche : une IA aux droits par défaut peut la remplir', () => {
  assert.equal(kindOf('storyboard_set'), 'propose');
  assert.equal(kindOf('storyboard_read'), 'read');
});

test('planche : le Studio la montre, et une IA la voit dès le départ', async () => {
  const { ENVS } = await import('../app/src/nav'), { STUDIO_FIRST } = await import('../app/src/apps');
  assert.ok(ENVS.find((e) => e.id === 'studio')?.views.some((v) => v.view === 'planche' && !v.more));
  assert.ok(STUDIO_FIRST.includes('storyboard_set'));
});
