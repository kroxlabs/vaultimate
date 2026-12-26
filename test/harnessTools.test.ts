import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bars, isNumeric, parseCsv, parseJsonTable, stats } from '../app/src/visu';
import { readFileSync } from 'node:fs';
import { allElements, elementsBlank, elementTool, ELEMENT_TOOLS, exportElement, filterElements, findElement, groupElements, parseElement, parseElements, saveElement, serializeElements, setLibrary, SHIPPED, removeElement } from '../app/src/elements';
import { elementWarnings, renderSpec, videoTool, videoText, ofTrack, block, fromModel, type Video } from '../app/src/video';
import { kindOf } from '../app/src/rights';
import { bannedOp, setBans } from '../app/src/bans';
import { parseTemplates, renderTemplate, saveTemplate, serializeTemplates, templatesBlank, templateTool, varsOf } from '../app/src/templates';

test('Visu : CSV avec guillemets, séparateurs et colonnes numériques', () => {
  const t = parseCsv('nom;ventes\n"Dupont; Jean";1 200,5\nMartin;300\n');
  assert.deepEqual(t.cols, ['nom', 'ventes']); assert.equal(t.rows[0][0], 'Dupont; Jean');
  assert.ok(isNumeric(t, 1) && !isNumeric(t, 0));
  const s = stats(t, 1)!; assert.equal(s.n, 2); assert.equal(s.max, 1200.5);
  assert.equal(bars(t, 0, 1).length, 2);
  assert.deepEqual(parseCsv('').cols, []);
  assert.equal(parseCsv('a,b\n"x""y",2').rows[0][0], 'x"y');
});
test('Visu : JSON tolérant, plafond de lignes', () => {
  assert.deepEqual(parseJsonTable('{oups').cols, []);
  assert.deepEqual(parseJsonTable('{"data":[{"a":1,"b":{"c":2}},{"a":3,"z":"x"}]}').cols, ['a', 'b', 'z']);
  const big = 'x\n' + Array.from({ length: 2500 }, (_, i) => i).join('\n');
  const t = parseCsv(big); assert.equal(t.rows.length, 2000); assert.equal(t.truncated, true);
});
test('Templates : variables, rendu, droits des agents, outils', () => {
  assert.deepEqual(varsOf('Bonjour {{client}}, le {{ date }} {{client}}'), ['client', 'date']);
  const r = renderTemplate('Salut {{a}} et {{b}}', { a: 'X' }); assert.equal(r.text, 'Salut X et {{b}}'); assert.deepEqual(r.missing, ['b']);
  const s = templatesBlank();
  assert.equal(typeof saveTemplate(s, { name: 'CR', body: 'Point {{date}}', by: 'Vous' }, 1), 'object');
  assert.equal(typeof saveTemplate(s, { name: 'cr', body: 'piraté', by: 'agent-x' }, 2), 'string', 'un agent ne remplace pas le modèle humain');
  assert.equal(templateTool(s, 'template_save', { name: 'Mail', body: 'Bonjour {{x}}' }, 'agent-x 1', 3).dirty, true);
  assert.match(templateTool(s, 'template_render', { name: 'mail', values: { x: 'Zoé' } }, 'a', 4).text, /Bonjour Zoé/);
  assert.equal(templateTool(s, 'template_render', { name: 'nope' }, 'a', 4).isError, true);
  assert.equal(parseTemplates(serializeTemplates(s.items)).length, 2);
  assert.deepEqual(parseTemplates('[1,{"id":3}]'), []);
});

const GOOD = { name: 'Titre calme', type: 'texte', category: 'Titres', tags: ['Titre', 'calme'], spec: { font: { family: 'Inter', weight: 600 }, size: 0.06, color: '#F4F4F2', enter: { kind: 'flou-mot', blur: 8, rise: 12, dur: 0.6, stagger: 0.08, curve: '.22,1,.36,1' } } };

