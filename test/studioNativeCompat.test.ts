// Non-régression : un film sans élément ni réglage natif se rend EXACTEMENT comme avant (plan de rendu identique, octet pour octet).
// Le fichier d'or a été enregistré avec le code d'avant ce lot ; VH_RECORD=1 le réécrit (à ne faire que sciemment).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderSpec, type Block, type Video } from '../app/src/video';
import { addBlock, fromModel } from '../app/src/video';

export function classicFilm(): Video {
  const v = fromModel('vide', 'Classique', 'vertical');
  const set = (b: Block, id: string): Block => { b.id = id; return b; };
  set(addBlock(v, { track: 'video', tag: 'plan', src: 'a.mp4', dur: 4, from: 1, speed: 1.5, motion: 'zoom-avant', fit: 'cover', grade: { brightness: 0.1, contrast: 1.2 }, fx: ['pulse'] }), 'b1');
  set(addBlock(v, { track: 'video', tag: 'suite', src: 'b.png', dur: 3, transition: { name: 'circleopen', dur: 0.6 }, motion: [{ t: 0, zoom: 1 }, { t: 0.5, zoom: 1.4, x: 0.5 }, { t: 1, zoom: 1.2, rot: 3 }] }), 'b2');
  set(addBlock(v, { track: 'video', tag: 'fond', dur: 2, fill: '#336699', transition: 'fade' }), 'b3');
  set(addBlock(v, { track: 'texte', tag: 'titre', start: 0.5, dur: 3, text: 'Un titre', style: 'titre', in: 'slide-up', out: 'fade' }), 't1');
  set(addBlock(v, { track: 'texte', tag: 'pop', start: 4, dur: 2, text: 'Boum', style: 'accroche', in: 'pop' }), 't2');
  set(addBlock(v, { track: 'texte', tag: 'sub', start: 6, dur: 2.5, text: 'Un [[mot]] clé', style: 'soustitre', in: 'none', hl: '#ff0000' }), 't3');
  set(addBlock(v, { track: 'son', tag: 'musique', src: 'm.mp3', start: 0, dur: 6, volume: 0.6 }), 's1');
  v.duck = true; v.beat = { bpm: 120, first: 0, every: 1 };
  return v;
}
const stubDraw = (b: Block): { png: string; x: number; y: number } => ({ png: `png:${b.tag}:${b.text}`, x: 10, y: 20 });
test('Compatibilité : le plan de rendu d’un film sans élément est identique à celui d’avant', () => {
  const spec = renderSpec(classicFilm(), (src) => src.endsWith('.mp4'), stubDraw, 'classique', 'classique');
  const text = JSON.stringify(spec, null, 1);
  const file = 'test/golden/rendu-historique.json';
  if (process.env.VH_RECORD === '1' || !existsSync(file)) { mkdirSync('test/golden', { recursive: true }); writeFileSync(file, text); return; }
  assert.equal(text, readFileSync(file, 'utf8'));
});

test('le nettoyage de voix est transmis au rendu seulement quand il est demandé', () => {
  const v = fromModel('vide', 'Voix', 'vertical');
  addBlock(v, { track: 'video', tag: 'a', src: 'a.mp4', dur: 3, clean: 0.6 });
  addBlock(v, { track: 'video', tag: 'b', src: 'b.mp4', dur: 3 });
  const spec = renderSpec(v, () => true, () => ({ png: '', x: 0, y: 0 }) as never, 't', 't', () => []) as unknown as { clips: { src: string; clean?: number }[] };
  assert.equal(spec.clips.find((c) => c.src === 'a.mp4')!.clean, 0.6);
  assert.equal('clean' in spec.clips.find((c) => c.src === 'b.mp4')!, false);
});

