/** Le chat avec un compte (Claude Code, Codex) : l'application lance le programme du compte sur ce PC avec les seuls outils de Vaultimate
 *  et relaie sa sortie. Ici on lit cette sortie (une ligne JSON par événement) et on la met dans la même forme que le chat par clé.
 *  Pur : le flux est fourni, donc testable sans compte. */
import type { Conn } from './client';
import type { Conversation, LoopEvent } from './loop';
import type { SseEvent } from './sse';
import { flatten, noUsage, type Usage } from './turn';
import { parseRateLimit } from './limits';

export type Account = 'claude' | 'codex';
/** Le programme qui tient le chat d'une connexion par compte : « claude-code » (compte Claude) ou « codex » (compte ChatGPT). */
export const accountOf = (c: Conn | null): Account | null => (c && c.kind !== 'api' ? (c.provider === 'claude-code' ? 'claude' : c.provider === 'codex' ? 'codex' : null) : null);

export interface AccountResult { text: string; session: string; usage: Usage; error: string }

const tool = (name: string): string => name.replace(/^mcp__vaultimate__/, '').replace(/^vaultimate[./:]/, '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** Le texte d'un résultat d'outil, qu'il soit une chaîne ou une liste de blocs. */
const textOf = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => str(obj(b).text)).join('\n') : '');

/** Lit les événements d'un tour. `conv` reçoit les appels d'outils (pour /contexte). Ne lève jamais : l'échec est dans `error`. */
export async function readAccountTurn(account: Account, events: AsyncIterable<SseEvent>, conv: Conversation, on: (e: LoopEvent) => void): Promise<AccountResult> {
  const r: AccountResult = { text: '', session: '', usage: noUsage(), error: '' };
  const open = new Map<string, { name: string; args: Record<string, unknown>; at: number }>();
  let streamed = false;
  let thought = false;
  let exited = false;
  const begin = (id: string, name: string, args: Record<string, unknown>): void => { if (open.has(id)) return; open.set(id, { name, args, at: Date.now() }); on({ t: 'tool', name, args }); };
  const finish = (id: string, text: string, isError: boolean): void => {
    const o = open.get(id); if (!o) return;
    open.delete(id);
    const ms = Date.now() - o.at;
    conv.log.push({ turn: conv.turns, name: o.name, args: o.args, chars: text.length, cut: false, isError, ms });
    on({ t: 'result', name: o.name, text: text || '(vide)', isError, ms, cut: false });
  };
  try {
    for await (const ev of events) {
      if (ev.event === 'exit') {
        exited = true;
        const x = obj(safe(ev.data));
        if (num(x.code) !== 0 && !r.error && !r.text) r.error = `Le programme du compte s'est arrêté (code ${x.code ?? '?'})${str(x.stderr) ? ` : ${str(x.stderr).slice(0, 300)}` : '.'}`;
        continue;
      }
      const v = obj(safe(ev.data));
      if (account === 'claude') {
        if (v.type === 'system' && v.subtype === 'init') r.session = str(v.session_id) || r.session;
        else if (v.type === 'stream_event') {
          const d = obj(obj(v.event).delta);
          if (obj(v.event).type === 'content_block_delta' && d.type === 'text_delta' && str(d.text)) { streamed = true; r.text += str(d.text); on({ t: 'text', s: str(d.text) }); }
          else if (obj(v.event).type === 'content_block_delta' && d.type === 'thinking_delta' && str(d.thinking)) { thought = true; on({ t: 'think', s: str(d.thinking) }); }
        } else if (v.type === 'assistant' || v.type === 'user') {
          const content = obj(v.message).content;
          for (const b of Array.isArray(content) ? content : []) {
            const x = obj(b);
            if (x.type === 'thinking' && !thought && str(x.thinking)) on({ t: 'think', s: str(x.thinking) });
            else if (x.type === 'tool_use') begin(str(x.id), tool(str(x.name)), obj(x.input));
            else if (x.type === 'tool_result') finish(str(x.tool_use_id), textOf(x.content), x.is_error === true);
          }
        } else if (v.type === 'rate_limit_event') {
          const info = parseRateLimit(v); if (info) on({ t: 'limits', info });
        } else if (v.type === 'result') {
          r.session = str(v.session_id) || r.session;
          const win = Math.max(0, ...Object.values(obj(v.modelUsage)).map((m) => num(obj(m).contextWindow)));
          if (num(v.total_cost_usd) || win) on({ t: 'meta', costUsd: num(v.total_cost_usd), window: win });
          const u = obj(v.usage);
          r.usage = { input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens) };
          if (v.is_error === true) r.error = str(v.result) || 'Claude Code a signalé une erreur.';
          else if (!streamed && str(v.result)) { r.text = str(v.result); on({ t: 'text', s: r.text }); }
        }
      } else {
        const item = obj(v.item);
        const kind = str(item.type);
        if (v.type === 'item.completed' && kind === 'reasoning' && str(item.text)) on({ t: 'think', s: `${str(item.text)}\n` });
        if (v.type === 'item.completed' && kind === 'agent_message' && str(item.text)) { r.text += (r.text ? '\n\n' : '') + str(item.text); on({ t: 'text', s: `${str(item.text)}\n` }); }
        else if (kind.includes('tool_call')) {
          const name = tool(str(item.tool) || str(item.name) || kind);
          const id = str(item.id) || name;
          if (v.type === 'item.started') begin(id, name, obj(item.arguments ?? item.input));
          else if (v.type === 'item.completed') { begin(id, name, obj(item.arguments ?? item.input)); finish(id, textOf(obj(item.result).content) || str(item.result) || str(item.output), item.status === 'failed' || !!item.error); }
        } else if (v.type === 'turn.completed') {
          const u = obj(v.usage);
          r.usage = { input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cached_input_tokens), cacheWrite: 0 };
        } else if (v.type === 'turn.failed') r.error = str(obj(v.error).message) || 'Codex a signalé un échec.';
        else if (v.type === 'error' && !r.error) r.error = str(v.message) || 'Codex a signalé une erreur.';
      }
    }
  } catch (e) { r.error = e instanceof Error ? e.message : String(e); }
  for (const [id] of open) finish(id, '(sans réponse)', true);
  if (!exited && !r.error && !r.text) r.error = 'Le flux du compte s\'est arrêté sans réponse.';
  return r;
}

