/** Tâches longues : le relais MCP n'attend que 30 s. Un appel lent (rendu, analyse du son) répond d'abord « en cours, tâche tN »,
 *  continue en arrière-plan, et l'IA vient chercher le résultat avec `task_result`. Rien n'est perdu, rien n'est relancé. */
export interface Out { text: string; isError: boolean; images?: { mime: string; data: string }[] }
interface Task { id: string; tool: string; started: number; done?: Out; read: boolean; p: Promise<Out> }

export const SLOW_TOOLS = ['video_view', 'video_listen', 'video_sheet', 'audio_tempo', 'reference_text', 'audio_inspect', 'motion_compare', 'video_derush', 'video_captions', 'video_transcribe', 'media_quality', 'media_sync', 'video_reframe', 'reference_analyse', 'video_variant', 'reference_look'];
export const LIMIT_MS = 20_000, WAIT_MAX_MS = 25_000, KEEP = 20;

const sleep = (ms: number): Promise<'late'> => new Promise((r) => setTimeout(() => r('late'), ms));

export class Tasks {
  private list = new Map<string, Task>(); private n = 0;
  /** Lance `work` ; rend son résultat s'il arrive avant `limitMs`, sinon l'avis « en cours » avec l'id de la tâche. */
  async run(tool: string, work: () => Promise<Out>, limitMs = LIMIT_MS): Promise<Out> {
    const id = `t${++this.n}${Math.random().toString(36).slice(2, 5)}`;
    const t: Task = { id, tool, started: Date.now(), read: false, p: Promise.resolve(undefined as unknown as Out) };
    t.p = work().catch((e): Out => ({ text: `${tool} failed: ${String(e)}`, isError: true })).then((o) => { t.done = o; return o; });
    this.list.set(id, t); this.trim();
    const first = await Promise.race([t.p, sleep(limitMs)]);
    if (first !== 'late') { t.read = true; return first; }
    return { text: `${tool} is still running (task ${id}, ${Math.round((Date.now() - t.started) / 1000)} s so far). It keeps going in the background: call task_result with id "${id}" to get it (it waits up to ${WAIT_MAX_MS / 1000} s per call).`, isError: false };
  }
  /** `task_result` : le résultat s'il est prêt, sinon on attend un peu, sinon « toujours en cours ». */
  async result(id: unknown, waitMs: unknown): Promise<Out> {
    const t = this.list.get(String(id ?? ''));
    if (!t) return { text: `unknown task "${String(id ?? '')}" (tasks are kept for this session only, 20 at most)`, isError: true };
    const w = typeof waitMs === 'number' && waitMs >= 0 ? Math.min(waitMs * 1000, WAIT_MAX_MS) : LIMIT_MS;
    const o = t.done ?? await Promise.race([t.p, sleep(w)]);
    if (o === 'late') return { text: `task ${t.id} (${t.tool}) is still running (${Math.round((Date.now() - t.started) / 1000)} s). Call task_result again.`, isError: false };
    t.read = true; return o;
  }
  private trim(): void {
    if (this.list.size <= KEEP) return;
    for (const [k, t] of this.list) { if (this.list.size <= KEEP) break; if (t.done && t.read) this.list.delete(k); }
    for (const [k, t] of this.list) { if (this.list.size <= KEEP) break; if (t.done) this.list.delete(k); }
  }
}
