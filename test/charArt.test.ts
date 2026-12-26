import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKDROPS, CANVAS_H, CANVAS_W, EXPRESSIONS, POSES, PRESETS, assignCharacters, backdropOf, clipFrames, drawFrame, isBlinking, mouthLevel, presetOf } from '../app/src/charArt';

test('la bouche s\'ouvre avec le volume, par quatre niveaux', () => {
  assert.deepEqual([0, 0.1, 0.2, 0.5, 0.9, 1].map(mouthLevel), [0, 0, 1, 2, 3, 3]);
});

test('le même nom donne toujours le même personnage, deux noms deux personnages', () => {
  const a = assignCharacters(['Léa', 'Inconnu', 'Max']);
  assert.equal(a.get('Léa')!.id, 'lea');
  assert.equal(a.get('Max')!.id, 'max');
  assert.equal(a.get('Inconnu')!.name, 'Inconnu');
  assert.equal(new Set([...a.values()].map((c) => c.id)).size, 3);
  assert.deepEqual([...assignCharacters(['Léa', 'Inconnu', 'Max']).values()].map((c) => c.id), [...a.values()].map((c) => c.id));
  assert.ok(presetOf('LEA') && presetOf('papi') && !presetOf('zzz'));
});

test('la bibliothèque a des personnages, des décors, des poses et des expressions', () => {
  assert.ok(PRESETS.length >= 6 && BACKDROPS.length >= 5 && POSES.length === 3 && EXPRESSIONS.length === 5);
  assert.equal(backdropOf('rue')?.label, 'Rue');
});

test('un clignement de temps en temps, jamais à la première image ; le clip a une fin muette', () => {
  const blinks = Array.from({ length: 60 }, (_, f) => isBlinking(f));
  assert.equal(blinks[0], false);
  assert.ok(blinks.some(Boolean) && blinks.filter(Boolean).length < 8);
  assert.equal(clipFrames([0.5, 0.5]), 6);
  assert.equal(clipFrames([]), 4);
});

test('chaque personnage, pose et expression se dessine sans erreur', () => {
  const calls: string[] = [];
  const handler: ProxyHandler<object> = {
    get: (_target, name: string) => (name === 'createLinearGradient' ? () => ({ addColorStop: () => undefined }) : () => { calls.push(name); }),
    set: () => true,
  };
  const ctx = new Proxy({}, handler) as unknown as CanvasRenderingContext2D;
  for (const c of PRESETS) for (const pose of POSES) for (const expression of EXPRESSIONS) drawFrame(ctx, c, BACKDROPS[0]!, { pose, expression, mouth: 2, blink: false, frame: 3 });
  assert.ok(calls.filter((n) => n === 'fill').length > 500);
  assert.ok(CANVAS_W * 16 === CANVAS_H * 9, 'cadre 9:16');
});
