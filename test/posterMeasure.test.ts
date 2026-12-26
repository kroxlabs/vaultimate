import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layer, type PLayer } from '../app/src/poster';
import { contrastRatio, measurePoster, measuresText } from '../app/src/posterMeasure';

const t = (tag: string, over: Record<string, unknown> = {}): PLayer => layer({ type: 'text', tag, text: 'Bonjour', x: 100, y: 100, w: 400, h: 80, size: 60, color: '#000000', ...over });
const r = (tag: string, over: Record<string, unknown> = {}): PLayer => layer({ type: 'rect', tag, x: 0, y: 0, w: 1000, h: 1000, fill: '#ffffff', ...over });
const P = (bg: string, layers: PLayer[], w = 1000, h = 1000) => ({ w, h, bg, layers });
const flat = (l: PLayer) => l.h; // une seule ligne : la hauteur déclarée suffit

test('contraste : valeurs de référence WCAG', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
  assert.equal(contrastRatio('#777777', '#777777'), 1);
  assert.ok(Math.abs(contrastRatio('#767676', '#ffffff') - 4.54) < 0.02);
});

test('mesure : taille en pixels et en % de la hauteur, contraste sur fond uni', () => {
  const m = measurePoster(P('#ffffff', [t('titre', { size: 100 })]), flat);
  assert.equal(m.texts[0].sizePx, 100); assert.equal(m.texts[0].sizePct, 10); assert.equal(m.texts[0].contrast, 21);
  const m2 = measurePoster(P('#ffffff', [t('gris', { color: '#bbbbbb' })]), flat);
  assert.ok(m2.texts[0].contrast! < 2);
});

test('mesure : le fond sous le texte vient de la forme qui le couvre, sinon « inconnu », jamais inventé', () => {
  const sur = measurePoster(P('#ffffff', [r('bandeau', { fill: '#000000', x: 0, y: 0, w: 1000, h: 400 }), t('titre', { color: '#ffffff' })]), flat);
  assert.equal(sur.texts[0].contrast, 21);
  const moitie = measurePoster(P('#ffffff', [r('bandeau', { fill: '#000000', x: 0, y: 0, w: 300, h: 400 }), t('titre')]), flat);
  assert.equal(moitie.texts[0].contrast, null);
  const photo = measurePoster(P('#ffffff', [layer({ type: 'image', tag: 'photo', src: 'a.png', x: 0, y: 0, w: 1000, h: 1000 }), t('titre')]), flat);
  assert.equal(photo.texts[0].contrast, null);
  const loin = measurePoster(P('#ffffff', [layer({ type: 'image', tag: 'photo', src: 'a.png', x: 0, y: 600, w: 100, h: 100 }), t('titre')]), flat);
  assert.equal(loin.texts[0].contrast, 21);
  const clair = measurePoster(P('#000000', [t('titre', { color: '#ffffff', opacity: 0.5 })]), flat);
  assert.ok(clair.texts[0].contrast! > 3 && clair.texts[0].contrast! < 10);
});

test('mesure : débordements du cadre et de la boîte', () => {
  const m = measurePoster(P('#ffffff', [t('a', { x: 800, y: 950 }), t('b', { x: 100, y: 100 }), t('c', { x: 100, y: 300, h: 50 })]), (l) => (l.tag === 'c' ? 120 : l.h));
  const by = (tag: string) => m.overflows.filter((o) => o.tag === `#${tag}`);
  assert.equal(by('a').length, 1); assert.match(by('a')[0].detail, /200 px à droite.*30 px en bas/);
  assert.equal(by('b').length, 0);
  assert.deepEqual(by('c').map((o) => o.kind), ['box']);
  assert.equal(measurePoster(P('#ffffff', [r('loin', { x: 2000, y: 0, w: 50, h: 50 })]), flat).overflows[0].detail, 'entièrement hors du cadre');
});

test('mesure : chevauchements texte/texte et calque devant le texte', () => {
  const m = measurePoster(P('#ffffff', [t('a'), t('b', { x: 150, y: 120 }), t('c', { x: 600, y: 700 })]), flat);
  assert.equal(m.overlaps.length, 1); assert.deepEqual([m.overlaps[0].a, m.overlaps[0].b, m.overlaps[0].kind], ['#a', '#b', 'texte-texte']);
  const cache = measurePoster(P('#ffffff', [t('a'), r('voile', { x: 0, y: 0, w: 1000, h: 1000, fill: '#ff0000' })]), flat);
  assert.equal(cache.overlaps[0].kind, 'texte-cache'); assert.equal(cache.overlaps[0].areaPct, 3.2);
  const derriere = measurePoster(P('#ffffff', [r('fond', { fill: '#ff0000' }), t('a')]), flat);
  assert.equal(derriere.overlaps.length, 0);
});

