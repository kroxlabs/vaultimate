import test from 'node:test';
import assert from 'node:assert/strict';
import { pan, parsePhotos, photoMotion, planPhotos } from '../app/src/photo';

test('pan : la vue se centre sur le point voulu, collée au bord quand il est hors de portée', () => {
  assert.equal(pan(0.5, 2), 0);
  assert.equal(pan(0.75, 2), 1);       // à zoom 2 la vue peut aller jusqu'à 0,75
  assert.equal(pan(0.9, 2), 1);        // au-delà : bord
  assert.equal(pan(0.1, 2), -1);
  assert.equal(pan(0.625, 2), 0.5);
  assert.equal(pan(0.9, 1), 0);        // zoom 1 : rien à déplacer
});

test('les mouvements restent dans les limites du moteur (8 étapes, zoom 1 à 5, x et y de -1 à 1, rotation ±45)', () => {
  for (const p of ['focus-in', 'focus-out', 'travel', 'handheld', 'reveal', 'punch'] as const) {
    for (const focus of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.3, y: 0.7 }]) {
      const keys = photoMotion(p, focus, { zoom: 3, to: { x: 0.9, y: 0.1 } });
      assert.ok(keys.length >= 2 && keys.length <= 8, p);
      assert.equal(keys[0]!.t, 0); assert.equal(keys[keys.length - 1]!.t, 1);
      for (const k of keys) { assert.ok(k.zoom >= 1 && k.zoom <= 5, `${p} zoom ${k.zoom}`); assert.ok(Math.abs(k.x) <= 1 && Math.abs(k.y) <= 1); assert.ok(Math.abs(k.rot) <= 45); }
      assert.ok(keys.every((k, i) => i === 0 || k.t > keys[i - 1]!.t), `${p} instants croissants`);
    }
  }
});

test('focus-in finit centré sur le point regardé ; travel va d\'un point à l\'autre', () => {
  const a = photoMotion('focus-in', { x: 0.7, y: 0.4 }, { zoom: 2 }), end = a[a.length - 1]!;
  assert.equal(end.zoom, 2); assert.equal(end.x, pan(0.7, 2)); assert.equal(end.y, pan(0.4, 2));
  const t = photoMotion('travel', { x: 0.2, y: 0.5 }, { zoom: 2, to: { x: 0.8, y: 0.5 } });
  assert.ok(t[0]!.x < 0 && t[1]!.x > 0);
});

test('l\'enchaînement varie les mouvements, alterne les transitions et suit le tempo', () => {
  const photos = parsePhotos(['a.jpg', 'b.jpg', 'c.jpg', { src: 'd.jpg', focus: { x: 0.2, y: 0.3 }, preset: 'punch', dur: 5 }]);
  assert.ok(Array.isArray(photos));
  const p = planPhotos(photos as never, { dur: 3, beatSec: 0.5 });
  assert.equal(p.ops.length, 4);
  assert.equal(p.ops[0]!.transition, undefined);
  assert.ok(p.ops.slice(1).every((o) => typeof o.transition === 'string'));
  for (const o of p.ops) { assert.equal(Math.round((o.dur as number) / 0.5) * 0.5, o.dur); assert.equal(o.fit, 'cover'); assert.equal(o.track, 'video'); }
  assert.equal(p.ops[3]!.dur, 5);
  const presets = p.lines.map((l) => l.split(': ')[1]!.split(/[ ,]/)[0]);
  assert.ok(presets.every((x, i) => i === 0 || x !== presets[i - 1]), presets.join());
  assert.equal(new Set(p.ops.map((o) => o.tag)).size, 4);
  assert.equal(planPhotos(photos as never, { transition: null }).ops.every((o) => o.transition === undefined), true);
});

test('les photos mal formées sont refusées avec une raison', () => {
  assert.match(parsePhotos([]) as string, /photos is required/);
  assert.match(parsePhotos([{ nope: 1 }]) as string, /src/);
  assert.match(parsePhotos([{ src: 'a.jpg', preset: 'zzz' }]) as string, /preset/);
  assert.match(parsePhotos([{ src: 'a.jpg', focus: { x: 'a' } }]) as string, /focus/);
  assert.match(parsePhotos(Array.from({ length: 41 }, () => 'a.jpg')) as string, /at most/);
  const ok = parsePhotos([{ src: 'a.jpg', focus: { x: 2, y: -1 } }]) as { focus: { x: number; y: number } }[];
  assert.deepEqual(ok[0]!.focus, { x: 1, y: 0 });
});

import { parallaxOps, parseLayers } from '../app/src/photo';
import { addBlock, fromModel, renderSpec } from '../app/src/video';

