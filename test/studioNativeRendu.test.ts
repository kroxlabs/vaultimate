// Rendu natif : calculs de l'animation mot à mot, courbes, réglages du film (son) et plan de rendu envoyé à ffmpeg.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ease, parseEase, type Enter } from '../app/src/elements';
import { animFrames, blurRGBA, boxRadii, quantBlur, tokenize, wordStarts, wordState } from '../app/src/textAnim';
import { fontFromName } from '../app/src/videoDraw';
import { addBlock, fromModel, renderSpec, videoTool, type Block, type Video } from '../app/src/video';

const en: Enter = { kind: 'flou-mot', blur: 12, rise: 14, dur: 0.4, stagger: 0.1, curve: [0.2, 0, 0.1, 1] };
const stub = (b: Block): { png: string; x: number; y: number } => ({ png: `png:${b.tag}`, x: 1, y: 2 });

test('mots : horodatés si la liste suit le texte, sinon répartis régulièrement', () => {
  assert.deepEqual(tokenize('Ton [[Claude]] peut\nmieux'), ['Ton', 'Claude', 'peut', 'mieux']);
  assert.deepEqual(wordStarts({ start: 1, dur: 3 }, 3, en), [1, 1.1, 1.2]);
  const words = [{ w: 'a', t: 2 }, { w: 'b', t: 0.2 }];
  assert.deepEqual(wordStarts({ start: 1, dur: 3, words }, 2, en), [2, 1], 'jamais avant le début du bloc');
  assert.deepEqual(wordStarts({ start: 1, dur: 3, words }, 3, en), [1, 1.1, 1.2], 'liste de longueur différente : régulier');
});
test('mot : invisible et flou avant son départ, net et à sa place à la fin', () => {
  const a = wordState(en, 1, 0.9, 1), z = wordState(en, 1, 1.4, 1), m = wordState(en, 1, 1.2, 1);
  assert.equal(a.alpha, 0); assert.equal(a.blur, 12); assert.equal(a.dy, 14);
  assert.ok(z.alpha > 0.999); assert.equal(z.blur, 0); assert.ok(Math.abs(z.dy) < 1e-6);
  assert.ok(m.alpha > 0 && m.alpha < 1 && m.blur < 12 && m.blur > 0);
  assert.equal(wordState(en, 1, 1.2, 2).blur, quantBlur(2 * 12 * (1 - m.alpha)), 'le flou suit l’échelle du film');
  assert.equal(animFrames(en, 30), 13);
});
test('flou : la boîte garde l’énergie, étale un point, et sigma nul ne change rien', () => {
  const w = 21, px = new Uint8ClampedArray(w * w * 4); const c = (10 * w + 10) * 4; px.set([255, 255, 255, 255], c);
  const same = blurRGBA(px, w, w, 0); assert.deepEqual(Array.from(same), Array.from(px));
  const b = blurRGBA(px, w, w, 2); let sum = 0; for (let i = 3; i < b.length; i += 4) sum += b[i];
  assert.ok(b[c + 3] < 255 && b[c + 3] > 0); assert.ok(Math.abs(sum - 255) < 12, `alpha total ${sum}`);
  assert.equal(boxRadii(0.2).length, 3);
});
test('courbes : noms, cubic-bezier, refus des valeurs hors 0..1', () => {
  assert.deepEqual(parseEase('lineaire'), [0, 0, 1, 1]);
  assert.deepEqual(parseEase('cubic-bezier(0.4, 0, 0.2, 1)'), [0.4, 0, 0.2, 1]);
  assert.equal(parseEase('cubic-bezier(0.4, 0, 0.2, 2)'), 'bad');
  assert.equal(parseEase('n-importe-quoi'), 'bad');
  assert.equal(parseEase(undefined), undefined);
  assert.ok(Math.abs(ease([0, 0, 1, 1], 0.3) - 0.3) < 1e-3);
});
test('polices : famille et graisse lues dans le nom de fichier', () => {
  assert.deepEqual(fontFromName('marque/polices/inter-latin-700-normal.woff2'), { family: 'Inter', weight: 700, italic: false });
  assert.equal(fontFromName('DM-Mono-Medium.ttf')?.weight, 500);
  assert.equal(fontFromName('lisez-moi.txt'), null);
});
test('film : normalisation et ducking se règlent, se valident et s’envoient au rendu', () => {
  const v = fromModel('vide', 'Son', 'vertical'); v.id = 'f1';
  addBlock(v, { track: 'video', tag: 'plan', dur: 6, fill: '#222' });
  addBlock(v, { track: 'son', tag: 'voix', src: 'voix.wav', dur: 6 });
  addBlock(v, { track: 'son', tag: 'musique', src: 'musique.wav', dur: 6, volume: 0.8 });
  const run = (op: Record<string, unknown>): { isError: boolean; text: string } => videoTool([v], 'video_edit', { id: 'f1', operations: [op] }, ['voix.wav', 'musique.wav'], [], undefined);
  assert.equal(run({ op: 'film', loudness: true }).isError, false);
  assert.deepEqual(v.loudness, { lufs: -14, peak: -1 });
  assert.equal(run({ op: 'film', loudness: { lufs: -16, peak: -2 } }).isError, false);
  assert.deepEqual(v.loudness, { lufs: -16, peak: -2 });
  assert.equal(run({ op: 'film', loudness: { lufs: 5, peak: 3 } }).isError, false);
  assert.deepEqual(v.loudness, { lufs: -5, peak: 0 }, 'cible et crête ramenées dans les limites');
  run({ op: 'film', loudness: { lufs: -16, peak: -2 } });
  assert.equal(run({ op: 'film', ducking: { voice: 'voix', depth: 9, attack: 0.05, release: 0.4, lift: 3 } }).isError, false);
  assert.equal(run({ op: 'film', ducking: { voice: 'inconnu' } }).isError, true);
  const spec = renderSpec(v, () => false, stub, 'f', 'f') as Record<string, unknown>;
  assert.deepEqual(spec.loudness, { lufs: -16, peak: -2 });
  assert.deepEqual(spec.ducking, { depth: 9, attack: 0.05, release: 0.4, lift: 3 });
  const audio = spec.audio as { voice?: boolean }[]; assert.equal(audio.filter((a) => a.voice).length, 1);
  run({ op: 'film', loudness: null, ducking: null });
  const off = renderSpec(v, () => false, stub, 'f', 'f') as Record<string, unknown>;
  assert.equal(off.loudness, undefined); assert.equal(off.ducking, undefined);
});
test('plan : recadrage, flou de transition et courbe de mouvement partent au rendu', () => {
  const v: Video = fromModel('vide', 'Natif', 'vertical'); v.id = 'f2';
  addBlock(v, { track: 'video', tag: 'a', src: 'a.mp4', dur: 3, crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 }, motion: [{ t: 0, zoom: 1, ease: 'entree-sortie' }, { t: 1, zoom: 1.3 }] });
  addBlock(v, { track: 'video', tag: 'b', src: 'b.mp4', dur: 3, transition: 'flou', tradius: 20, tcurve: [0.4, 0, 0.2, 1], tdur: 0.5 });
  const spec = renderSpec(v, () => true, stub, 'f', 'f') as { clips: Record<string, unknown>[] };
  assert.deepEqual(spec.clips[0].crop, [0.1, 0.1, 0.6, 0.6]);
  assert.equal(spec.clips[1].transition, 'flou'); assert.equal(spec.clips[1].transition_radius, 20 * (Math.min(v.w, v.h) / 1080));
  assert.deepEqual(spec.clips[1].transition_curve, [0.4, 0, 0.2, 1]);
  const keys = spec.clips[0].motion as { ease?: number[] }[]; assert.ok(Array.isArray(keys[0].ease));
  assert.equal(keys[1].ease, undefined, 'sans courbe : le mouvement d’avant');
});

