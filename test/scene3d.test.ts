import test from 'node:test';
import assert from 'node:assert/strict';
import { assetPath, camPosition, cleanMaterial, cleanStage, envAngle, isStill, seqKey, shortHash, fovOf, frameCount, HDRI_RE, layerRect, layerSquare, materialKey, orbitPose } from '../app/src/scene3d';
import { addBlock, fromModel, kindOf, renderSpec, videoTool, type Video } from '../app/src/video';
import { usedMedia } from '../app/src/mediaSource';

test('la caméra tourne autour du modèle à la vitesse demandée, sans sortir de ses bornes', () => {
  const a = orbitPose({ spin: 90, tilt: 20, dur: 4 }, 0), b = orbitPose({ spin: 90, tilt: 20, dur: 4 }, 1);
  assert.ok(Math.abs(b.az - a.az - Math.PI / 2) < 1e-9, 'un quart de tour en 1 s à 90 °/s');
  assert.equal(orbitPose({ dur: 4 }, 0).dist, 1);
  assert.equal(orbitPose({ tilt: 200, dist: 99, dur: 1 }, 0).dist, 4);
  assert.ok(orbitPose({ tilt: 200, dur: 1 }, 0).el <= (80 * Math.PI) / 180 + 1e-9);
  assert.equal(orbitPose({ spin: 90, dur: 2 }, 50).az, orbitPose({ spin: 90, dur: 2 }, 2).az, 'au-delà du bloc, la pose se fige');
  const [x, y, z] = camPosition({ az: 0, el: 0, dist: 1 }, 1); assert.deepEqual([Math.round(x), Math.round(y), z > 2], [0, 0, true]);
  assert.ok(Math.hypot(...camPosition({ az: 1, el: 0.5, dist: 2 }, 1)) > Math.hypot(...camPosition({ az: 1, el: 0.5, dist: 1 }, 1)));
});

test('le calque 3D est un carré pair centré à sa place, et le nombre d\'images est borné', () => {
  const s = layerSquare({ x: 0.5, y: 0.5, scale: 0.5 }, 1080, 1920);
  assert.deepEqual(s, { x: 270, y: 690, size: 540 });
  assert.equal(layerSquare({ y: 0.5, scale: 9 }, 1080, 1920).size, 1080); assert.equal(layerSquare({ y: 0.5, scale: 0.001 }, 1080, 1920).size, 64);
  assert.equal(frameCount(4, 30), 120); assert.equal(frameCount(0, 30), 1); assert.equal(frameCount(300, 30), 600);
});

test('un bloc 3D est relu tel quel, part au rendu comme une séquence, et sa provenance est exigée', () => {
  assert.equal(kindOf('objet.GLB'), 'model'); assert.equal(kindOf('a.txt'), '');
  const v = fromModel('vide', 'Scène', 'vertical');
  addBlock(v, { track: 'texte', tag: 'objet', model: 'modeles/objet.glb', spin: -30, tilt: 99, dist: 2, x: 0.4, y: 0.6, scale: 0.6, start: 1, dur: 3 });
  addBlock(v, { track: 'texte', tag: 'faux', model: 'objet.zip', text: 'x', start: 0, dur: 1 });
  addBlock(v, { track: 'texte', tag: 'img', img: 'avant.png', start: 0, dur: 1 });
  const b = v.blocks.find((x) => x.tag === 'objet')!;
  assert.deepEqual([b.model, b.spin, b.tilt, b.dist, b.x, b.scale, b.text], ['modeles/objet.glb', -30, 80, 2, 0.4, 0.6, '']);
  assert.equal(v.blocks.find((x) => x.tag === 'faux')!.model, undefined);
  assert.deepEqual(usedMedia(v).sort(), ['avant.png', 'modeles/objet.glb']);
  const spec = renderSpec(v, () => true, (blk) => (blk.model ? { png: '', x: 10, y: 20, seq: { dir: 'rendus/.seq-a', frames: 90 } } : { png: 'x', x: 0, y: 0 }), 't', 't', () => []) as unknown as { overlays: { seq?: number; seq_dir?: string; png: string }[] };
  const o = spec.overlays.find((x) => x.seq)!;
  assert.deepEqual([o.seq, o.seq_dir, o.png], [90, 'rendus/.seq-a', '']);
  assert.equal(spec.overlays.filter((x) => x.seq).length, 1);
});

