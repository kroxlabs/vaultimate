import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeTasks, mergeMessages, mergeClaims, isConflictCopy } from '../app/src/merge';

const task = (id: string, updated: number, title = id) => ({ id, title, status: 'todo' as const, owner: 'Vous', due: '', notes: '', by: 'Vous', created: 1, updated });

test('tâches : union, la plus récente gagne', () => {
  const r = mergeTasks([task('a', 1, 'vieux'), task('b', 1)], [task('a', 5, 'neuf'), task('c', 1)]);
  assert.equal(r.length, 3); assert.equal(r.find((t) => t.id === 'a')?.title, 'neuf');
});
test('messages : union, accusés de lecture cumulés', () => {
  const m = (rb?: Record<string, number>) => ({ id: 'x', t: 1, from: 'a', to: 'all', channel: 'general', text: 'hi', readBy: rb });
  const r = mergeMessages([m({ jean: 5 })], [m({ jean: 9, luc: 3 }), { ...m(), id: 'y', t: 2 }]);
  assert.equal(r.length, 2); assert.deepEqual(r[0].readBy, { jean: 9, luc: 3 });
});
test('verrous : union par identifiant', () => {
  const c = (id: string, t0: number) => ({ id, owner: 'a', paths: [''], task: '', note: '', t0, ttl: 10 });
  assert.equal(mergeClaims([c('1', 1)], [c('1', 2), c('2', 1)]).length, 2);
});
test('copies en conflit reconnues', () => {
  assert.ok(isConflictCopy('tasks.json', 'tasks (conflicted copy 2026-01-02).json'));
  assert.ok(isConflictCopy('tasks.json', 'tasks.sync-conflict-2026.json'));
  assert.ok(isConflictCopy('messages.jsonl', 'messages 2.jsonl'));
  assert.ok(!isConflictCopy('tasks.json', 'tasks-archive.json'));
});
