import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEUTRAL, gradeOf, type Grade } from '../app/src/videoGrade';
import { beatFxAt, gradeMatrix, gradeRgb, gradeSvg, grainAlpha, isColorNeutral, vignetteAlpha } from '../app/src/videoPreview';

const g = (o: Partial<Grade>): Grade => ({ ...NEUTRAL, ...o });
const near = (a: number[], b: number[], eps = 1e-6): void => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]!) < eps, `${a.map((v) => v.toFixed(3))} ≠ ${b.map((v) => v.toFixed(3))}`));

test('aperçu : un réglage neutre ne change rien et ne pose aucun filtre', () => {
  assert.equal(isColorNeutral(NEUTRAL), true);
  assert.equal(gradeSvg('x', NEUTRAL), null);
  near(gradeRgb([0.2, 0.5, 0.8], NEUTRAL), [0.2, 0.5, 0.8]);
  near(gradeMatrix(NEUTRAL), [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);
});

test('aperçu : luminosité, contraste, saturation, gamma et chaleur vont dans le sens de l’export', () => {
  near(gradeRgb([0.3, 0.3, 0.3], g({ brightness: 0.1 })), [0.4, 0.4, 0.4]);
  near(gradeRgb([0.5, 0.5, 0.5], g({ contrast: 1.5 })), [0.5, 0.5, 0.5]); // le gris moyen ne bouge pas
  assert.ok(gradeRgb([0.7, 0.7, 0.7], g({ contrast: 1.5 }))[0] > 0.7 && gradeRgb([0.3, 0.3, 0.3], g({ contrast: 1.5 }))[0] < 0.3);
  const gris = gradeRgb([0.9, 0.2, 0.2], g({ saturation: 0 })); near([gris[0] - gris[1], gris[1] - gris[2]], [0, 0]);
  assert.ok(gradeRgb([0.25, 0.25, 0.25], g({ gamma: 1.4 }))[0] > 0.25, 'gamma > 1 éclaircit');
  const chaud = gradeRgb([0.5, 0.5, 0.5], g({ warmth: 1 })), froid = gradeRgb([0.5, 0.5, 0.5], g({ warmth: -1 }));
  assert.ok(chaud[0] > 0.5 && chaud[2] < 0.5 && froid[0] < 0.5 && froid[2] > 0.5);
});

test('aperçu : un look de la bibliothèque donne un filtre, et les valeurs folles sont bornées comme à l’export', () => {
  const svg = gradeSvg('vd-grade-a', gradeOf('cinema')); assert.match(svg ?? '', /<filter id="vd-grade-a"/); assert.match(svg ?? '', /feColorMatrix/);
  const fou = g({ brightness: 99, contrast: -4, saturation: NaN, gamma: 0, warmth: Infinity });
  gradeMatrix(fou).forEach((v) => assert.ok(Number.isFinite(v)));
  assert.equal(vignetteAlpha(g({ vignette: 5 })), 0.85); assert.equal(vignetteAlpha(NEUTRAL), 0); assert.ok(grainAlpha(g({ grain: 0.5 })) > 0);
});

test('aperçu : pulsation, éclair et secousse suivent le tempo du film', () => {
  const beat = { bpm: 120, first: 1, every: 1 }; // un temps toutes les 0,5 s, premier à 1 s
  const sur = beatFxAt(['pulse', 'flash'], beat, 1, 0, 1), loin = beatFxAt(['pulse', 'flash'], beat, 1.4, 0, 1);
  near([sur.zoom, sur.flash], [1.06, 0.2]);
  assert.ok(loin.zoom < sur.zoom && loin.flash < sur.flash, 'l’effet retombe entre deux temps');
  assert.deepEqual(beatFxAt(['pulse'], undefined, 1, 0), { zoom: 1, dx: 0, dy: 0, flash: 0 });
  assert.deepEqual(beatFxAt([], beat, 1, 0), { zoom: 1, dx: 0, dy: 0, flash: 0 });
  assert.equal(beatFxAt(['pulse'], beat, 1, 0, 2).zoom > sur.zoom, true, 'fxamount renforce');
  assert.equal(beatFxAt(['pulse'], beat, 0.75, 0).zoom, beatFxAt(['pulse'], beat, 1.25, 0).zoom, 'avant le premier temps, les temps continuent à la même cadence');
  const sec = beatFxAt(['shake'], beat, 1, 0.3, 1); assert.equal(sec.zoom, 1.05); assert.ok(sec.dx !== 0 || sec.dy !== 0);
  const every2 = beatFxAt(['flash'], { bpm: 120, first: 0, every: 2 }, 0.5, 0, 1); assert.ok(every2.flash < 0.2 * 0.2, 'every 2 : pas d’éclair au deuxième demi-temps');
});
