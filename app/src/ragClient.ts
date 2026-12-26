/** La recherche vue de la fenêtre : un Worker garde les index ; on ne lui envoie que les notes changées depuis la dernière question. */
import { diff, RagEngine, type Change, type RagQuery, type RagResult } from '../../src/core/rag/engine';

export interface RagAsk { rag: string; id: number; changes: Change[]; query: RagQuery }
export interface RagReply { id: number; result?: RagResult; error?: string }
type Port = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
interface Wait { ok: (r: RagResult) => void; no: (e: Error) => void }

export class RagClient {
  private port: Port | null = null;
  private broken = false;
  private n = 0;
  private waits = new Map<number, Wait>();
  /** Ce que l'index de chaque espace contient déjà. */
  private sent = new Map<string, Map<string, string>>();
  private local = new Map<string, RagEngine>();
  constructor(private make: () => Port = () => new Worker('worker.js')) {}

  private open(): Port | null {
    if (this.port || this.broken) return this.port;
    try {
      const p = this.make();
      p.onmessage = (ev: MessageEvent<RagReply>) => {
        const w = this.waits.get(ev.data.id); this.waits.delete(ev.data.id);
        if (ev.data.result) w?.ok(ev.data.result); else w?.no(new Error(ev.data.error ?? 'search failed'));
      };
      p.onerror = () => this.fail();
      this.port = p;
    } catch { this.broken = true; }
    return this.port;
  }
  /** Le Worker est tombé : les questions en attente échouent, les suivantes tournent dans la fenêtre. */
  private fail(): void {
    this.port?.terminate(); this.port = null; this.broken = true; this.sent.clear();
    for (const w of this.waits.values()) w.no(new Error('search worker stopped, try again'));
    this.waits.clear();
  }
  async search(space: string, files: Map<string, string>, query: RagQuery): Promise<RagResult> {
    const port = this.open();
    const changes = diff(this.sent.get(space) ?? new Map(), files);
    this.sent.set(space, new Map(files));
    if (port) return new Promise((ok, no) => { const id = ++this.n; this.waits.set(id, { ok, no }); port.postMessage({ rag: space, id, changes, query } satisfies RagAsk); });
    const engine = this.local.get(space) ?? new RagEngine();
    this.local.set(space, engine); engine.update(changes);
    return engine.search(query);
  }
}
