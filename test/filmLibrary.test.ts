import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyChanges, blankLibrary, changeText, filmCards, filmLines, findFilm, folders, lastDropped, libraryTool, parseLibrary, renameAll, restoreLibrary, serializeLibrary, snapshotLibrary, stateOf } from '../app/src/filmLibrary';
import { homeBlank, homeHtml, pickHtml } from '../app/src/filmHome';
import { fromModel, MAX_FILMS, videoTool, type Video } from '../app/src/video';
import { thumbTime } from '../app/src/filmThumb';

const films = (...names: string[]): Video[] => names.map((n, i) => ({ ...fromModel('vide', n), id: `v${i}` }));

test('un film jamais rangé est un brouillon sans dossier, et rien n’est écrit dans le film', () => {
  const l = blankLibrary(), v = films('Pub'), before = JSON.stringify(v);
  assert.deepEqual(filmCards(l, v).map((c) => [c.state, c.folder, c.archived]), [['brouillon', '', false]]);
  applyChanges(l, v, [{ id: 'v0', folder: 'Vaultimate', state: 'prete' }], 1);
  assert.equal(JSON.stringify(v), before, 'le montage n’a pas bougé');
});

test('ranger, filtrer, chercher sans accent, trier', () => {
  const l = blankLibrary(), v = films('Été 10', 'Pub 2', 'Pub 1');
  applyChanges(l, v, [{ id: 'v0', folder: 'Garage' }, { id: 'v1', folder: 'garage', state: 'publiee' }], 1);
  assert.deepEqual(folders(l), ['Garage'], 'la casse ne crée pas un second dossier');
  assert.deepEqual(filmCards(l, v, { folder: 'Garage' }).map((c) => c.id), ['v0', 'v1']);
  assert.deepEqual(filmCards(l, v, { folder: '' }).map((c) => c.id), ['v2']);
  assert.deepEqual(filmCards(l, v, { q: 'ete' }).map((c) => c.id), ['v0']);
  assert.deepEqual(filmCards(l, v, { q: 'pub gar' }).map((c) => c.id), ['v1']);
  assert.deepEqual(filmCards(l, v, { sort: 'nom' }).map((c) => c.name), ['Été 10', 'Pub 1', 'Pub 2']);
});

test('archiver cache et se défait ; aucun chemin ne supprime un film', () => {
  const l = blankLibrary(), v = films('A', 'B');
  applyChanges(l, v, [{ id: 'v0', archived: true }], 9);
  assert.deepEqual(filmCards(l, v).map((c) => c.id), ['v1']); assert.deepEqual(filmCards(l, v, { archived: true }).map((c) => c.id), ['v0']); assert.equal(v.length, 2);
  applyChanges(l, v, [{ id: 'v0', archived: false }], 10); assert.equal(filmCards(l, v).length, 2);
});

test('renommer : un numéro par film, et l’ancien nom retrouve toujours le film', () => {
  const l = blankLibrary(), v = films('A', 'B');
  assert.equal(applyChanges(l, v, renameAll(['v1', 'v0'], ' Pub  Noël '), 1), 2);
  assert.deepEqual(v.map((x) => x.name), ['Pub Noël 2', 'Pub Noël 1']);
  assert.equal(findFilm(l, v, 'B')?.id, 'v1'); assert.equal(findFilm(l, v, 'zzz'), undefined);
  assert.deepEqual(renameAll(['v0'], 'Seule'), [{ id: 'v0', name: 'Seule' }]); assert.deepEqual(renameAll(['v0'], '  '), []);
});

test('annuler rend le rangement et les noms, pas le montage fait entre-temps', () => {
  const l = blankLibrary(), v = films('A'), u = snapshotLibrary(l, v, 'x');
  applyChanges(l, v, [{ id: 'v0', name: 'Z', folder: 'F', archived: true }], 1); v[0]!.w = 777;
  const back = restoreLibrary(u, v); assert.deepEqual(back, blankLibrary()); assert.equal(v[0]!.name, 'A'); assert.equal(v[0]!.w, 777);
});

test('le fichier se relit ; un contenu inattendu est ignoré', () => {
  const l = blankLibrary(), v = films('A'); applyChanges(l, v, [{ id: 'v0', folder: 'F', state: 'a-finir', name: 'B', archived: true }], 5); l.films.v0!.dropped = 7; l.films.v0!.src = 'rush/a.mp4';
  assert.deepEqual(parseLibrary(serializeLibrary(l)), l);
  for (const t of [null, '', '[]', '{"films":[1],"folders":4}', 'pas du json']) assert.deepEqual(parseLibrary(t), blankLibrary(), String(t));
  assert.deepEqual(parseLibrary('{"films":{"a":{"state":"nimporte","folder":3,"archived":"oui"}}}').films, { a: {} });
});

