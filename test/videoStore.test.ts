import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, type Video } from '../app/src/video';
import { filmFile, loadFilms, parseFilm, saveFilms, serializeFilm, type StoreIO } from '../app/src/videoStore';

const memory = (files: Record<string, string> = {}): StoreIO & { files: Record<string, string>; log: string[] } => {
  const log: string[] = [];
  return {
    files, log,
    async list(prefix) { return Object.keys(files).filter((n) => n.startsWith(prefix) && n.endsWith('.json')).sort(); },
    async get(n) { if (files[n] === '<<abîmé>>') throw new Error('abîmé'); return n in files ? files[n] : null; },
    async put(n, t) { log.push(`put ${n}`); files[n] = t; },
    async remove(n) { log.push(`remove ${n}`); files[n + '.deleted'] = files[n]; delete files[n]; },
  };
};
const film = (id: string, name = id): Video => { const v: Video = { id, name, w: 1080, h: 1920, blocks: [] }; addBlock(v, { track: 'video', tag: 'a', fill: '#000000', dur: 2 }); return v; };

test('films : nom de fichier sûr, aller-retour', () => {
  assert.equal(filmFile('vabc12'), 'film-vabc12.json');
  assert.match(filmFile('id avec espaces/ et ../'), /^film-h[a-z0-9]+\.json$/);
  assert.equal(filmFile('x'.repeat(40)).length <= 40, true);
  const v = film('v1'); const back = parseFilm(serializeFilm(v))!;
  assert.equal(back.id, 'v1'); assert.equal(back.blocks.length, 1); assert.equal(parseFilm('pas du json'), null); assert.equal(parseFilm(null), null);
});

test('films : migration de videos.json, ancien fichier intact, marqueur en dernier, une seule fois', async () => {
  const old = JSON.stringify([film('v1'), film('v2')]);
  const io = memory({ 'videos.json': old });
  const r = await loadFilms(io);
  assert.deepEqual(r.videos.map((v) => v.id), ['v2', 'v1']); assert.equal(r.migrated, true); // récents d'abord
  assert.deepEqual(io.log, ['put film-v1.json', 'put film-v2.json', 'put films.json']);
  assert.equal(io.files['videos.json'], old);
  io.log.length = 0;
  const again = await loadFilms(io);
  assert.equal(again.migrated, false); assert.deepEqual(io.log, []); assert.deepEqual(again.videos.map((v) => v.id), ['v2', 'v1']);
  // Tous les films supprimés : l'ancien fichier ne ressuscite rien (le marqueur le dit).
  await saveFilms(io, [], again.saved);
  assert.deepEqual((await loadFilms(io)).videos, []);
});

test('films : une migration interrompue recommence sans rien perdre ni écraser', async () => {
  const io = memory({ 'videos.json': JSON.stringify([film('v1'), film('v2', 'Deux')]) });
  const mid = film('v1', 'Modifié après'); io.files['film-v1.json'] = serializeFilm(mid); // la 1re recopie a eu lieu, puis le film a été modifié ; le marqueur manque
  const r = await loadFilms(io);
  assert.equal(r.videos.find((v) => v.id === 'v1')!.name, 'Modifié après'); assert.equal(r.videos.find((v) => v.id === 'v2')!.name, 'Deux');
  assert.ok('films.json' in io.files);
});

test('films : un fichier abîmé ne touche pas les autres et n’est pas écrasé', async () => {
  const io = memory({ 'films.json': '{}', 'film-v1.json': serializeFilm(film('v1')), 'film-v2.json': '<<abîmé>>', 'film-v3.json': '{"v":1,"film":{"pas":"un film"}}' });
  const r = await loadFilms(io);
  assert.deepEqual(r.videos.map((v) => v.id), ['v1']); assert.deepEqual(r.skipped.sort(), ['film-v2.json', 'film-v3.json']);
  await saveFilms(io, r.videos, r.saved);
  assert.equal(io.files['film-v2.json'], '<<abîmé>>');
});

test('films : on n’écrit que ce qui change, et on met de côté ce qui disparaît', async () => {
  const io = memory({ 'films.json': '{}' });
  const saved = new Map<string, string>(); const a = film('v1'), b = film('v2');
  assert.deepEqual((await saveFilms(io, [a, b], saved)).written, ['v1', 'v2']);
  io.log.length = 0;
  assert.deepEqual(await saveFilms(io, [a, b], saved), { written: [], removed: [] }); assert.deepEqual(io.log, []);
  a.blocks[0].dur = 5;
  assert.deepEqual(await saveFilms(io, [a, b], saved), { written: ['v1'], removed: [] }); assert.deepEqual(io.log, ['put film-v1.json']);
  assert.deepEqual(await saveFilms(io, [a], saved), { written: [], removed: ['v2'] });
  assert.ok('film-v2.json.deleted' in io.files); assert.ok(!('film-v2.json' in io.files));
});
