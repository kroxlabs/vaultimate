import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILM_ID, UsageError, applyFilters, buildFilm, parseCall, parseCurve, parseFilm, parseFilters, parseValue } from '../app/cli/studio';
import { helpTool, listTools, runSteps } from '../app/cli/studioRun';

const known: Record<string, number> = { 'rush/a.mp4': 30, 'rush/b.mp4': 12, 'sons/m.wav': 200 };
const durationOf = async (p: string): Promise<number | null> => known[p] ?? null;

test('les options d\'une entrée s\'appliquent au -i suivant, comme avec ffmpeg', () => {
  const f = parseFilm(['-ss', '5', '-t', '12', '-vf', 'grade=cinema', '-i', 'rush/a.mp4', '-an', '-i', 'rush/b.mp4', '-name', 'Essai', '-platform', 'tiktok', '-view', '0:02']);
  assert.equal(f.inputs.length, 2);
  assert.deepEqual([f.inputs[0]!.ss, f.inputs[0]!.t, f.inputs[0]!.vf], [5, 12, 'grade=cinema']);
  assert.deepEqual([f.inputs[1]!.ss, f.inputs[1]!.mute], [undefined, true]);
  assert.equal(f.name, 'Essai'); assert.equal(f.view, 2); assert.equal(f.platform, 'tiktok');
});

test('erreurs d\'usage claires', () => {
  assert.throws(() => parseFilm([]), /au moins une entrée/);
  assert.throws(() => parseFilm(['-i', 'a.mp4', '-t', '5']), /AVANT leur -i/);
  assert.throws(() => parseFilm(['-zzz', '1', '-i', 'a.mp4']), /Option inconnue/);
  assert.throws(() => parseFilm(['-ss', 'abc', '-i', 'a.mp4']), /secondes/);
  assert.throws(() => parseFilm(['-i']), /attend une valeur/);
  assert.throws(() => parseFilm(['a.mp4']), UsageError);
});

