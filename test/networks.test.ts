import test from 'node:test';
import assert from 'node:assert/strict';
import { countHashtags, deliveryText, formatIssues, textIssues, isNetwork } from '../app/src/networks';
import { draftText, parseDraft, prepareDraft, warnings } from '../app/src/publication';
import { videoTool, type Video } from '../app/src/video';

const probe = (w: number, h: number, d: number) => ({ duration: d, width: w, height: h, size: 5e6, video: true });
test('formats : chaque réseau attend le sien', () => {
  assert.deepEqual(formatIssues('tiktok', { width: 1080, height: 1920, duration: 30 }), []);
  assert.match(formatIssues('tiktok', { width: 1920, height: 1080, duration: 30 })[0], /horizontal.*expects vertical 9:16/);
  assert.deepEqual(formatIssues('shorts', { width: 1080, height: 1080, duration: 30 }), []);
  assert.match(formatIssues('shorts', { width: 1080, height: 1920, duration: 200 })[0], /over the 180s/);
  assert.match(formatIssues('youtube', { width: 1080, height: 1920, duration: 30 })[0], /expects horizontal 16:9/);
  assert.match(formatIssues('reels', { width: 540, height: 960, duration: 30 })[0], /resolution is low/);
  assert.match(formatIssues('reels', { width: 1080, height: 1920, duration: 1 })[0], /under the 3s/);
  assert.ok(isNetwork('reels') && !isNetwork('x'));
});
test('texte : limites et hashtags', () => {
  assert.equal(countHashtags('a #un #deux, #trois-4 b#nope'), 3);
  assert.match(textIssues('reels', 'x'.repeat(2300))[0], /over the 2200/);
  assert.match(textIssues('youtube', 'ok', 't'.repeat(120))[0], /title is 120/);
  assert.match(textIssues('reels', Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' '))[0], /31 hashtags/);
});
test('brouillon : réseau, titre obligatoire sur YouTube, anciens brouillons = TikTok', () => {
  const ok = prepareDraft({ file: 'a.mp4', caption: 'desc #x', network: 'shorts', title: 'Mon titre' }, probe(1080, 1920, 40), 'IA', 1, null);
  assert.ok(typeof ok !== 'string'); if (typeof ok === 'string') return;
  assert.equal(ok.network, 'shorts'); assert.equal(ok.title, 'Mon titre'); assert.deepEqual(warnings(ok), []);
  assert.match(draftText('c01', ok), /on YouTube Shorts[\s\S]*Title \(9\/100\)[\s\S]*ready-to-upload package/);
  assert.match(String(prepareDraft({ file: 'a.mp4', caption: 'd', network: 'youtube' }, probe(1920, 1080, 600), 'IA', 1, null)), /title is required/);
  assert.match(String(prepareDraft({ file: 'a.mp4', caption: 'd', network: 'facebook' }, probe(1920, 1080, 6), 'IA', 1, null)), /network must be one of/);
  assert.match(String(prepareDraft({ file: 'a.mp4', caption: 'x'.repeat(2300), network: 'reels' }, probe(1080, 1920, 20), 'IA', 1, null)), /too long/);
  const old = parseDraft({ file: 'a.mp4', caption: 'c' }); assert.equal(old?.network, 'tiktok'); assert.equal(old?.title, '');
  const re = prepareDraft({ file: 'a.mp4', caption: 'c2' }, probe(1080, 1920, 40), 'IA', 2, ok); assert.ok(typeof re !== 'string' && re.network === 'shorts', 'le réseau du brouillon précédent est gardé');
});
test('video_captions : sur un film vertical, les sous-titres passent la vérification de chaque réseau', () => {
  const l: Video[] = [];
  videoTool(l, 'video_edit', { name: 'S', model: 'vide', operations: [{ op: 'add', track: 'video', fill: '#222222', dur: 8 }] }, []);
  l[0]!.w = 1080; l[0]!.h = 1920;
  assert.equal(videoTool(l, 'video_captions', { id: l[0]!.id, words: [{ t: 0, d: 0.4, w: 'bonjour' }, { t: 0.5, d: 0.4, w: 'à' }, { t: 1, d: 0.4, w: 'tous' }] }, []).isError, false);
  for (const n of ['tiktok', 'reels', 'shorts'] as const) assert.ok(!/texts? sit/.test(deliveryText(l[0]!, n)), n);
});

test('video_deliver : format, texte dans la zone masquée, réseau inconnu', () => {
  const l: Video[] = [];
  videoTool(l, 'video_edit', { name: 'D', model: 'vide', operations: [{ op: 'add', track: 'video', fill: '#222222', dur: 8 }, { op: 'add', track: 'texte', text: 'BAS', start: 0, dur: 3, tag: 'bas', style: 'soustitre' }, { op: 'add', track: 'texte', text: 'haut', start: 0, dur: 3, tag: 'haut', style: 'titre' }] }, []);
  const r = videoTool(l, 'video_deliver', { id: l[0].id, network: 'reels' }, []);
  assert.equal(r.isError, false); assert.match(r.text, /#bas/); assert.ok(!/texts? sit[^\n]*#haut/.test(r.text)); assert.match(r.text, /first shot lasts 8s/); assert.match(r.text, /Upload: Instagram/);
  assert.match(videoTool(l, 'video_deliver', { id: l[0].id, network: 'youtube' }, []).text, /^D for YouTube \(vidéo longue\)/);
  assert.equal(videoTool(l, 'video_deliver', { id: l[0].id, network: 'x' }, []).isError, true);
  assert.equal(videoTool(l, 'video_deliver', { id: 'zz', network: 'reels' }, []).isError, true);
  assert.ok(deliveryText(l[0], 'tiktok').length > 0);
});
