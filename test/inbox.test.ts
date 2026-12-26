import { test } from 'node:test'; import assert from 'node:assert/strict';
import { inboxText, inboxName, inboxInstruction, inboxHook } from '../app/src/inbox';
import { projectBlank, projectTool, addTask } from '../app/src/project';
import { blankPolicy, touch } from '../app/src/rights';
test('la boîte liste les messages non lus, les tâches et le niveau d\'accès, puis se vide à la lecture', () => {
  const ps = projectBlank(), p = blankPolicy(); touch(p, 'codex', 1000); touch(p, 'claude-pro', 1000);
  projectTool(ps, 'message_post', { text: 'Prends la migration', to: 'codex' }, 'claude-pro 1', 2000);
  addTask(ps, { title: 'Migrer la base', owner: 'codex', by: 'Vous' }, 2000);
  const t = inboxText('codex', ps, p, 3000);
  assert.match(t, /Unread messages \(1\)/); assert.match(t, /Prends la migration/); assert.match(t, /Migrer la base/); assert.match(t, /read\/write \(important actions wait for the user\)/); assert.match(t, /claude-pro: connected/);
  projectTool(ps, 'message_read', {}, 'codex 1', 4000);
  assert.match(inboxText('codex', ps, p, 5000), /No unread message\./);
});
test('nom de fichier borné, consigne et hook utilisables', () => {
  assert.ok(inboxName('x'.repeat(80)).length <= 40); assert.equal(inboxName('codex'), 'inbox-codex.md');
  assert.match(inboxInstruction('codex', 'C:\\Projets\\App\\'), /C:\\Projets\\App\/\.vaultimate\/store\/inbox-codex\.md/);
  assert.equal(JSON.parse(inboxHook('codex', '/r')).hooks.UserPromptSubmit[0].hooks[0].command, 'cat "/r/.vaultimate/store/inbox-codex.md"');
});
