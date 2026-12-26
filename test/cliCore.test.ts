import test from 'node:test';
import assert from 'node:assert/strict';
import { sseEvents, type SseEvent } from '../app/cli/sse';
import { assistantMessage, readTurn, resultMessages } from '../app/cli/turn';
import { newConversation, requestBody, send, type LoopDeps, type LoopEvent, type ToolDef } from '../app/cli/loop';
import { FAMILIES as CLI_FAMILIES, familyOf, toolsFor } from '../app/cli/families';
import { FAMILIES as RIGHTS_FAMILIES } from '../app/src/rights';

async function* chunks(...parts: string[]): AsyncGenerator<string> { for (const p of parts) yield p; }
const collect = async (it: AsyncIterable<SseEvent>): Promise<SseEvent[]> => { const out: SseEvent[] = []; for await (const e of it) out.push(e); return out; };
const sse = (...events: [string, unknown][]): string => events.map(([e, d]) => `event: ${e}\ndata: ${typeof d === 'string' ? d : JSON.stringify(d)}\n\n`).join('');
async function* from(text: string, size = 7): AsyncGenerator<string> { for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size); }

test('SSE : événements coupés n\'importe où, commentaires, \\r\\n et données sur plusieurs lignes', async () => {
  const raw = ': ping\r\nevent: a\r\ndata: 1\r\n\r\ndata: x\ndata: y\n\nevent: b\ndata: {"k":"é"}\n\n';
  for (const size of [1, 2, 3, 5, 100]) {
    const got = await collect(sseEvents(from(raw, size)));
    assert.deepEqual(got, [{ event: 'a', data: '1' }, { event: 'message', data: 'x\ny' }, { event: 'b', data: '{"k":"é"}' }], `taille ${size}`);
  }
  assert.deepEqual(await collect(sseEvents(chunks('data: incomplet'))), [], 'un bloc non terminé est ignoré');
  const bytes = new TextEncoder().encode('data: é\n\n');
  async function* split(): AsyncGenerator<Uint8Array> { yield bytes.slice(0, 7); yield bytes.slice(7); }
  assert.deepEqual(await collect(sseEvents(split())), [{ event: 'message', data: 'é' }], 'un caractère coupé entre deux morceaux');
});

const anthropicStream = (text: string[], tool?: { id: string; name: string; json: string[] }, stop = 'end_turn'): string => sse(
  ['message_start', { type: 'message_start', message: { usage: { input_tokens: 100, cache_read_input_tokens: 40, output_tokens: 1 } } }],
  ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
  ...text.map((t): [string, unknown] => ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } }]),
  ...(tool ? [
    ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: tool.id, name: tool.name, input: {} } }] as [string, unknown],
    ...tool.json.map((j): [string, unknown] => ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: j } }]),
  ] : []),
  ['message_delta', { type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : stop }, usage: { output_tokens: 25 } }],
  ['message_stop', { type: 'message_stop' }],
);

