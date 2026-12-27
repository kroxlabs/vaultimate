import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { STUDIO_FIRST } from '../app/src/apps';
import { allElements, changeSpec, elementDefaults, elementsBlank, elementTool, findElement, parseElements, saveTuned, serializeElements, setLibrary, SHIPPED, type Element, type TexteSpec, type TransSpec } from '../app/src/elements';
import { countText, markTime, spread, tokenize, wordAnimOf, wordStarts, wordState } from '../app/src/textAnim';
import { elementsView } from '../app/src/toolsViews';
import { addBlock, block, elementWarnings, fromModel, parseVideos, renderSpec, TRANSITIONS, videoTool, type Block, type Video, type WordSprite } from '../app/src/video';

const film = (): Video => { const v = fromModel('vide', 'Essai'); addBlock(v, { track: 'video', tag: 'fond', dur: 8, fill: '#050507' }); return v; };
const at = (v: Video, tag: string): Block => v.blocks.find((b) => b.tag === tag)!;

test('LE PARCOURS : l’IA voit les éléments, on lui signale ce qui revient, elle en crée un, et il ressert dans une autre vidéo', () => {
  setLibrary([]); const v = film(), list = [v], st = elementsBlank();
  // 1. Dès la première lecture du Studio : les éléments, quand s'en servir, et comment en créer un ; sans outil caché à trouver.
  const seen = videoTool(list, 'video_list', {}, []).text; for (const e of SHIPPED) assert.ok(seen.includes(`- ${e.name} [${e.type}] ${e.use}`), e.name);
  assert.match(seen, /element_save \{name, base, changes\}/); assert.ok(STUDIO_FIRST.includes('element_save'), 'proposé d’emblée');
  // 2. Elle règle deux fois le même texte à la main : la réponse donne l'appel exact à faire.
  const look = { color: '#C9F0D0', size: 0.09, y: 0.3, in: 'slide-up', dur: 2 };
  const one = videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'add', tag: 'a', text: 'Un', start: 0, ...look }] }, []); assert.doesNotMatch(one.text, /REUSE/);
  const two = videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'add', tag: 'b', text: 'Deux', start: 3, ...look }] }, []);
  const call = JSON.parse(/element_save (\{.*?\}\})/.exec(two.text)![1]!) as { name: string; from: { video: string; tag: string } }; assert.equal(call.from.video, v.id);
  // 3. Elle suit la consigne telle quelle : aucun format à deviner.
  const made = elementTool(st, 'element_save', { ...call, name: 'Vert calme' }, 'agent-x', 5, undefined, at(v, call.from.tag)); assert.equal(made.isError, false, made.text); assert.equal(made.dirty, true);
  const e = st.items[0]!, s = e.spec as TexteSpec; assert.deepEqual([s.color, s.size, s.y, s.enter?.kind], ['#C9F0D0', 0.09, 0.3, 'monte']); assert.equal(e.origin, 'agent');
  // 4. Relu du disque, il s'utilise par son nom dans une autre vidéo, et la liste le montre.
  setLibrary(parseElements(serializeElements(st.items))); const other = film();
  const used = videoTool([other], 'video_edit', { id: other.id, operations: [{ op: 'add', tag: 't', el: 'Vert calme', text: 'Encore', start: 0, dur: 2 }] }, []); assert.equal(used.isError, false, used.text);
  assert.deepEqual([at(other, 't').el, at(other, 't').color, at(other, 't').size], [e.id, '#C9F0D0', 0.09]); assert.match(videoTool([other], 'video_list', {}, []).text, /- Vert calme \[texte\]/);
  setLibrary([]);
});

