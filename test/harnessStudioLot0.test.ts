import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMark, fromModel, parseVideos, videoTool, type Video } from '../app/src/video';
import { mediaListText, matchMedia, unknownPathReason, type MediaInfo } from '../app/src/mediaList';
import { setSource } from '../app/src/mediaSource';
import { findMark, markersText } from '../app/src/studioMarks';
import { agentsOf, changeText, filterJournal, isStudioTool, journalLine, makeEntry, parseJournal, shortHash, summarizeArgs } from '../app/src/studioJournal';
import { clearStudioDirCache, loadStudioDir, nestedNotice, studioInfo, studioRoot, studioTarget } from '../app/src/studioDir';
import { kindOf } from '../app/src/rights';

const info = (total: number, kept: number, extra: Partial<MediaInfo> = {}): MediaInfo => ({ total, truncated: total > kept, folders: [{ dir: 'medias', count: 2 }, { dir: 'rendus', count: total - 2 }], ...extra });

/* ---------- 2. listes de médias honnêtes ---------- */
test('video_list : total réel, dossiers, et la troncature est dite avec un moyen de filtrer', () => {
  const media = Array.from({ length: 450 }, (_, i) => `projets/a/${i}.png`);
  const out = videoTool([], 'video_list', {}, media, [], info(450, 450));
  assert.match(out.text, /450 file\(s\) in total/);
  assert.match(out.text, /FOLDERS \(media count\): medias\/ 2, rendus\/ 448/);
  assert.match(out.text, /250 more not shown \(showing 1-200 of 450\)/);
  assert.match(out.text, /dir="<folder>", type=.*q=.*offset=200/);
  const page2 = videoTool([], 'video_list', { offset: 200, limit: 300 }, media, [], info(450, 450));
  assert.match(page2.text, /projets\/a\/449\.png/);
  assert.doesNotMatch(page2.text, /more not shown/);
});

test('video_list : rendus/ et sons/ sortent, filtres dossier, type et texte', () => {
  const media = ['medias/a.mp4', 'rendus/v3.mp4', 'rendus/vue.png', 'sons/voix.wav', 'projets/x/y/z/deep.png'];
  assert.deepEqual(matchMedia(media, { dir: 'rendus' }).rows, ['rendus/v3.mp4', 'rendus/vue.png']);
  assert.deepEqual(matchMedia(media, { dir: '/rendus/' }).rows, ['rendus/v3.mp4', 'rendus/vue.png']);
  assert.deepEqual(matchMedia(media, { type: 'audio' }).rows, ['sons/voix.wav']);
  assert.deepEqual(matchMedia(media, { q: 'DEEP' }).rows, ['projets/x/y/z/deep.png']);
  assert.ok(matchMedia(media, { type: 'texte' }).error);
  const t = mediaListText(media, info(5, 5), { dir: 'rendus', type: 'video' });
  assert.match(t, /1 match your filter/); assert.match(t, /rendus\/v3\.mp4/); assert.doesNotMatch(t, /vue\.png/);
});

test('video_list : un plafond mémoire est signalé, jamais caché', () => {
  const t = mediaListText(['a.png'], { total: 30000, truncated: true, folders: [] }, {});
  assert.match(t, /30000 file\(s\) in total/); assert.match(t, /WARNING: the folder holds 30000 media files but only 1 are kept/);
  assert.match(mediaListText(['a.png'], { total: 500000, truncated: true, capped: true, folders: [] }, {}), /500000\+/);
});

