import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDecisions, serializeDecisions, blankDecisions, handleDecisions, actDecisions, conflictWith, check, contradictions, chain, decView2d, decView3d, decLayout, decGraph, type DecState, type Decision } from '../app/src/plugins/decisions';
import { pluginById, pluginByTool } from '../app/src/kit';

const NOW = 1_800_000_000_000, DAY = 86_400_000;
const f = (o: Record<string, string>): string => JSON.stringify(o);
function sample(): DecState {
  const s = blankDecisions();
  actDecisions(s, 'log', '', NOW, f({ title: 'Base de données : PostgreSQL', why: 'Transactions et JSON', area: 'Données', alternatives: 'SQLite; MongoDB', weight: '3' }));
  actDecisions(s, 'log', '', NOW + DAY, f({ title: 'Paiement par Stripe uniquement', area: 'Paiement' }));
  actDecisions(s, 'log', '', NOW + 2 * DAY, f({ title: 'Garder le mode hors ligne', area: 'Produit' }));
  return s;
}
const D = (title: string, area = 'Données', extra: Partial<Decision> = {}): Decision => ({ id: 'd99', title, why: '', area, by: 'x', t: 0, status: 'active', replaces: '', replacedBy: '', alternatives: [], tags: [], source: '', weight: 2, rejected: false, decidedAt: 0, ...extra });

