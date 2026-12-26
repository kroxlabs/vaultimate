/** La conversation : l'utilisateur écrit, le modèle répond en flux et demande des outils, Vaultimate les exécute, jusqu'à la réponse finale.
 *  Pur : le flux du service et l'exécution des outils sont fournis, donc testable sans réseau. */
import type { SseEvent } from './sse';
import type { LimitInfo } from './limits';
import { assistantMessage, noUsage, readTurn, resultMessages, type Call, type Msg, type Provider, type Result, type Usage } from './turn';

export interface ToolDef { name: string; description: string; inputSchema: Record<string, unknown> }
export interface ToolReply { text: string; isError: boolean; images?: number }
export interface Conversation { messages: Msg[]; usage: Usage; turns: number; log: ToolLog[]; /** Entrée du dernier tour : ce que le modèle avait en mémoire. */ lastIn?: number; /** Coût cumulé en dollars, pour les comptes qui le donnent. */ cost?: number }
/** Un appel d'outil passé dans la conversation : sert à la vue « contexte ». */
export interface ToolLog { turn: number; name: string; args: Record<string, unknown>; chars: number; cut: boolean; isError: boolean; ms: number }
export const newConversation = (): Conversation => ({ messages: [], usage: noUsage(), turns: 0, log: [] });

export type LoopEvent =
  | { t: 'turn'; n: number }
  | { t: 'text'; s: string }
  /** La réflexion du modèle (quand il en montre une). */
  | { t: 'think'; s: string }
  /** Coût et mémoire du modèle, quand le compte les donne. */
  | { t: 'meta'; costUsd: number; window: number }
  /** Où en est une limite d'usage d'un compte. */
  | { t: 'limits'; info: LimitInfo }
  | { t: 'tool'; name: string; args: Record<string, unknown> }
  | { t: 'result'; name: string; text: string; isError: boolean; ms: number; cut: boolean }
  | { t: 'usage'; turn: Usage; total: Usage }
  | { t: 'end'; reason: 'done' | 'stopped' | 'error' | 'limit'; detail: string };

export interface LoopDeps {
  provider: Provider;
  system: string;
  tools: ToolDef[];
  stream: (body: Record<string, unknown>, signal: AbortSignal) => AsyncIterable<SseEvent>;
  call: (name: string, args: Record<string, unknown>) => Promise<ToolReply>;
  /** Le modèle choisi dans le CLI ; l'application l'applique à ce tour sans changer la connexion enregistrée. */
  model?: string;
  maxTurns?: number;
  maxTokens?: number;
}
export const MAX_RESULT = 60_000;
const add = (a: Usage, b: Usage): void => { a.input += b.input; a.output += b.output; a.cacheRead += b.cacheRead; a.cacheWrite += b.cacheWrite; };

/** Le corps d'une demande au service (le modèle et la clé sont ajoutés par l'application). */
export function requestBody(d: LoopDeps, messages: Msg[]): Record<string, unknown> {
  if (d.provider === 'anthropic') {
    const body: Record<string, unknown> = { max_tokens: d.maxTokens ?? 8192, system: d.system, messages, stream: true };
    if (d.tools.length) body.tools = d.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    if (d.model) body.model = d.model;
    return body;
  }
  const body: Record<string, unknown> = { messages: [{ role: 'system', content: d.system }, ...messages], stream: true };
  if (d.tools.length) body.tools = d.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  if (d.model) body.model = d.model;
  return body;
}

/** Envoie le message de l'utilisateur et mène la conversation jusqu'à la fin du tour. Ne lève jamais : tout se dit par `on`. */
export async function send(conv: Conversation, text: string, d: LoopDeps, on: (e: LoopEvent) => void, signal: AbortSignal): Promise<void> {
  conv.messages.push({ role: 'user', content: text });
  const names = new Set(d.tools.map((t) => t.name));
  const limit = d.maxTurns ?? 30;
  for (let n = 1; n <= limit; n++) {
    if (signal.aborted) return on({ t: 'end', reason: 'stopped', detail: 'Interrompu.' });
    conv.turns++; on({ t: 'turn', n });
    let turn;
    try {
      turn = await readTurn(d.provider, d.stream(requestBody(d, conv.messages), signal), (s) => on({ t: 'text', s }), (s) => on({ t: 'think', s }));
    } catch (e) {
      if (signal.aborted) return on({ t: 'end', reason: 'stopped', detail: 'Interrompu.' });
      // Rien du tour raté n'est gardé ; le message de l'utilisateur reste, la conversation peut reprendre.
      return on({ t: 'end', reason: 'error', detail: e instanceof Error ? e.message : String(e) });
    }
    add(conv.usage, turn.usage); conv.lastIn = turn.usage.input + turn.usage.cacheRead + turn.usage.cacheWrite; on({ t: 'usage', turn: turn.usage, total: { ...conv.usage } });
    if (turn.error) return on({ t: 'end', reason: 'error', detail: turn.error });
    if (signal.aborted) return on({ t: 'end', reason: 'stopped', detail: 'Interrompu.' });
    if (!turn.calls.length) {
      if (turn.text) conv.messages.push(assistantMessage(d.provider, turn));
      return on({ t: 'end', reason: 'done', detail: turn.stop });
    }
    conv.messages.push(assistantMessage(d.provider, turn));
    const results: Result[] = [];
    for (const c of turn.calls) results.push(await run(conv, c, names, d, on, signal));
    conv.messages.push(...resultMessages(d.provider, results));
  }
  on({ t: 'end', reason: 'limit', detail: `Arrêté après ${limit} tours d'outils.` });
}

async function run(conv: Conversation, c: Call, names: Set<string>, d: LoopDeps, on: (e: LoopEvent) => void, signal: AbortSignal): Promise<Result> {
  const args = c.input ?? {};
  on({ t: 'tool', name: c.name, args });
  const started = Date.now();
  let reply: ToolReply;
  if (signal.aborted) reply = { text: 'Interrompu par l\'utilisateur avant l\'exécution.', isError: true };
  else if (!names.has(c.name)) reply = { text: `Tool "${c.name}" is not available in this conversation. Ask the user to enable its family with /outils.`, isError: true };
  else if (c.input === null) reply = { text: 'INVALID_JSON: the arguments must be one JSON object.', isError: true };
  else {
    try { reply = await d.call(c.name, args); } catch (e) { reply = { text: e instanceof Error ? e.message : String(e), isError: true }; }
  }
  const cut = reply.text.length > MAX_RESULT;
  const text = (cut ? reply.text.slice(0, MAX_RESULT) : reply.text) || '(empty)';
  const ms = Date.now() - started;
  conv.log.push({ turn: conv.turns, name: c.name, args, chars: reply.text.length, cut, isError: reply.isError, ms });
  on({ t: 'result', name: c.name, text, isError: reply.isError, ms, cut });
  return { id: c.id, text, isError: reply.isError };
}