test('Éléments : format validé, 3 éléments livrés, aucun effet interdit par défaut', () => {
  assert.deepEqual(SHIPPED.map((e) => e.name), ['Phrase mot à mot', 'Étiquette verre', 'Grand titre', 'Titre en fondu', 'Chiffre clé', 'Légende en bas', 'Mention discrète', 'Bouton d’action', 'Fenêtre autour d’une capture', 'Fondu flou', 'Passage lent', 'Passage vif']);
  assert.ok(SHIPPED.every((e) => e.use), 'chacun dit quand l’utiliser');
  const ph = SHIPPED[0].spec as { font: { family: string; weight: number }; enter: { blur: number; rise: number; dur: number; curve: number[] } };
  assert.equal(ph.font.family, 'Inter'); assert.equal(ph.font.weight, 600); assert.equal(ph.enter.blur, 8); assert.equal(ph.enter.rise, 12); assert.equal(ph.enter.dur, 0.6); assert.deepEqual(ph.enter.curve, [0.22, 1, 0.36, 1]);
  assert.equal(SHIPPED[9].type, 'transition'); assert.equal((SHIPPED[9].spec as { dur: number }).dur, 0.35);
  assert.ok(SHIPPED.every((e) => e.origin === 'livre' && e.v === 1));
  const meta = { by: 'Vous', origin: 'humain' as const, now: 1 };
  const ok = parseElement(GOOD, meta); assert.equal(typeof ok, 'object'); assert.deepEqual((ok as { tags: string[] }).tags, ['titre', 'calme']);
  const bad = (patch: object): string => String(parseElement({ ...GOOD, ...patch }, meta));
  assert.match(bad({ spec: { ...GOOD.spec, font: { family: 'Comic Sans', weight: 400 } } }), /n'est pas chargée/);
  assert.match(bad({ spec: { ...GOOD.spec, enter: { kind: 'rebond', dur: 0.5 } } }), /kind doit être/);
  assert.match(bad({ spec: { ...GOOD.spec, enter: { kind: 'fondu', curve: [0.3, 1.6, 0.5, 1] } } }), /rebond/);
  assert.match(bad({ type: 'hologramme' }), /type doit être/);
  assert.match(bad({ v: 9 }), /format v9 inconnu/);
  assert.match(String(parseElement({ name: 'S', type: 'son', spec: { src: '../x.wav' } }, meta)), /dossier du Studio/);
});

test('Effets interdits : rien par défaut, le réglage de l’humain ne vise que les IA', () => {
  setBans([]);
  const st = elementsBlank();
  assert.equal(typeof saveElement(st, { ...GOOD, name: 'Titre glitch' }, 'agent-x', 1), 'object', 'rien n’est interdit par défaut');
  setBans(['glitch', 'whoosh', 'flash', 'rebond']);
  assert.match(String(saveElement(st, { ...GOOD, name: 'Autre glitch' }, 'agent-x', 2)), /says no/);
  assert.match(String(saveElement(st, { name: 'S', type: 'son', spec: { src: 'sons/whoosh-1.wav' } }, 'agent-x', 3)), /whoosh/);
  assert.equal(typeof saveElement(st, { ...GOOD, name: 'Glitch à moi' }, 'Vous', 4), 'object', 'à la main, libre');
  assert.equal(parseElements(serializeElements(st.items)).length, st.items.length, 'un élément déjà enregistré ne disparaît jamais');
  assert.match(bannedOp({ fx: ['flash'] }) ?? '', /Flash/); assert.match(bannedOp({ in: 'pop' }) ?? '', /rebondit/);
  assert.equal(bannedOp({ fx: ['pulse'], in: 'fade' }), null);
  setBans([]);
});

test('Éléments : droits (un agent ne remplace rien), origines, import fichier local, aucune suppression par MCP', () => {
  const st = elementsBlank();
  assert.equal(typeof saveElement(st, GOOD, 'Vous', 1), 'object');
  assert.equal(st.items[0].origin, 'humain');
  assert.match(String(saveElement(st, { ...GOOD, name: 'titre CALME' }, 'agent-x', 2)), /appartient à Vous/);
  assert.match(String(saveElement(st, { ...GOOD, name: 'Phrase mot à mot' }, 'Vous', 2)), /livré avec Vaultimate/);
  const a = elementTool(st, 'element_save', { element: { ...GOOD, name: 'De agent' } }, 'agent-x 1', 3); assert.equal(a.dirty, true); assert.equal(st.items[0].origin, 'agent'); assert.equal(st.items[0].by, 'agent-x');
  assert.match(String(saveElement(st, { ...GOOD, name: 'de agent' }, 'agent-y', 4)), /appartient à agent-x/);
  assert.equal(typeof saveElement(st, { ...GOOD, name: 'de agent', category: 'Autres' }, 'agent-x', 5), 'object');
  assert.equal(typeof saveElement(st, { ...GOOD, name: 'Titre calme', category: 'Humain change' }, 'Vous', 6), 'object', 'l’humain peut tout remplacer');
  // import : fichier local seulement
  const file = JSON.stringify({ elements: [{ name: 'Passage doux', type: 'transition', category: 'Passages', tags: ['flou'], spec: { kind: 'flou', radius: 12, dur: 0.4, curve: [0.4, 0, 0.2, 1] } }, { name: 'Mauvais', type: 'texte', spec: { font: { family: 'Zzz' } } }] });
  const imp = elementTool(st, 'element_import', { path: 'elements/passage.json' }, 'agent-z', 7, file);
  assert.equal(imp.dirty, true); assert.match(imp.text, /1 element\(s\) imported/); assert.match(imp.text, /Refused/);
  assert.equal(findElement('Passage doux'), undefined, 'bibliothèque active non touchée avant setLibrary');
  assert.equal(st.items.find((e) => e.name === 'Passage doux')!.origin, 'importe');
  assert.match(elementTool(st, 'element_import', { path: 'https://exemple.test/x.json' }, 'a', 8, null).text, /Network sources/);
  assert.equal(elementTool(st, 'element_import', { path: 'absent.json' }, 'a', 8, null).isError, true);
  // export puis ré-import identique
  const exp = elementTool(st, 'element_export', { name: 'Passage doux' }, 'a', 9).text; assert.doesNotMatch(exp, /"origin"|"by"/);
  const st2 = elementsBlank(); assert.equal(elementTool(st2, 'element_import', { path: 'x.json' }, 'agent-z', 10, exp).dirty, true);
  assert.deepEqual((st2.items[0].spec), st.items.find((e) => e.name === 'Passage doux')!.spec);
  // persistance
  assert.equal(parseElements(serializeElements(st.items)).length, st.items.length); assert.deepEqual(parseElements('[1,{"id":"x"}]'), []);
  // aucun outil MCP ne supprime ; suppression humaine seulement
  assert.ok(ELEMENT_TOOLS.every((t) => !/delete|remove/.test(t)));
  const id = st.items[0].id; removeElement(st, id); assert.ok(!st.items.some((e) => e.id === id));
});

test('Éléments : liste triée par type et catégorie, filtres type / étiquette / origine / recherche', () => {
  const st = elementsBlank();
  saveElement(st, GOOD, 'Vous', 1); saveElement(st, { name: 'Bruit doux', type: 'son', category: 'Ambiances', tags: ['calme'], spec: { src: 'sons/doux.wav' } }, 'agent-x', 2);
  const all = allElements(st);
  const g = groupElements(all); assert.deepEqual(g.map((x) => x.type), ['texte', 'transition', 'verre', 'son']);
  assert.deepEqual(g[0].cats.map((c) => c.category), ['Données', 'Étiquettes', 'Sous-titres', 'Titres']);
  assert.deepEqual(filterElements(all, { type: 'son' }).map((e) => e.name), ['Bruit doux']);
  assert.deepEqual(filterElements(all, { tag: 'calme' }).map((e) => e.name).sort(), ['Bruit doux', 'Titre calme', 'Titre en fondu']);
  assert.deepEqual(filterElements(all, { origin: 'livre' }).length, SHIPPED.length);
  assert.deepEqual(filterElements(all, { origin: 'agent' }).map((e) => e.name), ['Bruit doux']);
  assert.deepEqual(filterElements(all, { q: 'ETIQUETTE' }).map((e) => e.name).sort(), ['Bouton d’action', 'Mention discrète', 'Étiquette verre']);
  const t = elementTool(st, 'element_list', { type: 'texte' }, 'a', 3).text;
  assert.match(t, /^TEXTE \(\d+\)\n {2}Données:/); assert.doesNotMatch(t, /TRANSITION/); assert.match(t, /\[agent agent-x\]|\[humain\]/);
  assert.match(elementTool(st, 'element_list', { tag: 'inconnu' }, 'a', 3).text, /No element/);
});

test('Éléments : outils déclarés (tools.json) et droits comme les templates', () => {
  const defs = JSON.parse(readFileSync('app/tools.json', 'utf8')) as { name: string; annotations: { readOnlyHint: boolean } }[];
  for (const n of ELEMENT_TOOLS) { const d = defs.find((x) => x.name === n); assert.ok(d, `${n} dans tools.json`); assert.equal(d!.annotations.readOnlyHint, kindOf(n) === 'read', `${n} : lecture seule cohérente avec rights.ts`); }
  assert.equal(kindOf('element_save'), 'write'); assert.equal(kindOf('element_list'), 'read');
});

const filmWith = (): Video => { const v = fromModel('vide', 'Essai', 'vertical'); return v; };
test('Éléments appliqués : des blocs normaux sur les pistes, modifiables, déplaçables, supprimables, jamais aplatis', () => {
  const st = elementsBlank(); saveElement(st, { name: 'Bruit doux', type: 'son', category: 'Ambiances', spec: { src: 'sons/doux.wav', volume: 0.5 } }, 'Vous', 1); setLibrary(st.items);
  const list: Video[] = [filmWith()];
  const r = videoTool(list, 'video_edit', { name: 'Essai', operations: [
    { op: 'add', track: 'video', tag: 'fond', dur: 6, fill: '#0B0B0F' }, { op: 'add', track: 'video', tag: 'fond2', dur: 4, fill: '#F4F4F2', el: 'Fondu flou' },
    { op: 'add', el: 'Phrase mot à mot', tag: 'phrase', text: 'Bonjour le monde', start: 1, dur: 3 },
    { op: 'add', el: 'Étiquette verre', tag: 'etiq', text: 'Nouveau', start: 2, dur: 2 },
    { op: 'add', el: 'Bruit doux', tag: 'ambiance', start: 0, dur: 5 },
  ] }, ['sons/doux.wav']);
  assert.equal(r.isError, false, r.text); const v = list[0];
  const by = (t: string) => v.blocks.find((b) => b.tag === t)!;
  assert.equal(by('phrase').track, 'texte'); assert.equal(by('phrase').el, 'el-phrase-mot-a-mot'); assert.equal(by('phrase').in, 'slide-up');
  assert.equal(by('etiq').track, 'texte'); assert.equal(by('etiq').el, 'el-etiquette-verre');
  assert.equal(by('ambiance').track, 'son'); assert.equal(by('ambiance').src, 'sons/doux.wav'); assert.equal(by('ambiance').volume, 0.5);
  assert.equal(by('fond2').track, 'video'); assert.equal(by('fond2').transition, 'flou'); assert.equal(by('fond2').tdur, 0.35); assert.equal(by('fond2').tradius, 24); assert.deepEqual(by('fond2').tcurve, [0.4, 0, 0.2, 1]); assert.equal(by('fond2').el, 'el-fondu-flou');
  assert.equal(ofTrack(v, 'texte').length, 2); assert.equal(ofTrack(v, 'son').length, 1);
  assert.match(videoText(v), /el=Phrase mot à mot/);
  // chaque bloc se modifie un par un (SETTABLE), sans toucher aux autres
  const u = videoTool(list, 'video_edit', { id: v.id, touches: ['phrase'], operations: [{ op: 'update', tag: 'phrase', set: { text: 'Autre texte', color: '#ffffff', size: 0.08, start: 1.5 } }] }, []);
  assert.equal(u.isError, false, u.text); assert.equal(by('phrase').text, 'Autre texte'); assert.equal(by('phrase').el, 'el-phrase-mot-a-mot', 'le lien reste');
  const bad = videoTool(list, 'video_edit', { id: v.id, touches: ['phrase'], operations: [{ op: 'update', tag: 'etiq', set: { text: 'x' } }] }, []);
  assert.equal(bad.isError, true, 'la garantie touches voit aussi les blocs liés');
  // déplacer, remplacer l'élément, détacher
  assert.equal(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'move', tag: 'etiq', start: 3 }] }, []).isError, false); assert.equal(by('etiq').start, 3);
  assert.equal(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'update', tag: 'phrase', set: { el: 'Étiquette verre' } }] }, []).isError, false); assert.equal(by('phrase').el, 'el-etiquette-verre');
  assert.equal(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'update', tag: 'phrase', set: { el: '' } }] }, []).isError, false); assert.equal(by('phrase').el, '');
  assert.match(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'update', tag: 'phrase', set: { el: 'Bruit doux' } }] }, []).text, /son track|sound|goes on the son/);
  assert.match(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'add', el: 'Inconnu', text: 'x' }] }, []).text, /unknown element/);
  // supprimer chaque élément appliqué, un par un ; le film (les autres blocs) reste
  const n = v.blocks.length;
  for (const t of ['etiq', 'ambiance', 'fond2']) assert.equal(videoTool(list, 'video_edit', { id: v.id, operations: [{ op: 'delete', tag: t }] }, []).isError, false);
  assert.equal(v.blocks.length, n - 3); assert.ok(v.blocks.some((b) => b.tag === 'fond'));
});