function safe(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }

/** Le message envoyé au compte : seul le nouveau message quand la conversation est reprise, sinon l'historique résumé en texte puis le message. */
export function promptFor(conv: Conversation, text: string, resumed: boolean): string {
  if (resumed || !conv.messages.length) return text;
  const lines = flatten(conv.messages).map((m) => `${m.role === 'user' ? 'Utilisateur' : 'Assistant'} : ${typeof m.content === 'string' ? m.content : ''}`);
  return `Conversation jusqu'ici (résumée en texte) :\n${lines.join('\n')}\n\nNouveau message de l'utilisateur :\n${text}`;
}

export interface AccountDeps {
  conn: Conn; account: Account;
  /** L'identifiant de conversation de Claude Code, gardé d'un tour à l'autre. */
  session: { id: string };
  stream: (body: Record<string, unknown>, signal: AbortSignal) => AsyncIterable<SseEvent>;
}

/** Un tour de chat avec un compte. Ne lève jamais : tout se dit par `on`. */
export async function sendAccount(conv: Conversation, text: string, d: AccountDeps, on: (e: LoopEvent) => void, signal: AbortSignal): Promise<void> {
  const resumed = d.account === 'claude' && !!d.session.id;
  const prompt = promptFor(conv, text, resumed);
  conv.messages.push({ role: 'user', content: text });
  conv.turns++; on({ t: 'turn', n: conv.turns });
  const body = { account: d.account, agent: d.conn.name, prompt, model: d.conn.model, session: resumed ? d.session.id : '' };
  const r = await readAccountTurn(d.account, d.stream(body, signal), conv, on);
  if (signal.aborted) return on({ t: 'end', reason: 'stopped', detail: 'Interrompu.' });
  for (const k of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) conv.usage[k] += r.usage[k];
  conv.lastIn = r.usage.input + r.usage.cacheRead + r.usage.cacheWrite;
  on({ t: 'usage', turn: r.usage, total: { ...conv.usage } });
  if (r.error) { if (resumed) d.session.id = ''; return on({ t: 'end', reason: 'error', detail: r.error }); }
  if (d.account === 'claude') d.session.id = r.session || d.session.id;
  if (r.text) conv.messages.push({ role: 'assistant', content: r.text });
  on({ t: 'end', reason: 'done', detail: '' });
}