test('plugin enregistré, outils reconnus', () => {
  assert.equal(pluginById('decisions')?.env, 'ia-rapports');
  for (const t of ['decision_log', 'decision_list', 'decision_read', 'decision_check']) assert.equal(pluginByTool(t)?.id, 'decisions');
});
test('lecture tolérante et aller-retour', () => {
  assert.deepEqual(parseDecisions(null).decisions, []); assert.deepEqual(parseDecisions('{{').decisions, []);
  const s = parseDecisions(JSON.stringify({ decisions: [{ id: 'd1', title: 'A', status: '??', replaces: 'd7', weight: 9 }, { id: 'x', title: 'B' }, { id: 'd2' }, null], dismissed: ['d1|d2', 3] }));
  assert.equal(s.decisions.length, 1); assert.equal(s.decisions[0].status, 'proposee'); assert.equal(s.decisions[0].replaces, ''); assert.equal(s.decisions[0].weight, 3); assert.deepEqual(s.dismissed, ['d1|d2', '3']);
  const s2 = sample(); const again = parseDecisions(serializeDecisions(s2)); assert.deepEqual(again.decisions, s2.decisions); assert.equal(serializeDecisions(again), serializeDecisions(s2));
});
test('l\'agent propose, seul l\'humain confirme ; remplacement', () => {
  const s = sample();
  const o = handleDecisions(s, 'decision_log', { title: 'Passer à SQLite pour la base', area: 'Données', replaces: 'd1', status: 'active' }, 'codex', NOW + 3 * DAY);
  assert.equal(o.isError, false); assert.equal(o.dirty, true); const d = s.decisions[3]; assert.equal(d.status, 'proposee'); assert.equal(d.by, 'codex'); assert.match(o.text, /PROPOSED/);
  assert.equal(s.decisions[0].status, 'active', 'rien ne change avant confirmation');
  assert.equal(handleDecisions(s, 'decision_confirm', { id: d.id }, 'Vous', NOW).isError, true);
  assert.equal(actDecisions(s, 'confirm', d.id, NOW, ''), true); assert.equal(d.status, 'active'); assert.equal(s.decisions[0].status, 'remplacee'); assert.equal(s.decisions[0].replacedBy, d.id);
  assert.deepEqual(chain(s, s.decisions[0]).map((x) => x.id), ['d1', 'd4']);
  assert.match(handleDecisions(s, 'decision_read', { id: 'd1' }, 'codex', NOW).text, /d1 \(replaced\) -> d4 \(active\)/);
  assert.equal(handleDecisions(s, 'decision_log', { title: 'X', replaces: 'd1' }, 'codex', NOW).isError, true, 'on ne remplace qu\'une décision active');
  const r = handleDecisions(s, 'decision_log', { title: 'Paiement aussi par PayPal', area: 'Paiement' }, 'codex', NOW); assert.equal(r.isError, false);
  assert.equal(actDecisions(s, 'reject', 'd5', NOW, ''), true); assert.equal(s.decisions[4].status, 'abandonnee'); assert.equal(s.decisions[4].rejected, true);
  assert.equal(actDecisions(s, 'confirm', 'd5', NOW, ''), false);
});
test('liste filtrée et erreurs', () => {
  const s = sample();
  assert.match(handleDecisions(s, 'decision_list', { area: 'données' }, 'c', NOW).text, /d1 · active · \[Données\]/);
  assert.doesNotMatch(handleDecisions(s, 'decision_list', { area: 'Paiement' }, 'c', NOW).text, /PostgreSQL/);
  assert.equal(handleDecisions(s, 'decision_list', { status: 'bizarre' }, 'c', NOW).isError, true);
  assert.equal(handleDecisions(s, 'decision_read', { id: 'd42' }, 'c', NOW).isError, true);
  assert.equal(handleDecisions(s, 'decision_check', {}, 'c', NOW).isError, true);
  assert.equal(handleDecisions(s, 'decision_log', { title: '' }, 'c', NOW).isError, true);
});
test('contradictions : option écartée, négation, mots opposés, même sujet', () => {
  const pg = D('Base de données : PostgreSQL', 'Données', { alternatives: ['SQLite'] });
  assert.equal(conflictWith({ title: 'Migrer vers SQLite' }, pg)?.level, 'conflit');
  assert.equal(conflictWith({ title: 'Base de données : MySQL', area: 'Données' }, D('Base de données : PostgreSQL'))?.level, 'a-verifier');
  assert.equal(conflictWith({ title: 'Ne pas utiliser de cache Redis' }, D('Utiliser un cache Redis'))?.level, 'conflit');
  assert.equal(conflictWith({ title: 'Supprimer le mode hors ligne' }, D('Garder le mode hors ligne'))?.level, 'conflit');
  assert.equal(conflictWith({ title: 'Never store passwords in clear text' }, D('Store passwords in clear text'))?.level, 'conflit');
  assert.equal(conflictWith({ title: 'Logo en noir et blanc', area: 'Design' }, D('Base de données : PostgreSQL')), null, 'sans rapport');
  assert.equal(conflictWith({ title: 'Utiliser Tailwind', area: 'Front' }, D('Utiliser TypeScript strict', 'Front')), null, 'verbe passe-partout ignoré');
  assert.equal(conflictWith({ title: 'Migrer vers SQLite', replaces: 'd99' }, pg), null, 'remplacement explicite');
  const s = sample(); const t = handleDecisions(s, 'decision_check', { text: 'Je vais supprimer le mode hors ligne' }, 'c', NOW).text;
  assert.match(t, /LIKELY CONFLICT with d3/); assert.match(t, /Word-based/);
  assert.match(handleDecisions(s, 'decision_check', { text: 'Ajouter une page À propos' }, 'c', NOW).text, /No conflict/);
  assert.equal(check(s, { title: 'Passer à MongoDB' })[0]?.d.id, 'd1');
});
test('alerte entre décisions actives du même domaine, et « pas de conflit »', () => {
  const s = sample(); actDecisions(s, 'log', '', NOW + 5 * DAY, f({ title: 'Supprimer le mode hors ligne', area: 'produit' }));
  const c = contradictions(s); assert.equal(c.length, 1); assert.equal(c[0].key, 'd3|d4');
  assert.match(decView2d(s), /Contradiction possible/);
  assert.equal(actDecisions(s, 'dismiss', 'd3|d4', NOW, ''), true); assert.equal(contradictions(s).length, 0);
  assert.equal(actDecisions(s, 'dismiss', 'bad', NOW, ''), false);
});
test('disposition 3D : déterministe, pas de points confondus, temps croissant par couloir', () => {
  const s = blankDecisions();
  for (let i = 0; i < 30; i++) actDecisions(s, 'log', '', NOW + (i % 3) * 1000, f({ title: `Décision ${i} sujet${i}`, area: ['A', 'B', 'C'][i % 3] }));
  const a = decLayout(s), b = decLayout(s); assert.deepEqual([...a], [...b]);
  const ps = [...a.values()]; for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) assert.ok(Math.hypot(ps[i].x - ps[j].x, ps[i].y - ps[j].y, ps[i].z - ps[j].z) >= 1.5);
  const g = decGraph(s); assert.equal(g.points.length, 30); assert.deepEqual(decGraph(s), g);
});
test('vues : HTML échappé, bandeau À confirmer', () => {
  const s = sample(); handleDecisions(s, 'decision_log', { title: '<script>alert(1)</script>', why: '"><img src=x>', area: '<b>Z</b>', alternatives: ['<i>y</i>'] }, '<agent>', NOW);
  const h2 = decView2d(s), h3 = decView3d({ ...s, ui: { ...s.ui, pick: 'd4' } });
  for (const h of [h2, h3]) assert.doesNotMatch(h, /<script|<img|<b>Z|<i>y|<agent>/);
  assert.match(h2, /À confirmer/); assert.match(h2, />Confirmer</);
  assert.match(decView2d(blankDecisions()), /Garde la trace/);
});