import { LIGHTS, animTime, lightOf } from '../app/src/scene3d';
test('la caméra se rapproche en douceur (push), les éclairages existent et l\'animation du fichier suit la vitesse demandée', () => {
  const b = { dur: 4, dist: 1, push: -0.4 };
  assert.equal(orbitPose(b, 0).dist, 1); assert.ok(Math.abs(orbitPose(b, 4).dist - 0.6) < 1e-9); assert.ok(orbitPose(b, 2).dist < 1 && orbitPose(b, 2).dist > 0.6);
  assert.equal(orbitPose({ dur: 4, push: -9 }, 4).dist, 0.5, 'borné');
  assert.equal(lightOf('inconnu'), LIGHTS.soft); assert.ok(lightOf('dramatic').hemi < lightOf('soft').hemi); assert.ok(lightOf('studio').fill[3] > 0 && lightOf('studio').rim[3] > 0);
  assert.equal(animTime({}, 3), 0); assert.equal(animTime({ anim: 2 }, 1.5), 3); assert.equal(animTime({ anim: 1 }, -1), 0);
  const v = fromModel('vide', 'S', 'vertical');
  addBlock(v, { track: 'texte', tag: 'm', model: 'a.glb', push: -0.3, anim: 1.5, light: 'studio', start: 0, dur: 3 });
  addBlock(v, { track: 'texte', tag: 'n', model: 'a.glb', push: 0, anim: 0, light: 'nimporte', start: 0, dur: 3 });
  const m = v.blocks.find((x) => x.tag === 'm')!, n = v.blocks.find((x) => x.tag === 'n')!;
  assert.deepEqual([m.push, m.anim, m.light], [-0.3, 1.5, 'studio']); assert.deepEqual([n.push, n.anim, n.light], [undefined, undefined, undefined]);
});

test('prise de vue : l’angle de départ et le champ de vision se règlent, avec des bornes', () => {
  assert.ok(Math.abs(orbitPose({ az: 90, spin: 0, dur: 4 }, 0).az - Math.PI / 2) < 1e-9, 'départ à 90°');
  assert.ok(Math.abs(orbitPose({ dur: 4, spin: 0 }, 0).az - (30 * Math.PI) / 180) < 1e-9, 'sans réglage : 30° comme avant');
  assert.equal(fovOf({}), 35); assert.equal(fovOf({ fov: 5 }), 15); assert.equal(fovOf({ fov: 200 }), 90); assert.equal(fovOf({ fov: 60 }), 60);
});

test('reflets : ils tournent à la vitesse demandée et restent fixes sans réglage', () => {
  assert.equal(envAngle({}, 3), 0);
  assert.ok(Math.abs(envAngle({ envspin: 90 }, 2) - Math.PI) < 1e-9, '90°/s pendant 2 s : un demi-tour');
  assert.equal(envAngle({ envspin: 90 }, -1), 0);
});

test('matière : les réglages valides sont gardés et bornés, le reste est écarté', () => {
  assert.deepEqual(cleanMaterial({ tint: '#FF8800', metal: 2, rough: -1, clear: 0.5, glow: 9, emissive: '#00ff00', inconnu: 1 }), { tint: '#ff8800', emissive: '#00ff00', metal: 1, rough: 0, clear: 0.5, glow: 3 });
  assert.equal(cleanMaterial({ tint: 'rouge', metal: 'beaucoup' }), undefined);
  assert.equal(cleanMaterial(null), undefined); assert.equal(cleanMaterial('x'), undefined);
  assert.equal(materialKey(undefined), ''); assert.notEqual(materialKey({ metal: 1 }), materialKey({ metal: 0.5 }));
});

const sceneFilm = (): Video[] => { const l: Video[] = []; videoTool(l, 'video_edit', { name: 'Produit', model: 'vide', operations: [{ op: 'add', track: 'video', fill: '#101018', dur: 9, tag: 'fond' }] }, ['produit.glb']); return l; };
const blockOf = (l: Video[], tag: string) => l[0].blocks.find((b) => b.tag === tag)!;

test('plan de scène : une commande crée des prises de vue bout à bout, chacune avec sa caméra et sa matière', () => {
  const l = sceneFilm(), id = l[0].id;
  const r = videoTool(l, 'video_edit', { id, operations: [{ op: 'shots', model: 'produit.glb', common: { light: 'studio', env: 1, dur: 3, mat: { metal: 1, rough: 0.2 } }, shots: [{ az: 0, tilt: 10, dist: 0.8 }, { az: 120, fov: 60, push: -0.3 }, { dur: 2, az: 240, mat: { tint: '#d4af37', metal: 1, clear: 1 } }] }] }, ['produit.glb']);
  assert.equal(r.isError, false, r.text);
  const [a, b, c] = ['shot1', 'shot2', 'shot3'].map((t) => blockOf(l, t));
  assert.deepEqual([a.start, a.dur, b.start, b.dur, c.start, c.dur], [0, 3, 3, 3, 6, 2], 'posées bout à bout');
  assert.equal(a.model, 'produit.glb'); assert.equal(a.az, 0); assert.equal(a.light, 'studio'); assert.equal(a.env, 1);
  assert.equal(b.fov, 60); assert.deepEqual(b.mat, { metal: 1, rough: 0.2 }, 'matière commune reprise');
  assert.deepEqual(c.mat, { tint: '#d4af37', metal: 1, clear: 1 }, 'la matière de la prise remplace la commune');
});

