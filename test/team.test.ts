import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankHub, endRun, startRun, wakeFor, type Conn, type Run } from '../app/src/agentHub';
import { readFileSync } from 'node:fs';
import { leadTools, type ToolDef } from '../app/src/agentRun';
import { diffHtml, diffText, editHtml, parseDiff, testState, type Diff } from '../app/src/codeDiff';
import { addJob, jobTool, parseJobs, serializeJobs, type Job } from '../app/src/jobs';
import { advance, allowance, fixBrief, parsePlans, planText, serializePlans, settled, teamHuman, teamTool, teamView, yourTurn, type Plan, type Who } from '../app/src/team';

const NOW = 1_800_000_000_000;
const who: Who = { names: ['claude-code', 'codex', 'local', 'ouverte'], runnable: ['claude-code', 'codex', 'local'], chosen: (c) => (c === 'notes' ? 'local' : '') };
const STEPS = [{ id: 'lire', title: 'Chercher', cap: 'notes' }, { id: 'code', title: 'Coder', cap: 'coder', to: 'codex', after: ['lire'], details: 'Ajoute la quantité' }];
const world = (steps: unknown = STEPS, more = {}) => {
  const plans: Plan[] = [], jobs: Job[] = [], runs: Run[] = [];
  const call = (tool: string, a: Record<string, unknown>, me = 'chef') => teamTool(plans, jobs, tool, a, me, 'Mon projet', who, NOW);
  const made = call('team_plan', { goal: 'Panier', steps, ...more });
  const go = () => advance(plans, jobs, runs, NOW);
  const give = (id: string, by: string, done: string, verdict?: string) => { assert.ok(!jobTool(jobs, 'job_take', { id }, by, NOW).isError); const o = jobTool(jobs, 'job_update', { id, done, verdict }, by, NOW); go(); return o; };
  return { plans, jobs, runs, call, made, go, give, p: plans[0]! };
};

test('plan : rien ne part avant l’accord, puis les étapes se passent leurs résultats et le code est relu par une autre IA', () => {
  const w = world(); assert.equal(w.made.isError, false, w.made.text);
  assert.deepEqual(w.p.steps.map((s) => [s.to, s.reviewer]), [['local', ''], ['codex', 'claude-code']]);
  assert.equal(w.go(), false); assert.equal(w.jobs.length, 0); assert.match(planText(w.p, w.jobs), /do not start/i); assert.equal(settled(w.p), false);
  assert.ok(teamHuman(w.plans, w.jobs, 'approve', 't1', NOW)); w.go();
  assert.deepEqual(w.jobs.map((j) => [j.to, j.plan]), [['local', 't1']], 'la suite attend');
  w.give('j1', 'local', 'Le prix est dans src/panier.ts');
  assert.equal(w.jobs[1]!.to, 'codex'); assert.match(w.jobs[1]!.details, /src\/panier\.ts/); assert.match(w.jobs[1]!.details, /code_edit/);
  w.give('j2', 'codex', 'Fait');
  assert.equal(w.jobs[2]!.to, 'claude-code'); assert.equal(w.jobs[2]!.cap, 'relire-code'); assert.match(w.jobs[2]!.details, /code_diff \{agent:"codex"\}/);
  assert.equal(w.p.steps[1]!.state, 'review');
  assert.ok(w.give('j3', 'claude-code', 'Bien').isError, 'une relecture sans verdict est refusée');
  jobTool(w.jobs, 'job_update', { id: 'j3', done: 'Bien', verdict: 'ok' }, 'claude-code', NOW); w.go();
  assert.equal(w.p.steps[1]!.state, 'done'); assert.ok(settled(w.p));
  assert.ok(w.call('team_finish', { id: 't1', summary: 'x' }, 'codex').isError, 'seul le chef conclut');
  assert.equal(w.call('team_finish', { id: 't1', summary: 'Tout est fait' }).isError, false); assert.equal(w.p.status, 'done');
});
test('plan : quand l’étape est pour le chef, il le sait tout de suite', () => {
  const w = world([{ title: 'Décider', cap: 'planifier' }]); assert.equal(yourTurn(w.p, w.jobs, 'chef'), undefined); teamHuman(w.plans, w.jobs, 'approve', 't1', NOW); w.go();
  assert.match(planText(w.p, w.jobs, 'chef'), /YOUR TURN.*job_take \{id:"j1"\}/); assert.doesNotMatch(planText(w.p, w.jobs, 'codex'), /YOUR TURN/);
});
test('plan : un relecteur renvoie le travail avec sa raison, deux fois au plus', () => {
  const w = world([STEPS[1]].map((s) => ({ ...s, after: [] }))); teamHuman(w.plans, w.jobs, 'approve', 't1', NOW); w.go();
  for (let i = 0; i < 3; i++) { w.give(w.p.steps[0]!.job, 'codex', 'Fait'); w.give(w.p.steps[0]!.review, 'claude-code', 'Il manque le cas vide', 'redo'); if (i < 2) assert.match(w.jobs.at(-1)!.details, /WHAT TO CHANGE THIS TIME\n.*cas vide/); }
  assert.equal(w.p.steps[0]!.state, 'failed'); assert.match(planText(w.p, w.jobs), /Blocked/);
  assert.ok(w.call('team_step', { id: 't1', step: 'code', action: 'retry' }).isError, 'il faut dire quoi changer');
  w.call('team_step', { id: 't1', step: 'code', action: 'skip' }); assert.equal(w.p.steps[0]!.state, 'skipped');
});
test('plan : les demandes bancales sont refusées avec leurs raisons', () => {
  const no = (steps: unknown, re: RegExp) => { const w = world(steps); assert.ok(w.made.isError); assert.match(w.made.text, re); assert.equal(w.plans.length, 0); };
  no([], /1 to 12/); no([{ title: 'x', cap: 'magie' }], /unknown/); no([{ title: 'x', cap: 'notes', to: 'personne' }], /no AI named/);
  no([{ id: 'a', title: 'x', cap: 'notes', after: ['b'] }, { id: 'b', title: 'y', cap: 'notes' }], /not an earlier step/);
  no([{ title: 'x', cap: 'coder', to: 'codex', reviewer: 'Codex' }], /another AI/);
  const w = world(); assert.ok(w.call('team_plan', { goal: 'y', steps: STEPS }).isError, 'un plan ouvert à la fois');
});
test('plan : une étape rendue mais pas encore testée attend ; deux lancements sans résultat la font échouer', () => {
  const w = world([{ ...STEPS[1], after: [] }]); teamHuman(w.plans, w.jobs, 'approve', 't1', NOW); w.go();
  const j = w.jobs[0]!; jobTool(w.jobs, 'job_take', { id: 'j1' }, 'codex', NOW); jobTool(w.jobs, 'job_update', { id: 'j1', done: 'ok' }, 'codex', NOW); j.hold = true;
  assert.equal(w.go(), false); assert.equal(parseJobs(serializeJobs(w.jobs))[0]!.hold, false, 'à la réouverture, rien ne reste bloqué');
  const x = world([{ ...STEPS[1], after: [] }]); teamHuman(x.plans, x.jobs, 'approve', 't1', NOW); x.go();
  const h = blankHub(); for (let i = 0; i < 2; i++) { const r = startRun(h, x.jobs[0]!, 'codex', NOW + i); endRun(r, x.jobs[0], 'failed', 'pas connecté', 5, NOW + i); }
  advance(x.plans, x.jobs, h.runs, NOW + 9); assert.equal(x.p.steps[0]!.state, 'failed'); assert.match(x.p.steps[0]!.note, /pas connecté/);
});

