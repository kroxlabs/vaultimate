import test from 'node:test';
import assert from 'node:assert/strict';
import { videoTool, fromModel, type Video } from '../app/src/video';
import { captionBlocks, parseWords, plainText } from '../app/src/videoCaptions';

const words = [{ w: 'Salut', t: 0.2, end: 0.5 }, { w: 'tout', t: 0.55, end: 0.8 }, { w: 'le', t: 0.85, end: 0.95 }, { w: 'monde.', t: 1, end: 1.4 }, { w: 'Voici', t: 2.5, end: 2.9 }, { w: 'la', t: 2.95, end: 3.1 }, { w: 'suite', t: 3.15, end: 3.6 }];
const film = (): Video[] => { const l: Video[] = []; videoTool(l, 'video_edit', { name: 'F', model: 'vide' }, []); return l; };

test('phrases coupées sur la ponctuation et les pauses', () => {
  const b = captionBlocks(words, { mode: 'phrase', per: 4, style: 'soustitre', replace: false });
  assert.deepEqual(b.map((x) => x.text), ['Salut tout le monde.', 'Voici la suite']);
  assert.equal(b[0].start, 0.2);
  assert.ok((b[0].dur as number) >= 1.2 && (b[0].dur as number) < 1.6);
});
test('mode mot : un mot en majuscules par bloc', () => {
  const b = captionBlocks(words, { mode: 'mot', per: 3, style: 'titre', replace: false });
  assert.equal(b.length, 7); assert.equal(b[0].text, 'SALUT');
});
test('parseWords : erreurs claires, texte réparti', () => {
  assert.match(String(parseWords({ words: [{ w: 'a' }] })), /needs/);
  assert.match(String(parseWords({ words: [{ w: 'a', t: 2 }, { w: 'b', t: 1 }] })), /time order/);
  const w = parseWords({ text: 'un deux trois quatre', from: 0, to: 4 }); assert.ok(Array.isArray(w)); assert.equal((w as { t: number }[])[2].t, 2);
});
test('video_captions : crée, refuse un doublon, remplace, localité', () => {
  const l = film(); const id = l[0].id;
  const r = videoTool(l, 'video_captions', { id, words, per: 4 }, []);
  assert.equal(r.isError, false); assert.equal(r.dirty, true);
  assert.equal(l[0].blocks.filter((b) => b.track === 'texte' && b.tag.startsWith('sub')).length, 2);
  assert.equal(videoTool(l, 'video_captions', { id, words }, []).isError, true);
  const again = videoTool(l, 'video_captions', { id, words, mode: 'mot', replace: true }, []);
  assert.equal(again.isError, false);
  assert.equal(l[0].blocks.filter((b) => b.tag.startsWith('sub')).length, 7);
  assert.equal(videoTool(l, 'video_captions', { id: 'x', words }, []).isError, true);
  assert.equal(videoTool(l, 'video_captions', { id, words: [{ w: 'a', t: -1 }] }, []).isError, true);
});

test("op film duck : réglage du film, transmis au moteur seulement avec un son ajouté", async () => {
  const { renderSpec } = await import('../app/src/video');
  const l = film(); const id = l[0].id;
  assert.equal(videoTool(l, 'video_edit', { id, operations: [{ op: 'film' }] }, []).isError, true);
  videoTool(l, 'video_edit', { id, operations: [{ op: 'add', track: 'video', fill: '#112233', dur: 3 }, { op: 'add', track: 'son', src: 'm.mp3', dur: 3 }, { op: 'film', duck: true }] }, ['m.mp3']);
  assert.equal(l[0].duck, true);
  const spec = renderSpec(l[0], () => true, () => ({ png: '', x: 0, y: 0 }), 'x', '') as Record<string, unknown>;
  assert.equal(spec.duck, true);
  videoTool(l, 'video_edit', { id, operations: [{ op: 'film', duck: false }] }, []);
  assert.equal(l[0].duck, undefined);
});

test('karaoké : un bloc par mot, mot en valeur, lecture mesurée sur le mot neuf', async () => {
  const { measureVideo } = await import('../app/src/videoMeasure');
  const { plainText, hlWord } = await import('../app/src/videoCaptions');
  const b = captionBlocks(words, { mode: 'karaoke', per: 4, style: 'soustitre', hl: '#00ff88', replace: false });
  assert.equal(b.length, 7);
  assert.equal(b[0].text, '[[Salut]] tout le monde.'); assert.equal(b[2].text, 'Salut tout [[le]] monde.');
  assert.equal(b[0].start, 0.2); assert.equal(b[1].start, 0.55); assert.equal(b[0].hl, '#00ff88');
  assert.equal(plainText('Salut tout [[le]] monde.'), 'Salut tout le monde.'); assert.equal(hlWord('a [[b]] c'), 'b');
  const l = film(); const id = l[0].id;
  videoTool(l, 'video_edit', { id, operations: [{ op: 'add', track: 'video', fill: '#000000', dur: 4 }] }, []);
  const r = videoTool(l, 'video_captions', { id, words, mode: 'karaoke', per: 4, hl: '#00ff88' }, []);
  assert.equal(r.isError, false, r.text);
  const sub = l[0].blocks.filter((x) => x.tag.startsWith('sub')); assert.equal(sub.length, 7); assert.equal(sub[0].hl, '#00ff88');
  const m = measureVideo(l[0]); assert.ok(m.texts.every((t) => t.cps < 30 && !t.text.includes('[[')));
});

