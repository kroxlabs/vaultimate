import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addTask, HUMAN, parseMessages, parseTasks, planning, projectBlank, projectTool, serializeMessages, serializeTasks, setStatus } from '../app/src/project';

const NOW = Date.UTC(2027, 0, 10, 12);
const day = (n: number): string => new Date(NOW + n * 86400000).toISOString().slice(0, 10);

test('Projet : un agent crée, ne modifie que ses tâches', () => {
  const ps = projectBlank();
  const h = addTask(ps, { title: 'Tâche humaine', by: HUMAN }, NOW);
  assert.equal(typeof h, 'object');
  const c = projectTool(ps, 'task_create', { title: 'Écrire le plan' }, 'claude-code 1.0', NOW);
  assert.equal(c.isError, false); assert.equal(c.dirty, 'tasks');
  const mine = ps.tasks.find((t) => t.by === 'claude-code')!.id, theirs = ps.tasks.find((t) => t.by === HUMAN)!.id;
  assert.equal(projectTool(ps, 'task_update', { id: mine, status: 'doing' }, 'claude-code 1.0', NOW).isError, false);
  assert.equal(projectTool(ps, 'task_update', { id: theirs, status: 'done' }, 'claude-code 1.0', NOW).isError, true, 'tâche de l\'humain refusée');
  assert.equal(projectTool(ps, 'task_update', { id: mine, status: 'nimporte' }, 'claude-code', NOW).isError, true);
  assert.equal(setStatus(ps, theirs, 'done', HUMAN, NOW), null, 'l\'humain peut tout');
});

test('Projet : analyse défensive et aller-retour', () => {
  assert.deepEqual(parseTasks('pas du json'), []);
  assert.deepEqual(parseTasks(null), []);
  assert.deepEqual(parseTasks('[1,null,{"title":5}]'), []);
  assert.deepEqual(parseMessages('{oups\n\n[]'), []);
  const ps = projectBlank();
  addTask(ps, { title: 'A', due: day(2), by: HUMAN }, NOW);
  projectTool(ps, 'message_post', { text: 'bonjour', to: 'all' }, 'agent-x', NOW);
  assert.deepEqual(parseTasks(serializeTasks(ps.tasks)).map((t) => t.title), ['A']);
  assert.equal(parseMessages(serializeMessages(ps.messages))[0].from, 'agent-x');
});

test('Projet : planning, limites, lecture de messages', () => {
  const ps = projectBlank();
  addTask(ps, { title: 'retard', due: day(-2), by: HUMAN }, NOW);
  addTask(ps, { title: 'semaine', due: day(3), by: HUMAN }, NOW);
  addTask(ps, { title: 'tard', due: day(30), by: HUMAN }, NOW);
  addTask(ps, { title: 'sans', by: HUMAN }, NOW);
  const p = planning(ps.tasks, NOW);
  assert.deepEqual([p.overdue.length, p.week.length, p.later.length, p.none.length], [1, 1, 1, 1]);
  assert.equal(typeof addTask(ps, { title: '   ', by: HUMAN }, NOW), 'string', 'titre vide refusé');
  assert.ok(projectTool(ps, 'message_post', { text: 'x'.repeat(5000) }, 'a', NOW).isError || ps.messages[0].text.length <= 4000);
  projectTool(ps, 'message_post', { text: 'secret pour b', to: 'b' }, 'a', NOW);
  assert.ok(!projectTool(ps, 'message_read', {}, 'c', NOW).text.includes('secret pour b'), 'message privé invisible aux tiers');
  assert.ok(projectTool(ps, 'message_read', {}, 'b', NOW).text.includes('secret pour b'));
  assert.equal(projectTool(ps, 'inconnu', {}, 'a', NOW).isError, true);
});
