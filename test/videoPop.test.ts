import test from 'node:test';
import assert from 'node:assert/strict';
import { videoTool, renderSpec, ANIMS, type Video } from '../app/src/video';
import { SFX_KINDS, SFX_HELP } from '../app/src/tempo';
import { kindOf } from '../app/src/rights';

const draw = () => ({ png: 'x', x: 10, y: 20 });
test('pop : jaillit sur un texte, calque marqué et fondu court', () => {
  const l: Video[] = [];
  videoTool(l, 'video_edit', { name: 'P', model: 'vide', operations: [{ op: 'add', track: 'video', fill: '#222222', dur: 3 }, { op: 'add', track: 'texte', text: 'HELLO', start: 0.5, dur: 2, in: 'pop', tag: 't' }, { op: 'add', track: 'texte', text: 'bye', start: 1, dur: 1, in: 'slide-up', tag: 'u' }] }, []);
  assert.ok(ANIMS.some(([id]) => id === 'pop'));
  const s = renderSpec(l[0], () => true, draw as never, 'x', '') as unknown as { overlays: { start: number; pop?: boolean; fade_in: number }[] };
  const a = s.overlays.find((o) => o.start === 0.5)!, b = s.overlays.find((o) => o.start === 1)!;
  assert.equal(a.pop, true); assert.equal(a.fade_in, 0.1); assert.equal(b.pop, undefined);
});
test('sfx_make : types connus, droits « propose », aide pour chacun', () => {
  assert.equal(SFX_KINDS.length, 6); for (const k of SFX_KINDS) assert.ok(SFX_HELP[k]);
  assert.equal(kindOf('sfx_make'), 'propose');
});
