/** Un tour de modèle lu depuis son flux : texte, appels d'outils, consommation. Deux formats : Messages (Claude) et Chat Completions (GPT, Ollama et compatibles). Pur. */
import type { SseEvent } from './sse';

export type Provider = 'anthropic' | 'openai';
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface Call { id: string; name: string; raw: string; input: Record<string, unknown> | null }
export interface Turn { text: string; calls: Call[]; stop: string; usage: Usage; error: string }
export type Msg = Record<string, unknown>;

export const noUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function parseArgs(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return {};
  try { const v = JSON.parse(raw); return obj(v) ? v : null; } catch { return null; }
}
const json = (s: string): Record<string, unknown> | null => { try { const v = JSON.parse(s); return obj(v) ? v : null; } catch { return null; } };

/** Lit tout un tour. `onText` reçoit le texte au fur et à mesure. */
export async function readTurn(provider: Provider, events: AsyncIterable<SseEvent>, onText: (s: string) => void, onThink: (s: string) => void = () => {}): Promise<Turn> {
  const turn: Turn = { text: '', calls: [], stop: '', usage: noUsage(), error: '' };
  const slots = new Map<number, { id: string; name: string; raw: string }>();
  const addText = (s: string): void => { if (s) { turn.text += s; onText(s); } };
  for await (const ev of events) {
    if (ev.data === '[DONE]') break;
    const d = json(ev.data);
    if (!d) continue;
    if (provider === 'anthropic') {
      const type = String(d.type ?? ev.event);
      if (type === 'message_start' && obj(d.message) && obj(d.message.usage)) {
        const u = d.message.usage;
        turn.usage.input = num(u.input_tokens); turn.usage.cacheRead = num(u.cache_read_input_tokens); turn.usage.cacheWrite = num(u.cache_creation_input_tokens); turn.usage.output = num(u.output_tokens);
      } else if (type === 'content_block_start' && obj(d.content_block) && d.content_block.type === 'tool_use') {
        slots.set(num(d.index), { id: String(d.content_block.id ?? ''), name: String(d.content_block.name ?? ''), raw: '' });
      } else if (type === 'content_block_delta' && obj(d.delta)) {
        if (d.delta.type === 'text_delta') addText(String(d.delta.text ?? ''));
        else if (d.delta.type === 'thinking_delta') { const th = String(d.delta.thinking ?? ''); if (th) onThink(th); }
        else if (d.delta.type === 'input_json_delta') { const s = slots.get(num(d.index)); if (s) s.raw += String(d.delta.partial_json ?? ''); }
      } else if (type === 'message_delta') {
        if (obj(d.delta) && typeof d.delta.stop_reason === 'string') turn.stop = d.delta.stop_reason;
        if (obj(d.usage)) { if ('output_tokens' in d.usage) turn.usage.output = num(d.usage.output_tokens); if ('input_tokens' in d.usage) turn.usage.input = num(d.usage.input_tokens) || turn.usage.input; }
      } else if (type === 'error') {
        turn.error = obj(d.error) ? String(d.error.message ?? 'Erreur du service.') : 'Erreur du service.';
      }
    } else {
      if (obj(d.error)) { turn.error = String(d.error.message ?? 'Erreur du service.'); continue; }
      if (obj(d.usage)) { turn.usage.input = num(d.usage.prompt_tokens); turn.usage.output = num(d.usage.completion_tokens); }
      const choice = Array.isArray(d.choices) && obj(d.choices[0]) ? d.choices[0] : null;
      if (!choice) continue;
      if (typeof choice.finish_reason === 'string') turn.stop = choice.finish_reason;
      const delta = obj(choice.delta) ? choice.delta : {};
      const reasoning = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : '';
      if (reasoning) onThink(reasoning);
      if (typeof delta.content === 'string') addText(delta.content);
      if (Array.isArray(delta.tool_calls)) for (const tc of delta.tool_calls) {
        if (!obj(tc)) continue;
        const i = num(tc.index), fn = obj(tc.function) ? tc.function : {};
        const s = slots.get(i) ?? { id: '', name: '', raw: '' };
        if (typeof tc.id === 'string' && tc.id) s.id = tc.id;
        if (typeof fn.name === 'string') s.name += fn.name;
        if (typeof fn.arguments === 'string') s.raw += fn.arguments;
        slots.set(i, s);
      }
    }
  }
  for (const [, s] of [...slots.entries()].sort((a, b) => a[0] - b[0])) turn.calls.push({ id: s.id, name: s.name, raw: s.raw, input: parseArgs(s.raw) });
  return turn;
}