const conns: Conn[] = ['codex', 'local'].map((name) => ({ name, kind: 'api', provider: 'openai', url: 'https://x', model: 'm', hasKey: true }));
test('accord : il couvre les travaux du plan, dans sa limite, et rien d’autre', () => {
  const w = world([{ ...STEPS[1], after: [] }], { max_runs: 2 }), h = blankHub(); teamHuman(w.plans, w.jobs, 'approve', 't1', NOW); w.go();
  const j = w.jobs[0]!, wake = (x: Job) => wakeFor(h, conns, x, NOW, allowance(w.plans, w.jobs, h.runs, x));
  assert.equal(wake(j).state, 'auto');
  const other = addJob(w.jobs, { title: 'x', details: '', by: 'chef', to: 'codex', cap: 'coder' }, NOW); assert.equal(wake(other).state, 'none');
  jobTool(w.jobs, 'job_create', { title: 'pirate', to: 'codex', cap: 'coder', plan: 't1' }, 'local', NOW); assert.equal(w.jobs.at(-1)!.plan, '', 'une IA ne peut pas se rattacher à un plan');
  for (let i = 0; i < 2; i++) Object.assign(startRun(h, j, 'codex', NOW), { end: NOW, status: 'ok' });
  assert.match((wake(j) as { why: string }).why, /limite de lancements/);
  teamHuman(w.plans, w.jobs, 'more', 't1', NOW); assert.equal(wake(j).state, 'auto');
  teamHuman(w.plans, w.jobs, 'stop', 't1', NOW); assert.equal(j.status, 'cancelled'); assert.equal(allowance(w.plans, w.jobs, h.runs, j), null);
});
test('plan : relu à l’identique, et l’écran échappe tout', () => {
  const w = world([{ title: '<img src=x>', cap: 'notes', to: 'ouverte' }]); assert.deepEqual(parsePlans(serializePlans(w.plans)), w.plans); assert.deepEqual(parsePlans('cassé'), []);
  const html = teamView(w.plans, w.jobs, [], who, NOW, () => 'à l’instant', () => ''); assert.ok(!html.includes('<img')); assert.match(html, /à ouvrir toi-même/); assert.match(html, /Approuver le plan/);
});