test('« unknown media path » dit la vraie cause', () => {
  const known = ['medias/clip.mp4', 'Studio/medias/v3.mp4'];
  assert.match(unknownPathReason('clip.mp4', known), /file of that name is at: medias\/clip\.mp4/);
  assert.match(unknownPathReason('../x.mp4', known), /not a path inside the Studio folder/);
  assert.match(unknownPathReason('C:/x.mp4', known), /not a path inside the Studio folder/);
  assert.match(unknownPathReason('notes.txt', known), /\.txt is not a media type/);
  assert.match(unknownPathReason('medias/absent.mp4', known), /does not exist in the Studio folder \(2 media checked, at any depth\)/);
  assert.match(unknownPathReason('medias/absent.mp4', known, { total: 30000, truncated: true, folders: [] }), /list is capped/);
  assert.match(unknownPathReason('', known), /needs a "path"/);
  const r = setSource([], { path: 'medias/absent.mp4', origin: 'own' }, known, 'IA', 1);
  assert.equal(r.isError, true); assert.match(r.text, /^unknown media path: .*does not exist/);
  assert.equal(setSource([], { path: 'medias/clip.mp4', origin: 'own' }, known, 'IA', 1).isError, false);
});

/* ---------- 3. repères unifiés ---------- */
const filmWithMarks = (): Video[] => {
  const list: Video[] = []; videoTool(list, 'video_edit', { name: 'V', model: 'vide' }, []);
  const m = addMark(list[0], 0.9, 11.1, 'transition trop rapide'); addMark(list[0], 13.4, 15.5, 'blanc trop long');
  assert.equal(m.tag, 'passage-1'); return list;
};

