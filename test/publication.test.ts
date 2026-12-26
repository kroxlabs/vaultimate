import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftText, formProblems, parseDraft, prepareDraft, warnings, type Creator } from '../app/src/publication';
import { action, blank, handle, parse, serialize } from '../app/src/plugins/marketing';

const probe = { duration: 12, width: 1080, height: 1920, size: 5_000_000, video: true };
const ok = { id: 'x', file: 'Studio/projets/reel/exports/reel.mp4', caption: 'Salut #fyp' };

test('brouillon : fichier, légende, réglages ; rien n\'est envoyé', () => {
  const d = prepareDraft({ ...ok, aigc: true, privacy: 'SELF_ONLY' }, probe, 'claude-code', 5, null) as ReturnType<typeof parseDraft>;
  assert.ok(d); assert.equal(d!.state, 'prepared'); assert.equal(d!.privacy, 'SELF_ONLY'); assert.equal(d!.aigc, true); assert.equal(d!.size, 5_000_000); assert.equal(d!.by, 'claude-code');
  assert.deepEqual(parseDraft(JSON.parse(JSON.stringify(d))), d);
  assert.match(draftText('c1', d!), /Nothing is sent to TikTok until the human/);
});
test('refus : fichier, légende, confidentialité, déjà publié', () => {
  assert.match(prepareDraft({ ...ok, file: 'a.txt' }, probe, 'x', 1, null) as string, /file must be/);
  assert.match(prepareDraft({ ...ok, caption: '' }, probe, 'x', 1, null) as string, /caption is required/);
  assert.match(prepareDraft({ ...ok, caption: 'x'.repeat(2300) }, probe, 'x', 1, null) as string, /too long/);
  assert.match(prepareDraft({ ...ok, privacy: 'TOUS' }, probe, 'x', 1, null) as string, /privacy must be/);
  assert.match(prepareDraft(ok, { ...probe, video: false }, 'x', 1, null) as string, /no video stream/);
  const done = parseDraft({ file: 'a.mp4', state: 'published' })!; assert.match(prepareDraft(ok, probe, 'x', 1, done) as string, /already been published/);
  assert.match(prepareDraft(ok, probe, 'x', 1, { ...done, state: 'sending' }) as string, /being sent/);
});
test('avertissements : horizontal, trop court, étiquette IA absente', () => {
  const d = prepareDraft(ok, { ...probe, width: 1920, height: 1080, duration: 2 }, 'x', 1, null) as NonNullable<ReturnType<typeof parseDraft>>;
  const w = warnings(d).join(' '); assert.match(w, /horizontal/); assert.match(w, /under the 3s minimum/); assert.match(w, /aigc is false/);
});
test('formulaire : l\'humain doit choisir, parmi ce que TikTok permet, et accepter', () => {
  const d = prepareDraft(ok, probe, 'x', 1, null) as NonNullable<ReturnType<typeof parseDraft>>;
  const c: Creator = { privacy_level_options: ['SELF_ONLY', 'MUTUAL_FOLLOW_FRIENDS'], max_video_post_duration_sec: 10 };
  assert.deepEqual(formProblems(d, c, '', 'ok', false).sort(), ['accepte la déclaration de TikTok', 'choisis qui peut voir la vidéo', 'la vidéo dépasse les 10 s permises pour ce compte'].sort());
  assert.match(formProblems(d, c, 'PUBLIC_TO_EVERYONE', 'ok', true).join(), /pas permis pour ce compte/);
  assert.deepEqual(formProblems(d, { ...c, max_video_post_duration_sec: 60 }, 'SELF_ONLY', 'ok', true), []);
  assert.match(formProblems({ ...d, brandContent: true }, { privacy_level_options: ['SELF_ONLY'] }, 'SELF_ONLY', 'ok', true).join(), /contenu de marque ne peut pas être privé/);
});
test('plugin : publish_prepare, état après publication par l\'humain, jamais par l\'IA', () => {
  const s = blank(); handle(s, 'content_add', { hook: 'H', title: 'T', format: 'montage', platforms: ['reels'] }, 'humain', 1); const id = s.pieces[0].id;
  assert.equal(handle(s, 'publish_prepare', { ...ok, id, _probe: probe }, 'claude-code', 2).isError, true, 'pièce encore proposée');
  s.pieces[0].status = 'monté';
  assert.equal(handle(s, 'publish_prepare', { ...ok, id }, 'claude-code', 2).isError, true, 'sans sondage du Studio');
  const r = handle(s, 'publish_prepare', { ...ok, id, _probe: probe }, 'claude-code', 2); assert.ok(!r.isError, r.text); assert.ok(s.pieces[0].platforms.includes('tiktok'));
  assert.equal(s.pieces[0].status, 'monté'); assert.equal(handle(s, 'content_update', { id, status: 'publié' }, 'claude-code', 3).isError, true, 'publier reste à l\'humain');
  assert.match(handle(s, 'publish_read', { id }, 'x', 3).text, /Nothing is sent/);
  assert.equal(parse(serialize(s)).pieces[0].pub?.file, ok.file);
  assert.equal(action(s, 'pub_state', id, 10, JSON.stringify({ state: 'sending', publishId: 'p1' })), true); assert.equal(s.pieces[0].status, 'monté');
  action(s, 'pub_state', id, Date.parse('2026-12-11T10:00:00Z'), JSON.stringify({ state: 'published', publishId: 'p1', postId: '123' }));
  assert.equal(s.pieces[0].status, 'publié'); assert.equal(s.pieces[0].pub?.postId, '123'); assert.equal(s.pieces[0].published, '2026-12-11');
  assert.equal(action(s, 'pub_clear', id, 11, ''), false, 'une publication faite ne s\'écarte pas');
  action(s, 'pub_metrics', id, 12, JSON.stringify({ views: 500, likes: 20 })); assert.equal(s.pieces[0].metrics?.views, 500); assert.equal(s.pieces[0].metricsBy, 'TikTok');
});
