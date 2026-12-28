/** Le dessin de la carte : sans chevauchement, avec peu de croisements, et stable quand le code change un peu. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forward, mainLinks, place, routes, settle, type MBox, type MEdge } from '../app/src/mapLayout';
import { drawSchema } from '../app/src/schemaCanvas';
import { layout } from '../app/src/schemaLayout';

const S = (...ids: string[]) => ids.map((id) => ({ id, w: 200, h: 80 })), E = (t: string): MEdge[] => t.split(' ').filter(Boolean).map((x) => ({ from: x[0]!, to: x[1]! }));
const apart = (b: Map<string, MBox>): void => { const l = [...b.values()]; for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) assert.ok(l[i]!.x >= l[j]!.x + l[j]!.w || l[j]!.x >= l[i]!.x + l[i]!.w || l[i]!.y >= l[j]!.y + l[j]!.h || l[j]!.y >= l[i]!.y + l[i]!.h, `${l[i]!.id} touche ${l[j]!.id}`); };
const known = (b: Map<string, MBox>): Record<string, [number, number]> => Object.fromEntries([...b.values()].map((x) => [x.id, [x.x, x.y]]));

test('Un graphe qui se démêle est dessiné sans croisement, quel que soit l’ordre d’arrivée', () => {
  const e = E('ad bc ae cf df'), a = place(S('a', 'b', 'c', 'd', 'e', 'f'), e), b = place(S('f', 'e', 'd', 'c', 'b', 'a'), [...e].reverse()); assert.equal(a.crossings, 0); apart(a.boxes);
  assert.deepEqual(known(a.boxes), Object.fromEntries(Object.entries(known(b.boxes)).sort()) as never); const y = (i: string): number => a.boxes.get(i)!.y; assert.ok(y('a') < y('d') && y('d') < y('f'));
});
test('Une boucle ne bloque rien : le lien le plus fort donne le sens', () => {
  const r = forward(['a', 'b'], [{ from: 'a', to: 'b', n: 1 }, { from: 'b', to: 'a', n: 9 }]); assert.deepEqual(r.dag.map((x) => x.from), ['b']); assert.equal(r.back.length, 1); apart(place(S('a', 'b', 'c'), E('ab ba bc ca')).boxes);
});
test('Peu de cases par rang ; les cases sans lien se rangent dessous', () => {
  const p = place(S(...'abcdefghijkl'), E('ab ac ad ae af ag ah ai')); apart(p.boxes); const rows = new Map<number, number>(); for (const b of p.boxes.values()) rows.set(b.y, (rows.get(b.y) ?? 0) + 1); assert.ok(Math.max(...rows.values()) <= 5); assert.ok(p.boxes.get('l')!.y > p.boxes.get('i')!.y); assert.ok(p.w < 1700, String(p.w));
});
test('Seuls les liens qu’aucun chemin ne dit déjà sont dessinés d’emblée', () => { const ids = [...'abcd'], all = E('ab bc cd ac ad bd'); assert.deepEqual(mainLinks(ids, all).map((x) => x.from + x.to), ['ab', 'bc', 'cd']); assert.equal(mainLinks(ids, E('ab ac bc')).length, 3, 'peu de liens : tous'); });
test('Une case de plus, une de moins : les autres ne bougent pas', () => {
  const e = E('ab ac bd cd'), k = known(place(S(...'abcd'), e).boxes), more = settle(S(...'abcde'), [...e, ...E('de')], k); apart(more.boxes); for (const i of 'abcd') assert.deepEqual([more.boxes.get(i)!.x, more.boxes.get(i)!.y], k[i]); assert.ok(more.boxes.get('e')!.y > more.boxes.get('d')!.y, 'la nouvelle se pose sous celle qui s’en sert');
  const less = settle(S(...'abd'), E('ab bd'), k); assert.deepEqual([less.boxes.get('d')!.x, less.boxes.get('d')!.y], k.d);
  assert.ok(settle(S(...'avwxyz'), [], k).boxes.size === 6, 'une couche refaite se redessine');
});
test('Un trait contourne les cases, part d’un bord et arrive à un bord', () => {
  const b = new Map<string, MBox>([['a', { id: 'a', x: 0, y: 0, w: 200, h: 80 }], ['m', { id: 'm', x: 0, y: 140, w: 200, h: 80 }], ['z', { id: 'z', x: 0, y: 280, w: 200, h: 80 }], ['q', { id: 'q', x: 500, y: 0, w: 200, h: 80 }]]);
  const r = routes(b, E('az aq za')), pts = [...r.get('a>z')!.d.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])] as const); assert.equal(pts[0]![1], 80); assert.equal(pts.at(-1)![1], 280);
  assert.ok(!pts.some(([x, y]) => x > 0 && x < 200 && y > 140 && y < 220), r.get('a>z')!.d); assert.match(r.get('a>q')!.d, /^M200 40C/); assert.ok(r.get('z>a')); assert.equal(routes(b, E('ax')).size, 0);
});
test('Un lien résumé déjà dit par un autre chemin attend qu’on choisisse sa case ; un lien de l’utilisateur se voit toujours', () => {
  const nodes = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id, kind: 'module', layers: ['etat' as const], by: 'Vous' })), e = (from: string, to: string, id = `~${from}>${to}`) => ({ id, from, to, label: '3', n: 3, layer: 'etat' as const, by: 'x' });
  const edges = [e('a', 'b'), e('b', 'c'), e('c', 'd'), e('a', 'c'), e('b', 'd'), e('a', 'd', 'e1')], lay = layout('archi', nodes, edges), draw = (sel: string | null) => drawSchema({ type: 'archi', nodes, edges, lay, sel, sig: '' });
  assert.ok(!draw(null).includes('data-e="~a&gt;c"')); assert.ok(draw(null).includes('data-e="e1"')); assert.ok(draw('n:a').includes('data-e="~a&gt;c"')); assert.ok(!draw('n:a').includes('data-e="~b&gt;d"'));
});
