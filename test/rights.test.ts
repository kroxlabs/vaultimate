import { test } from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { OWN_LENT, blankPolicy, check, kindOf, levelOf, parsePolicy, serializePolicy, setLevel, touch, rightsPanel } from '../app/src/rights';
import { HUMAN } from '../app/src/project';

test('sans réglage, une IA avance seule et demande pour ce qui compte', () => {
  const p = blankPolicy(); assert.equal(levelOf(p, 'codex'), 'important');
  for (const [tool, args] of [['ask', {}], ['propose_edit', {}], ['task_create', { title: 'x' }], ['publish_prepare', { id: 'c' }], ['schema_generate_x', {}]] as const) assert.equal(check(p, 'codex', tool, 1, args).ok, true, tool);
  for (const [tool, args, why] of [['idea_bank', { action: 'remove', id: 'i' }, /Supprime/], ['reference_style', { name: 's', remove: true }, /Supprime/], ['note_delete', {}, /Supprime/], ['site_deploy', {}, /Publie/], ['mail_send', {}, /Envoie/], ['render_job', { action: 'approve' }, /argent/], ['tool_run', { id: 't' }, /programme/], ['schema_generate', {}, /d’un coup/], ['claim_create', { paths: Array(21).fill('a') }, /d’un coup/]] as const) {
    const v = check(p, 'codex', tool, 2, args as Record<string, unknown>); assert.ok(!v.ok && 'ask' in v, tool); assert.match(v.ask, why);
  }
});
test('« me demander tout » demande pour chaque changement, et laisse lire et proposer', () => {
  const p = parsePolicy('{"def":"lecture","agents":{}}');
  assert.equal(check(p, 'codex', 'ask', 1).ok, true); assert.equal(check(p, 'codex', 'message_post', 1).ok, true);
  const v = check(p, 'codex', 'task_create', 2); assert.ok(!v.ok && 'ask' in v); assert.equal(p.agents.codex.denied, 0);
});
test('une rafale de changements demande un accord, puis repart', () => {
  const p = blankPolicy(); let asked = 0; for (let i = 0; i < 30; i++) if (!check(p, 'codex', 'task_create', 1000 + i, { title: `t${i}` }).ok) asked++;
  assert.equal(asked, 1); assert.equal(check(p, 'codex', 'task_create', 200_000).ok, true);
});
test('un réglage déjà fait garde sa portée', () => {
  const p = parsePolicy('{"def":"lecture","agents":{"a":{"level":"ecriture"},"b":{"level":"lecture"},"c":{"level":"bloque"}}}');
  assert.deepEqual(['a', 'b', 'c', 'neuf'].map((x) => levelOf(p, x)), ['ecriture', 'lecture', 'bloque', 'lecture']);
  assert.equal(check(p, 'a', 'idea_bank', 1, { action: 'remove' }).ok, true); assert.equal(check(p, 'b', 'task_create', 1).ok, false); assert.equal(check(p, 'c', 'ask', 1).ok, false);
  assert.equal(parsePolicy('{pas du json').def, 'lecture');
});
test('l\'humain autorise l\'écriture, ou bloque tout', () => {
  const p = blankPolicy(); touch(p, 'claude-pro', 1);
  assert.equal(setLevel(p, 'claude-pro', 'ecriture', 2), true); assert.equal(check(p, 'claude-pro', 'claim_create', 3).ok, true);
  setLevel(p, 'claude-pro', 'bloque', 4); assert.equal(check(p, 'claude-pro', 'ask', 5).ok, false);
  assert.equal(levelOf(p, HUMAN), 'ecriture'); assert.equal(setLevel(p, HUMAN, 'bloque', 6), false);
});
test('le niveau par défaut s\'applique aux nouveaux agents seulement', () => {
  const p = parsePolicy('{"def":"lecture"}'); touch(p, 'a', 1); p.def = 'ecriture'; touch(p, 'b', 2);
  assert.equal(levelOf(p, 'a'), 'lecture'); assert.equal(levelOf(p, 'b'), 'ecriture');
});
test('chaque outil du catalogue est classé, et aucun outil annoté lecture seule n\'est classé écriture', () => {
  const list = JSON.parse(readFileSync('app/tools.json', 'utf8')) as { name: string; annotations?: { readOnlyHint?: boolean } }[];
  for (const t of list) { const k = kindOf(t.name); assert.ok(['read', 'propose', 'write'].includes(k)); if (t.annotations?.readOnlyHint) assert.equal(k, 'read', t.name); }
  assert.equal(kindOf('task_create'), 'write'); assert.equal(kindOf('claim_create'), 'write'); assert.equal(kindOf('outil_inconnu'), 'write');
});
test('lecture tolérante du fichier de droits et aller-retour', () => {
  assert.deepEqual(parsePolicy(null), blankPolicy()); assert.deepEqual(parsePolicy('{pas du json'), { def: 'lecture', agents: {} });
  const q = parsePolicy('{"def":"nimporte","agents":{"x":{"level":"ecriture","denied":3},"Vous":{"level":"bloque"},"a b":{"level":"bloque"}}}');
  assert.equal(q.def, 'lecture'); assert.deepEqual(Object.keys(q.agents), ['x']); assert.equal(q.agents.x.level, 'ecriture');
  assert.deepEqual(parsePolicy(serializePolicy(q)), q);
});
test('le panneau échappe les noms et met les refus en tête', () => {
  const p = blankPolicy(); touch(p, 'ok', 5); touch(p, 'nul', 1); p.agents.nul.level = 'bloque'; check(p, 'nul', 'task_create', 2);
  const h = rightsPanel(p, 10, () => 'il y a 1 min'); assert.ok(h.indexOf('</i>nul<') > 0 && h.indexOf('</i>nul<') < h.indexOf('</i>ok<')); assert.match(h, /1 refus/);
});
test('ce qui a déjà son accord ailleurs n’est pas demandé deux fois ; un outil de l’utilisateur, si', () => {
  for (const def of ['lecture', 'important']) { const p = parsePolicy(JSON.stringify({ def }));
    for (const t of ['team_plan', 'team_step', 'job_update', 'tool_write', 'memory_save', 'code_commit']) assert.equal(check(p, 'codex', t, 1, { action: 'remove' }).ok, true, t);
    const v = check(p, 'codex', 'user_devis', 1); assert.ok(!v.ok && 'ask' in v);
    OWN_LENT.set('user_devis', ['codex']); assert.equal(check(p, 'codex', 'user_devis', 1).ok, true); assert.equal(check(p, 'autre', 'user_devis', 1).ok, false); OWN_LENT.clear(); }
});
