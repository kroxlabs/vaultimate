import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { memoryHuman, memoryTool, memoryView, parseMemory, recall, recallText, remember, serializeMemory, type Mem } from '../app/src/memory';
import { teamTool, type Plan, type Who } from '../app/src/team';

const NOW = 1_800_000_000_000;
const save = (l: Mem[], a: Record<string, unknown>, by = 'claude-code', project = 'Boutique') => remember(l, a, by, project, NOW);

test('mémoire : une IA note, une autre retrouve, avec la date et l’auteur', () => {
  const l: Mem[] = [];
  save(l, { kind: 'preference', text: 'Réponses courtes, en français' }); save(l, { kind: 'decision', text: 'Les paiements passent par Stripe, pas PayPal' });
  save(l, { kind: 'lesson', text: 'Les tests du panier échouent sans la base locale' }); save(l, { kind: 'decision', text: 'Thème sombre par défaut' }, 'codex', 'Blog');
  const t = recallText(l, 'ajoute un moyen de paiement', 'Boutique', NOW);
  assert.match(t, /Stripe.*noted by claude-code/); assert.match(t, /Réponses courtes/); assert.doesNotMatch(t, /Thème sombre/); assert.match(t, /not orders/);
  assert.match(memoryTool(l, 'memory_search', { query: 'thème sombre', all_projects: true }, 'codex', 'Boutique', NOW).text, /Thème sombre/);
  assert.equal(recall(l, 'paiement', 'Autre').some((m) => m.project === 'Boutique'), false);
  assert.deepEqual(parseMemory(serializeMemory(l)), l); assert.deepEqual(parseMemory('cassé'), []);
});
test('mémoire : pas de doublon, pas de secret, et ce que l’utilisateur a confirmé ne bouge pas', () => {
  const l: Mem[] = [];
  save(l, { kind: 'state', text: 'Le panier est terminé, reste la page de paiement' }); save(l, { kind: 'state', text: 'Le panier est terminé, reste la page de paiement et les mails' });
  assert.equal(l.length, 1); assert.match(l[0]!.text, /mails/);
  assert.ok(save(l, { kind: 'state', text: 'La clé est sk-ant-api03-abcDEF1234567890abcDEF1234567890' }).isError);
  assert.ok(save(l, { kind: 'autre', text: 'x' }).isError); assert.ok(save(l, { kind: 'state', text: 'x'.repeat(401) }).isError); assert.equal(l.length, 1);
  memoryHuman(l, 'write', 'm1', 'Le paiement est en ligne', NOW); assert.ok(l[0]!.sure);
  assert.match(save(l, { kind: 'state', text: 'Le paiement est cassé', replaces: 'm1' }).text, /only they can change it/); assert.equal(l[0]!.text, 'Le paiement est en ligne');
  memoryHuman(l, 'forget', 'm1', '', NOW); assert.equal(l.length, 0);
});
test('mémoire : bornée, et l’écran échappe tout', () => {
  const l: Mem[] = []; for (let i = 0; i < 620; i++) l.push({ id: `m${i}`, kind: 'state', text: `état ${i}`, project: '', by: 'a', at: i, source: '', sure: i === 0, uses: 0, used: 0 });
  save(l, { kind: 'lesson', text: 'dernier appris' }); assert.equal(l.length, 600); assert.ok(l.some((m) => m.id === 'm0') && l.some((m) => m.text === 'dernier appris'));
  const html = memoryView([{ ...l[0]!, text: '<img src=x>', project: '<i>', source: '<b>', by: '<u>' }], { edit: '', filter: '', msg: '' }, NOW, () => ''); assert.ok(!/<img|<i>|<b>|<u>/.test(html));
});

const who: Who = { names: ['codex'], runnable: ['codex'], chosen: () => '' };
test('accord dans le chat : après le plan, avec les vrais mots de l’utilisateur', () => {
  const l: Plan[] = [], call = (tool: string, a: Record<string, unknown>, heard?: Who['heard'], me = 'claude-code') => teamTool(l, [], tool, a, me, '', { ...who, heard }, NOW);
  assert.match(call('team_plan', { goal: 'G', steps: [{ title: 'x', cap: 'coder', to: 'codex' }] }).text, /STOP there/);
  const start = (said: string, heard?: Who['heard'], me?: string) => call('team_start', { id: 't1', user_said: said }, heard, me);
  assert.match(start('ok', { at: NOW - 5, text: 'fais tout' }).text, /has not written since/);
  assert.match(start('ok vas-y', { at: NOW + 5, text: 'non attends' }).text, /not in their last message/);
  assert.ok(start('ok', undefined, 'codex').isError && start('').isError); assert.equal(l[0]!.status, 'proposed');
  assert.equal(start('Ok, vas-y', { at: NOW + 5, text: 'ok vas-y !' }).isError, false); assert.equal(l[0]!.status, 'running'); assert.equal(l[0]!.said, 'Ok, vas-y');
});

test('rappel de Claude Code : la règle et les souvenirs ; application fermée, la règle seule et sans attendre', async () => {
  const home = mkdtempSync(join(tmpdir(), 'vh-rappel-')); mkdirSync(join(home, '.vaultimate'));
  const seen: { auth?: string; body?: { tool: string; args: { prompt: string; cwd: string } } } = {};
  const srv = createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => { seen.auth = q.headers.authorization; seen.body = JSON.parse(b); r.end(JSON.stringify({ text: 'SOUVENIR', isError: false })); }); });
  await new Promise<void>((ok) => { srv.listen(0, '127.0.0.1', ok); });
  const port = (srv.address() as { port: number }).port;
  const run = (p: number) => new Promise<{ out: string; ms: number }>((ok) => {
    writeFileSync(join(home, '.vaultimate', 'cli.json'), JSON.stringify({ port: p, token: 'jeton' }));
    const t = Date.now(), c = spawn(process.execPath, ['app/src-tauri/src/memoire.mjs', '--vaultimate-direct'], { env: { ...process.env, HOME: home, USERPROFILE: home } }); let out = '';
    c.stdout.on('data', (x) => { out += x; }); c.on('close', () => ok({ out, ms: Date.now() - t })); c.stdin.end(JSON.stringify({ prompt: 'corrige le panier', cwd: '/p/Boutique', hook_event_name: 'UserPromptSubmit' }));
  });
  const on = await run(port); srv.close(); assert.match(on.out, /^Vaultimate rule[\s\S]*SOUVENIR/); assert.equal(seen.auth, 'Bearer jeton'); assert.deepEqual(seen.body, { tool: 'cli_prompt', args: { prompt: 'corrige le panier', cwd: '/p/Boutique' } });
  const off = await run(1); assert.match(off.out, /^Vaultimate rule/); assert.ok(off.ms < 4000);
});
