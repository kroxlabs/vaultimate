import test from 'node:test';
import assert from 'node:assert/strict';
import { activeDa, bansOf, daListText, findDa, parseDaList, removeDa, saveDa, type Da } from '../app/src/da';
import { daPanel } from '../app/src/toolsViews';
import { kindOf } from '../app/src/rights';
import { availableFonts, SHIPPED } from '../app/src/elements';

const fonts = availableFonts(), els = SHIPPED.map((e) => e.name);
const save = (l: Da[], raw: unknown) => saveDa(l, raw, 'claude', 1, fonts, els);

test('DA : créée, complétée sans perdre le reste, validée', () => {
  let r = save([], { name: 'Produit X', elements: ['Grand titre'], fonts: { titre: 'Inter' }, colors: ['#112233', 'rouge'], bpm: 90, bans: ['flash'] });
  assert.equal(r.isError, false); let d = r.list[0]!;
  assert.deepEqual(d.colors, ['#112233']); assert.equal(d.bpm, 90); assert.deepEqual(d.bans, ['flash']);
  r = save(r.list, { name: 'produit x', notes: 'Ton calme' }); d = r.list[0]!;
  assert.equal(r.list.length, 1); assert.equal(d.name, 'Produit X'); assert.equal(d.notes, 'Ton calme'); assert.deepEqual(d.elements, ['Grand titre']);
  assert.match(save(r.list, { name: 'Y', fonts: { titre: 'Comic Sans' } }).text, /Unknown font/);
  assert.match(save(r.list, { name: 'Y', elements: ['Inconnu'] }).text, /Unknown element/);
  assert.match(save(r.list, { name: 'Y', bans: ['tout'] }).text, /Unknown ban/);
  assert.equal(findDa(parseDaList(JSON.stringify(r.list)), 'PRODUIT X')!.bpm, 90);
  assert.deepEqual(parseDaList('pas du json'), []);
});

test('DA : « Général » s’applique avec celle du produit ; l’humain lit sans code', () => {
  let l = save([], { name: 'Général', bans: ['whoosh'] }).list;
  l = save(l, { name: 'X', bans: ['flash'], loudness: -14, fonts: { titre: 'Bricolage Grotesque' } }).list;
  assert.deepEqual(activeDa(l, 'X').map((d) => d.name), ['Général', 'X']);
  assert.deepEqual(bansOf(activeDa(l, 'X')).sort(), ['flash', 'whoosh']);
  assert.deepEqual(activeDa(l).map((d) => d.name), ['Général']);
  assert.match(daListText(l), /never: flash/);
  const h = daPanel(l); assert.match(h, /réseaux sociaux/); assert.ok(!/LUFS|JSON|<input|<textarea/.test(h));
  assert.equal(removeDa(l, 'x').length, 1);
  assert.equal(kindOf('da_list'), 'read'); assert.equal(kindOf('da_save'), 'propose');
});
