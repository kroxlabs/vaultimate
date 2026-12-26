import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pluginByTool } from '../app/src/kit';
import { act, blank, currentRuns, handle, notePath, parse, serialize, syncNote, toNote, view2d, type MState } from '../app/src/plugins/methodes';

const NOW = 1_800_000_000_000;
const propose = (s: MState, extra: Record<string, unknown> = {}) => handle(s, 'method_propose', { title: 'Faire une vidéo', when: 'Vidéo courte', nodes: ['Objectif', 'Accroches', 'Montage'], ...extra }, 'claude-code 2', NOW);
const ctx = { space: 'x', now: NOW, agents: [], mode: '2d' as const };

test('méthode : proposée, puis gardée par l’humain avant de pouvoir avancer', () => {
  const s = blank();
  assert.equal(propose(s).isError, false);
  const id = s.reports[0].id;
  assert.equal(pluginByTool('method_step')?.id, 'methodes');
  assert.equal(handle(s, 'method_step', { id, job: 'V1', step: 'Objectif', state: 'done' }, 'a', NOW).isError, true);
  s.open = id;
  assert.match(view2d(s, ctx), /Approuver/);
  assert.equal(act(s, 'keep', id, NOW, ''), true);
  assert.equal(handle(s, 'method_step', { id, job: 'V1', step: 'Objectif', state: 'done' }, 'a', NOW).isError, false);
  handle(s, 'method_step', { id, job: 'V1', step: 'Accroches', state: 'doing' }, 'a', NOW);
  assert.deepEqual(currentRuns(s)[0], { method: 'Faire une vidéo', job: 'V1', doing: 'Accroches', done: 1, total: 3 });
  handle(s, 'method_result', { id, job: 'V1', lesson: 'Accroche courte.' }, 'a', NOW);
  assert.equal(currentRuns(s).length, 0);
  assert.match(handle(parse(serialize(s)), 'method_read', { id }, 'a', NOW).text, /KEPT[\s\S]*Accroche courte\./);
});

test('méthode : déplacer une étape garde la chaîne ; une amélioration gardée remplace l’ancienne', () => {
  const s = blank(); propose(s);
  const first = s.reports[0]; s.open = first.id; act(s, 'keep', first.id, NOW, '');
  const order = () => { const m = s.reports.find((x) => x.id === s.open)!; let at = m.nodes.find((n) => !m.edges.some((e) => e.to === n.id)); const out: string[] = []; while (at && out.length < 9) { out.push(at.label); const next = m.edges.find((e) => e.from === at!.id); at = next && m.nodes.find((n) => n.id === next.to); } return out; };
  const montage = first.nodes.find((n) => n.label === 'Montage')!.id;
  assert.equal(act(s, 'earlier', montage, NOW, ''), true);
  assert.deepEqual(order(), ['Objectif', 'Montage', 'Accroches']);
  handle(s, 'method_result', { id: first.id, job: 'x', lesson: 'Leçon.' }, 'a', NOW);
  propose(s, { id: first.id, nodes: ['Objectif', 'Références', 'Montage'] });
  const next = s.reports.find((x) => x.id !== first.id)!;
  assert.equal(s.reports.length, 2);
  s.open = next.id; act(s, 'keep', next.id, NOW, '');
  assert.equal(s.reports.length, 1);
  assert.equal(s.reports[0].lessons[0].text, 'Leçon.');
});

test('méthode et note : l’une suit l’autre, et l’IA est prévenue d’une correction en cours de travail', () => {
  const s = blank(); propose(s);
  const m = s.reports[0]; s.open = m.id; act(s, 'keep', m.id, NOW, '');
  assert.equal(notePath(s, m), 'Méthodes/Faire une vidéo.md');
  const first = syncNote(m, null, NOW).write!;
  assert.match(first, /1\. Objectif\n2\. Accroches\n3\. Montage/);
  assert.deepEqual(syncNote(m, first, NOW), { write: null, changed: false });
  handle(s, 'method_step', { id: m.id, job: 'V', step: 'Objectif', state: 'done' }, 'a', NOW);
  // l'utilisateur renomme, ajoute une étape, une branche et une remarque dans la note
  const edited = first.replace('2. Accroches', '2. Trois accroches (choix) → 3, 4').replace('3. Montage', '3. Montage\n4. Sous-titres').replace('## Mes remarques\n', '## Mes remarques\n\nToujours sous-titrer.\n');
  assert.equal(syncNote(m, edited, NOW + 10).changed, true);
  assert.deepEqual(m.nodes.map((n) => n.label), ['Objectif', 'Trois accroches', 'Montage', 'Sous-titres']);
  assert.equal(m.nodes[1].id, 'n2', 'une étape renommée garde son identité');
  assert.equal(m.edges.filter((e) => e.from === 'n2').length, 2);
  assert.equal(syncNote(m, edited, NOW + 11).write, null, 'la note de l’utilisateur n’est pas réécrite derrière son dos');
  assert.match(handle(s, 'method_step', { id: m.id, job: 'V', step: 'Montage', state: 'doing' }, 'a', NOW + 20).text, /THE USER CHANGED[\s\S]*Toujours sous-titrer/);
  assert.doesNotMatch(handle(s, 'method_step', { id: m.id, job: 'V', step: 'Montage', state: 'done' }, 'a', NOW + 30).text, /THE USER CHANGED/);
  // un changement dans le schéma réécrit la note, remarques comprises
  act(s, 'del', 'n3', NOW + 40, '');
  const next = syncNote(m, edited, NOW + 40).write!;
  assert.ok(next.includes('Toujours sous-titrer.') && !next.includes('Montage'));
  // relire sa propre note ne change rien ; une note retirée n'est pas recréée
  assert.equal(toNote(m), next);
  assert.deepEqual(syncNote(m, null, NOW + 50), { write: null, changed: false });
  assert.equal(parse(serialize(s)).reports[0].note, m.note);
});

test('méthode : une note à soi qui porte le même nom n’est pas écrasée', () => {
  const s = blank(); propose(s);
  const m = s.reports[0]; s.open = m.id; act(s, 'keep', m.id, NOW, '');
  notePath(s, m);
  assert.deepEqual(syncNote(m, '# Ma note à moi\n', NOW), { write: null, changed: true });
  assert.equal(m.note, `Méthodes/Faire une vidéo ${m.id.slice(-4)}.md`);
  assert.match(syncNote(m, null, NOW).write!, /^---\nmethode: /);
});