/** Le message de l'IA à garder dans l'historique. */
export function assistantMessage(provider: Provider, t: Turn): Msg {
  if (provider === 'anthropic') {
    const content: Msg[] = [];
    if (t.text) content.push({ type: 'text', text: t.text });
    for (const c of t.calls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.input ?? {} });
    return { role: 'assistant', content };
  }
  const m: Msg = { role: 'assistant', content: t.text || null };
  if (t.calls.length) m.tool_calls = t.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.raw || '{}' } }));
  return m;
}

export interface Result { id: string; text: string; isError: boolean }
/** Les réponses des outils, au format du service : un seul message (Claude) ou un message par outil (GPT). */
export function resultMessages(provider: Provider, results: Result[]): Msg[] {
  if (provider === 'anthropic') return [{ role: 'user', content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.text, ...(r.isError ? { is_error: true } : {}) })) }];
  return results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.text }));
}

/** Change de service en cours de conversation : l'historique devient un échange de texte simple (les appels d'outils passés sont résumés),
 *  car les deux formats d'appel d'outil ne sont pas compatibles. Les rôles alternent, les messages voisins du même rôle sont réunis. */
export function flatten(messages: Msg[], cap = 600): Msg[] {
  const out: { role: 'user' | 'assistant'; text: string }[] = [];
  const push = (role: 'user' | 'assistant', text: string): void => {
    if (!text.trim()) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.text += `\n${text}`; else out.push({ role, text });
  };
  const clip = (v: unknown): string => { const t = typeof v === 'string' ? v : JSON.stringify(v) ?? ''; return t.length > cap ? `${t.slice(0, cap)}…` : t; };
  const names = new Map<string, string>();
  for (const m of messages) {
    const role = m.role;
    if (role === 'user' && typeof m.content === 'string') push('user', m.content);
    else if (role === 'user' && Array.isArray(m.content)) {
      for (const b of m.content) if (obj(b) && b.type === 'tool_result') push('user', `[résultat de ${names.get(String(b.tool_use_id)) ?? 'outil'} : ${clip(b.content)}]`); else if (obj(b) && b.type === 'text') push('user', String(b.text ?? ''));
    } else if (role === 'assistant' && Array.isArray(m.content)) {
      for (const b of m.content) {
        if (obj(b) && b.type === 'text') push('assistant', String(b.text ?? ''));
        else if (obj(b) && b.type === 'tool_use') { names.set(String(b.id), String(b.name)); push('assistant', `[appel de ${String(b.name)} ${clip(b.input)}]`); }
      }
    } else if (role === 'assistant') {
      if (typeof m.content === 'string') push('assistant', m.content);
      if (Array.isArray(m.tool_calls)) for (const c of m.tool_calls) if (obj(c) && obj(c.function)) { names.set(String(c.id), String(c.function.name)); push('assistant', `[appel de ${String(c.function.name)} ${clip(c.function.arguments)}]`); }
    } else if (role === 'tool') push('user', `[résultat de ${names.get(String(m.tool_call_id)) ?? 'outil'} : ${clip(m.content)}]`);
  }
  // Le format Messages veut un premier message de l'utilisateur.
  while (out.length && out[0].role !== 'user') out.shift();
  return out.map((m) => ({ role: m.role, content: m.text }));
}
