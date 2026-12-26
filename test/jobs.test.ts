import test from 'node:test';
import assert from 'node:assert/strict';
import { jobHuman, jobsView, jobTool, parseJobs, serializeJobs, JOB_TOOLS, STALE_MS, type Job } from '../app/src/jobs';
import { kindOf } from '../app/src/rights';

test('travail confié, pris, suivi, rendu puis validé', () => {
  const l: Job[] = [];
  const t = (tool: string, args: Record<string, unknown>, me: string, now = 1000) => jobTool(l, tool, args, me, now);
  assert.equal(t('job_create', { title: 'Relire le film', to: 'gpt', check: true, details: 'film v2' }, 'claude').isError, false);
  assert.match(t('job_take', {}, 'claude').text, /No job waiting/);
  assert.ok(t('job_take', { id: 'j1' }, 'autre').isError);
  assert.match(t('job_take', {}, 'GPT').text, /another agent's words/);
  assert.ok(t('job_update', { id: 'j1', progress: 50 }, 'claude').isError);
  t('job_update', { id: 'j1', progress: 140, note: 'presque' }, 'GPT');
  assert.equal(l[0].progress, 99);
  t('job_update', { id: 'j1', done: 'relu', files: ['a.png'] }, 'GPT');
  assert.equal(l[0].status, 'review');
  assert.ok(t('job_update', { id: 'j1', accept: true }, 'GPT').isError, 'on ne valide pas son propre travail');
  assert.equal(t('job_update', { id: 'j1', accept: true }, 'claude').isError, false);
  assert.equal(l[0].status, 'done');
  assert.deepEqual(parseJobs(serializeJobs(l))[0].files, ['a.png']);
});

test('travail abandonné libéré ; l’humain annule, réattribue, retire', () => {
  const l: Job[] = [];
  jobTool(l, 'job_create', { title: 'Monter' }, 'claude', 0);
  assert.ok(jobTool(l, 'job_create', { title: 'x', to: 'Vous' }, 'claude', 0).isError);
  assert.match(jobTool(l, 'job_take', {}, 'claude', 1).text, /No job/, 'on ne prend pas sa propre demande ouverte à tous');
  jobTool(l, 'job_take', {}, 'gpt', 1);
  assert.equal(jobTool(l, 'job_list', {}, 'x', STALE_MS + 2).dirty, true);
  assert.equal(l[0].status, 'waiting');
  assert.equal(jobHuman(l, 'assign', 'j1', 'codex', 5), true); assert.equal(l[0].to, 'codex');
  assert.equal(jobHuman(l, 'remove', 'j1', '', 5), false);
  assert.equal(jobHuman(l, 'cancel', 'j1', '', 6), true);
  assert.equal(jobHuman(l, 'remove', 'j1', '', 7), true); assert.equal(l.length, 0);
});

test('écran : texte des IA échappé, pas de champ de saisie ; droits', () => {
  const l: Job[] = [];
  jobTool(l, 'job_create', { title: '<img src=x>', details: '<script>' }, 'claude', 0);
  const h = jobsView(l, ['gpt'], 1, () => 'à l’instant');
  assert.ok(!h.includes('<img') && !h.includes('<script'));
  assert.ok(!/<input|<textarea/.test(h));
  assert.match(jobsView([], [], 0, () => ''), /confie la relecture/);
  assert.deepEqual(JOB_TOOLS.map(kindOf), ['read', 'propose', 'propose', 'propose', 'read']);
});
