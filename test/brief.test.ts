import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBriefs, serializeBriefs, blankBriefs, handleBrief, actBrief, compare, markAdded, layoutSchema, schemaSvg, quickAdd, briefView2d, briefView3d, briefGraph, findCriterion, lastRestate, BW, BH, type BriefState } from '../app/src/plugins/brief';
import { pluginById, pluginByTool } from '../app/src/kit';

const NOW = 1_800_000_000_000;
const f = (o: Record<string, string>): string => JSON.stringify(o);
function sample(): BriefState {
  const s = blankBriefs();
  actBrief(s, 'new', '', NOW, f({ title: 'Formulaire d\'inscription' }));
  actBrief(s, 'save', '', NOW, f({ title: 'Formulaire d\'inscription', goal: 'Un formulaire d\'inscription simple avec vérification de l\'email.', why: 'Les clients abandonnent', criteria: 'Email vérifié par un lien\nMot de passe de 12 caractères minimum\nInscription en moins de 30 secondes', constraints: 'Pas de dépendance externe', out: 'Connexion avec Google', examples: 'notes/inscription.md' }));
  const b = s.briefs[0]; quickAdd(b, 'Formulaire -> Vérification -> Compte créé');
  return s;
}

test('plugin enregistré, outils reconnus', () => {
  assert.equal(pluginById('brief')?.env, 'projet');
  for (const t of ['brief_list', 'brief_read', 'brief_restate', 'brief_question', 'brief_progress']) assert.equal(pluginByTool(t)?.id, 'brief');
});
test('lecture tolérante et aller-retour', () => {
  assert.deepEqual(parseBriefs(null).briefs, []); assert.deepEqual(parseBriefs('pas du json').briefs, []); assert.deepEqual(parseBriefs('{"briefs":"x"}').briefs, []);
  const s = parseBriefs(JSON.stringify([{ id: 'b1', title: 'T', status: 'valide', criteria: ['a', { text: 'b', status: 'zz' }, { nope: 1 }], nodes: [{ id: 'n1', label: 'A' }, { id: 'n1', label: 'dup' }], edges: [{ from: 'n1', to: 'n9' }] }, { id: '<bad id>' }, 42]));
  assert.equal(s.briefs.length, 1); const b = s.briefs[0];
  assert.equal(b.status, 'pret', 'validé sans reformulation : ramené à prêt');
  assert.deepEqual(b.criteria.map((c) => [c.id, c.text, c.status]), [['c1', 'a', 'todo'], ['c2', 'b', 'todo']]);
  assert.equal(b.nodes.length, 1); assert.equal(b.edges.length, 0);
  const s2 = sample(); const again = parseBriefs(serializeBriefs(s2)); assert.deepEqual(again.briefs, s2.briefs);
  assert.equal(serializeBriefs(again), serializeBriefs(s2));
});
test('cycle de vie : brouillon → prêt → reformulé → validé, l\'agent ne valide jamais', () => {
  const s = sample(); const b = s.briefs[0];
  assert.equal(handleBrief(s, 'brief_restate', { id: 'b1', restatement: 'Je fais un formulaire.' }, 'codex', NOW).isError, true, 'brouillon : refus');
  assert.equal(actBrief(s, 'ready', '', NOW, ''), true); assert.equal(b.status, 'pret');
  assert.equal(handleBrief(s, 'brief_progress', { id: 'b1', step: 'c1', status: 'done' }, 'codex', NOW).isError, true, 'pas encore validé');
  const o = handleBrief(s, 'brief_restate', { id: 'b1', restatement: 'Je crée un formulaire d\'inscription. L\'email est vérifié par un lien envoyé. J\'ajoute la connexion avec Google.', questions: ['Quel service d\'envoi ?'], plan_steps: ['Écrire le formulaire', 'Envoyer le lien'], status: 'valide' }, 'codex', NOW);
  assert.equal(o.isError, false); assert.equal(o.dirty, true); assert.equal(b.status, 'reformule', 'jamais validé par l\'agent');
  assert.match(o.text, /Mot de passe/); assert.match(o.text, /out-of-scope/);
  assert.equal(b.questions.length, 1);
  // l'agent tente de se faire passer pour l'humain ou d'appeler un outil inexistant
  assert.equal(handleBrief(s, 'brief_validate', { id: 'b1' }, 'Vous', NOW).isError, true); assert.equal(b.status, 'reformule');
  assert.equal(actBrief(s, 'validate', '', NOW, ''), true); assert.equal(b.status, 'valide'); assert.equal(lastRestate(b)?.verdict, 'valide');
  assert.equal(handleBrief(s, 'brief_restate', { id: 'b1', restatement: 'encore une autre version complète' }, 'codex', NOW).isError, true);
  const p = handleBrief(s, 'brief_progress', { id: 'b1', step: 'mot de passe 12 caractères', status: 'done' }, 'codex', NOW);
  assert.equal(p.isError, false); assert.equal(b.criteria[1].status, 'done'); assert.equal(b.status, 'valide');
  assert.equal(handleBrief(s, 'brief_progress', { id: 'b1', step: '2', status: 'validated' }, 'codex', NOW).isError, true);
  assert.equal(handleBrief(s, 'brief_progress', { id: 'b1', step: 'quelque chose d\'autre', status: 'done' }, 'codex', NOW).isError, true);
  // l'humain modifie le contenu : il faut reformuler
  actBrief(s, 'save', '', NOW, f({ title: b.title, goal: b.goal + ' Et un captcha.', criteria: b.criteria.map((c) => c.text).join('\n') }));
  assert.equal(b.status, 'pret'); assert.equal(b.criteria[1].status, 'done', 'les critères inchangés gardent leur état');
});
test('à revoir, question, réponse', () => {
  const s = sample(); actBrief(s, 'ready', '', NOW, ''); const b = s.briefs[0];
  handleBrief(s, 'brief_restate', { id: 'b1', restatement: 'Un formulaire, un email vérifié, un mot de passe.' }, 'codex', NOW);
  actBrief(s, 'redo', '', NOW, f({ comment: 'Tu oublies les 30 secondes' })); assert.equal(b.status, 'pret');
  assert.match(handleBrief(s, 'brief_read', { id: 'b1' }, 'codex', NOW).text, /redo it: "Tu oublies les 30 secondes"/);
  const q = handleBrief(s, 'brief_question', { id: 'B1', question: 'Faut-il un captcha ?' }, 'codex', NOW); assert.equal(q.isError, false);
  assert.equal(actBrief(s, 'answer', 'q1', NOW, f({ a_q1: 'Non' })), true);
  assert.match(handleBrief(s, 'brief_read', { id: 'b1' }, 'codex', NOW).text, /Answer \(Vous\): Non/);
  assert.match(handleBrief(s, 'brief_list', {}, 'codex', NOW).text, /b1 · pret/);
  assert.equal(handleBrief(s, 'brief_read', { id: 'b9' }, 'codex', NOW).isError, true);
});
test('lecture du brief : schéma en liens texte', () => {
  const s = sample(); const t = handleBrief(s, 'brief_read', { id: 'b1' }, 'codex', NOW).text;
  assert.match(t, /- Formulaire -> Vérification/); assert.match(t, /- Vérification -> Compte créé/); assert.match(t, /Out of scope \(do NOT do\):\n- Connexion avec Google/);
});
test('comparaison : critères repris / absents, hors périmètre prévu, mots ajoutés', () => {
  const s = sample(); const b = s.briefs[0];
  b.restates.push({ by: 'codex', t: NOW, text: 'Formulaire d\'inscription : email vérifié par un lien. On n\'ajoute pas la connexion Google. J\'utilise Firebase.', questions: [], plan: [], verdict: '', comment: '' });
  const c = compare(b, lastRestate(b));
  assert.deepEqual(c.criteria.map((x) => x.cov), ['repris', 'absent', 'absent']);
  assert.deepEqual(c.outOfScope, ['exclu'], 'mentionné à la forme négative');
  const html = markAdded('J\'utilise <Firebase>', c.added); assert.match(html, /<mark class="pk-brief-new">Firebase<\/mark>/); assert.match(html, /&lt;/);
  b.restates[0].text = 'Je fais le formulaire et la connexion avec Google.'; assert.deepEqual(compare(b, lastRestate(b)).outOfScope, ['prevu']);
});
test('critère par identifiant, numéro ou texte', () => {
  const b = sample().briefs[0];
  assert.equal(findCriterion(b, 'c3')?.id, 'c3'); assert.equal(findCriterion(b, '1')?.id, 'c1'); assert.equal(findCriterion(b, 'email vérifié')?.id, 'c1'); assert.equal(findCriterion(b, 'zzz'), undefined);
});
test('schéma : ajout rapide, renommer, relier, retirer', () => {
  const s = sample(); const b = s.briefs[0]; actBrief(s, 'edit', '', NOW, '');
  assert.deepEqual(b.nodes.map((n) => n.label), ['Formulaire', 'Vérification', 'Compte créé']); assert.equal(b.edges.length, 2);
  assert.equal(quickAdd(b, 'Formulaire -> Vérification'), false, 'rien de neuf');
  assert.equal(actBrief(s, 'node-ren', '', NOW, f({ n_n1: 'Saisie' })), true); assert.equal(b.nodes[0].label, 'Saisie');
  assert.equal(actBrief(s, 'link', '', NOW, f({ from: 'n3', to: 'n1', elabel: 'retour' })), true); assert.equal(b.edges.length, 3);
  assert.equal(actBrief(s, 'link', '', NOW, f({ from: 'n1', to: 'n1' })), false);
  assert.equal(actBrief(s, 'node-del', 'n2', NOW, ''), true); assert.equal(b.edges.length, 1);
  assert.equal(actBrief(s, 'edge-del', '0', NOW, ''), true); assert.equal(b.edges.length, 0);
});
test('disposition du schéma : déterministe, sans chevauchement, cycles tolérés', () => {
  const nodes = Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, label: `B${i}` }));
  const edges = [[0, 1], [0, 2], [1, 3], [2, 3], [3, 4], [4, 1], [5, 6], [6, 7], [0, 7], [8, 9], [9, 8], [10, 11]].map(([a, b]) => ({ from: `n${a}`, to: `n${b}`, label: '' }));
  const a = layoutSchema(nodes, edges), b = layoutSchema(nodes, edges); assert.deepEqual(a, b);
  for (let i = 0; i < a.placed.length; i++) for (let j = i + 1; j < a.placed.length; j++) { const p = a.placed[i], q = a.placed[j]; assert.ok(Math.abs(p.x - q.x) >= BW || Math.abs(p.y - q.y) >= BH, `${p.id} / ${q.id}`); }
  for (const p of a.placed) { assert.ok(p.x + BW <= a.w && p.y + BH <= a.h); }
  assert.ok(a.back.size >= 1);
  const pos = new Map(a.placed.map((p) => [p.id, p])); assert.ok((pos.get('n3') as { layer: number }).layer > (pos.get('n1') as { layer: number }).layer);
});
test('vues : HTML échappé', () => {
  const s = sample(); const b = s.briefs[0]; b.title = '<img src=x onerror=alert(1)>'; b.goal = '"><script>alert(1)</script>'; b.nodes[0].label = '<b>x</b>'; b.criteria[0].text = '<i>c</i>';
  b.questions.push({ id: 'q1', by: '<agent>', t: NOW, text: '<q>', answer: '', at: 0 });
  b.restates.push({ by: 'x', t: NOW, text: '<svg onload=1>', questions: [], plan: ['<p>'], verdict: '', comment: '' }); b.status = 'reformule';
  for (const h of [briefView2d(s, NOW), briefView3d(s), schemaSvg(b)]) { assert.doesNotMatch(h, /<script|<img|<svg onload|<b>x|<i>c|<q>|<agent>|<p>/); }
  assert.match(briefView2d(s, NOW), /Valider la reformulation/i);
  assert.match(briefView2d(blankBriefs(), NOW), /Créer un brief/i);
});
test('graphe 3D : objectif au centre, critères sur un anneau, un point par élément', () => {
  const s = sample(); const g = briefGraph(s.briefs[0]); const ids = g.points.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length); assert.deepEqual(g.points[0], { ...g.points[0], id: 'goal', x: 0, y: 0, z: 0 });
  const crit = g.points.filter((p) => p.id.startsWith('c:')); assert.equal(crit.length, 3); for (const p of crit) assert.ok(Math.abs(Math.hypot(p.x, p.z) - 8) < 1e-9);
  assert.equal(g.points.filter((p) => p.id.startsWith('n:')).length, 3);
  assert.deepEqual(briefGraph(s.briefs[0]), g);
});