test('plan de scène : refus clairs (modèle absent, liste vide, trop de prises)', () => {
  const l = sceneFilm(), id = l[0].id, run = (op: Record<string, unknown>) => videoTool(l, 'video_edit', { id, operations: [op] }, ['produit.glb']);
  assert.match(run({ op: 'shots', model: 'photo.png', shots: [{}] }).text, /\.glb/);
  assert.match(run({ op: 'shots', model: 'produit.glb', shots: [] }).text, /list of/);
  assert.match(run({ op: 'shots', model: 'produit.glb', shots: Array.from({ length: 25 }, () => ({})) }).text, /at most 24/);
});

test('prise de vue : les réglages se modifient un à un, et la matière s’efface avec null', () => {
  const l = sceneFilm(), id = l[0].id, run = (set: Record<string, unknown>) => videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'shot1', set }] }, ['produit.glb']);
  videoTool(l, 'video_edit', { id, operations: [{ op: 'shots', model: 'produit.glb', shots: [{ dur: 3, mat: { metal: 1 }, envspin: 30 }] }] }, ['produit.glb']);
  assert.equal(blockOf(l, 'shot1').envspin, 30);
  run({ dur: 4 }); assert.deepEqual(blockOf(l, 'shot1').mat, { metal: 1 }, 'gardée quand on change autre chose');
  run({ mat: { tint: '#ff0000' } }); assert.deepEqual(blockOf(l, 'shot1').mat, { tint: '#ff0000' });
  run({ mat: null, envspin: 0 }); assert.equal(blockOf(l, 'shot1').mat, undefined); assert.equal(blockOf(l, 'shot1').envspin, undefined);
});

test('lecture du film : l’IA voit le modèle, la caméra, la lumière et la matière de chaque prise', () => {
  const l = sceneFilm(), id = l[0].id;
  videoTool(l, 'video_edit', { id, operations: [{ op: 'shots', model: 'produit.glb', shots: [{ dur: 3, az: 90, fov: 60, env: 1, mat: { metal: 1 } }] }] }, ['produit.glb']);
  const read = videoTool(l, 'video_read', { id }, ['produit.glb']).text;
  assert.match(read, /#shot1/); assert.match(read, /model=produit\.glb/); assert.match(read, /az=90/); assert.match(read, /fov=60/); assert.match(read, /mat=\{"metal":1\}/);
});

test('texture et carte .hdr : seuls les fichiers relatifs du bon type sont retenus', () => {
  assert.equal(cleanMaterial({ map: 'textures/peau.png' })?.map, 'textures/peau.png');
  assert.equal(cleanMaterial({ map: 'textures\\peau.JPG' })?.map, 'textures/peau.JPG');
  for (const bad of ['../x.png', '/etc/x.png', 'C:/x.png', 'a//b.png', 'x.exe', 'x.hdr', 42]) assert.equal(cleanMaterial({ map: bad, metal: 1 })?.map, undefined, `${String(bad)} refusé`);
  assert.equal(assetPath('ciels/studio.hdr', HDRI_RE), 'ciels/studio.hdr');
  for (const bad of ['ciels/studio.png', '../ciel.hdr', 'ciel.exr', '']) assert.equal(assetPath(bad, HDRI_RE), '', `${bad} refusé`);
  assert.notEqual(materialKey({ map: 'a.png' }), materialKey({ map: 'b.png' }));
});

test('texture et .hdr sur une prise : réglables, relus par l’IA, effacés avec null, et la texture compte dans les médias du film', () => {
  const l = sceneFilm(), id = l[0].id;
  videoTool(l, 'video_edit', { id, operations: [{ op: 'shots', model: 'produit.glb', common: { hdri: 'ciels/studio.hdr' }, shots: [{ dur: 3, mat: { map: 'textures/bois.png', rough: 0.5 } }] }] }, ['produit.glb']);
  const b = blockOf(l, 'shot1');
  assert.equal(b.hdri, 'ciels/studio.hdr'); assert.equal(b.mat?.map, 'textures/bois.png');
  const read = videoTool(l, 'video_read', { id }, ['produit.glb']).text;
  assert.match(read, /hdri=ciels\/studio\.hdr/); assert.match(read, /"map":"textures\/bois\.png"/);
  assert.ok(usedMedia(l[0]).includes('textures/bois.png'));
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'shot1', set: { hdri: '../hors.hdr' } }] }, ['produit.glb']);
  assert.equal(blockOf(l, 'shot1').hdri, undefined, 'chemin refusé : plus de carte');
});

