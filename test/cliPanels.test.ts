import test from 'node:test';
import assert from 'node:assert/strict';
import { newConversation } from '../app/cli/loop';
import { bar, contextPanel, directView, liveSessions, parseAgents, parseJobs, workersPanel, workingCount, type Workers } from '../app/cli/panels';
import type { SessionInfo } from '../app/cli/sessions';
import { makeTheme, visible } from '../app/cli/ui';

const t = makeTheme(false, false);
const AGENTS = [
  'claude-code · connected · access: read/write · unread messages: 2 · reserved: src/a.ts, src/b.ts · tasks in progress: t4, t5',
  'cli (you) · connected · access: read and propose · unread messages: 0',
  'codex · not seen for 3h · access: blocked · unread messages: 1',
  '(Write to an agent with message_post to=<name>; use channel task:<id> to talk about one task.)',
].join('\n');
const JOBS = [
  'j1 [doing] "relire le script" (review) from cli to claude-code, taken by claude-code (40%)',
  'j2 [waiting] "traduire la fiche" from claude-code to anyone',
  'j3 [done] "ancien" from cli to codex, taken by codex (100%)',
].join('\n');
const session = (id: string, mtime: number, agents: string[]): SessionInfo => ({ id, mtime, start: mtime - 1000, agents, last: null, lastSaid: 'Je lis le plan', calls: 7 });
const NOW = 1_000_000_000;

test('agent_list : noms, présence, droits, non lus, réservations, tâches en cours', () => {
  const a = parseAgents(AGENTS);
  assert.equal(a.length, 3);
  assert.deepEqual(a[0], { name: 'claude-code', you: false, online: true, seen: 'connected', access: 'écriture', unread: 2, reserved: ['src/a.ts', 'src/b.ts'], doing: ['t4', 't5'] });
  assert.equal(a[1].you, true); assert.equal(a[1].access, 'lecture');
  assert.equal(a[2].online, false); assert.equal(a[2].seen, '3h'); assert.equal(a[2].access, 'bloqué');
  assert.deepEqual(parseAgents('No agent seen yet.'), []);
});

test('job_list : statut, titre, qui demande, qui a pris et à quel avancement', () => {
  const j = parseJobs(JOBS);
  assert.equal(j.length, 3);
  assert.deepEqual(j[0], { id: 'j1', status: 'doing', title: 'relire le script', by: 'cli', to: 'claude-code', taker: 'claude-code', progress: 40 });
  assert.deepEqual([j[1].to, j[1].taker, j[1].progress], ['', '', 0]);
  assert.deepEqual(parseJobs('No job.'), []);
});

test('la barre : proportionnelle, jamais vide pour une valeur non nulle, jamais plus large que prévu', () => {
  assert.equal(bar(t, 50, 100, 10), '█████░░░░░');
  assert.equal(bar(t, 1, 10_000, 10), '█░░░░░░░░░');
  assert.equal(bar(t, 0, 100, 10), '░░░░░░░░░░');
  assert.equal(bar(t, 5, 0, 10), '░░░░░░░░░░');
  assert.equal(bar(t, 999, 100, 10), '██████████');
});

test('combien travaillent : tâche en cours, travail pris, session qui bouge ; pas soi-même, pas une session ancienne', () => {
  const w: Workers = { agents: parseAgents(AGENTS), jobs: parseJobs(JOBS), sessions: [session('aaaa1111', NOW - 30_000, ['codex']), session('bbbb2222', NOW - 600_000, ['vieux'])], now: NOW };
  assert.equal(liveSessions(w).length, 1);
  assert.equal(workingCount(w), 2, 'claude-code (tâches, travail) et codex (session)');
  assert.equal(workingCount({ ...w, sessions: [], jobs: [], agents: parseAgents('cli (you) · connected · access: read/write · unread messages: 0 · tasks in progress: t1') }), 0);
});