test('filtres : chaîne, grade, courbe, table de couleurs, mouvement, transition', () => {
  assert.deepEqual(parseFilters('grade=cinema, curve=0/0:0.5/0.6:1/1'), [{ name: 'grade', args: ['cinema'] }, { name: 'curve', args: ['0/0', '0.5/0.6', '1/1'] }]);
  const b = applyFilters('grade=cinema:contrast=1.1,curve=0/0:0.5/0.62:1/1,lut=looks/a.cube:0.8,motion=zoom-avant,transition=fade:0.4,speed=1.5,reframe,fx=pulse+flash,tag=intro', 'video');
  assert.deepEqual(b.fields.grade, { preset: 'cinema', contrast: 1.1, curve: [[0, 0], [0.5, 0.62], [1, 1]] });
  assert.equal(b.fields.lut, 'looks/a.cube'); assert.equal(b.fields.lutmix, 0.8);
  assert.equal(b.fields.motion, 'zoom-avant'); assert.deepEqual(b.fields.transition, { name: 'fade', dur: 0.4 });
  assert.equal(b.fields.speed, 1.5); assert.deepEqual(b.fields.fx, ['pulse', 'flash']); assert.equal(b.fields.tag, 'intro'); assert.equal(b.reframe, true);
  assert.throws(() => applyFilters('flou=3', 'video'), /Filtre « flou » inconnu/);
  assert.throws(() => applyFilters('grade=bizarre=3', 'video'), /réglage « bizarre »/);
  assert.throws(() => parseCurve(['0.5']), /n'est pas un point/);
  assert.deepEqual(applyFilters('volume=0.3,voice,tag=voix', 'son'), { fields: { volume: 0.3, tag: 'voix' }, reframe: false, voice: true });
});

test('le film : plans, son, légendes, recadrage, ducking, contrôle, vue', async () => {
  const film = parseFilm(['-ss', '5', '-t', '12', '-vf', 'grade=cinema,reframe', '-i', 'rush/a.mp4', '-i', 'rush/b.mp4', '-af', 'volume=1,voice,tag=voix', '-i', 'sons/m.wav',
    '-captions', 'mots.json', '-captions_mode', 'karaoke', '-loudness', '-14', '-platform', 'tiktok', '-sheet', '6', '-name', 'Essai']);
  const steps = await buildFilm(film, durationOf, [{ w: 'Salut', t: 0.2 }]);
  assert.deepEqual(steps.map((s) => s.tool), ['video_edit', 'video_captions', 'video_reframe', 'video_edit', 'video_platform_check', 'video_sheet']);
  const ops = (steps[0]!.args as { operations: Record<string, unknown>[] }).operations;
  assert.equal(steps[0]!.makes, true); assert.equal(steps[0]!.args.name, 'Essai'); assert.equal(steps[0]!.args.model, 'vide');
  assert.deepEqual([ops[0]!.src, ops[0]!.from, ops[0]!.dur, ops[0]!.tag], ['rush/a.mp4', 5, 12, 'v1']);
  assert.deepEqual([ops[1]!.src, ops[1]!.dur], ['rush/b.mp4', 12], 'durée lue dans le Studio, moins le début');
  assert.deepEqual([ops[2]!.track, ops[2]!.tag, ops[2]!.dur], ['son', 'voix', 24], 'le son ne dépasse pas le film');
  assert.deepEqual(steps[2]!.args, { id: FILM_ID, tag: 'v1', apply: true });
  assert.deepEqual((steps[3]!.args as { operations: unknown[] }).operations, [{ op: 'film', ducking: { voice: 'voix' }, loudness: -14 }]);
});

test('durée inconnue : on demande -t, jamais de durée inventée', async () => {
  await assert.rejects(buildFilm(parseFilm(['-i', 'rush/inconnu.mp4']), durationOf), /ajoute -t/);
  await assert.rejects(buildFilm(parseFilm(['-t', '3', '-i', 'a.txt']), durationOf), /non pris en charge/);
  const steps = await buildFilm(parseFilm(['-t', '4', '-i', 'img/a.png', '-an', '-i', 'rush/b.mp4', '-duck', '-i', 'sons/m.wav']), durationOf);
  assert.equal(steps.length, 2);
});

test('appel direct : clé=valeur, JSON, fichiers', () => {
  const read = (f: string): string => (f === 'mots.json' ? '[{"w":"a","t":1}]' : 'bonjour');
  assert.deepEqual(parseCall(['video_view', 'id=v1', 't=2.5', 'frames=shots', '--n', '6', 'list=[1,2]', 'words=@mots.json', 'txt=@t.txt'], read).args,
    { id: 'v1', t: 2.5, frames: 'shots', n: 6, list: [1, 2], words: [{ w: 'a', t: 1 }], txt: 'bonjour' });
  assert.deepEqual(parseCall(['x', '--json', '{"a":1}', 'b=true']).args, { a: 1, b: true });
  assert.equal(parseValue('12abc'), '12abc'); assert.equal(parseValue('{pas json}'), '{pas json}');
  assert.throws(() => parseCall([]), /Quel outil/);
  assert.throws(() => parseCall(['x', 'oups']), /clé=valeur/);
});

test('étapes : l\'identifiant du film est repris, l\'erreur arrête tout', async () => {
  const seen: [string, unknown][] = [], said: string[] = [];
  const app = { call: async (tool: string, args: Record<string, unknown>) => { seen.push([tool, args.id]); return tool === 'video_edit' && !args.id ? { text: 'Done.\nvabc12 "Essai" 1080x1920, 5s', isError: false } : { text: tool === 'video_sheet' ? 'boum' : 'ok', isError: tool === 'video_sheet', images: 1 }; } };
  const code = await runSteps(app, [{ tool: 'video_edit', makes: true, args: {} }, { tool: 'video_captions', args: { id: FILM_ID, words: [{ id: FILM_ID }] } }, { tool: 'video_sheet', args: { id: FILM_ID } }, { tool: 'video_view', args: { id: FILM_ID } }], (l) => said.push(l));
  assert.equal(code, 1); assert.deepEqual(seen, [['video_edit', undefined], ['video_captions', 'vabc12'], ['video_sheet', 'vabc12']], 'rien après l\'erreur');
  assert.ok(said.some((l) => l.includes('image(s)')));
});

test('liste et aide des outils du Studio', () => {
  const tools = [{ name: 'video_view', description: 'Look at a frame of a film. More text here.', inputSchema: { properties: { id: { type: 'string' }, t: { type: 'number', description: 'Instant in seconds.' } }, required: ['id'] } }, { name: 'ask', description: 'Question.', inputSchema: {} }];
  assert.deepEqual(listTools(tools as never), ['video_view — Look at a frame of a film.']);
  assert.deepEqual(listTools(tools as never, 'zzz'), []);
  const h = helpTool(tools as never, 'video_view').join('\n');
  assert.match(h, /id \(obligatoire\) : string/); assert.match(h, /t : number — Instant in seconds\./);
  assert.match(helpTool(tools as never, 'nope')[0]!, /inconnu/);
});