test('tests en échec : le travail repart avec le journal, sans payer de relecture', () => {
  const w = world([{ ...STEPS[1], after: [] }]); teamHuman(w.plans, w.jobs, 'approve', 't1', NOW); w.go();
  jobTool(w.jobs, 'job_take', { id: 'j1' }, 'codex', NOW); jobTool(w.jobs, 'job_update', { id: 'j1', done: 'ok' }, 'codex', NOW); w.jobs[0]!.broken = 'attendu 25, reçu 20'; w.go();
  assert.deepEqual(w.jobs.map((j) => j.to), ['codex', 'codex']); assert.match(w.jobs[1]!.details, /attendu 25, reçu 20/);
});
test('en parallèle : des IA différentes ensemble, une même IA l’une après l’autre, trois au plus', () => {
  const c = ['a', 'b', 'c', 'd'].map((name) => ({ ...conns[0]!, name })), h = blankHub(), jobs: Job[] = [], job = (to: string) => addJob(jobs, { title: to, details: '', by: 'chef', to, cap: 'coder' }, NOW), wake = (j: Job) => wakeFor(h, c, j, NOW, { left: 9 });
  startRun(h, job('a'), 'a', NOW); assert.match((wake(job('a')) as { why: string }).why, /autre travail/); assert.equal(wake(job('b')).state, 'auto');
  startRun(h, job('b'), 'b', NOW); startRun(h, job('c'), 'c', NOW); assert.match((wake(job('d')) as { why: string }).why, /3 IA/);
});
test('équipe lancée depuis l’application : le chef est rappelé pour ses étapes et pour conclure, trois fois au plus', () => {
  const plans: Plan[] = [], jobs: Job[] = [], h = blankHub(); const o = teamTool(plans, jobs, 'team_plan', { goal: 'G', steps: [{ title: 'Décider', cap: 'planifier' }] }, 'codex', '', { ...who, auto: true }, NOW);
  assert.match(o.text, /finish it now/); teamHuman(plans, jobs, 'approve', 't1', NOW); advance(plans, jobs, [], NOW);
  assert.equal(wakeFor(h, conns, jobs[0]!, NOW, allowance(plans, jobs, [], jobs[0]!)).state, 'auto', 'son propre travail');
  const finish = (j: Job): void => { jobTool(jobs, 'job_take', { id: j.id }, 'codex', NOW); jobTool(jobs, 'job_update', { id: j.id, done: 'x' }, 'codex', NOW); advance(plans, jobs, [], NOW); };
  finish(jobs[0]!); assert.match(jobs[1]!.title, /^Bilan/); assert.ok(jobs[1]!.lead && /team_finish/.test(jobs[1]!.details));
  finish(jobs[1]!); finish(jobs[2]!); finish(jobs[3]!); assert.equal(jobs.length, 4);
  assert.deepEqual(parsePlans(serializePlans(plans)), plans);
});
test('chef : il lit et propose, sans outil d’écriture ; et la correction garde les mots de l’utilisateur', () => {
  const names = leadTools(JSON.parse(readFileSync('app/tools.json', 'utf8')) as ToolDef[]).map((t) => t.name);
  assert.ok(names.includes('team_plan') && names.includes('code_search')); for (const t of ['code_edit', 'propose_edit', 'video_edit', 'job_create']) assert.ok(!names.includes(t), t);
  assert.match(fixBrief('src/a.ts:3 : trop long', 'codex', ''), /src\/a\.ts:3 : trop long/); assert.match(planText(world().p, []), /do not start/i);
  assert.ok(!editHtml({ root: '', agent: 'a', path: '<i>', was: 'a', now: '<b>', at: NOW, n: 1 }, NOW).includes('<b><'));
});

const D: Diff = { branch: 'agent/x', base: 'main', head: 'h1', dirty: false, stat: 's', cut: false, patch: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -3,2 +3,3 @@ fin\n même\n-vieux\n+<b>neuf</b>\n+++x\ndiff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ' };
test('relecture : lignes, numéros, échappement, et des tests qui ne valent que pour le code testé', () => {
  const f = parseDiff(D.patch); assert.deepEqual(f.map((x) => [x.path, x.added, x.removed, x.binary]), [['a.ts', 2, 1, false], ['i.png', 0, 0, true]]);
  assert.deepEqual(f[0]!.lines.filter((l) => l.kind === 'add').map((l) => [l.n, l.text]), [[4, '<b>neuf</b>'], [5, '++x']]);
  assert.ok(!diffHtml(D).includes('<b>neuf')); assert.match(diffText('x', { ...D, cut: true }), /partial/);
  const t = { ok: true, text: '', head: 'h1', seconds: 1 };
  assert.deepEqual([testState(D, undefined), testState(D, t), testState({ ...D, head: 'h2' }, t), testState({ ...D, dirty: true }, t), testState(D, { ...t, ok: false })], ['none', 'ok', 'old', 'old', 'ko']);
});