test('Éléments : sans élément le bloc est exactement le même ; l’export signale ce qui n’est pas rendu au lieu de l’omettre', () => {
  assert.equal(block({ track: 'texte', text: 'a' }).el, ''); assert.equal(block({ track: 'texte', text: 'a', el: 'x'.repeat(80) }).el.length, 40);
  setLibrary([]);
  const list: Video[] = [];
  videoTool(list, 'video_edit', { name: 'E', operations: [{ op: 'add', track: 'video', tag: 'a', dur: 5, fill: '#0B0B0F' }, { op: 'add', tag: 'libre', text: 'Libre', start: 0, dur: 2 }, { op: 'add', el: 'Phrase mot à mot', tag: 'ph', text: 'Mot à mot', start: 1, dur: 3 }, { op: 'add', el: 'Étiquette verre', tag: 'v', text: 'E', start: 2, dur: 2 }] }, []);
  const v = list[0];
  // Le rendu est natif : le flou, le mot à mot et le verre ne sont plus des « éléments non rendus ».
  assert.equal(elementWarnings(v).length, 0);
  assert.match(videoText(v), /el=Phrase mot à mot/);
  const spec = renderSpec(v, () => false, () => ({ png: 'p', x: 0, y: 0 }), 'e', 'e') as { overlays: { fade_in: number; dy: number }[] };
  const libre = spec.overlays[0], phrase = spec.overlays[1];
  assert.equal(libre.fade_in, 0.4); assert.equal(libre.dy, 0, 'bloc libre : comportement d’avant (fondu 0,4 s)');
  assert.equal(phrase.fade_in, 0.6); assert.equal(phrase.dy, 12, 'élément : durée et montée de l’élément');
  // élément introuvable : bloc rendu comme un bloc libre, et signalé
  v.blocks.find((b) => b.tag === 'ph')!.el = 'disparu';
  assert.match(elementWarnings(v).join(' '), /introuvable/);
});
