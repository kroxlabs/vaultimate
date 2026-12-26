import test from 'node:test';
import assert from 'node:assert/strict';
import { accountOf, promptFor, readAccountTurn, sendAccount } from '../app/cli/account';
import type { Conn } from '../app/cli/client';
import { newConversation, type LoopEvent } from '../app/cli/loop';
import type { SseEvent } from '../app/cli/sse';

const conn = (provider: string, kind = 'account'): Conn => ({ name: provider, kind, provider, url: '', model: '', hasKey: false });
const data = (v: unknown): SseEvent => ({ event: 'message', data: JSON.stringify(v) });
const exit = (code: number, stderr = ''): SseEvent => ({ event: 'exit', data: JSON.stringify({ code, stderr }) });
async function* feed(list: SseEvent[]): AsyncGenerator<SseEvent> { for (const e of list) yield e; }
const delta = (text: string) => data({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });

test('seuls les comptes Claude et Codex tiennent un chat ; une connexion par clé reste une connexion par clé', () => {
  assert.equal(accountOf(conn('claude-code')), 'claude');
  assert.equal(accountOf(conn('claude')), null);
  assert.equal(accountOf(conn('codex')), 'codex');
  assert.equal(accountOf(conn('anthropic', 'api')), null);
  assert.equal(accountOf(conn('gemini')), null);
  assert.equal(accountOf(null), null);
});

test('Claude : le texte arrive en flux, les outils sont journalisés sans le préfixe MCP, la session et les jetons sont lus', async () => {
  const conv = newConversation(); conv.turns = 1;
  const seen: LoopEvent[] = [];
  const r = await readAccountTurn('claude', feed([
    data({ type: 'system', subtype: 'init', session_id: 's-1' }),
    data({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u1', name: 'mcp__vaultimate__vault_overview', input: { a: 1 } }] } }),
    data({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: [{ type: 'text', text: 'trois notes' }] }] } }),
    delta('Bon'), delta('jour'),
    data({ type: 'result', is_error: false, result: 'Bonjour', session_id: 's-1', usage: { input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 650, cache_creation_input_tokens: 2338 } }),
    exit(0),
  ]), conv, (e) => seen.push(e));
  assert.equal(r.text, 'Bonjour'); assert.equal(r.session, 's-1'); assert.equal(r.error, '');
  assert.deepEqual(r.usage, { input: 2, output: 4, cacheRead: 650, cacheWrite: 2338 });
  assert.deepEqual(seen.filter((e) => e.t === 'tool'), [{ t: 'tool', name: 'vault_overview', args: { a: 1 } }]);
  assert.equal(conv.log.length, 1); assert.equal(conv.log[0].name, 'vault_overview'); assert.equal(conv.log[0].chars, 'trois notes'.length); assert.equal(conv.log[0].isError, false);
  assert.equal(seen.filter((e) => e.t === 'text').map((e) => (e as { s: string }).s).join(''), 'Bonjour');
});

test('Claude : sans flux partiel, le résultat final est affiché une fois', async () => {
  const seen: LoopEvent[] = [];
  const r = await readAccountTurn('claude', feed([data({ type: 'result', is_error: false, result: 'Salut', usage: {} }), exit(0)]), newConversation(), (e) => seen.push(e));
  assert.equal(r.text, 'Salut'); assert.equal(seen.filter((e) => e.t === 'text').length, 1);
});

test('Claude : une erreur du compte, un code de sortie non nul et un flux vide sont dits clairement', async () => {
  const a = await readAccountTurn('claude', feed([data({ type: 'result', is_error: true, result: 'Not logged in' }), exit(1)]), newConversation(), () => {});
  assert.equal(a.error, 'Not logged in');
  const b = await readAccountTurn('claude', feed([exit(2, 'boom')]), newConversation(), () => {});
  assert.match(b.error, /code 2.*boom/);
  const c = await readAccountTurn('claude', feed([]), newConversation(), () => {});
  assert.match(c.error, /sans réponse/);
  const d = await readAccountTurn('claude', (async function* () { throw new Error('réseau coupé'); })(), newConversation(), () => {});
  assert.equal(d.error, 'réseau coupé');
});

test('Claude : un outil sans retour est clos en erreur, jamais laissé ouvert', async () => {
  const conv = newConversation();
  await readAccountTurn('claude', feed([data({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: 'mcp__vaultimate__ask', input: {} }] } }), exit(1)]), conv, () => {});
  assert.equal(conv.log.length, 1); assert.equal(conv.log[0].isError, true);
});