test('karaoké : les mots déjà dits prennent leur propre couleur, les autres gardent celle du texte', () => {
  const b = captionBlocks(words, { mode: 'karaoke', per: 4, style: 'soustitre', hl: '#00ff88', past: '#888888', replace: false });
  assert.equal(b[0].text, '[[Salut]] tout le monde.');
  assert.equal(b[2].text, '{{Salut}} {{tout}} [[le]] monde.');
  assert.equal(b[2].past, '#888888');
  const sans = captionBlocks(words, { mode: 'karaoke', per: 4, style: 'soustitre', hl: '#00ff88', replace: false });
  assert.equal(sans[2].text, 'Salut tout [[le]] monde.', 'sans couleur des mots dits : comme avant');
  assert.equal(sans[2].past, undefined);
});

test('karaoké : la couleur des mots dits arrive jusqu’au bloc, et les repères ne s’affichent pas', () => {
  const l = film(); const id = l[0].id;
  const r = videoTool(l, 'video_captions', { id, words, mode: 'karaoke', per: 4, hl: '#00ff88', past: '#888888' }, []);
  assert.equal(r.isError, false);
  const subs = l[0].blocks.filter((x) => x.track === 'texte');
  assert.ok(subs.length >= 4 && subs.every((x) => x.past === '#888888'));
  assert.equal(plainText('{{Salut}} {{tout}} [[le]] monde.'), 'Salut tout le monde.');
});

test('export : les légendes simples vont dans une seule piste, un calque par texte pour les autres', async () => {
  const { renderSpec, MAX_TEXTS, MAX_CAPTIONS } = await import('../app/src/video');
  const l = film(); const id = l[0].id;
  const many = Array.from({ length: 450 }, (_, i) => ({ w: `m${i}`, t: i * 0.3, end: i * 0.3 + 0.25 }));
  assert.equal(videoTool(l, 'video_captions', { id, words: many.slice(0, 450), mode: 'karaoke', per: 4 }, []).isError, false, 'plus de 400 blocs de karaoké sont permis');
  const added = videoTool(l, 'video_edit', { id, operations: [{ op: 'add', track: 'texte', tag: 'titre', text: 'Bonjour', start: 0, dur: 2 }] }, []); assert.equal(added.isError, false, added.text);
  let bands = 0;
  const spec = renderSpec(l[0], () => true, () => ({ png: 'T', x: 0, y: 0 }), 'x', '', undefined, (blocks) => { bands = blocks.length; return { y: 1500, gap: 'G', lines: blocks.map((b) => ({ png: 'S', start: b.start, end: b.start + b.dur })) }; }) as Record<string, unknown>;
  assert.equal(bands, 450);
  assert.equal((spec.overlays as unknown[]).length, 1, 'seul le titre est un calque');
  const subs = spec.subs as { y: number; lines: unknown[] }[];
  assert.equal(subs.length, 1); assert.equal(subs[0]!.lines.length, 450); assert.equal(subs[0]!.y, 1500);
  // sans piste de légendes (ancien appelant), tout redevient des calques et le plafond d'avant s'applique
  const old = renderSpec(l[0], () => true, () => ({ png: 'T', x: 0, y: 0 }), 'x', '');
  assert.equal(typeof old, 'string'); assert.match(String(old), /Trop de textes/);
  assert.ok(MAX_CAPTIONS > MAX_TEXTS);
});
test('légendes qui se chevauchent : seule la première reste dans la piste, l\'autre devient un calque', async () => {
  const { bandCaptions } = await import('../app/src/video');
  const l = film(); const id = l[0].id;
  videoTool(l, 'video_edit', { id, operations: [
    { op: 'add', track: 'texte', tag: 'sub', text: 'a', start: 0, dur: 2, in: 'none', out: 'none' },
    { op: 'add', track: 'texte', tag: 'sub-2', text: 'b', start: 1, dur: 2, in: 'none', out: 'none' },
    { op: 'add', track: 'texte', tag: 'sub-3', text: 'c', start: 2, dur: 1, in: 'none', out: 'none' },
    { op: 'add', track: 'texte', tag: 'sub-4', text: 'animée', start: 5, dur: 1 },
  ] }, []);
  const texts = l[0].blocks.filter((b) => b.track === 'texte');
  assert.deepEqual(bandCaptions(texts).map((b) => b.text), ['a', 'c']);
});
