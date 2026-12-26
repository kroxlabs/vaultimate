/** Le lien avec l'application Vaultimate lancée : où elle écoute (fichier `~/.vaultimate/cli.json`), ses outils, ses connexions IA, le chat en flux.
 *  Le CLI ne voit jamais une clé : c'est l'application qui parle aux services. */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sseEvents, type SseEvent } from './sse';
import type { ToolDef, ToolReply } from './loop';

export interface Link { port: number; token: string; agent: string; /** Le processus et la version de l'application, quand elle les écrit. */ pid?: number; version?: string }
export interface Conn { name: string; kind: string; provider: string; url: string; model: string; hasKey: boolean }
export const linkFile = (): string => join(homedir(), '.vaultimate', 'cli.json');

export class AppError extends Error {}

/** Lit le fichier de découverte. Un fichier absent ou abîmé veut dire : l'application n'a pas démarré. */
export function readLink(file = linkFile()): Link {
  let raw: string;
  try { raw = readFileSync(file, 'utf8'); } catch { throw new AppError('Vaultimate n\'est pas lancé : ouvre l\'application (elle peut rester en mode moteur, fenêtre fermée), puis relance `vaultimate`.'); }
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new AppError(`Fichier de connexion illisible (${file}) : relance l'application Vaultimate.`); }
  const o = v as Record<string, unknown>;
  if (!o || typeof o.port !== 'number' || typeof o.token !== 'string' || !o.token || typeof o.agent !== 'string') throw new AppError(`Fichier de connexion incomplet (${file}) : relance l'application Vaultimate.`);
  return { port: o.port, token: o.token, agent: o.agent, ...(typeof o.pid === 'number' ? { pid: o.pid } : {}), ...(typeof o.version === 'string' ? { version: o.version } : {}) };
}

type Fetch = typeof fetch;
export class App {
  private id = 0;
  constructor(readonly link: Link, private readonly f: Fetch = fetch) {}
  private url(path: string): string { return `http://127.0.0.1:${this.link.port}${path}?agent=${encodeURIComponent(this.link.agent)}`; }
  private async post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await this.f(this.url(path), { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${this.link.token}` }, body: JSON.stringify(body), signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new AppError('Vaultimate ne répond pas : l\'application est-elle encore lancée ?');
    }
    if (res.status === 401) throw new AppError('Jeton refusé : le jeton a changé. Relance `vaultimate` (ou l\'application) pour le relire.');
    if (res.status === 503) throw new AppError('Le serveur MCP de Vaultimate est coupé : allume-le dans Connexions MCP.');
    return res;
  }
  private async rpc(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await this.post('/mcp', { jsonrpc: '2.0', id: ++this.id, method, params });
    const msg = (await res.json().catch(() => null)) as { result?: Record<string, unknown>; error?: { message?: string } } | null;
    if (!msg || msg.error || !msg.result) throw new AppError(msg?.error?.message ?? `Réponse illisible de Vaultimate (HTTP ${res.status}).`);
    return msg.result;
  }
  /** Le mode d'emploi que l'application donne à tout client (les outils à utiliser et dans quel ordre). */
  async instructions(): Promise<string> {
    const r = await this.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'vaultimate-cli', version: '1' } });
    return typeof r.instructions === 'string' ? r.instructions : '';
  }
  /** `all` : avec les outils rares du Studio, que les IA atteignent par `studio_more`. */
  async tools(all = false): Promise<ToolDef[]> {
    const r = await this.rpc('tools/list', all ? { all } : {});
    const list = Array.isArray(r.tools) ? r.tools : [];
    return list.map((t) => { const x = t as Record<string, unknown>; return { name: String(x.name), description: String(x.description ?? ''), inputSchema: (x.inputSchema as Record<string, unknown>) ?? { type: 'object' } }; });
  }
  async call(name: string, args: Record<string, unknown>): Promise<ToolReply> {
    const r = await this.rpc('tools/call', { name, arguments: args });
    const content = Array.isArray(r.content) ? (r.content as Record<string, unknown>[]) : [];
    return { text: content.filter((c) => c.type === 'text').map((c) => String(c.text ?? '')).join('\n'), isError: r.isError === true, images: content.filter((c) => c.type === 'image').length };
  }
  /** Une demande à la fenêtre réservée au CLI (voir et trancher les propositions). */
  async relay(tool: string, args: Record<string, unknown>): Promise<ToolReply> {
    const res = await this.post('/cli/relay', { tool, args });
    const v = (await res.json().catch(() => null)) as { text?: string; isError?: boolean; error?: string } | null;
    if (!v || (!res.ok && !v.error)) throw new AppError(`Réponse illisible de Vaultimate (HTTP ${res.status}).`);
    if (v.error) throw new AppError(v.error);
    return { text: String(v.text ?? ''), isError: v.isError === true };
  }
  /** Les modèles que propose le service d'une connexion par clé. */
  async models(name: string): Promise<string[]> {
    const res = await this.post('/cli/models', { name });
    const v = (await res.json().catch(() => null)) as { models?: string[]; error?: string } | null;
    if (!res.ok || !v?.models) throw new AppError(v?.error ?? `Liste des modèles illisible (HTTP ${res.status}).`);
    return v.models;
  }
  async connections(): Promise<Conn[]> {
    const res = await this.post('/cli/connections', {});
    const v = (await res.json().catch(() => null)) as { connections?: Conn[]; error?: string } | null;
    if (!res.ok || !v?.connections) throw new AppError(v?.error ?? `Connexions illisibles (HTTP ${res.status}).`);
    return v.connections;
  }
  /** Un tour de chat : les événements du service, relayés par l'application. */
  stream(connection: string, body: Record<string, unknown>, signal: AbortSignal): AsyncIterable<SseEvent> {
    const self = this;
    return (async function* () {
      const res = await self.post('/cli/chat', { name: connection, body }, signal);
      if (!res.ok || !res.body) {
        const v = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new AppError(v?.error ?? `Refus de l'application (HTTP ${res.status}).`);
      }
      yield* sseEvents(res.body as unknown as AsyncIterable<Uint8Array>);
    })();
  }
  /** Un tour de chat avec un compte (Claude Code, Codex) : la sortie du programme du compte, relayée par l'application. */
  accountStream(body: Record<string, unknown>, signal: AbortSignal): AsyncIterable<SseEvent> {
    const self = this;
    return (async function* () {
      const res = await self.post('/cli/account', body, signal);
      if (!res.ok || !res.body) {
        const v = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new AppError(v?.error ?? `Refus de l'application (HTTP ${res.status}).`);
      }
      yield* sseEvents(res.body as unknown as AsyncIterable<Uint8Array>);
    })();
  }
}