test('créer depuis un élément proche : seulement ce qui change, et des erreurs qui disent quoi écrire', () => {
  setLibrary([]); const st = elementsBlank(), save = (a: Record<string, unknown>) => elementTool(st, 'element_save', a, 'agent-x', 1);
  assert.equal(save({ name: 'Titre lent', base: 'Grand titre', changes: { speed: 1.2, color: '#A1A1AA', mark: 'bloc' } }).isError, false);
  const s = st.items[0]!.spec as TexteSpec, base = findElement('va-titre')!.spec as TexteSpec;
  assert.deepEqual([s.enter!.dur, s.enter!.kind, s.enter!.stagger, s.color, s.size, s.mark!.kind], [1.2, 'rideau', base.enter!.stagger, '#A1A1AA', base.size, 'bloc']);
  assert.equal(base.enter!.dur, 0.7, 'le modèle livré ne bouge pas');
  assert.equal((changeSpec(findElement('va-titre')!, { enter: 'compteur' }) as { enter: { dur: number } }).enter.dur, 1.1, 'une autre animation part de ses bons réglages');
  assert.match(save({ name: 'X', base: 'Grand titre', changes: { taille: 2 } }).text, /unknown taille.*size, color/);
  assert.match(save({ name: 'X', base: 'inconnu' }).text, /Grand titre, Phrase à la voix/); assert.match(save({ base: 'Grand titre' }).text, /name is required/);
  assert.match(save({ name: 'X', base: 'Grand titre', changes: { enter: 'rebond' } }).text, /sobres/); assert.match(save({ name: 'X', from: { video: 'v', tag: 't' } }).text, /existing block/);
  assert.match(save({ name: 'Grand titre', base: 'Grand titre' }).text, /livré avec Vaultimate/); assert.equal(st.items.length, 1);
  assert.equal(save({ name: 'Noir long', base: 'Passage par le noir', changes: { speed: 1.5 } }).isError, false); assert.equal((st.items[0]!.spec as TransSpec).dur, 1.5);
  assert.equal(save({ name: 'Pastille', base: 'Étiquette de verre', changes: { size: 0.06, radius: 10 } }).isError, false);
});

