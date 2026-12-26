import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action, blank, detail, handle, parse, serialize, styleReport } from '../app/src/plugins/marketing';

const add = (s: ReturnType<typeof blank>, hook: string, style: string): string => { handle(s, 'content_add', { hook, title: hook, format: 'montage', platforms: ['tiktok'], style }, 'claude-code', 1); return s.pieces[s.pieces.length - 1].id; };
const publish = (s: ReturnType<typeof blank>, id: string, views: number): void => { const p = s.pieces.find((x) => x.id === id)!; p.status = 'publié'; p.published = '2026-12-01'; p.metrics = { views, likes: 1, comments: 0, shares: 0, saves: 0, follows: 0 }; };
const NOW = Date.parse('2026-12-10T00:00:00Z');

test('sans style ou niveau inconnu : un par un', () => {
  const s = blank(); const id = add(s, 'A', '');
  assert.match(styleReport(s, NOW), /No style yet/);
  const r = handle(s, 'content_update', { id, style: 'face caméra punchy' }, 'claude-code', 2);
  assert.match(r.text, /Style "face caméra punchy": ONE BY ONE/);
});
test('l\'IA ne peut pas changer le niveau : aucun outil, aucun argument', () => {
  const s = blank(); const id = add(s, 'A', 'S');
  handle(s, 'content_update', { id, level: 'lot', levels: { S: 'lot' } }, 'claude-code', 2);
  assert.deepEqual(s.levels, {});
  assert.equal(handle(s, 'style_level', { style: 'S', level: 'lot' }, 'claude-code', 2).isError, true);
});
test('l\'humain règle le niveau dans la fiche ; il est enregistré et rappelé à l\'IA', () => {
  const s = blank(); const id = add(s, 'A', 'S'); s.ui.sel = id;
  action(s, 'save', id, 3, JSON.stringify({ style: 'S', level: 'lot' }));
  assert.equal(s.levels.S, 'lot');
  assert.deepEqual(parse(serialize(s)).levels, { S: 'lot' });
  assert.match(handle(s, 'content_update', { id, notes: 'x' }, 'claude-code', 4).text, /BATCH/);
  action(s, 'save', id, 5, JSON.stringify({ style: 'S', level: 'un_par_un' }));
  assert.deepEqual(s.levels, {}, 'retour au niveau de départ : rien d\'enregistré');
});
test('rapport : suggestion seulement avec assez de pièces publiées', () => {
  const s = blank();
  for (let i = 0; i < 5; i++) publish(s, add(s, 'h' + i, 'S'), 1000);
  for (let i = 0; i < 4; i++) publish(s, add(s, 'o' + i, 'T'), 500);
  const t = styleReport(s, NOW);
  assert.match(t, /"S": level Un par un; 5 piece\(s\), 5 published with metrics, median 1[.,]0 k views → enough published pieces/);
  assert.match(t, /"T": .* → 4 of 5 published pieces needed/);
  assert.match(t, /Rule: ONE BY ONE/);
});
test('le style est assaini', () => {
  const s = blank(); const id = add(s, 'A', '<b>x</b>"; DROP');
  assert.doesNotMatch(s.pieces.find((p) => p.id === id)!.style, /[<>"]/);
});
test('fiche : champ style et choix du niveau', () => {
  const s = blank(); const id = add(s, 'A', 'S'); s.ui.sel = id; s.levels.S = 'lot';
  const h = detail(s, NOW);
  assert.match(h, /name="style" value="S"/); assert.match(h, /<option value="lot" selected>/);
  s.pieces[0].style = ''; assert.match(detail(s, NOW), /name="level" disabled/);
});
