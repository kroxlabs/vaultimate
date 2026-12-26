import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addTask, clearSlot, HUMAN, parseTasks, parseTime, projectBlank, projectTool, serializeTasks, setSlot, type ProjectState } from '../app/src/project';
import { ahead, piles, freeSlot, hm, lanes, localDay, moveDay, planHtml, planUi, said, slotsOn, unplaced, weekOf, type PlanItem } from '../app/src/plan';

const NOW = new Date(2026, 11, 25, 17, 40).getTime(), DAY = '2026-12-25';
const items = (ps: ProjectState): PlanItem[] => ps.tasks.map((task) => ({ space: 'a', spaceLabel: 'Ferme', task }));
const add = (ps: ProjectState, title: string, begin?: string, end?: string) => { const r = addTask(ps, { title, start: DAY, begin, end, by: HUMAN }, NOW); assert.ok(typeof r !== 'string', String(r)); return r; };

test('Planning : les heures se lisent comme on les écrit', () => {
  assert.deepEqual(['18', '18h', '18h30', '8:05', '24:00'].map(parseTime), ['18:00', '18:00', '18:30', '08:05', '24:00']);
  assert.deepEqual(['25h', '18:75', 'midi', '', null].map(parseTime), [null, null, null, null, null]);
  assert.equal(said('18:00'), '18h'); assert.equal(said('08:30'), '8h30'); assert.equal(hm(1440), '24:00');
});
test('Planning : une ancienne tâche reste identique, un créneau abîmé ne perd pas la tâche', () => {
  const old = { id: 't1', title: 'Vieille', status: 'todo', owner: HUMAN, due: '2026-12-20', notes: '', by: HUMAN, created: 1, updated: 1 };
  const [t] = parseTasks(JSON.stringify([old])); assert.ok(!('begin' in t) && !('end' in t));
  assert.deepEqual(parseTasks(serializeTasks([t])), [t]);
  const [bad] = parseTasks(JSON.stringify([{ ...old, begin: '20:00', end: '18:00' }])); assert.equal(bad.title, 'Vieille'); assert.equal(bad.begin, '20:00'); assert.equal(bad.end, undefined);
  const ps = projectBlank(); add(ps, 'Soir', '18h', '20h'); assert.deepEqual(parseTasks(serializeTasks(ps.tasks)), ps.tasks);
});
test('Planning : un créneau impossible est refusé avec une phrase', () => {
  const ps = projectBlank();
  assert.match(String(addTask(ps, { title: 'x', start: DAY, begin: '20:00', end: '18:00', by: HUMAN }, NOW)), /après le début/);
  assert.match(String(addTask(ps, { title: 'x', begin: '20:00', by: HUMAN }, NOW)), /jour/);
  assert.match(String(addTask(ps, { title: 'x', start: DAY, end: '20:00', by: HUMAN }, NOW)), /début/);
  assert.equal(ps.tasks.length, 0);
});
test('Planning : placer, déplacer, retirer', () => {
  const ps = projectBlank(), t = addTask(ps, { title: 'Devis', due: '2026-12-24', by: HUMAN }, NOW); assert.ok(typeof t !== 'string');
  assert.equal(setSlot(ps, t.id, { day: DAY, begin: '18:00', end: '20:00' }, NOW), null);
  assert.deepEqual([t.start, t.due, t.begin, t.end], [DAY, DAY, '18:00', '20:00'], 'l’échéance suit si elle tombait avant');
  assert.equal(clearSlot(ps, t.id, NOW), true); assert.equal(t.begin, undefined); assert.equal(unplaced(items(ps)).length, 1);
});
test('Planning : 18h-20h puis 20h-22h se suivent, un chevauchement partage la largeur', () => {
  const ps = projectBlank(); add(ps, 'A', '18:00', '20:00'); add(ps, 'B', '20:00', '22:00'); add(ps, 'C', '20:30', '21:00');
  const l = lanes(slotsOn(items(ps), DAY)); assert.deepEqual(l.map((s) => [s.item.task.title, s.lane, s.of]), [['A', 0, 1], ['B', 0, 2], ['C', 1, 2]]);
  assert.deepEqual(ahead(items(ps), new Date(2026, 11, 25, 19, 0).getTime()).map((s) => [s.item.task.title, s.now]), [['A', true], ['B', false], ['C', false]]);
  assert.deepEqual(freeSlot(items(ps), DAY, NOW), { begin: '22:00', end: '23:00' }, 'pas de trou d’une heure avant 22h');
});
test('Planning : le jour est celui de la montre, la semaine commence lundi', () => {
  assert.equal(localDay(new Date(2026, 11, 25, 0, 10).getTime()), DAY); assert.equal(localDay(new Date(2026, 11, 25, 23, 50).getTime()), DAY);
  assert.deepEqual([weekOf(DAY)[0], weekOf(DAY)[6]], ['2026-12-21', '2026-12-27']); assert.equal(moveDay('2026-12-31', 1), '2027-01-01');
});
test('Planning : les IA placent un créneau, et les anciens appels marchent toujours', () => {
  const ps = projectBlank(), call = (tool: string, a: Record<string, unknown>) => projectTool(ps, tool, a, 'claude', NOW)!;
  assert.ok(!call('task_create', { title: 'Sans heure' }).isError);
  assert.ok(!call('task_create', { title: 'Soir', start: DAY, time_start: '18:00', time_end: '20:00' }).isError);
  const t = ps.tasks.find((x) => x.title === 'Soir')!; assert.equal(t.end, '20:00');
  assert.ok(!call('task_update', { id: t.id, time_start: '19:00' }).isError); assert.deepEqual([t.begin, t.end], ['19:00', '20:00']);
  assert.ok(call('task_update', { id: t.id, time_end: '18:00', due: '2026-12-31' }).isError); assert.deepEqual([t.end, t.due], ['20:00', ''], 'un refus ne change rien');
  assert.ok(!call('task_update', { id: t.id, status: 'doing' }).isError); assert.equal(t.begin, '19:00');
  assert.match(call('task_list', {}).text, /19:00-20:00/);
  assert.ok(!call('task_update', { id: t.id, time_start: '' }).isError); assert.equal(t.begin, undefined);
});
test('Planning : l’écran échappe les titres et montre ce qui reste à placer', () => {
  const ps = projectBlank(); add(ps, '<img>', '18:00', '20:00'); add(ps, 'Libre');
  for (const mode of ['jour', 'semaine'] as const) {
    const html = planHtml(items(ps), { ...planUi(), mode }, [{ id: 'a', label: 'Ferme' }], 'a', NOW);
    assert.ok(!html.includes('<img>')); assert.match(html, /18h – 20h/); assert.match(html, /data-pl-todo="a\|/); assert.equal((html.match(/data-pl-day=/g) ?? []).length, mode === 'jour' ? 1 : 7);
  }
});
test('Planning : dans la semaine, des créneaux qui se chevauchent forment une liste lisible', () => {
  const ps = projectBlank(); add(ps, 'Seul', '08:00', '09:00'); for (const t of ['A', 'B', 'C', 'D', '<i>']) add(ps, t, '18:00', '19:00');
  assert.deepEqual(piles(slotsOn(items(ps), DAY)).map((p) => p.length), [1, 5]);
  const html = planHtml(items(ps), { ...planUi(), mode: 'semaine' }, [{ id: 'a', label: 'Ferme' }], 'a', NOW);
  assert.equal((html.match(/class="pl-pile/g) ?? []).length, 1); assert.match(html, /et 4 de plus/); assert.match(html, new RegExp(`data-pl="day\\|${DAY}"`)); assert.ok(!html.includes('<i>'));
  assert.ok(!planHtml(items(ps), planUi(), [{ id: 'a', label: 'Ferme' }], 'a', NOW).includes('pl-pile'), 'le jour a la place de les montrer côte à côte');
});

test('un créneau jusqu’à minuit s’écrit « 00:00 » dans le champ et se garde', () => {
  const ps = projectBlank(), t = addTask(ps, { title: 'Tard', start: DAY, begin: '23:00', end: '00:00', by: HUMAN }, NOW);
  assert.ok(typeof t !== 'string'); assert.equal(t.end, '24:00');
  assert.equal(setSlot(ps, t.id, { day: DAY, begin: '22:00', end: '00:00' }, NOW), null); assert.deepEqual([t.begin, t.end], ['22:00', '24:00']);
});
