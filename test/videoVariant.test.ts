import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, parseVideos, type Video } from '../app/src/video';
import { familyOf, familyText, makeVariant, rootOf } from '../app/src/videoVariant';
import { parseFilm, serializeFilm } from '../app/src/videoStore';

const film = (): Video => {
  const v: Video = { id: 'v1', name: 'Reel', w: 1080, h: 1920, blocks: [] };
  addBlock(v, { track: 'video', tag: 'a', fill: '#ff0000', dur: 2 }); addBlock(v, { track: 'video', tag: 'b', fill: '#0000ff', dur: 3 });
  addBlock(v, { track: 'texte', tag: 'hook', text: 'Tu savais ça ?', start: 0, dur: 2, color: '#ffffff', bg: '', size: 0.1, y: 0.4 });
  return v;
};
test('une variante est une copie rattachée, mêmes blocs, autre identifiant', () => {
  const o = film(), all = [o];
  const c = makeVariant(all, o, 'hook question', undefined) as Video;
  assert.notEqual(c.id, o.id); assert.equal(c.variantOf, 'v1'); assert.equal(c.label, 'hook question'); assert.equal(c.name, 'Reel · hook question');
  assert.deepEqual(c.blocks.map((b) => b.id), o.blocks.map((b) => b.id)); assert.notEqual(c.blocks, o.blocks);
  c.blocks[0].dur = 9; assert.equal(o.blocks[0].dur, 2, 'copie profonde');
});
test('format différent, étiquette obligatoire et unique, plafond', () => {
  const o = film(), all = [o];
  const h = makeVariant(all, o, 'paysage', 'paysage') as Video; assert.equal(h.w, 1920); assert.equal(h.h, 1080); all.push(h);
  assert.match(makeVariant(all, o, '', undefined) as string, /label is required/);
  assert.match(makeVariant(all, o, 'Paysage', undefined) as string, /already exists/);
  assert.match(makeVariant(all, o, 'x', 'carré9') as string, /unknown format/);
  for (let i = 0; i < 5; i++) all.push(makeVariant(all, o, 'v' + i, undefined) as Video);
  assert.match(makeVariant(all, o, 'trop', undefined) as string, /at most 6/);
});
test('une variante de variante se rattache à la racine', () => {
  const o = film(), all = [o]; const b = makeVariant(all, o, 'B', undefined) as Video; all.push(b);
  const c = makeVariant(all, b, 'C', undefined) as Video; assert.equal(c.variantOf, 'v1'); all.push(c);
  assert.equal(rootOf(all, c).id, 'v1'); assert.deepEqual(familyOf(all, b).map((x) => x.label ?? 'origin'), ['origin', 'B', 'C']);
});
test('tableau : une ligne par film et les différences avec l\'origine', () => {
  const o = film(), all = [o]; const b = makeVariant(all, o, 'B', undefined) as Video;
  b.blocks.find((x) => x.tag === 'hook')!.text = 'Personne ne te dit ça'; all.push(b);
  const t = familyText(all, o);
  assert.match(t, /origin v1 "origin" 1080x1920: 5s, 2 shot\(s\)/); assert.match(t, /variant .* "B"/); assert.match(t, /Personne ne te dit ça/);
  assert.match(familyText([film()], film()), /No variant yet/);
});
test('le rattachement survit à l\'enregistrement', () => {
  const o = film(), b = makeVariant([o], o, 'B', undefined) as Video;
  const back = parseFilm(serializeFilm(b)); assert.equal(back?.variantOf, 'v1'); assert.equal(back?.label, 'B');
  assert.equal(parseVideos(JSON.stringify([b]))[0].variantOf, 'v1');
});