test('le panneau des agents : état, travaux ouverts avec avancement, sessions', () => {
  const w: Workers = { agents: parseAgents(AGENTS), jobs: parseJobs(JOBS), sessions: [session('aaaa1111bbbb', NOW - 30_000, ['codex'])], now: NOW };
  const p = workersPanel(t, w, 100);
  assert.match(p, /Agents +2 au travail/);
  assert.match(p, /● claude-code +au travail +écriture · 2 non lus · tâches t4, t5/);
  assert.match(p, /● cli \(toi\) +connecté/);
  assert.match(p, /● codex +au travail/, 'une session en cours compte comme du travail');
  assert.match(p, /Travaux confiés \(2\)/); assert.match(p, /j1 +relire le script cli → claude-code █+░* 40 %/); assert.match(p, /j2 +traduire la fiche claude-code → en attente de n'importe quelle IA/);
  assert.doesNotMatch(p, /ancien/, 'un travail fini n\'est plus listé');
  assert.match(p, /Sessions Claude Code \/ Codex \(1 en cours sur 1\)/); assert.match(p, /aaaa1111 codex 7 outils · en cours/);
  assert.match(workersPanel(t, { agents: [], jobs: [], sessions: [], now: NOW }, 80), /personne ne travaille[\s\S]*Aucun agent vu[\s\S]*aucun travail ouvert[\s\S]*aucune session suivie/);
});

test('le panneau de contexte : barres des trois postes, consommation, notes lues, outils appelés et refusés', () => {
  const conv = newConversation();
  conv.messages.push({ role: 'user', content: 'x'.repeat(400) }); conv.turns = 2; conv.usage = { input: 1000, output: 80, cacheRead: 500, cacheWrite: 0 };
  conv.log.push({ turn: 1, name: 'read_note', args: { path: 'Brain/nord.md' }, chars: 1200, cut: false, isError: false, ms: 12 }, { turn: 2, name: 'propose_edit', args: { path: 'Brain/sud.md' }, chars: 20, cut: false, isError: false, ms: 5 }, { turn: 2, name: 'video_edit', args: {}, chars: 30, cut: false, isError: true, ms: 3 });
  const p = contextPanel(t, { connection: 'claude-api', model: 'fake', provider: 'anthropic', agent: 'cli', system: 's'.repeat(800), tools: [{ name: 'a', description: 'd', inputSchema: {} }], on: ['memoire'], conv }, 'droits : lecture', 90);
  assert.match(p, /Contexte +claude-api · fake/); assert.match(p, /agent cli · droits : lecture/);
  assert.match(p, /consignes +█+░* +200 +\d+ %/); assert.match(p, /outils .*1 outils/); assert.match(p, /historique .*1 messages/);
  assert.match(p, /● memoire +○ projet/);
  assert.match(p, /2 tours · 1\u202f500 ↑ \(500 relus du cache\) · 80 ↓/);
  assert.match(p, /Notes lues \(1\)[\s\S]*Brain\/nord\.md/); assert.match(p, /Modifications proposées \(1\)[\s\S]*± Brain\/sud\.md/);
  assert.match(p, /Outils appelés \(3, 1 refusés ou en erreur\)/); assert.match(p, /tour 2 ✗ video_edit/);
});

test('un panneau vide est lisible, et la vue en direct réunit les deux sans déborder', () => {
  const input = { connection: '', model: '', provider: '', agent: 'cli', system: '', tools: [], on: [], conv: newConversation() };
  const p = contextPanel(t, input, '', 80);
  assert.match(p, /aucune connexion/); assert.match(p, /aucun tour pour l'instant/); assert.match(p, /Outils appelés \(0\)\n\s+aucun/);
  const d = directView(t, input, '', { agents: [], jobs: [], sessions: [], now: NOW }, 80, '12:00:00');
  assert.match(d, /Contexte[\s\S]*── agents · 12:00:00 · Ctrl\+C pour quitter ─+[\s\S]*Agents/);
  assert.ok(d.split('\n').every((l) => visible(l) <= 100));
});
