import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guideProgress, reportText, STEPS } from '../app/src/beta';

test('Bêta : le rapport ne contient ni contenu ni chemin de note', () => {
  const t = reportText({ version: '0.0.7', now: 0, agent: 'UA', demo: false, notes: 12, facts: 40, entities: 9, conflicts: 1, folders: 3, buildMs: 55, worker: false,
    mcp: { enabled: true, port: 47821, calls: 4, errors: 1 }, sessions: 1, agentEvents: 6, proposals: { approved: 1, refused: 1, stale: 0, pending: 0 }, corrections: 2,
    errors: ['boom'], checks: { Installer: true, Ouvrir: false }, comment: 'lent' });
  assert.match(t, /12 notes · 40 valeurs/); assert.match(t, /\[x\] Installer/); assert.match(t, /\[ \] Ouvrir/); assert.match(t, /boom/); assert.match(t, /Aucun contenu de note/);
  assert.doesNotMatch(t, /\.md/);
});

test('Bêta : progression du guide', () => {
  assert.deepEqual(guideProgress({ [STEPS[0].id]: true, [STEPS[3].id]: true }), { done: 2, total: STEPS.length });
});