test('décor : sol et fond nettoyés, plein cadre, et la scène couvre tout le film', () => {
  assert.deepEqual(cleanStage({ floor: '#223344', gloss: 0.6, backdrop: '#0A0A0F' }), { floor: '#223344', gloss: 0.6, backdrop: '#0a0a0f' });
  assert.equal(cleanStage({ gloss: 0.5 }), undefined, 'la brillance seule ne fait pas un décor');
  assert.equal(cleanStage({ floor: 'rouge', backdrop: 12 }), undefined);
  assert.deepEqual(cleanStage({ floor: '#112233', gloss: 7 }), { floor: '#112233', gloss: 1 });
  assert.deepEqual(layerRect({ y: 0.5, scale: 0.5 }, 1080, 1920), { x: 270, y: 690, w: 540, h: 540 });
  assert.deepEqual(layerRect({ full: true, y: 0.5 }, 1080, 1920), { x: 0, y: 0, w: 1080, h: 1920 });
  const big = layerRect({ full: true, y: 0.5 }, 3840, 2160); assert.equal(big.w, 1920); assert.equal(big.h, 1080);
});

test('décor partagé : une seule consigne pour toutes les prises, relue par l’IA, effaçable', () => {
  const l = sceneFilm(), id = l[0].id;
  videoTool(l, 'video_edit', { id, operations: [{ op: 'shots', model: 'produit.glb', common: { full: true, stage: { floor: '#1a1a22', gloss: 0.7, backdrop: '#0a0a10' } }, shots: [{ dur: 2, az: 0 }, { dur: 2, az: 120 }] }] }, ['produit.glb']);
  for (const tag of ['shot1', 'shot2']) { const b = blockOf(l, tag); assert.equal(b.full, true); assert.equal(b.stage?.backdrop, '#0a0a10'); }
  assert.match(videoTool(l, 'video_read', { id }, ['produit.glb']).text, /stage=\{"floor":"#1a1a22","backdrop":"#0a0a10","gloss":0.7\}/);
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'shot2', set: { stage: null, full: false } }] }, ['produit.glb']);
  assert.equal(blockOf(l, 'shot2').stage, undefined); assert.equal(blockOf(l, 'shot2').full, undefined); assert.ok(blockOf(l, 'shot1').stage);
});

test('export : une scène immobile n’a qu’une image, une scène qui bouge en a une par image du film', () => {
  const b = (o: object): { dur: number; model: string } & Record<string, unknown> => ({ dur: 4, model: 'a.glb', ...o });
  assert.equal(isStill(b({ spin: 0 })), true);
  assert.equal(isStill(b({})), false, 'le tour par défaut (40°/s) bouge');
  for (const mv of [{ spin: 0, push: -0.3 }, { spin: 0, anim: 1 }, { spin: 0, envspin: 20 }, { spin: 10 }]) assert.equal(isStill(b(mv)), false, JSON.stringify(mv));
  assert.equal(isStill(b({ spin: 0, tilt: 20, fov: 50, env: 1, mat: { metal: 1 }, az: 90 })), true, 'caméra fixe, matière et lumière ne font pas bouger');
});

test('export : le dossier d’images ne change que si une image change', () => {
  const rect = { w: 540, h: 540 }, base = { dur: 3, model: 'a.glb', spin: 20, tilt: 10 };
  const k = (b: object, r = rect, fps = 30, stamps: string[] = ['10:1']): string => seqKey({ ...base, ...b } as never, r, fps, stamps);
  assert.match(k({}), /^rendus\/\.seq-[0-9a-z]{1,13}$/);
  assert.equal(k({}), k({}), 'même scène, même dossier');
  assert.equal(k({ opacity: 0.5, x: 0.2, y: 0.9, drift: { x: 1, y: 0 }, in: 'none' }), k({}), 'place, fondu et dérive sont faits par ffmpeg : pas d’autres images');
  for (const [name, other] of Object.entries({ tour: k({ spin: 21 }), matiere: k({ mat: { metal: 1 } }), decor: k({ stage: { floor: '#112233' } }), durée: k({ dur: 3.5 }), modele: k({ model: 'b.glb' }), taille: k({}, { w: 720, h: 540 }), cadence: k({}, rect, 24), fichier: k({}, rect, 30, ['10:2']), hdri: k({ hdri: 'c.hdr' }) })) assert.notEqual(other, k({}), `${name} change les images`);
  assert.equal(k({ spin: 0, dur: 2 }), k({ spin: 0, dur: 9 }), 'une scène immobile ne dépend pas de sa durée');
  assert.notEqual(shortHash('a'), shortHash('b'));
});
