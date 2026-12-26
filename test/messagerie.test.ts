import { test } from 'node:test'; import assert from 'node:assert/strict';
import { projectBlank, projectTool, parseMessages, serializeMessages, unreadFor } from '../app/src/project';
import { agentList, presenceChip } from '../app/src/presence';
import { blankPolicy, touch } from '../app/src/rights';

test('lire un message le marque lu par l\'agent, et unread_only ne le redonne pas', () => {
  const ps = projectBlank();
  projectTool(ps, 'message_post', { text: 'Qui prend la migration ?', to: 'codex' }, 'claude-pro 1', 1000);
  projectTool(ps, 'message_post', { text: 'Annonce générale' }, 'claude-pro 1', 2000);
  assert.equal(unreadFor(ps, 'codex'), 2);
  const r = projectTool(ps, 'message_read', { unread_only: true }, 'codex 1.2', 3000);
  assert.equal(r.dirty, 'messages'); assert.match(r.text, /migration/); assert.match(r.text, /Annonce/);
  assert.equal(unreadFor(ps, 'codex'), 0); assert.deepEqual(Object.keys(ps.messages[0].readBy ?? {}), ['codex']);
  const again = projectTool(ps, 'message_read', { unread_only: true }, 'codex 1.2', 4000);
  assert.equal(again.text, 'No message.'); assert.equal(again.dirty, null);
  assert.equal(unreadFor(ps, 'claude-pro'), 0, 'ses propres messages ne comptent pas');
});
test('un message adressé à un agent n\'est ni lu ni marqué par un autre', () => {
  const ps = projectBlank(); projectTool(ps, 'message_post', { text: 'pour codex seulement', to: 'codex' }, 'claude-pro 1', 1);
  const r = projectTool(ps, 'message_read', {}, 'autre 1', 2); assert.equal(r.text, 'No message.'); assert.equal(ps.messages[0].readBy, undefined);
});
test('les accusés survivent à l\'enregistrement, et un fichier abîmé ne casse rien', () => {
  const ps = projectBlank(); projectTool(ps, 'message_post', { text: 'x', channel: 'task:t1' }, 'a 1', 1); projectTool(ps, 'message_read', {}, 'b 1', 2);
  const back = parseMessages(serializeMessages(ps.messages)); assert.deepEqual(back[0].readBy && Object.keys(back[0].readBy), ['b']); assert.equal(back[0].channel, 'task:t1');
  const bad = parseMessages('{"id":"m1","text":"ok","readBy":{"a b":1,"c":"x","d":5}}\n{pas du json\n'); assert.deepEqual(bad[0].readBy, { d: 5 }); assert.equal(bad.length, 1);
});
test('agent_list : connecté ou absent, droits, non lus, réservations', () => {
  const ps = projectBlank(), p = blankPolicy(); const now = 1_000_000;
  touch(p, 'codex', now - 5000); touch(p, 'claude-pro', now - 600000); p.agents['claude-pro'].level = 'ecriture';
  projectTool(ps, 'message_post', { text: 'salut', to: 'codex' }, 'claude-pro 1', now - 1000);
  ps.claims.push({ id: 'c1', owner: 'claude-pro', paths: ['src/api/'], note: '', task: '', t: now, ttl: 1 } as never);
  const out = agentList(p, ps, now, 'codex');
  assert.match(out, /codex \(you\) · connected · access: read\/write · unread messages: 1/); assert.match(out, /claude-pro · not seen for 10 min · access: read\/write.*reserved: src\/api\//);
  assert.equal(agentList(blankPolicy(), ps, now, 'x'), 'No agent seen yet.');
  assert.equal(presenceChip(now, 2, now), '● connecté · 2 non lus'); assert.equal(presenceChip(0, 0, now), '○ absent');
});
