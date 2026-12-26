import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, type Video } from '../app/src/video';
import { measureVideo } from '../app/src/videoMeasure';
import { analyseRef } from '../app/src/reference';
import { editStats, makeSnap, parseSnap, snapText, type Item, type Snap } from '../app/src/editLink';
import { blank, handle, parse, report, serialize } from '../app/src/plugins/marketing';

const film = (): Video => { const v: Video = { id: 'v1', name: 'Reel', w: 1080, h: 1920, blocks: [] }; addBlock(v, { track: 'video', tag: 'a', fill: '#000000', dur: 2 }); addBlock(v, { track: 'video', tag: 'b', fill: '#ffffff', dur: 4 }); return v; };
const snap = (first: number | null, cuts = 3, extra: Partial<Snap> = {}): Snap => ({ ...makeSnap(measureVideo(film()), { id: 'v1', name: 'Reel' }, 2, null, 1), firstCutS: first, cutsPer10s: cuts, ...extra });

test('photo du film : mesures, version, référence', () => {
  const ref = analyseRef('ref.mp4', { duration: 5, width: 1080, height: 1920, fps: 30, audio: false }, 'pts_time:2', 1);
  const s = makeSnap(measureVideo(film()), { id: 'v1', name: 'Reel' }, 3, ref, 9);
  assert.equal(s.duration, 6); assert.equal(s.shots, 2); assert.equal(s.firstCutS, 2); assert.equal(s.version, 3); assert.equal(s.ref, 'ref.mp4'); assert.equal(s.refFirstCutS, 2);
  assert.deepEqual(parseSnap(JSON.parse(JSON.stringify(s))), s); assert.equal(parseSnap({ film: 3 }), null); assert.equal(parseSnap(null), null);
  assert.match(snapText(s), /kept as version 3/);
});
test('stats : trop peu de pièces, aucune comparaison', () => {
  assert.match(editStats([])[0], /no published piece/);
  const few: Item[] = [1, 2, 3].map((i) => ({ id: 'c' + i, views: 100 * i, snap: snap(i) }));
  assert.match(editStats(few)[0], /at least 6 are needed/);
});
test('stats : moitiés de la médiane, avec les effectifs, sans conclure', () => {
  const items: Item[] = [0.5, 0.8, 1, 2, 3, 4, 5, 6].map((f, i) => ({ id: 'c' + i, views: f <= 1 ? 10000 : 1000, snap: snap(f, 4) }));
  const t = editStats(items).join('\n');
  assert.match(t, /first cut at: up to 2\.5s → 4 piece\(s\), median 10\.0 k views; above → 4 piece\(s\), median 1\.0 k views/);
  assert.doesNotMatch(t, /cuts per 10 s/, 'mesure constante : pas de comparaison');
  assert.match(t, /correlation only, not cause/); assert.match(t, /hypothesis/);
});
test('stats : rythme proche de la référence', () => {
  const items: Item[] = Array.from({ length: 8 }, (_, i) => ({ id: 'c' + i, views: i < 4 ? 5000 : 500, snap: snap(1, i < 4 ? 4 : 1, { refCutsPer10s: 4 }) }));
  assert.match(editStats(items).join('\n'), /within 25% of the reference's: 4 piece\(s\), median 5\.0 k views; otherwise 4 piece\(s\), median 500 views/);
});
test('plugin marketing : content_link, fichier, rapport', () => {
  const s = blank(); const a = handle(s, 'content_add', { hook: 'Hook', title: 'T', format: 'montage', platforms: ['tiktok'] }, 'humain', 1); assert.ok(!a.isError);
  const id = s.pieces[0].id;
  assert.equal(handle(s, 'content_link', { id: 'zzz' }, 'x', 2).isError, true);
  assert.equal(handle(s, 'content_link', { id }, 'x', 2).isError, true, 'sans photo : refus');
  const r = handle(s, 'content_link', { id, _snap: snap(2) }, 'x', 2); assert.ok(!r.isError); assert.match(r.text, /Linked/);
  const back = parse(serialize(s)); assert.equal(back.pieces[0].snap?.film, 'v1');
  const p = s.pieces[0]; p.status = 'publié'; p.published = '2026-12-01'; p.metrics = { views: 1000, likes: 10, comments: 1, shares: 1, saves: 1, follows: 0 };
  assert.match(report(s, Date.parse('2026-12-10T00:00:00Z')), /Edit measures vs results: 1 linked piece\(s\) with metrics; at least 6/);
});