test('ducking par plan : la musique baisse plus ou moins selon le plan, et seulement les plans réglés sont envoyés', () => {
  const v = fromModel('vide', 'Duck', 'vertical'); v.id = 'f2';
  addBlock(v, { track: 'video', tag: 'a', dur: 4, fill: '#222' });
  addBlock(v, { track: 'video', tag: 'b', dur: 3, fill: '#333' });
  addBlock(v, { track: 'son', tag: 'voix', src: 'voix.wav', dur: 7 });
  addBlock(v, { track: 'son', tag: 'musique', src: 'musique.wav', dur: 7 });
  const run = (op: Record<string, unknown>): { isError: boolean; text: string } => videoTool([v], 'video_edit', { id: 'f2', operations: [op] }, ['voix.wav', 'musique.wav'], [], undefined);
  run({ op: 'film', ducking: { voice: 'voix', depth: 9 } });
  const zones = (): unknown => ((renderSpec(v, () => false, stub, 'f', 'f') as Record<string, { zones?: unknown }>).ducking).zones;
  assert.equal(zones(), undefined, 'aucun plan réglé : rien de plus qu’avant');
  assert.equal(run({ op: 'update', tag: 'b', set: { duckdepth: 0 } }).isError, false);
  assert.deepEqual(zones(), [{ from: 4, to: 7, depth: 0 }], 'le plan b : la musique ne baisse pas');
  run({ op: 'update', tag: 'a', set: { duckdepth: 40 } });
  assert.deepEqual(zones(), [{ from: 0, to: 4, depth: 30 }, { from: 4, to: 7, depth: 0 }], 'bornée à 30 dB');
  run({ op: 'update', tag: 'a', set: { dur: 5 } });
  assert.deepEqual(zones(), [{ from: 0, to: 5, depth: 30 }, { from: 5, to: 8, depth: 0 }], 'suit le plan quand il change de durée');
});