test('bibliothèque livrée : animée, dans la direction artistique, orange pour le problème seulement', () => {
  assert.ok(SHIPPED.every((e) => e.category === 'Cadres' || e.type === 'transition' || (e.spec as TexteSpec).enter), 'chaque texte et étiquette est animé');
  assert.ok(new Set(SHIPPED.map((e) => (e.spec as TexteSpec).enter?.kind).filter(Boolean)).size >= 5, 'des arrivées vraiment différentes');
  const orange = SHIPPED.filter((e) => /ff7a1a/i.test(JSON.stringify(e.spec))); assert.deepEqual(orange.map((e) => e.name), ['Le problème']);
  for (const e of SHIPPED) for (const c of JSON.stringify(e.spec).match(/#[0-9A-F]{6}/gi) ?? []) assert.ok(['#F4F4F5', '#050507', '#A1A1AA', '#FF7A1A'].includes(c.toUpperCase()), `${e.name} ${c}`);
  for (const e of SHIPPED.filter((x) => x.type === 'transition')) assert.ok(TRANSITIONS.some(([id]) => id === elementDefaults(e).transition), e.name);
});

const enter = (id: string) => (findElement(id)!.spec as TexteSpec).enter!;
test('arrivées : rideau, lignes, chiffre ; elles finissent toutes nettes et à leur place', () => {
  for (const e of SHIPPED.filter((x) => x.type === 'texte')) { const s = wordState((e.spec as TexteSpec).enter!, 0, 9, 1); assert.ok(s.alpha === 1 && !s.blur && !s.dy && !s.hidden && (s.count ?? 1) === 1, e.name); }
  assert.equal(wordState(enter('va-titre'), 0, 0, 1).hidden, 1);
  assert.deepEqual(wordStarts({ start: 1, dur: 3 }, 4, enter('va-liste'), [0, 0, 1, 2]), [1, 1, 1.28, 1.56]);
  assert.deepEqual(wordStarts({ start: 1, dur: 3, words: [{ w: 'a', t: 2 }] }, 1, enter('va-titre')), [2], 'calé sur la voix');
});
test('chiffre qui défile : même écriture tout du long, valeur exacte à la fin', () => {
  assert.equal(countText('1 240 €', 0.5), '620 €'); assert.equal(countText('12 000 vues', 0.5), '6 000 vues'); assert.equal(countText('1 240 €', 1), '1 240 €'); assert.equal(countText('+3,5 %', 0.5), '+1,8 %'); assert.equal(countText('Aucun', 0.3), 'Aucun'); assert.equal(countText('2027', 0), '0');
});
test('plusieurs mots marqués : la marque suit chaque mot, la ligne peut se couper', () => {
  assert.equal(spread('Tu perds [[deux heures]] ici'), 'Tu perds [[deux]] [[heures]] ici'); assert.deepEqual(tokenize('a [[b c]] d'), ['a', 'b', 'c', 'd']); assert.equal(spread('[[seul]] x'), '[[seul]] x');
});
test('mise en valeur : se trace après le mot ; un texte sur fond plein entre d’un seul tenant', () => {
  assert.equal(markTime(enter('va-souligne'), 'trait').delay, 0.25); assert.equal(markTime(enter('va-surligne'), 'bloc').delay, 0);
  const b = (el: string, more = {}): Block => block({ ...elementDefaults(findElement(el)!), track: 'texte', text: 'x', whole: true, ...more });
  assert.ok(wordAnimOf(b('va-surligne'))); assert.ok(wordAnimOf(b('va-titre'))); assert.equal(wordAnimOf(b('va-titre', { bg: '#112233' })), undefined); assert.equal(wordAnimOf(b('va-sous-titre')), undefined); assert.equal(wordAnimOf(b('va-etiquette')), undefined); assert.equal(wordAnimOf(b('va-titre', { in: 'none' })), undefined);
});
test('export : chaque élément livré part au moteur sans avertissement', () => {
  setLibrary([]); const v = film(); addBlock(v, { track: 'video', tag: 'suite', dur: 8, fill: '#F4F4F5' });
  const ops = SHIPPED.map((e) => (e.type === 'transition' || e.category === 'Cadres' ? { op: 'update', tag: 'suite', set: { el: e.name } } : { op: 'add', el: e.name, text: e.sample, start: 1, dur: 2 }));
  const r = videoTool([v], 'video_edit', { id: v.id, operations: ops }, []); assert.equal(r.isError, false, r.text); assert.deepEqual(elementWarnings(v), []);
  const drawn: string[] = [], words = (b: Block): WordSprite[] => { drawn.push(b.el); return [{ png: 'w', x: 0, y: 0, start: b.start, frames: 2, fh: 4, step: 1 }]; };
  const spec = renderSpec(v, () => false, () => ({ png: 'p', x: 0, y: 0 }), 'e', 'e', words) as { overlays: { png: string; fade_in: number; dy: number }[] }; assert.equal(typeof spec, 'object');
  assert.ok(['va-titre', 'va-phrase', 'va-liste', 'va-chiffre', 'va-surligne', 'va-souligne', 'va-probleme', 'va-chapitre'].every((id) => drawn.includes(id)));
  const glass = spec.overlays.filter((o) => o.png === 'p'); assert.ok(glass.some((o) => o.dy === 18 && o.fade_in === 0.6), 'l’étiquette monte à l’export aussi');
});

test('à l’écran : régler puis garder sa version, sans mot technique', () => {
  const st = elementsBlank(), cur = findElement('va-titre')!; st.sel = cur.id;
  const h = elementsView(st, ''); for (const w of ['Taille', 'Durée de l’arrivée', 'Écart entre les mots', 'Couleur du texte', 'Enregistrer ma version', 'Rejouer']) assert.ok(h.includes(w), w);
  assert.doesNotMatch(h, /rideau|flou-mot|cubic|stagger<|JSON|undefined/);
  const mine = saveTuned(st, cur, { name: 'Mon titre', changes: { size: 0.12, speed: 1 } }, 'Vous', 1) as Element; assert.equal((mine.spec as TexteSpec).size, 0.12); assert.equal(mine.origin, 'humain');
  saveTuned(st, mine, { name: 'Mon titre', changes: { size: 0.08 } }, 'Vous', 2); assert.equal(st.items.length, 1, 'le sien se met à jour'); assert.equal((st.items[0]!.spec as TexteSpec).enter!.dur, 1);
  assert.equal(typeof saveTuned(st, cur, { name: '', changes: {} }, 'Vous', 3), 'string', 'un élément livré ne se remplace pas');
  st.items[0]!.name = '<img onerror=1>'; st.sel = st.items[0]!.id; assert.doesNotMatch(elementsView(st, ''), /<img/); assert.equal(allElements(st).length, SHIPPED.length + 1);
  assert.match(readFileSync('app/tools.json', 'utf8'), /ELEMENTS FIRST/);
});

test('un film d’avant garde l’entrée de son texte sur fond plein ; seul un élément posé maintenant entre d’un seul tenant', () => {
  setLibrary([]); const old = JSON.stringify([{ id: 'f', name: 'Ancien', w: 1080, h: 1920, blocks: [{ id: 'a', track: 'texte', tag: 'a', text: 'Un deux', start: 0, dur: 3, el: 'el-phrase-mot-a-mot', in: 'slide-up', bg: '#112233' }] }]);
  const v = parseVideos(old)[0]!; assert.ok(wordAnimOf(v.blocks[0]!), 'mot par mot, comme avant');
  videoTool([v], 'video_edit', { id: 'f', operations: [{ op: 'update', tag: 'a', set: { text: 'Trois' } }, { op: 'add', el: 'Phrase mot à mot', tag: 'b', text: 'Neuf', bg: '#112233', start: 3, dur: 2 }] }, []);
  assert.ok(wordAnimOf(at(v, 'a')), 'retoucher le texte n’y change rien'); assert.equal(wordAnimOf(at(v, 'b')), undefined);
  assert.equal(wordAnimOf(at(parseVideos(JSON.stringify([v]))[0]!, 'b')), undefined, 'et ça se relit');
});