test('les états se disent aussi en français', () => {
  assert.deepEqual(['À finir', 'prêtes', 'Publiée', 'brouillons', 'a-finir', 'autre', 3].map(stateOf), ['a-finir', 'prete', 'publiee', 'brouillon', 'a-finir', undefined, undefined]);
});

test('IA : « range mes vidéos » en un appel, tout ou rien, et rien de supprimé', () => {
  const l = blankLibrary(), v = films('Pub garage', 'Tuto');
  assert.match(libraryTool(l, v, {}, 1).text, /v0 "Pub garage".*\[folder: none\] \[state: brouillon\]/);
  for (const changes of [[], [{ id: 'v0', folder: 'G' }, { id: 'zz', folder: 'G' }], [{ id: 'v0' }], [{ id: 'v0', state: 'fini' }], [{ id: 'v0', name: '' }], [{ id: 'v0', archived: 'oui' }]]) { const r = libraryTool(l, v, { changes }, 1); assert.equal(r.isError, true, JSON.stringify(changes)); assert.deepEqual(l, blankLibrary()); }
  const r = libraryTool(l, v, { changes: [{ id: 'v0', folder: 'Garage', state: 'prete' }, { id: 'v1', archived: true }] }, 1);
  assert.equal(r.isError, false); assert.equal(r.dirty, true); assert.equal(r.said, '2 vidéos rangées'); assert.equal(v.length, 2);
  assert.equal(libraryTool(l, v, { changes: [{ id: 'v0', folder: 'Garage' }] }, 2).dirty, undefined, 'déjà fait : rien à annuler');
  assert.match(filmLines(l, v), /1 archived video\(s\) not shown/);
});

test('la dernière vidéo déposée : la plus récente, jamais une archivée', () => {
  const l = blankLibrary(), v = films('A', 'B', 'C'); assert.equal(lastDropped(l, v), undefined);
  l.films = { v0: { dropped: 10, src: 'rush/a.mp4' }, v1: { dropped: 20 }, v2: { dropped: 30, archived: 1 } };
  assert.equal(lastDropped(l, v)?.id, 'v1'); assert.match(filmLines(l, v), /LAST DROPPED BY THE HUMAN: v1 "B"/);
  assert.equal(libraryTool(l, v, { changes: [{ id: 'last', state: 'prete' }] }, 1).isError, false); assert.equal(l.films.v1!.state, 'prete');
});

test('video_list montre le rangement aux IA', () => {
  const l = blankLibrary(), v = films('A'); applyChanges(l, v, [{ id: 'v0', folder: 'Krox' }], 1);
  assert.match(videoTool(v, 'video_list', {}, [], [], undefined, filmLines(l, v)).text, /^VIDEOS:\nv0 "A".*\[folder: Krox\]/);
  assert.ok(MAX_FILMS < 200, 'la liste des fichiers du disque s’arrête à 200');
});

test('le message dit ce qui a été fait', () => {
  assert.equal(changeText([{ id: 'a', state: 'prete' }], 1), '1 vidéo : prête'); assert.equal(changeText([{ id: 'a', archived: true }, { id: 'b', archived: true }], 2), '2 vidéos archivées');
  assert.equal(changeText([{ id: 'a', folder: 'X' }], 1), '1 vidéo dans « X »'); assert.equal(changeText([{ id: 'a', folder: '' }], 1), '1 vidéo sans dossier');
});

test('l’accueil échappe les noms, et n’affiche ni archives ni barre sans raison', () => {
  const l = blankLibrary(), v = films('<img onerror=1>'), s = homeBlank(), o = { error: '', templates: [], busy: '', filed: '' };
  applyChanges(l, v, [{ id: 'v0', folder: '<b>"' }], 1);
  const h = homeHtml(l, v, s, o); assert.doesNotMatch(h, /<img onerror|<b>"/); assert.doesNotMatch(h, /Archives|class="fh-bar"/); assert.doesNotMatch(h, /upprimer/);
  assert.match(homeHtml(blankLibrary(), [], s, o), /Dépose une vidéo ici/);
  s.sel.add('v0'); assert.match(pickHtml(l, s), /1 choisie/); assert.match(pickHtml(l, s), /Archiver/);
});

test('la vignette est prise quand le premier texte est là', () => {
  const v = fromModel('vide', 'x'); assert.equal(thumbTime(v), 0);
  videoTool([v], 'video_edit', { id: v.id, operations: [{ op: 'add', track: 'video', dur: 10 }] }, []); assert.equal(thumbTime(v), 3);
  videoTool([v], 'video_edit', { id: v.id, operations: [{ op: 'add', track: 'texte', text: 'Salut', start: 5, dur: 2 }] }, []); assert.ok(Math.abs(thumbTime(v) - 6.2) < 1e-6);
});
