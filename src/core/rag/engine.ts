/**
 * Le moteur de recherche par défaut (RAG classique) : découpe par sections, mots exacts (BM25) et sens (vecteurs), fusion.
 * Garde son index d'une question à l'autre et ne relit que les notes changées. Fait pour vivre dans un Worker. Sans DOM ni disque.
 */
import { search, splitNote, type Filters, type SearchIndex, type Section, type NoteDoc } from '../agent/search';
import { refreshVecIndex, validKeys, vectorRanker, type VecIndex } from '../agent/vector';
import type { Candidate } from './sorters';

/** `null` : note supprimée. */
export type Change = [path: string, text: string | null];
export interface RagQuery extends Filters { queries: string[]; pool: number }
export interface RagResult { hits: Candidate[]; mode: 'hybrid' | 'bm25'; notes: number }
/** Attente maximale des vecteurs à la première question ; passé ce délai, les mots exacts répondent seuls. */
export const VECTOR_WAIT_MS = 8000;
const breathe = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

export class RagEngine {
  private files = new Map<string, string>();
  private split = new Map<string, { doc: NoteDoc; sections: Section[] }>();
  private index: SearchIndex | null = null;
  private vec: VecIndex | null = null;
  private learned = -1;
  private version = 0;
  private learning: Promise<void> | null = null;

  update(changes: Change[]): void {
    if (!changes.length) return;
    for (const [path, text] of changes) {
      this.split.delete(path);
      if (text === null) this.files.delete(path); else this.files.set(path, text);
    }
    this.index = null; this.version++;
  }

  private build(): SearchIndex {
    if (this.index) return this.index;
    const notes: NoteDoc[] = [], sections: Section[] = [];
    for (const path of [...this.files.keys()].sort()) {
      let s = this.split.get(path);
      if (!s) { s = splitNote(path, this.files.get(path) as string, 0); this.split.set(path, s); }
      for (const x of s.sections) sections.push({ ...x, note: notes.length });
      notes.push(s.doc);
    }
    return (this.index = { notes, sections });
  }

  /** Apprend ou met à jour les vecteurs, un seul apprentissage à la fois. */
  private learn(): Promise<void> {
    if (this.learned === this.version) return Promise.resolve();
    return (this.learning ??= (async () => {
      const at = this.version;
      try { this.vec = (await refreshVecIndex(this.vec, this.files, { pause: breathe })).index; this.learned = at; }
      finally { this.learning = null; }
    })());
  }

  async search(q: RagQuery, waitMs = VECTOR_WAIT_MS): Promise<RagResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.learn().catch(() => undefined), new Promise<void>((r) => { timer = setTimeout(r, waitMs); })]);
    clearTimeout(timer);
    const index = this.build();
    // Une note changée pendant l'apprentissage garde ses mots exacts ; ses vecteurs périmés sont ignorés.
    const vec = this.vec ? vectorRanker(this.vec, index, validKeys(this.vec, this.files), 'hybrid') : undefined;
    const { hits } = search(index, q.queries, { folder: q.folder, tag: q.tag, type: q.type, limit: q.pool, budget: 20_000, ...(vec ? { vec } : {}) });
    const tags = new Map(index.notes.map((n) => [n.path, n.tags]));
    return { hits: hits.map((h) => ({ ...h, tags: tags.get(h.path) ?? [] })), mode: vec ? 'hybrid' : 'bm25', notes: index.notes.length };
  }
}

/** Ce qui a changé entre deux états d'un vault. Les textes inchangés sont les mêmes chaînes : la comparaison est immédiate. */
export function diff(before: Map<string, string>, after: Map<string, string>): Change[] {
  const out: Change[] = [];
  for (const [p, t] of after) if (before.get(p) !== t) out.push([p, t]);
  for (const p of before.keys()) if (!after.has(p)) out.push([p, null]);
  return out;
}
