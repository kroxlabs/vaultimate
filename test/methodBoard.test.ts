import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, blank, canUndo, fromNote, gateAnswer, gateBefore, gatesAsked, handle, parse, serialize, toNote, view2d, type MState } from '../app/src/plugins/methodes';
import { BLOCKS, BLOCK_ICONS, iconOf, TEMPLATES } from '../app/src/methodTemplates';
import { boxesOf } from '../app/src/methodView';

const NOW = 1_800_000_000_000, ctx = { space: 'x', now: NOW, agents: [], mode: '2d' as const };
const from = (id: string): MState => { const s = blank(); assert.equal(act(s, 'template', id, NOW, ''), true); return s; };
const cur = (s: MState) => s.reports.find((m) => m.id === s.open)!;
const step = (s: MState, label: string, state: string, why = '') => handle(s, 'method_step', { id: cur(s).id, job: 'V1', step: label, state, why }, 'claude', NOW);

test('Modèles : chacun est entier, relié, et s’ouvre comme une méthode déjà à vous', () => {
  for (const t of TEMPLATES) {
    const ids = new Set(t.nodes.map((n) => n.id)); assert.equal(ids.size, t.nodes.length, t.id);
    for (const [a, b] of t.edges) assert.ok(ids.has(a) && ids.has(b), `${t.id} ${a}-${b}`);
    for (const n of t.nodes) assert.ok(t.edges.some(([a, b]) => a === n.id || b === n.id), `${t.id} ${n.id} isolé`);
    const s = from(t.id); assert.ok(cur(s).kept); assert.deepEqual(parse(serialize(s)).reports, s.reports);
    const boxes = [...boxesOf(cur(s).nodes, cur(s).edges).boxes.values()]; for (const a of boxes) for (const b of boxes) assert.ok(a === b || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${t.id} : ${a.id} sur ${b.id}`);
  }
  for (const b of BLOCKS) assert.ok(BLOCK_ICONS[b.icon], b.id); assert.equal(iconOf('step', 'Vérifier le tout'), 'verifier');
  const s = from('video'); act(s, 'template', 'video', NOW, ''); assert.equal(s.reports[1].title, 'Faire une vidéo courte 2');
});
test('Votre accord : l’IA ne passe pas sans la réponse de l’humain', () => {
  const s = from('contenu');
  assert.equal(step(s, 'Trouver trois sujets', 'done', 'Trois sujets tirés des questions reçues.').isError, false);
  const early = step(s, 'Écrire le contenu', 'doing'); assert.equal(early.isError, true); assert.equal(early.dirty, true, 'l’accord est demandé tout seul');
  assert.equal(gatesAsked(s)[0].node.label, 'Choisir le sujet');
  assert.equal(step(s, 'Choisir le sujet', 'done').isError, true, 'elle ne peut pas répondre à votre place');
  assert.equal(step(s, 'Choisir le sujet', 'skip').isError, true);
  const m = cur(s); assert.equal(act(s, 'gateno', `${m.id}~choix`, NOW, JSON.stringify({ word: 'Plus concret' })), true);
  assert.deepEqual(gateAnswer(m), { step: 'Choisir le sujet', job: 'V1', ok: false, word: 'Plus concret' }); assert.equal(gateAnswer(m), null, 'donnée une seule fois');
  assert.match(step(s, 'Écrire le contenu', 'doing').text, /Plus concret/);
  assert.equal(step(s, 'Choisir le sujet', 'doing').isError, false); assert.equal(gatesAsked(s).length, 1);
  act(s, 'gateok', `${m.id}~choix`, NOW, ''); assert.equal(gateAnswer(m)?.ok, true);
  assert.equal(step(s, 'Écrire le contenu', 'doing').isError, false);
  assert.equal(step(s, 'Publier', 'doing').isError, true, 'le second accord compte aussi');
  assert.deepEqual(parse(serialize(s)).reports, s.reports);
});
test('Votre accord : une branche qui l’évite reste libre, une boucle ne bloque pas', () => {
  const s = from('demande'), m = cur(s); m.edges.push({ from: 'comprendre', to: 'faire', label: 'petit travail', by: 'Vous' });
  assert.equal(gateBefore(m, undefined, 'faire'), null); assert.equal(gateBefore(m, undefined, 'plan'), null);
  m.edges.pop(); assert.equal(gateBefore(m, undefined, 'faire')?.id, 'accord'); assert.equal(gateBefore(m, undefined, 'fini')?.id, 'accord');
});
test('Blocs : à la suite, sur une flèche, puis annuler et rétablir', () => {
  const s = from('semaine'), m = cur(s), n = m.nodes.length, first = JSON.stringify([m.nodes, m.edges]);
  const put = (more: object) => act(s, 'block', '', NOW, JSON.stringify({ all: {}, at: [10, 20], label: 'Vérifier', kind: 'step', ...more }));
  assert.equal(put({ after: 'pret' }), true); assert.ok(m.edges.some((e) => e.from === 'pret' && e.to === m.nodes[n].id));
  assert.equal(put({ edge: 'bilan~reste' }), true); const id = m.nodes[n + 1].id;
  assert.ok(!m.edges.some((e) => e.from === 'bilan' && e.to === 'reste') && m.edges.some((e) => e.from === 'bilan' && e.to === id) && m.edges.some((e) => e.from === id && e.to === 'reste'));
  act(s, 'undo', '', NOW, ''); act(s, 'undo', '', NOW, ''); assert.equal(JSON.stringify([m.nodes, m.edges]), first); assert.deepEqual(canUndo(s), { undo: false, redo: true });
  act(s, 'redo', '', NOW, ''); assert.equal(m.nodes.length, n + 1);
  act(s, 'edit', 'bilan', NOW, JSON.stringify({ label: 'Relire', kind: 'data', note: 'Dix minutes.' })); assert.equal(canUndo(s).redo, false, 'une nouvelle modification efface le futur');
  assert.match(handle(s, 'method_read', { id: m.id }, 'a', NOW).text, /Dix minutes\./);
  act(s, 'edgelabel', 'reste~priorites', NOW, JSON.stringify({ label: 'si utile' })); assert.match(handle(s, 'method_read', { id: m.id }, 'a', NOW).text, /si utile/);
});
test('Votre accord survit à l’aller-retour par la note', () => {
  const s = from('demande'), m = cur(s); assert.ok(fromNote(m, toNote(m), NOW)); assert.equal(m.nodes.find((n) => n.id === 'accord')?.kind, 'approval');
});
test('Écran : les textes sont échappés, une méthode proposée demande un accord', () => {
  const s = blank(); handle(s, 'method_propose', { title: '<img>', nodes: ['<b>A</b>', { label: 'Accord', kind: 'approval' }] }, 'claude', NOW);
  assert.match(view2d(s, ctx), /à approuver/); s.open = s.reports[0].id; const html = view2d(s, ctx);
  assert.ok(!html.includes('<img>') && !html.includes('<b>A</b>')); assert.match(html, /Approuver/); assert.match(html, /data-mb-block="accord"/);
});