test('repères : marker_list lit les passages surlignés de tous les films, avec leur réponse', () => {
  const list = filmWithMarks(); const id = list[0].id;
  const t = markersText(list);
  assert.match(t.text, new RegExp(`${id}#passage-1 film "V" 0:00.9 → 0:11.1 : transition trop rapide`));
  assert.match(t.text, /passage-2/);
  assert.equal(markersText(list, 'inconnu').isError, true);
  assert.match(markersText([]).text, /No marked passage/);
  // Le même passage est dans video_read : un seul système.
  assert.match(videoTool(list, 'video_read', { id }, []).text, /#passage-1 0\.9s → 11\.1s note="transition trop rapide"/);
});

test('repères : répondre passe par video_edit, la réponse se relit, resolve retire le passage', () => {
  const list = filmWithMarks(); const id = list[0].id;
  const hit = findMark(list, `${id}#passage-2`); assert.ok(typeof hit !== 'string');
  assert.equal((hit as { tag: string }).tag, 'passage-2');
  assert.ok(typeof findMark(list, 'passage-2') !== 'string', 'étiquette seule acceptée si unique');
  assert.match(String(findMark(list, 'rien')), /Unknown marker/);
  const r = videoTool(list, 'video_edit', { id, operations: [{ op: 'reply', tag: 'passage-2', text: 'Couper 0,8 s ici' }] }, []);
  assert.equal(r.isError, false); assert.equal(r.dirty, true);
  assert.match(markersText(list).text, /reply already given: Couper 0,8 s ici/);
  assert.match(videoTool(list, 'video_read', { id }, []).text, /reply="Couper 0,8 s ici"/);
  assert.equal(videoTool(list, 'video_edit', { id, operations: [{ op: 'reply', tag: 'passage-9', text: 'x' }] }, []).isError, true);
  assert.equal(videoTool(list, 'video_edit', { id, operations: [{ op: 'reply', tag: 'passage-1', text: '  ' }] }, []).isError, true);
  // La réponse survit à l'enregistrement et à la relecture.
  const back = parseVideos(JSON.stringify(list));
  assert.equal(back[0].marks?.find((m) => m.tag === 'passage-2')?.reply, 'Couper 0,8 s ici');
  assert.equal(videoTool(list, 'video_edit', { id, operations: [{ op: 'resolve', tag: 'passage-2' }] }, []).isError, false);
  assert.doesNotMatch(markersText(list).text, /passage-2/);
});

test('repères : ambiguïté entre deux films signalée', () => {
  const list: Video[] = [];
  for (const n of ['A', 'B']) { videoTool(list, 'video_edit', { name: n, model: 'vide' }, []); addMark(list[0], 1, 2, n); }
  assert.match(String(findMark(list, 'passage-1')), /matches 2 passages/);
  assert.ok(typeof findMark(list, `${list[0].id}#passage-1`) !== 'string');
});

/* ---------- 4. journal d'activité des IA ---------- */
test('journal : une ligne par appel, qui/quoi/quand/film/version avant', () => {
  const e = makeEntry({ tool: 'video_edit', args: { id: 'v1', operations: [{ op: 'add' }, { op: 'add' }, { op: 'update' }] }, client: 'claude-code 2.1', now: 1000 }, { text: 'Done', isError: false, meta: { film: 'v1', filmName: 'Mon film', touched: ['a', 'b'], versionBefore: 3, hashBefore: shortHash('x'), hashAfter: shortHash('y') } });
  assert.equal(e.who, 'claude-code'); assert.equal(e.kind, 'propose'); assert.equal(e.ok, true);
  assert.match(e.summary, /^video_edit 3 operation\(s\): add×2, update id=v1/);
  const line = journalLine(e);
  assert.ok(!line.includes('\n') && line.length <= 3900);
  const [back] = parseJournal([line]);
  assert.deepEqual(back, e);
  assert.match(changeText(back), /film modifié · état d’avant gardé : version 3/);
  assert.equal(changeText({ ...back, hashAfter: back.hashBefore }), 'film inchangé · état d’avant gardé : version 3');
  assert.equal(changeText({ ...back, ok: false }), 'refusé ou en échec');
  assert.equal(changeText({ ...back, hashBefore: undefined, hashAfter: undefined, versionBefore: undefined, kind: 'read' }), 'lecture');
});

test('journal : lecture tolérante, filtre par IA, filtre « changements »', () => {
  const mk = (who: string, tool: string, meta = {}, ok = true) => journalLine(makeEntry({ tool, args: {}, client: who, now: 5 }, { text: ok ? 'ok' : 'refusé', isError: !ok, meta }));
  const lines = [mk('claude', 'video_read'), 'pas du json', '{"t":"x"}', '[]', mk('codex', 'video_edit', { film: 'f', hashBefore: 'a', hashAfter: 'b' }), mk('codex', 'video_edit', { film: 'f', hashBefore: 'a', hashAfter: 'a' }), mk('claude', 'poster_propose', { created: true }), mk('claude', 'video_edit', {}, false)];
  const es = parseJournal(lines);
  assert.equal(es.length, 5);
  assert.deepEqual(agentsOf(es), ['claude', 'codex']);
  assert.equal(filterJournal(es, 'codex').length, 2);
  assert.equal(filterJournal(es, '').length, 5);
  assert.equal(filterJournal(es, '', true).length, 2);
  assert.equal(es.find((e) => !e.ok)?.error, 'refusé');
});

test('journal : une ligne géante est réduite, les contrôles et les retours à la ligne disparaissent', () => {
  const e = makeEntry({ tool: 'video_edit', args: { id: 'v', text: 'x'.repeat(5000) + '\n\u0001' }, client: 'a\nb', now: 1 }, { text: 'e'.repeat(9000), isError: true, meta: { touched: Array.from({ length: 200 }, (_, i) => `t${i}`) } });
  const line = journalLine(e);
  assert.ok(line.length <= 3900 && !line.includes('\n'));
  assert.equal(parseJournal([line])[0].who, 'a');
  assert.ok(summarizeArgs('x', { id: 'a'.repeat(500) }).length <= 300);
  assert.equal(summarizeArgs('studio_check', {}), 'studio_check');
});

test('journal : seuls les outils du Studio sont journalisés', () => {
  for (const t of ['video_edit', 'video_read', 'poster_propose', 'marker_list', 'marker_reply', 'media_source', 'sfx_make', 'studio_check']) assert.ok(isStudioTool(t), t);
  for (const t of ['ask', 'task_create', 'propose_edit', 'message_post']) assert.ok(!isStudioTool(t), t);
  assert.equal(kindOf('studio_check'), 'read'); assert.equal(kindOf('marker_list'), 'read'); assert.equal(kindOf('marker_reply'), 'propose');
  assert.notEqual(shortHash('a'), shortHash('b')); assert.equal(shortHash('a'), shortHash('a'));
});

/* ---------- 1. dossier unique ---------- */
test('dossier du Studio : un seul, connu du moteur, jamais l’espace courant sur le bureau', async () => {
  clearStudioDirCache();
  assert.equal(studioTarget(true, 'C:/espace'), null, 'bureau, dossier pas encore connu : rien ne se crée dans un espace');
  assert.deepEqual(studioTarget(false, 'demo'), { root: 'demo', disk: false });
  const calls: string[] = [];
  const invoke = async (c: string): Promise<unknown> => {
    calls.push(c);
    if (c === 'studio_dir_get') return { dir: 'C:/Users/x/Documents/Studio', exists: true, nested: 'C:/Users/x/Documents/Studio/Studio' };
    throw new Error(c);
  };
  assert.equal(await loadStudioDir(undefined), null);
  const i = await loadStudioDir(invoke); await loadStudioDir(invoke);
  assert.equal(calls.filter((c) => c === 'studio_dir_get').length, 1, 'une seule demande');
  assert.equal(i?.dir, 'C:/Users/x/Documents/Studio'); assert.equal(studioRoot(), 'C:/Users/x/Documents/Studio');
  assert.deepEqual(studioTarget(true, 'C:/espace'), { root: 'C:/Users/x/Documents/Studio', disk: true });
  assert.match(nestedNotice(studioInfo()), /rien n'a été déplacé/);
  clearStudioDirCache();
  assert.equal(await loadStudioDir(async () => { throw new Error('non'); }), null);
});

test('un film de l’ancien schéma reste lisible : son chemin « Studio/medias/… » est un média comme un autre', () => {
  const list: Video[] = []; videoTool(list, 'video_edit', { name: 'V', model: 'vide', operations: [{ op: 'add', track: 'video', tag: 'v3', src: 'Studio/medias/vaultimate-presentation-v3.mp4', dur: 34.5 }] }, []);
  assert.equal(list[0].blocks.find((b) => b.tag === 'v3')?.src, 'Studio/medias/vaultimate-presentation-v3.mp4');
  const f = fromModel('vide', 'x'); assert.ok(f.id);
});

test('onglet journal : liste lisible, noms échappés, filtre par IA, avertissement Studio/Studio', async () => {
  const { journalHtml } = await import('../app/src/studioJournalView');
  const es = parseJournal([
    journalLine(makeEntry({ tool: 'video_edit', args: { id: 'v1' }, client: '<b>claude</b>', now: Date.UTC(2026, 11, 12, 10, 0, 0) }, { text: 'ok', isError: false, meta: { film: 'v1', filmName: '<i>Film</i>', touched: ['a'], versionBefore: 2, hashBefore: 'a', hashAfter: 'b' } })),
    journalLine(makeEntry({ tool: 'video_read', args: { id: 'v1' }, client: 'codex', now: Date.UTC(2026, 11, 12, 11, 0, 0) }, { text: 'ok', isError: false })),
  ]);
  const info = { dir: 'C:/Studio', exists: true, nested: 'C:/Studio/Studio' };
  const h = journalHtml({ entries: es, who: '', onlyChanges: false, info, check: '', error: '', busy: false });
  assert.doesNotMatch(h, /<b>claude<\/b>/); assert.match(h, /&lt;b&gt;claude&lt;\/b&gt;/); assert.match(h, /&lt;i&gt;Film&lt;\/i&gt;/);
  assert.match(h, /version 2/); assert.match(h, /rien n&#39;a été déplacé|rien n'a été déplacé/); assert.match(h, /2 appel\(s\)/);
  assert.match(journalHtml({ entries: es, who: 'codex', onlyChanges: false, info, check: '', error: '', busy: false }), /1 sur 2 appel|1 appel\(s\)/);
  assert.match(journalHtml({ entries: [], who: '', onlyChanges: false, info: null, check: '', error: '', busy: false }), /application de bureau/);
});