test('tour Claude : texte en flux, appel d\'outil à arguments coupés, consommation', async () => {
  const seen: string[] = [];
  const t = await readTurn('anthropic', sseEvents(from(anthropicStream(['Bon', 'jour'], { id: 'tu1', name: 'ask', json: ['{"ques', 'tion":"Nord"}'] }), 11)), (s) => seen.push(s));
  assert.equal(t.text, 'Bonjour'); assert.deepEqual(seen, ['Bon', 'jour']);
  assert.deepEqual(t.calls, [{ id: 'tu1', name: 'ask', raw: '{"question":"Nord"}', input: { question: 'Nord' } }]);
  assert.equal(t.stop, 'tool_use');
  assert.deepEqual(t.usage, { input: 100, output: 25, cacheRead: 40, cacheWrite: 0 });
  assert.deepEqual(assistantMessage('anthropic', t), { role: 'assistant', content: [{ type: 'text', text: 'Bonjour' }, { type: 'tool_use', id: 'tu1', name: 'ask', input: { question: 'Nord' } }] });
  assert.deepEqual(resultMessages('anthropic', [{ id: 'tu1', text: 'ok', isError: true }]), [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok', is_error: true }] }]);
});

test('tour Claude : une erreur du service est rapportée, des arguments invalides restent invalides', async () => {
  const e = await readTurn('anthropic', sseEvents(from(sse(['error', { type: 'error', error: { message: 'Surcharge' } }]))), () => {});
  assert.equal(e.error, 'Surcharge');
  const bad = await readTurn('anthropic', sseEvents(from(anthropicStream([], { id: 'x', name: 'ask', json: ['{"q":'] }))), () => {});
  assert.equal(bad.calls[0].input, null);
});

const openaiStream = (parts: unknown[]): string => parts.map((p) => `data: ${JSON.stringify(p)}\n\n`).join('') + 'data: [DONE]\n\n';
test('tour GPT / Ollama : texte, appels d\'outils par morceaux, consommation en fin de flux', async () => {
  const raw = openaiStream([
    { choices: [{ delta: { content: 'Voi' } }] }, { choices: [{ delta: { content: 'ci' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_', arguments: '{"pa' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'note', arguments: 'th":"a.md"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 50, completion_tokens: 9 } },
  ]);
  const t = await readTurn('openai', sseEvents(from(raw, 13)), () => {});
  assert.equal(t.text, 'Voici'); assert.equal(t.stop, 'tool_calls');
  assert.deepEqual(t.calls, [{ id: 'c1', name: 'read_note', raw: '{"path":"a.md"}', input: { path: 'a.md' } }]);
  assert.deepEqual(t.usage, { input: 50, output: 9, cacheRead: 0, cacheWrite: 0 });
  assert.deepEqual(assistantMessage('openai', t), { role: 'assistant', content: 'Voici', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_note', arguments: '{"path":"a.md"}' } }] });
  assert.deepEqual(resultMessages('openai', [{ id: 'c1', text: 'r', isError: false }, { id: 'c2', text: 's', isError: false }]), [{ role: 'tool', tool_call_id: 'c1', content: 'r' }, { role: 'tool', tool_call_id: 'c2', content: 's' }]);
});

const TOOLS: ToolDef[] = [{ name: 'ask', description: 'Q', inputSchema: { type: 'object' } }, { name: 'video_edit', description: 'V', inputSchema: { type: 'object' } }];
function deps(streams: string[], over: Partial<LoopDeps> = {}, bodies: Record<string, unknown>[] = []): LoopDeps {
  let i = 0;
  return {
    provider: 'anthropic', system: 'SYS', tools: TOOLS.slice(0, 1),
    stream: (body) => { bodies.push(JSON.parse(JSON.stringify(body))); return sseEvents(from(streams[i++] ?? '')); },
    call: async (name, args) => ({ text: `${name}:${JSON.stringify(args)}`, isError: false }),
    ...over,
  };
}
const run = async (conv: ReturnType<typeof newConversation>, text: string, d: LoopDeps, signal = new AbortController().signal): Promise<LoopEvent[]> => { const ev: LoopEvent[] = []; await send(conv, text, d, (e) => ev.push(e), signal); return ev; };

test('boucle : l\'outil est appelé, son résultat revient au modèle, la réponse finale arrive, tout est compté', async () => {
  const bodies: Record<string, unknown>[] = [];
  const conv = newConversation();
  const ev = await run(conv, 'Que sait-on du Nord ?', deps([anthropicStream(['Je cherche.'], { id: 't1', name: 'ask', json: ['{"question":"Nord"}'] }), anthropicStream(['Le Nord vaut 3.'])], {}, bodies));
  assert.deepEqual(ev.filter((e) => e.t === 'tool'), [{ t: 'tool', name: 'ask', args: { question: 'Nord' } }]);
  assert.equal(ev.at(-1)?.t, 'end'); assert.equal((ev.at(-1) as { reason: string }).reason, 'done');
  assert.equal(conv.messages.length, 4);
  assert.deepEqual(conv.messages[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ask:{"question":"Nord"}' }] });
  assert.equal(bodies.length, 2); assert.equal(bodies[0].system, 'SYS'); assert.equal(bodies[0].max_tokens, 8192); assert.equal(bodies[0].stream, true);
  assert.deepEqual((bodies[0].tools as Record<string, unknown>[])[0], { name: 'ask', description: 'Q', input_schema: { type: 'object' } });
  assert.deepEqual(conv.usage, { input: 200, output: 50, cacheRead: 80, cacheWrite: 0 });
  assert.deepEqual([conv.turns, conv.log.length, conv.log[0].name, conv.log[0].turn], [2, 1, 'ask', 1]);
});

test('boucle : outil inconnu, arguments invalides et outil qui échoue ne cassent jamais la conversation', async () => {
  const calls: string[] = [];
  const d = deps([
    anthropicStream([], { id: 'a', name: 'video_edit', json: ['{}'] }),
    anthropicStream([], { id: 'b', name: 'ask', json: ['{"q":'] }),
    anthropicStream([], { id: 'c', name: 'ask', json: ['{}'] }),
    anthropicStream(['fini']),
  ], { call: async (n) => { calls.push(n); throw new Error('boum'); } });
  const conv = newConversation();
  const ev = await run(conv, 'go', d);
  const results = ev.filter((e): e is Extract<LoopEvent, { t: 'result' }> => e.t === 'result');
  assert.match(results[0].text, /not available/); assert.match(results[1].text, /INVALID_JSON/); assert.equal(results[2].text, 'boum');
  assert.ok(results.every((r) => r.isError)); assert.deepEqual(calls, ['ask'], 'seul l\'appel valide est exécuté');
  assert.equal((ev.at(-1) as { reason: string }).reason, 'done');
});

test('boucle : résultats trop longs coupés, limite de tours, erreur du service, interruption', async () => {
  const big = 'x'.repeat(70_000);
  let conv = newConversation();
  let ev = await run(conv, 'go', deps([anthropicStream([], { id: 'a', name: 'ask', json: ['{}'] }), anthropicStream(['ok'])], { call: async () => ({ text: big, isError: false }) }));
  assert.equal(conv.log[0].cut, true); assert.equal(conv.log[0].chars, 70_000);
  assert.equal((conv.messages[2].content as { content: string }[])[0].content.length, 60_000);
  conv = newConversation();
  ev = await run(conv, 'go', deps(Array(5).fill(anthropicStream([], { id: 'a', name: 'ask', json: ['{}'] })), { maxTurns: 3 }));
  assert.equal((ev.at(-1) as { reason: string }).reason, 'limit'); assert.equal(conv.turns, 3);
  ev = await run(newConversation(), 'go', deps([sse(['error', { type: 'error', error: { message: 'Crédit épuisé' } }])]));
  assert.deepEqual(ev.at(-1), { t: 'end', reason: 'error', detail: 'Crédit épuisé' });
  ev = await run(newConversation(), 'go', deps([], { stream: () => { throw new Error('Refus du service (HTTP 401).'); } }));
  assert.deepEqual(ev.at(-1), { t: 'end', reason: 'error', detail: 'Refus du service (HTTP 401).' });
  const ctl = new AbortController(); ctl.abort();
  conv = newConversation();
  ev = await run(conv, 'go', deps([]), ctl.signal);
  assert.deepEqual(ev.at(-1), { t: 'end', reason: 'stopped', detail: 'Interrompu.' });
});

test('boucle : interruption pendant les outils, chaque appel garde sa réponse (l\'historique reste valide)', async () => {
  const ctl = new AbortController();
  const conv = newConversation();
  const two = sse(
    ['message_start', { type: 'message_start', message: { usage: { input_tokens: 1 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'ask', input: {} } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } }],
    ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't2', name: 'ask', input: {} } }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{}' } }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 2 } }],
  );
  await run(conv, 'go', deps([two], { call: async () => { ctl.abort(); return { text: 'un', isError: false }; } }), ctl.signal);
  const last = conv.messages.at(-1) as { content: { tool_use_id: string; content: string }[] };
  assert.deepEqual(last.content.map((c) => c.tool_use_id), ['t1', 't2']);
  assert.match(last.content[1].content, /Interrompu/);
});

test('boucle : corps au format GPT (système en premier message, outils en fonctions)', () => {
  const d = deps([], { provider: 'openai' });
  const body = requestBody(d, [{ role: 'user', content: 'x' }]);
  assert.deepEqual((body.messages as { role: string }[]).map((m) => m.role), ['system', 'user']);
  assert.deepEqual((body.tools as unknown[])[0], { type: 'function', function: { name: 'ask', description: 'Q', parameters: { type: 'object' } } });
  assert.equal('max_tokens' in body, false);
});

test('familles d\'outils : les mêmes que les droits des agents, et le choix filtre les outils', () => {
  assert.deepEqual(CLI_FAMILIES.map(([id, label, re]) => [id, label, re.source]), RIGHTS_FAMILIES.map(([id, label, re]) => [id, label, re.source]));
  const all: ToolDef[] = ['ask', 'task_list', 'video_edit', 'schema_read', 'agent_list', 'job_list', 'dev_git', 'inconnu'].map((name) => ({ name, description: '', inputSchema: {} }));
  assert.deepEqual(toolsFor(all, ['memoire', 'projet']).map((t) => t.name), ['ask', 'task_list', 'agent_list', 'job_list']);
  assert.deepEqual(toolsFor(all, ['studio']).map((t) => t.name), ['video_edit', 'agent_list', 'job_list']);
  assert.equal(familyOf('inconnu'), '');
});