test('une table de couleurs .cube n\'est envoyée au rendu que si elle est valide, et seulement pour un plan vidéo', () => {
  const v = fromModel('vide', 'Lut', 'vertical');
  addBlock(v, { track: 'video', tag: 'a', src: 'a.mp4', from: 0, dur: 3, lut: 'looks/teal.cube' });
  addBlock(v, { track: 'video', tag: 'b', src: 'a.mp4', from: 0, dur: 3, lut: '../secret.cube' });
  addBlock(v, { track: 'video', tag: 'c', src: 'a.mp4', from: 0, dur: 3, lut: 'C:/x.cube' });
  addBlock(v, { track: 'video', tag: 'd', src: 'a.mp4', from: 0, dur: 3 });
  const lut = (t: string): unknown => v.blocks.find((x) => x.tag === t)!.lut;
  assert.deepEqual([lut('a'), lut('b'), lut('c'), lut('d')], ['looks/teal.cube', undefined, undefined, undefined]);
  const spec = renderSpec(v, () => true, () => ({ png: '', x: 0, y: 0 }), 't', 't', () => []) as unknown as { clips: { lut?: string }[] };
  assert.deepEqual(spec.clips.map((c) => c.lut), ['looks/teal.cube', undefined, undefined, undefined]);
});

test('l\'intensité de la table de couleurs n\'est envoyée que si elle réduit l\'effet, et le sol d\'un modèle 3D est gardé', () => {
  const v = fromModel('vide', 'Mix', 'vertical');
  addBlock(v, { track: 'video', tag: 'a', src: 'a.mp4', from: 0, dur: 3, lut: 'looks/teal.cube', lutmix: 0.456 });
  addBlock(v, { track: 'video', tag: 'b', src: 'a.mp4', from: 0, dur: 3, lut: 'looks/teal.cube', lutmix: 1 });
  addBlock(v, { track: 'video', tag: 'c', src: 'a.mp4', from: 0, dur: 3, lutmix: 0.3 });
  addBlock(v, { track: 'texte', tag: 'm', model: 'a.glb', ground: true, start: 0, dur: 3 });
  addBlock(v, { track: 'texte', tag: 'n', model: 'a.glb', start: 0, dur: 3 });
  const g = (t: string): { lutmix?: number; ground?: boolean } => v.blocks.find((x) => x.tag === t)!;
  assert.deepEqual([g('a').lutmix, g('b').lutmix, g('c').lutmix], [0.46, undefined, undefined]);
  assert.deepEqual([g('m').ground, g('n').ground], [true, undefined]);
  const spec = renderSpec(v, () => true, () => ({ png: '', x: 0, y: 0 }), 't', 't', () => []) as unknown as { clips: { lut_mix?: number }[] };
  assert.deepEqual(spec.clips.map((c) => c.lut_mix), [0.46, undefined, undefined]);
});

test('le Zoom doux : échelle de l\'entrée et de la sortie, et ce qui part au rendu', async () => {
  const { zoomScale, ZOOM_FROM, ZOOM_OUT } = await import('../app/src/video');
  const b = { in: 'zoom', out: 'zoom', start: 1, dur: 4 };
  assert.ok(Math.abs(zoomScale(b, 1) - ZOOM_FROM) < 1e-9, 'au début : 125 %');
  assert.equal(zoomScale(b, 3), 1, 'au milieu : taille normale');
  assert.ok(Math.abs(zoomScale(b, 5) - ZOOM_OUT) < 1e-9, 'à la fin : 112 %');
  assert.equal(zoomScale({ in: 'fade', out: 'fade', start: 0, dur: 2 }, 1.9), 1, 'sans zoom : rien ne change');
  const v = fromModel('vide', 'Z', 'vertical');
  addBlock(v, { track: 'texte', tag: 'z', text: 'Titre', in: 'zoom', out: 'zoom', start: 0, dur: 3 });
  addBlock(v, { track: 'texte', tag: 'f', text: 'Autre', in: 'fade', out: 'fade', start: 0, dur: 3 });
  const spec = renderSpec(v, () => true, () => ({ png: 'AAAA', x: 0, y: 0 }), 't', 't', () => []) as unknown as { overlays: { zoom?: number; zoom_out?: number }[] };
  assert.deepEqual(spec.overlays.map((o) => [o.zoom, o.zoom_out]), [[ZOOM_FROM, ZOOM_OUT], [undefined, undefined]]);
});