test('parallaxe : plus une couche est proche, plus elle glisse ; le fond est agrandi pour ne jamais découvrir ses bords', () => {
  const l = parseLayers([{ src: 'avant.png', depth: 1 }, { src: 'fond.jpg', depth: 0 }, { src: 'milieu.png', depth: 0.5 }]) as never[];
  const p = parallaxOps(l, { dur: 5, strength: 0.1 });
  assert.deepEqual(p.ops.map((o) => o.img), ['fond.jpg', 'milieu.png', 'avant.png'], 'du fond vers l\'avant');
  const dx = p.ops.map((o) => Math.abs((o.drift as { x: number }).x));
  assert.ok(dx[0]! < dx[1]! && dx[1]! < dx[2]!, dx.join());
  assert.ok((p.ops[0]!.scale as number) >= 1 + 2 * dx[0]!, 'le fond couvre son déplacement');
  assert.equal(p.ops[0]!.in, 'none'); assert.equal(p.ops[2]!.in, 'fade');
  assert.ok(p.ops.every((o) => o.track === 'texte' && o.dur === 5));
  assert.match(parallaxOps([l[0]!]).error ?? '', /at least 2/);
  assert.match(parseLayers([{ src: 'a.png' }]) as string, /at least 2/);
});

test('un calque-image est un bloc de la piste texte : relu tel quel, et sa dérive part au rendu seulement s\'il y en a une', () => {
  const v = fromModel('vide', 'Calques', 'vertical');
  addBlock(v, { track: 'texte', tag: 'avant', img: 'avant.png', x: 0.3, y: 0.6, scale: 0.4, opacity: 0.5, drift: { x: -0.05, y: 0 }, start: 0, dur: 4 });
  addBlock(v, { track: 'texte', tag: 'fixe', img: 'fond.png', start: 0, dur: 4 });
  addBlock(v, { track: 'texte', tag: 'texte', text: 'Salut', start: 0, dur: 4 });
  const b = v.blocks.find((x) => x.tag === 'avant')!;
  assert.deepEqual([b.img, b.x, b.scale, b.opacity, b.text], ['avant.png', 0.3, 0.4, 0.5, '']);
  assert.equal(v.blocks.find((x) => x.tag === 'fixe')!.drift, undefined);
  assert.equal(v.blocks.find((x) => x.tag === 'texte')!.img, undefined);
  const spec = renderSpec(v, () => true, () => ({ png: 'x', x: 0, y: 0 }), 't', 't', () => []) as unknown as { overlays: { drift_x?: number; drift_y?: number }[] };
  assert.equal(spec.overlays.length, 3);
  assert.equal(spec.overlays.filter((o) => o.drift_x !== undefined).length, 1);
  assert.equal(spec.overlays.find((o) => o.drift_x !== undefined)!.drift_x, -54);
});

import { cutoutText, parseCutout } from '../app/src/photo';
test('détourage : arguments contrôlés, avertissements quand le résultat a l\'air raté', () => {
  const a = parseCutout({ src: 'a.jpg' }) as { mode: string; color: string; similarity: number; out: string | null };
  assert.deepEqual([a.mode, a.color, a.similarity, a.out], ['key', 'auto', 0.18, null]);
  assert.match(parseCutout({}) as string, /src is required/);
  assert.match(parseCutout({ src: 'a.jpg', mode: 'plate' }) as string, /needs plate/);
  assert.match(parseCutout({ src: 'a.jpg', color: 'vert' }) as string, /#rrggbb/);
  assert.match(parseCutout({ src: 'a.jpg', out: 'x.jpg' }) as string, /\.png/);
  assert.equal((parseCutout({ src: 'a.jpg', similarity: 9 }) as { similarity: number }).similarity, 0.6);
  const ok = parseCutout({ src: 'a.jpg', color: '#00ff00' }) as never;
  const t = (kept: number): string => cutoutText(ok, { out: 'a-detoure.png', width: 10, height: 10, color: '#00ff00', kept });
  assert.match(t(0.01), /almost nothing is kept/); assert.match(t(0.99), /almost nothing was removed/); assert.doesNotMatch(t(0.3), /WARNING/);
});

test('détourage : le mode segment accepte un cadre et refuse un cadre mal formé', () => {
  const a = parseCutout({ src: 'a.jpg', mode: 'segment', box: { x: 0.2, y: 0.1, w: 0.6, h: 0.8 } }) as { mode: string; box: number[] };
  assert.deepEqual([a.mode, a.box], ['segment', [0.2, 0.1, 0.6, 0.8]]);
  assert.equal((parseCutout({ src: 'a.jpg', mode: 'segment' }) as { box: unknown }).box, null);
  assert.match(parseCutout({ src: 'a.jpg', mode: 'segment', box: { x: 'a' } }) as string, /box must be/);
});