test('mesure : le texte lisible par l’IA nomme chaque chiffre', () => {
  const txt = measuresText(measurePoster(P('#ffffff', [t('titre', { size: 50 })]), flat), { w: 1000, h: 1000 });
  assert.match(txt, /#titre.*size 50px = 5% of the height; contrast 21:1/);
  assert.match(txt, /OVERFLOWS\nnone/);
});

import { diffPosters, diffText, highlightBoxes } from '../app/src/posterDiff';
import { fromTemplate, posterTool, TEMPLATES } from '../app/src/poster';

test('diff : une retouche d’une couche ne montre que cette couche', () => {
  const list = [fromTemplate(TEMPLATES[1], 1080, 1350, 'A', 1)];
  assert.equal(diffPosters(list[0]), null);
  posterTool(list, 'poster_propose', { id: list[0].id, tag: 'titre', changes: { text: 'Neuf', y: 500 } }, 'agent', 2);
  const d = diffPosters(list[0])!;
  assert.equal(d.changes.length, 1); assert.equal(d.changes[0].key, '#titre'); assert.deepEqual(d.changes[0].fields, ['text', 'y']);
  assert.equal(d.bg, false);
  assert.match(diffText(d, list[0]), /~ #titre changed: text, y/);
  assert.equal(highlightBoxes(d, list[0]).length, 2);
});

test('diff : ajout, retrait, fond, ordre ; proposition identique', () => {
  const list = [fromTemplate(TEMPLATES[1], 1080, 1350, 'A', 1)]; const p = list[0];
  const same = JSON.parse(JSON.stringify(p.layers)); p.pending = { by: 'a', note: '', bg: p.bg, layers: same };
  assert.match(diffText(diffPosters(p)!, p), /No difference/);
  const [first, ...rest] = same; rest.push(layer({ type: 'rect', tag: 'neuf', x: 1, y: 2, w: 3, h: 4, fill: '#112233' }));
  p.pending = { by: 'a', note: '', bg: '#123456', layers: rest };
  const t = diffText(diffPosters(p)!, p);
  assert.match(t, /~ background #0a0a0a -> #123456/); assert.match(t, new RegExp(`- #${first.tag} removed`)); assert.match(t, /\+ #neuf added/);
  const swap = JSON.parse(JSON.stringify(p.layers)); swap.reverse(); p.pending = { by: 'a', note: '', bg: p.bg, layers: swap };
  assert.ok(diffPosters(p)!.changes.every((c) => c.fields[0] === 'order'));
});

import { briefRules, checkRules, checkText } from '../app/src/posterCheck';

test('critères du brief : règles lues, reste laissé au jugement, ancien brief inchangé', () => {
  const b = { id: 'b1', title: 'Affiche', status: 'valide', criteria: [{ text: 'contraste_texte >= 4,5 partout' }, { text: 'Le ton est chaleureux' }, { text: 'debordement = 0' }, { text: 'taille_texte_min >= 3' }], constraints: ['chevauchement <= 0'] };
  const { rules, manual } = briefRules(b);
  assert.deepEqual(rules.map((r) => [r.name, r.op, r.value]), [['contraste_texte', '>=', 4.5], ['debordement', '=', 0], ['taille_texte_min', '>=', 3], ['chevauchement', '<=', 0]]);
  assert.deepEqual(manual, ['Le ton est chaleureux']);
  const old = briefRules({ id: 'b0', title: 'x', status: 'brouillon', criteria: [{ text: 'faire joli' }], constraints: [] });
  assert.equal(old.rules.length, 0);
  assert.match(checkText({ id: 'b0', title: 'x', status: 'brouillon', criteria: [], constraints: [] }, [], old.manual, []), /No checkable rule/);
  const m = measurePoster(P('#ffffff', [t('a', { color: '#bbbbbb', size: 20 }), t('b', { x: 150, y: 120 })]), flat);
  const v = checkRules(rules, m);
  assert.deepEqual(v.map((x) => x.status), ['echoue', 'reussi', 'echoue', 'echoue']);
  assert.equal(v[0].actual! < 2, true); assert.equal(v[2].actual, 2); assert.equal(v[2].gap, 1);
  const txt = checkText(b, rules, manual, v);
  assert.match(txt, /1 of 4 checkable rule\(s\) met/); assert.match(txt, /FAILED  ?contraste_texte >= 4.5:1/); assert.match(txt, /NOT MACHINE-CHECKABLE[\s\S]*chaleureux/);
  const bon = checkRules(rules, measurePoster(P('#ffffff', [t('a', { size: 100 })]), flat));
  assert.deepEqual(bon.map((x) => x.status), ['reussi', 'reussi', 'reussi', 'reussi']);
});

test('critères du brief : sans texte, « inconnu » plutôt qu’inventé', () => {
  const v = checkRules(briefRules({ id: 'b', title: 't', status: 'valide', criteria: [{ text: 'contraste_texte >= 4.5' }], constraints: [] }).rules, measurePoster(P('#ffffff', []), flat));
  assert.equal(v[0].status, 'inconnu');
});
