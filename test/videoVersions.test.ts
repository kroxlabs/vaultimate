import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, type Video } from '../app/src/video';
import { compareFilms, comparisonText, filmKey, listVersions, MAX_AUTO, parseVersion, saveVersion, versionFile, versionLine } from '../app/src/videoVersions';
import type { StoreIO } from '../app/src/videoStore';

const memory = (): StoreIO & { files: Record<string, string> } => {
  const files: Record<string, string> = {};
  return { files,
    async list(p) { return Object.keys(files).filter((n) => n.startsWith(p) && n.endsWith('.json')).sort(); },
    async get(n) { return n in files ? files[n] : null; },
    async put(n, t) { files[n] = t; },
    async remove(n) { files[n + '.deleted'] = files[n]; delete files[n]; } };
};
const film = (): Video => { const v: Video = { id: 'v1', name: 'Reel', w: 1080, h: 1920, blocks: [] }; addBlock(v, { track: 'video', tag: 'a', fill: '#000000', dur: 2 }); addBlock(v, { track: 'texte', tag: 't', text: 'Salut', dur: 2 }); return v; };

test('versions : noms de fichier sûrs et courts', () => {
  assert.equal(versionFile('v1', 3), 'ver-v1-3.json');
  assert.match(filmKey('id avec espaces / ..'), /^h[a-z0-9]+$/);
  assert.ok(versionFile('x'.repeat(60), 120).length <= 40);
});

test('versions : on range, on relit, un film identique n’ajoute rien', async () => {
  const io = memory(); const f = film();
  const a = await saveVersion(io, f, { label: 'Première', by: 'humain', now: 1000 });
  assert.equal(a.created, true); assert.equal(a.version.n, 1);
  assert.equal((await saveVersion(io, f, { by: 'agent', now: 2000 })).created, false);
  f.blocks[1].text = 'Neuf';
  const b = await saveVersion(io, f, { by: 'claude-code', note: 'texte changé', now: 3000, auto: true, label: 'avant modif' });
  assert.equal(b.version.n, 2);
  const all = await listVersions(io, 'v1'); assert.deepEqual(all.map((v) => [v.n, v.auto]), [[1, false], [2, true]]);
  assert.equal(all[0].film.blocks[1].text, 'Salut'); // l'instantané ne bouge pas quand le film change ensuite
  assert.match(versionLine(all[1]), /v2 \(auto\) "avant modif" by claude-code/);
  assert.equal(parseVersion('pas du json'), null); assert.equal(parseVersion('{"n":0,"film":{}}'), null);
});

test('versions : un fichier abîmé ou d’un autre film est ignoré, jamais écrasé ; le numéro suit le plus grand', async () => {
  const io = memory(); const f = film();
  await saveVersion(io, f, { by: 'h', now: 1 });
  io.files['ver-v1-2.json'] = '{pas du json'; io.files['ver-v1-3.json'] = JSON.stringify({ v: 1, n: 3, by: 'h', t: 1, film: { id: 'autre', name: 'x', w: 1080, h: 1920, blocks: [] } });
  assert.deepEqual((await listVersions(io, 'v1')).map((v) => v.n), [1]);
  f.blocks[0].dur = 9;
  assert.equal((await saveVersion(io, f, { by: 'h', now: 2 })).version.n, 4); // 2 (abîmée) et 3 (autre film) existent : jamais écrasées
  assert.equal(io.files['ver-v1-2.json'], '{pas du json');
});

test('versions : l’élagage ne met de côté que les automatiques les plus anciennes', async () => {
  const io = memory(); const f = film();
  await saveVersion(io, f, { by: 'h', label: 'Gardée', now: 0 });
  for (let i = 1; i <= MAX_AUTO + 5; i++) { f.blocks[0].dur = 2 + i; await saveVersion(io, f, { by: 'agent', auto: true, label: `avant ${i}`, now: i }); }
  const all = await listVersions(io, 'v1');
  assert.equal(all.filter((v) => v.auto).length, MAX_AUTO); assert.equal(all[0].label, 'Gardée');
  assert.ok(Object.keys(io.files).some((n) => n.endsWith('.deleted'))); assert.equal(all[all.length - 1].label, `avant ${MAX_AUTO + 5}`);
});

test('versions : comparaison par bloc et par chiffres', () => {
  const a = film(), b = JSON.parse(JSON.stringify(a)) as Video;
  b.blocks[1].text = 'Neuf'; addBlock(b, { track: 'video', tag: 'c', fill: '#ff0000', dur: 3 });
  const c = compareFilms(a, b, 'v1', 'actuel');
  assert.match(comparisonText(c), /v1 -> actuel\nduration 2s -> 5s; shots 1 -> 2; texts 1 -> 1\n[\s\S]*~ #t changed: text[\s\S]*\+ #c added/);
  assert.match(comparisonText(compareFilms(a, a, 'x', 'y')), /no difference/);
});