test('Codex : message complet, jetons, et les échecs du service', async () => {
  const ok = await readAccountTurn('codex', feed([
    data({ type: 'thread.started', thread_id: 't' }), data({ type: 'turn.started' }),
    data({ type: 'item.completed', item: { type: 'agent_message', text: 'Fait.' } }),
    data({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 } }), exit(0),
  ]), newConversation(), () => {});
  assert.equal(ok.text, 'Fait.'); assert.deepEqual(ok.usage, { input: 10, output: 2, cacheRead: 4, cacheWrite: 0 });
  const bad = await readAccountTurn('codex', feed([data({ type: 'error', message: 'Your workspace is out of credits.' }), data({ type: 'turn.failed', error: { message: 'Your workspace is out of credits.' } }), exit(1)]), newConversation(), () => {});
  assert.match(bad.error, /out of credits/);
});

test('Codex : un appel d\'outil est journalisé avec le nom sans préfixe', async () => {
  const conv = newConversation();
  await readAccountTurn('codex', feed([
    data({ type: 'item.started', item: { id: 'i1', type: 'mcp_tool_call', tool: 'vault_overview', arguments: {} } }),
    data({ type: 'item.completed', item: { id: 'i1', type: 'mcp_tool_call', tool: 'vault_overview', arguments: {}, result: { content: [{ type: 'text', text: 'ok' }] } } }),
    data({ type: 'item.completed', item: { type: 'agent_message', text: 'Voilà.' } }), exit(0),
  ]), conv, () => {});
  assert.equal(conv.log.length, 1); assert.equal(conv.log[0].name, 'vault_overview'); assert.equal(conv.log[0].chars, 2);
});

test('le message : seul le nouveau quand Claude reprend, sinon l\'historique en texte', () => {
  const conv = newConversation();
  assert.equal(promptFor(conv, 'salut', false), 'salut');
  conv.messages.push({ role: 'user', content: 'Q1' }, { role: 'assistant', content: 'R1' });
  assert.equal(promptFor(conv, 'Q2', true), 'Q2');
  const p = promptFor(conv, 'Q2', false);
  assert.match(p, /Utilisateur : Q1\nAssistant : R1/); assert.match(p, /Q2$/);
});

test('un tour complet : la session est gardée, reprise au tour suivant, et oubliée après un échec de reprise', async () => {
  const conv = newConversation(); const session = { id: '' }; const bodies: Record<string, unknown>[] = [];
  const reply = (events: SseEvent[]) => (body: Record<string, unknown>) => { bodies.push(body); return feed(events); };
  const ctl = new AbortController();
  const run = (text: string, events: SseEvent[]) => sendAccount(conv, text, { conn: conn('claude-code'), account: 'claude', session, stream: reply(events) }, () => {}, ctl.signal);
  await run('un', [data({ type: 'system', subtype: 'init', session_id: 'S1' }), data({ type: 'result', is_error: false, result: 'a', session_id: 'S1', usage: { input_tokens: 5, output_tokens: 1 } }), exit(0)]);
  assert.equal(session.id, 'S1'); assert.equal(bodies[0].session, ''); assert.equal(bodies[0].agent, 'claude-code'); assert.equal(bodies[0].account, 'claude');
  await run('deux', [data({ type: 'result', is_error: false, result: 'b', session_id: 'S1', usage: {} }), exit(0)]);
  assert.equal(bodies[1].session, 'S1'); assert.equal(bodies[1].prompt, 'deux');
  assert.equal(conv.messages.length, 4); assert.equal(conv.turns, 2); assert.equal(conv.usage.input, 5);
  await run('trois', [data({ type: 'result', is_error: true, result: 'session inconnue' }), exit(1)]);
  assert.equal(session.id, '');
  await run('quatre', [data({ type: 'result', is_error: false, result: 'd', session_id: 'S2' }), exit(0)]);
  assert.match(String(bodies[3].prompt), /Conversation jusqu'ici/); assert.equal(session.id, 'S2');
});

test('Codex n\'a pas de reprise : chaque tour renvoie l\'historique, jamais d\'identifiant', async () => {
  const conv = newConversation(); const session = { id: '' }; const bodies: Record<string, unknown>[] = [];
  const run = (text: string) => sendAccount(conv, text, { conn: conn('codex'), account: 'codex', session, stream: (b) => { bodies.push(b); return feed([data({ type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }), exit(0)]); } }, () => {}, new AbortController().signal);
  await run('un'); await run('deux');
  assert.equal(bodies[1].session, ''); assert.match(String(bodies[1].prompt), /Utilisateur : un/);
});

test('interrompre pendant un tour dit « interrompu » et ne garde pas de réponse', async () => {
  const conv = newConversation(); const ctl = new AbortController(); const seen: LoopEvent[] = [];
  await sendAccount(conv, 'x', { conn: conn('claude-code'), account: 'claude', session: { id: '' }, stream: () => { ctl.abort(); return feed([exit(0)]); } }, (e) => seen.push(e), ctl.signal);
  assert.equal((seen.at(-1) as { reason: string }).reason, 'stopped'); assert.equal(conv.messages.length, 1);
});
