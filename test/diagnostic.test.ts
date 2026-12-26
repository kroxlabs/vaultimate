import { test } from 'node:test'; import assert from 'node:assert/strict';
import { reportText, type ReportData } from '../app/src/beta';
const base: ReportData = { version: '0.0.34', now: 0, agent: 'ua', demo: false, notes: 1, facts: 2, entities: 3, conflicts: 0, folders: 1, buildMs: 5, worker: false, mcp: { enabled: true, port: 47821, calls: 4, errors: 1 }, sessions: 0, agentEvents: 0, proposals: { approved: 0, refused: 0, stale: 0, pending: 0 }, corrections: 0, errors: [], checks: {}, comment: '' };
test('le rapport sans diagnostic reste identique, avec diagnostic il ajoute des états sans contenu', () => {
  assert.ok(!reportText(base).includes('Interface :'));
  const t = reportText({ ...base, diag: { webgl: false, csp: 2, theme: 'papier', simple: true, viewport: '1440×900', plugins: ['brief', 'revue'], agents: [{ name: 'codex', level: 'lecture', denied: 3 }], recentFailed: ['task_create'] } });
  assert.match(t, /WebGL NON · violations CSP 2 · thème papier · mode simple · fenêtre 1440×900/); assert.match(t, /Plugins : brief, revue/); assert.match(t, /codex \(lecture, 3 refus\)/); assert.match(t, /Derniers appels en erreur : task_create/);
  assert.ok(!/token|jeton|Bearer/i.test(t), 'aucun jeton dans le rapport');
});
