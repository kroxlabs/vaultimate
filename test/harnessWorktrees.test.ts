import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createdText, listText, wtName } from '../app/src/worktrees';
test('nom d\'agent sûr pour un dossier et une branche', () => {
  assert.equal(wtName('Claude Code 2.1'), 'claude'); assert.equal(wtName('codex-cli 1'), 'codex-cli'); assert.equal(wtName('../../etc'), 'etc'); assert.equal(wtName('  '), 'agent'); assert.equal(wtName('é€'), 'agent');
});
test('textes agents : dossier, consigne de ne pas fusionner, liste', () => {
  const t = createdText({ path: '/p/.vaultimate/worktrees/claude', branch: 'agent/claude-api', base: 'main', existed: false });
  assert.match(t, /\/p\/\.vaultimate\/worktrees\/claude/); assert.match(t, /do not merge/); assert.match(createdText({ path: 'x', branch: 'b', base: 'main', existed: true }), /already exists/);
  assert.match(listText([{ agent: 'claude', path: 'p', branch: 'agent/claude', base: 'main', ahead: 2, behind: 0, dirty: 1, changed: ['a.ts'] }]), /2 commit\(s\) ahead of main.*1 uncommitted.*a\.ts/s);
  assert.match(listText([]), /worktree_create/);
});
