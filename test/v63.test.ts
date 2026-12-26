import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN, parseTasks, projectBlank, projectTool, serializeTasks } from '../app/src/project';
import { ganttHtml, progressHtml, shift, status } from '../app/src/timeline';
import { describe, overviewHtml, readable, structureFlow } from '../app/src/ideOverview';
import { blankPolicy, check, parsePolicy, rulesText, serializePolicy, setSheet, touch } from '../app/src/rights';

const NOW = Date.parse('2026-12-13T12:00:00Z');

test('frise : dates, dépendance, glisser, et les mêmes chiffres pour l’IA et pour l’écran', () => {
  const ps = projectBlank();
  projectTool(ps, 'task_create', { title: 'Maquette', start: '2026-12-10', due: '2026-12-12' }, 'claude-code', NOW);
  const first = ps.tasks[0].id;
  assert.equal(projectTool(ps, 'task_create', { title: 'Site', start: '2026-12-11', due: '2026-12-20', after: first }, 'codex', NOW).isError, false);
  assert.equal(projectTool(ps, 'task_create', { title: 'x', after: 'inconnue' }, 'codex', NOW).isError, true);
  let s = status(ps.tasks, NOW);
  assert.deepEqual([s.late.length, s.waiting.length, s.clash.length, s.end], [1, 1, 1, '2026-12-20']);
  const site = ps.tasks.find((t) => t.title === 'Site')!;
  assert.equal(shift(ps, site.id, 3, 'move', NOW), true);
  assert.deepEqual([site.start, site.due], ['2026-12-14', '2026-12-23']);
  shift(ps, site.id, -30, 'end', NOW); assert.equal(site.due, site.start);
  assert.equal(status(ps.tasks, NOW).clash.length, 0);
  projectTool(ps, 'task_update', { id: first, status: 'done' }, 'claude-code', NOW);
  s = status(ps.tasks, NOW); assert.deepEqual([s.percent, s.waiting.length], [50, 0]);
  assert.match(projectTool(ps, 'project_status', {}, 'codex', NOW).text, /1\/2 tasks done[\s\S]*channel 'avancement'/);
  assert.equal(parseTasks(serializeTasks(ps.tasks)).find((t) => t.id === site.id)!.after, first);
  assert.match(ganttHtml(ps, NOW), /data-bar=/);
  ps.messages.push({ id: 'm1', t: NOW, from: HUMAN, to: 'all', channel: 'avancement', text: '<b>point</b>' });
  assert.match(progressHtml(ps, NOW), /50 %[\s\S]*&lt;b&gt;point/);
});

test('vue d’ensemble : des mots simples, les phrases de l’IA, un schéma de la structure', () => {
  const all: Record<string, string> = {};
  assert.equal(describe(all, [{ label: '/produits/[id]', sentence: 'La fiche d’un produit.' }, { label: 'x' }]), 1);
  assert.equal(readable('get_user_list'), 'Get user list');
  const o = { name: 'Boutique', items: [{ group: 'pages' as const, label: '/produits/[id]', method: '', path: 'a', line: 1, detail: '' }], commits: [], changed: 2, tasks: [], descriptions: all, open: 'pages', error: '' };
  assert.match(overviewHtml(o), /Écrans et pages[\s\S]*La fiche d’un produit/);
  assert.deepEqual(structureFlow(o).edges, ['projet -> pages', 'pages -> pages0']);
});

test('fiche d’une IA : ses règles, et les outils retirés sont refusés', () => {
  const p = blankPolicy(); touch(p, 'codex', NOW);
  assert.equal(setSheet(p, 'codex', { always: 'Français simple', never: '', off: ['studio', 'nimporte'] }), true);
  assert.equal(check(p, 'codex', 'video_read', NOW).ok, false);
  assert.equal(check(p, 'codex', 'search_notes', NOW).ok, true);
  const back = parsePolicy(serializePolicy(p)).agents.codex;
  assert.deepEqual(back.off, ['studio']);
  assert.match(rulesText(back), /ALWAYS: Français simple/);
  assert.equal(rulesText(undefined), '');
});
