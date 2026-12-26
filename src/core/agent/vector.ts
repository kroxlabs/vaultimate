/**
 * Recherche par le sens, locale et apprise sur le vault lui-même : aucun modèle pré-entraîné, aucun réseau.
 *
 * Algorithme (le plus simple qui marche) :
 *  1. Mots : racines légères, sans mots vides (comme la recherche BM25) ; chinois et japonais par bigrammes.
 *  2. Contexte : dans une fenêtre de 6 mots d'une même section, chaque mot voisin apporte son vecteur aléatoire
 *     déterministe (graine fixe, 96 dimensions), pondéré par sa rareté (approximation du PMI, sans stocker de matrice :
 *     mémoire proportionnelle au vocabulaire, pas aux paires). Deux mots qui apparaissent dans les mêmes contextes
 *     (synonymes, paraphrases du vault) se rapprochent ; on retire la direction moyenne commune.
 *  3. Sous-mots : n-grammes de 3 à 5 caractères hachés (type fastText) ajoutés au vecteur ; ils seuls servent pour les mots
 *     inconnus, les fautes, les pluriels et les formes verbales.
 *  4. Vecteur d'une section : moyenne des mots pondérée par l'IDF, plus le nom, les tags et les titres. Index en int8.
 *
 * Confidentialité : les secrets sont masqués avant (`splitNote`). L'index ne contient aucun texte, aucun chemin, aucun nom :
 * mots et chemins n'y sont que des empreintes à 32 bits, les sections que des vecteurs. Les mots qui ressemblent à des
 * secrets ou à de longues chaînes aléatoires, et ceux qui n'apparaissent que dans une note, n'entrent pas au vocabulaire.
 * Déterministe : mêmes notes, mêmes octets (aucune date dans le fichier). Pur : aucun accès au disque.
 */
import { shortHash } from './hash';
import { contentTokens, queryTerms, SearchIndex, splitNote } from './search';

export const VEC = {
  version: 1, seed: 0x5ca1ab1e, dim: 96, maxWords: 12_000, maxNotes: 20_000, perNote: 12, maxSections: 60_000,
  window: 6, buckets: 4096, subWeight: 0.35, maxTokens: 400,
} as const;
const D = VEC.dim;

/* ---------- empreintes et hasard déterministe ---------- */

export function fnv(text: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function randomVector(key: number): Float32Array {
  let s = (key ^ VEC.seed) >>> 0;
  const out = new Float32Array(D);
  for (let i = 0; i < D; i++) {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    out[i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  }
  return out;
}

const bucketCache: (Float32Array | undefined)[] = [];
const bucketVector = (b: number): Float32Array => bucketCache[b] ?? (bucketCache[b] = randomVector(0x9e3779b1 + b));

const unit = (v: Float32Array): Float32Array => {
  let n = 0;
  for (let i = 0; i < D; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < D; i++) v[i] /= n;
  return v;
};

const subCache = new Map<string, Float32Array>();
/** Vecteur de sous-mots d'un mot : somme des vecteurs de ses n-grammes de 3 à 5 caractères, bornés par des repères. */
function subVector(word: string): Float32Array {
  let found = subCache.get(word);
  if (found) return found;
  const marked = `<${word.slice(0, 40)}>`;
  const chars = Array.from(marked);
  const out = new Float32Array(D);
  for (let n = 3; n <= 5; n++) {
    for (let i = 0; i + n <= chars.length; i++) {
      const v = bucketVector(fnv(chars.slice(i, i + n).join('')) % VEC.buckets);
      for (let k = 0; k < D; k++) out[k] += v[k];
    }
  }
  found = unit(out);
  if (subCache.size < 100_000) subCache.set(word, found);
  return found;
}

/** Jeton qui ressemble à un secret ou à une longue chaîne aléatoire, ou nombre seul : jamais au vocabulaire. */
export function looksSecret(token: string): boolean {
  if (/^[\d.,:/-]+$/.test(token)) return true;
  if (token.length > 24) return true;
  if (token.length >= 16 && /^[0-9a-f]+$/.test(token)) return true;
  if (token.length >= 12 && /\d/.test(token) && /[a-z]/.test(token)) return true;
  return false;
}

/* ---------- index ---------- */

export interface Rec { path: string; content: string; first: number; count: number }

export interface VecIndex {
  trainedSections: number;
  trainedNotes: number;
  /** Notes retravaillées avec l'ancien modèle depuis l'apprentissage : mesure de vieillissement. */
  changedSince: number;
  wordHash: Uint32Array;
  wordIdf: Uint8Array;
  wordVec: Int8Array;
  recs: Rec[];
  secs: Int8Array;
}

class Budget extends Error {}
const gateOf = (budgetMs?: number, pause?: () => Promise<void>, sliceMs = 12) => {
  const t0 = Date.now();
  let last = t0;
  let n = 0;
  return async (): Promise<void> => {
    if (++n & 63) return;
    const now = Date.now();
    if (budgetMs !== undefined && now - t0 > budgetMs) throw new Budget();
    if (pause && now - last >= sliceMs) {
      await pause();
      last = Date.now();
    }
  };
};

export type SearchMode = 'bm25' | 'vector' | 'hybrid';

export interface BuildOptions { budgetMs?: number; pause?: () => Promise<void> }

const quantize = (v: Float32Array, out: Int8Array, at: number): void => {
  let max = 0;
  for (let i = 0; i < D; i++) max = Math.max(max, Math.abs(v[i]));
  const k = max ? 127 / max : 0;
  for (let i = 0; i < D; i++) out[at + i] = Math.round(v[i] * k);
};

interface Prepared { path: string; content: string; bodies: string[][]; heads: string[][]; meta: string[] }

function prepare(path: string, content: string): Prepared {
  const { doc, sections } = splitNote(path, content, 0);
  const kept = sections.slice(0, VEC.perNote);
  return {
    path, content,
    bodies: kept.map((s) => contentTokens(s.text).slice(0, VEC.maxTokens)),
    heads: kept.map((s) => contentTokens(s.heading)),
    meta: contentTokens(`${doc.name} ${doc.tags.join(' ')} ${doc.aliases.join(' ')}`),
  };
}

const keyOf = (path: string): string => shortHash(path);

/** Apprend le modèle (mots) sur toutes les notes : vocabulaire, puis vecteurs de contexte. */
async function train(notes: Prepared[], gate: () => Promise<void>): Promise<{ words: Pick<VecIndex, 'wordHash' | 'wordIdf' | 'wordVec'>; sections: number }> {
  const df = new Map<string, number>();
  const noteDf = new Map<string, number>();
  const lastNote = new Map<string, number>();
  const freq = new Map<string, number>();
  let sections = 0;
  for (const [ni, note] of notes.entries()) {
    for (let s = 0; s < note.bodies.length; s++) {
      sections++;
      for (const t of note.heads[s]) freq.set(t, (freq.get(t) ?? 0) + 1);
      for (const t of note.bodies[s]) freq.set(t, (freq.get(t) ?? 0) + 1);
      for (const token of new Set([...note.heads[s], ...note.bodies[s]])) {
        df.set(token, (df.get(token) ?? 0) + 1);
        if (lastNote.get(token) !== ni) {
          lastNote.set(token, ni);
          noteDf.set(token, (noteDf.get(token) ?? 0) + 1);
        }
      }
    }
    await gate();
  }
  const vocab = [...df].filter(([t, n]) => n >= 2 && (noteDf.get(t) ?? 0) >= 2 && !looksSecret(t))
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const chosen: string[] = [];
  const seenHash = new Set<number>();
  for (const [t] of vocab) {
    const h = fnv(t);
    if (seenHash.has(h)) continue;
    seenHash.add(h);
    chosen.push(t);
    if (chosen.length >= VEC.maxWords) break;
  }
  const V = chosen.length;
  const id = new Map(chosen.map((t, i) => [t, i]));
  let stream = 0;
  const count = new Float64Array(V);
  chosen.forEach((t, i) => {
    count[i] = freq.get(t) ?? 1;
    stream += count[i];
  });
  // Poids d'un mot comme contexte : d'autant plus informatif qu'il est rare (approximation du PMI sans matrice).
  const R = chosen.map((t, i) => {
    const r = randomVector(fnv(t));
    const g = Math.log(1 + stream / count[i]);
    for (let k = 0; k < D; k++) r[k] *= g;
    return r;
  });
  const acc = chosen.map(() => new Float32Array(D));
  // Contribution attendue d'un voisin tiré au hasard : retirée, comme le fait le PMI (seul l'écart au hasard compte).
  const expected = new Float32Array(D);
  for (let i = 0; i < V; i++) for (let k = 0; k < D; k++) expected[k] += (count[i] / stream) * R[i][k];
  const W = VEC.window;
  let n = 0;
  for (const note of notes) {
    for (let s = 0; s < note.bodies.length; s++) {
      const seq: number[] = [];
      for (const t of note.heads[s]) { const i = id.get(t); if (i !== undefined) seq.push(i); }
      for (const t of note.bodies[s]) { const i = id.get(t); if (i !== undefined) seq.push(i); }
      const L = seq.length;
      if (L < 2) continue;
      // Sommes cumulées des vecteurs de contexte : la fenêtre de chaque position coûte D opérations, pas W x D.
      const prefix = new Float32Array((L + 1) * D);
      for (let i = 0; i < L; i++) {
        const r = R[seq[i]];
        for (let k = 0; k < D; k++) prefix[(i + 1) * D + k] = prefix[i * D + k] + r[k];
      }
      for (let i = 0; i < L; i++) {
        const target = acc[seq[i]];
        const lo = Math.max(0, i - W);
        const hi = Math.min(L, i + 1 + W);
        const around = hi - lo - 1;
        for (let k = 0; k < D; k++) target[k] += prefix[hi * D + k] - prefix[lo * D + k] - R[seq[i]][k] - around * expected[k];
      }
      if ((++n & 31) === 0) await gate();
    }
  }
  // Direction moyenne commune retirée, puis sous-mots ajoutés.
  const mean = new Float32Array(D);
  const units = acc.map((v) => unit(v));
  for (const v of units) for (let k = 0; k < D; k++) mean[k] += v[k] / Math.max(1, V);
  const wordHash = new Uint32Array(V);
  const wordIdf = new Uint8Array(V);
  const wordVec = new Int8Array(V * D);
  const order = chosen.map((t, i) => i).sort((a, b) => fnv(chosen[a]) - fnv(chosen[b]));
  order.forEach((i, slot) => {
    const v = units[i];
    for (let k = 0; k < D; k++) v[k] -= mean[k] * 0.9;
    unit(v);
    const sub = subVector(chosen[i]);
    for (let k = 0; k < D; k++) v[k] += VEC.subWeight * sub[k];
    quantize(v, wordVec, slot * D);
    wordHash[slot] = fnv(chosen[i]);
    const d = df.get(chosen[i]) ?? 1;
    wordIdf[slot] = Math.min(255, Math.round(Math.log(1 + (sections - d + 0.5) / (d + 0.5)) * 20));
  });
  return { words: { wordHash, wordIdf, wordVec }, sections };
}

/* ---------- vecteurs de mots et de textes ---------- */

interface Model { wordHash: Uint32Array; wordIdf: Uint8Array; wordVec: Int8Array; sections: number }

function slotOf(model: Model, hash: number): number {
  let lo = 0;
  let hi = model.wordHash.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const h = model.wordHash[mid];
    if (h === hash) return mid;
    if (h < hash) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** Poids d'un mot inconnu : un mot rare mais jamais le plus lourd. */
const unknownIdf = (model: Model): number => Math.log(1 + (model.sections - 0.5) / 1.5) * 0.3;

function textVector(model: Model, groups: [string[], number][]): Float32Array | null {
  const acc = new Float32Array(D);
  let used = 0;
  const unknown = unknownIdf(model);
  for (const [tokens, boost] of groups) {
    const counts = new Map<string, number>();
    for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
    for (const [token, tf] of counts) {
      if (looksSecret(token)) continue;
      const slot = slotOf(model, fnv(token));
      let weight: number;
      if (slot >= 0) {
        weight = (model.wordIdf[slot] / 20) * (1 + Math.log(tf)) * boost;
        const base = slot * D;
        let norm = 0;
        for (let k = 0; k < D; k++) norm += model.wordVec[base + k] ** 2;
        const scale = weight / (Math.sqrt(norm) || 1);
        for (let k = 0; k < D; k++) acc[k] += model.wordVec[base + k] * scale;
      } else {
        weight = unknown * (1 + Math.log(tf)) * boost;
        const sub = subVector(token);
        for (let k = 0; k < D; k++) acc[k] += sub[k] * weight;
      }
      used++;
    }
  }
  return used ? unit(acc) : null;
}

/** Vecteur d'un mot (déjà racinisé) connu du modèle, pour les essais ; `null` s'il est inconnu. */
export function wordVector(index: VecIndex, token: string): Float32Array | null {
  const slot = slotOf(toModel(index), fnv(token));
  if (slot < 0) return null;
  return unit(Float32Array.from(index.wordVec.subarray(slot * D, (slot + 1) * D)));
}

const sectionVector = (model: Model, p: Prepared, s: number): Float32Array | null =>
  textVector(model, [[p.bodies[s], 1], [p.heads[s], 2], [p.meta, 1]]);

/* ---------- construction et mise à jour ---------- */

function assemble(model: Model, prepared: Prepared[], base: { trainedSections: number; trainedNotes: number; changedSince: number }): VecIndex {
  const recs: Rec[] = [];
  const parts: Int8Array[] = [];
  let first = 0;
  for (const p of prepared) {
    const rows: Int8Array[] = [];
    for (let s = 0; s < p.bodies.length; s++) {
      const v = sectionVector(model, p, s);
      const row = new Int8Array(D);
      if (v) quantize(v, row, 0);
      rows.push(row);
    }
    parts.push(...rows);
    recs.push({ path: keyOf(p.path), content: shortHash(p.content), first, count: rows.length });
    first += rows.length;
  }
  const secs = new Int8Array(first * D);
  parts.forEach((row, i) => secs.set(row, i * D));
  return { ...base, wordHash: model.wordHash, wordIdf: model.wordIdf, wordVec: model.wordVec, recs, secs };
}

const toModel = (index: VecIndex): Model => ({ wordHash: index.wordHash, wordIdf: index.wordIdf, wordVec: index.wordVec, sections: index.trainedSections });

const sortedFiles = (files: Iterable<[string, string]>): [string, string][] =>
  [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, VEC.maxNotes);

/** Apprentissage complet. Lève `Budget` si le temps donné est dépassé. */
async function buildFull(files: [string, string][], gate: () => Promise<void>): Promise<VecIndex> {
  const prepared: Prepared[] = [];
  let sections = 0;
  for (const [path, content] of files) {
    const p = prepare(path, content);
    // Les notes au-delà de la borne de sections n'ont pas de vecteurs.
    if (sections + p.bodies.length > VEC.maxSections) break;
    sections += p.bodies.length;
    prepared.push(p);
    await gate();
  }
  const { words, sections: n } = await train(prepared, gate);
  const model: Model = { ...words, sections: n };
  return assemble(model, prepared, { trainedSections: n, trainedNotes: prepared.length, changedSince: 0 });
}

export async function buildVecIndex(files: Iterable<[string, string]>, options: BuildOptions = {}): Promise<VecIndex> {
  return buildFull(sortedFiles(files), gateOf(options.budgetMs, options.pause));
}

export interface Freshness {
  /** Notes que l'index devrait couvrir. */
  live: number;
  /** Notes dont les vecteurs sont à jour. */
  indexed: number;
  /** Notes modifiées ou nouvelles pas encore reprises (budget de temps atteint). */
  pending: number;
  updated: number;
  removed: number;
  retrained: boolean;
  /** Le modèle de mots a vieilli : beaucoup de notes ont changé depuis son apprentissage. */
  modelOld: boolean;
  /** Notes au-delà de la borne : jamais indexées. */
  skipped: number;
}

export interface Refresh {
  index: VecIndex | null;
  changed: boolean;
  fresh: Freshness;
  valid: Set<string>;
  problem?: 'budget' | 'empty';
}

export const validKeys = (index: VecIndex, files: Iterable<[string, string]>, hashes?: Map<string, string>): Set<string> => {
  const known = new Map(index.recs.map((r) => [r.path, r.content]));
  const out = new Set<string>();
  for (const [path, content] of files) {
    const k = keyOf(path);
    if (known.get(k) === (hashes?.get(path) ?? shortHash(content))) out.add(k);
  }
  return out;
};

/**
 * Met l'index à jour de façon incrémentale : seules les notes dont l'empreinte a changé sont reprises, avec le modèle
 * de mots existant. Le modèle est réappris quand plus de 30 % des notes (au moins 25) ont changé depuis son
 * apprentissage, si le temps le permet. `force` réapprend tout.
 */
export async function refreshVecIndex(prev: VecIndex | null, input: Iterable<[string, string]>, options: BuildOptions & { force?: boolean } = {}): Promise<Refresh> {
  const all = [...input];
  const files = sortedFiles(all);
  const skipped = Math.max(0, all.length - files.length);
  const gate = gateOf(options.budgetMs, options.pause);
  const hashes = new Map(files.map(([p, c]): [string, string] => [p, shortHash(c)]));
  const base: Freshness = { live: files.length, indexed: 0, pending: 0, updated: 0, removed: 0, retrained: false, modelOld: false, skipped };
  const done = (index: VecIndex | null, changed: boolean, fresh: Freshness, problem?: Refresh['problem']): Refresh => ({
    index, changed, fresh, valid: index ? validKeys(index, files, hashes) : new Set(), ...(problem ? { problem } : {}),
  });
  if (!files.length) return done(null, false, base, 'empty');
  const full = async (): Promise<VecIndex> => buildFull(files, gate);
  if (!prev || options.force) {
    try {
      const index = await full();
      return done(index, true, { ...base, indexed: index.recs.length, updated: index.recs.length, retrained: true });
    } catch (error) {
      if (error instanceof Budget) return done(null, false, { ...base, pending: files.length }, 'budget');
      throw error;
    }
  }
  const known = new Map(prev.recs.map((r) => [r.path, r]));
  const live = new Set<string>();
  const changed: [string, string][] = [];
  for (const [path, content] of files) {
    const k = keyOf(path);
    live.add(k);
    if (known.get(k)?.content !== hashes.get(path)) changed.push([path, content]);
  }
  const removed = prev.recs.filter((r) => !live.has(r.path)).length;
  if (!changed.length && !removed) return done(prev, false, { ...base, indexed: prev.recs.length });
  const age = prev.changedSince + changed.length + removed;
  let modelOld = age > Math.max(25, 0.3 * prev.trainedNotes);
  if (modelOld) {
    try {
      const index = await full();
      return done(index, true, { ...base, indexed: index.recs.length, updated: changed.length, removed, retrained: true });
    } catch (error) {
      if (!(error instanceof Budget)) throw error;
    }
  }
  // Mise à jour incrémentale avec le modèle existant, dans le temps donné.
  const model = toModel(prev);
  const redo = new Map<string, Prepared>();
  const incremental = gateOf(options.budgetMs, options.pause);
  let spent = 0;
  for (const [path, content] of changed) {
    try {
      await incremental();
    } catch (error) {
      if (error instanceof Budget) break;
      throw error;
    }
    redo.set(keyOf(path), prepare(path, content));
    spent++;
  }
  const keepOld = prev.recs.filter((r) => live.has(r.path) && !changed.some(([p]) => keyOf(p) === r.path));
  const prepared: Prepared[] = [];
  const oldRows = new Map<string, Rec>(keepOld.map((r) => [r.path, r]));
  const recs: Rec[] = [];
  const parts: Int8Array[] = [];
  let first = 0;
  let sections = 0;
  for (const [path] of files) {
    const k = keyOf(path);
    const fresh = redo.get(k);
    const old = oldRows.get(k);
    if (fresh) {
      if (sections + fresh.bodies.length > VEC.maxSections) continue;
      const one = assemble(model, [fresh], { trainedSections: 0, trainedNotes: 0, changedSince: 0 });
      parts.push(one.secs);
      recs.push({ ...one.recs[0], first });
      first += one.recs[0].count;
      sections += one.recs[0].count;
      prepared.push(fresh);
    } else if (old) {
      parts.push(prev.secs.subarray(old.first * D, (old.first + old.count) * D));
      recs.push({ ...old, first });
      first += old.count;
      sections += old.count;
    }
  }
  const secs = new Int8Array(first * D);
  let at = 0;
  for (const p of parts) {
    secs.set(p, at);
    at += p.length;
  }
  modelOld = modelOld || age > Math.max(25, 0.3 * prev.trainedNotes);
  const index: VecIndex = { ...prev, changedSince: prev.changedSince + spent, recs, secs };
  const pending = changed.length - spent;
  return done(index, true, { ...base, indexed: recs.length - 0, pending, updated: spent, removed, modelOld });
}

/* ---------- lecture : requêtes, notes proches ---------- */

const norms = new WeakMap<Int8Array, Float32Array>();
function normsOf(index: VecIndex): Float32Array {
  let n = norms.get(index.secs);
  if (!n) {
    const count = index.secs.length / D;
    n = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let s = 0;
      for (let k = 0; k < D; k++) s += index.secs[i * D + k] ** 2;
      n[i] = Math.sqrt(s) || 1;
    }
    norms.set(index.secs, n);
  }
  return n;
}

export const queryVector = (index: VecIndex, query: string): Float32Array | null => textVector(toModel(index), [[queryTerms(query), 1]]);

const MIN_COS = 0.25;
const KEEP = 60;

/** Classeur par le sens pour `search` : sections de l'index BM25 dont les vecteurs sont à jour. */
export function vectorRanker(index: VecIndex, bm: SearchIndex, valid: Set<string>, mode: 'hybrid' | 'vector') {
  const byKey = new Map(index.recs.map((r) => [r.path, r]));
  const sectionOf: number[] = new Array(bm.sections.length).fill(-1);
  const ordinal = new Map<number, number>();
  bm.sections.forEach((s, i) => {
    const note = bm.notes[s.note];
    const k = keyOf(note.path);
    const rec = byKey.get(k);
    const o = ordinal.get(s.note) ?? 0;
    ordinal.set(s.note, o + 1);
    if (rec && valid.has(k) && o < rec.count) sectionOf[i] = rec.first + o;
  });
  const norm = normsOf(index);
  return {
    mode,
    rank: (query: string, allowed: boolean[]): [number, number][] => {
      const q = queryVector(index, query);
      if (!q) return [];
      const out: [number, number][] = [];
      for (let i = 0; i < sectionOf.length; i++) {
        const row = sectionOf[i];
        if (row < 0 || !allowed[bm.sections[i].note]) continue;
        let dot = 0;
        const at = row * D;
        for (let k = 0; k < D; k++) dot += q[k] * index.secs[at + k];
        const cos = dot / norm[row];
        if (cos >= MIN_COS) out.push([i, cos]);
      }
      out.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      const top = out.length ? out[0][1] : 0;
      return out.filter(([, c]) => c >= top * 0.5).slice(0, KEEP);
    },
  };
}

export interface NoteMatrix { paths: string[]; data: Float32Array }

/** Un vecteur unitaire par note à jour (moyenne de ses sections), dans l'ordre des chemins. */
export function noteMatrix(index: VecIndex, paths: string[], valid: Set<string>): NoteMatrix {
  const byKey = new Map(index.recs.map((r) => [r.path, r]));
  const kept: string[] = [];
  const rows: Float32Array[] = [];
  for (const path of [...paths].sort((a, b) => (a < b ? -1 : 1))) {
    const k = keyOf(path);
    const rec = byKey.get(k);
    if (!rec || !valid.has(k) || !rec.count) continue;
    const mean = new Float32Array(D);
    let used = 0;
    for (let s = 0; s < rec.count; s++) {
      const at = (rec.first + s) * D;
      let n = 0;
      for (let k2 = 0; k2 < D; k2++) n += index.secs[at + k2] ** 2;
      if (!n) continue;
      n = Math.sqrt(n);
      for (let k2 = 0; k2 < D; k2++) mean[k2] += index.secs[at + k2] / n;
      used++;
    }
    if (!used) continue;
    kept.push(path);
    rows.push(unit(mean));
  }
  const data = new Float32Array(rows.length * D);
  rows.forEach((r, i) => data.set(r, i * D));
  return { paths: kept, data };
}

export const dot = (m: NoteMatrix, a: number, b: number): number => {
  let s = 0;
  for (let k = 0; k < D; k++) s += m.data[a * D + k] * m.data[b * D + k];
  return s;
};

export interface Near { path: string; similarity: number }

/** Les `k` notes les plus proches d'une note (au plus 20). */
export function similarNotes(m: NoteMatrix, path: string, k = 5): Near[] | null {
  const me = m.paths.indexOf(path);
  if (me < 0) return null;
  const out: Near[] = [];
  for (let i = 0; i < m.paths.length; i++) if (i !== me) out.push({ path: m.paths[i], similarity: dot(m, me, i) });
  out.sort((a, b) => b.similarity - a.similarity || (a.path < b.path ? -1 : 1));
  return out.slice(0, Math.max(1, Math.min(20, k)));
}

/* ---------- fichier ---------- */

const MAGIC = [0x56, 0x56, 0x49, VEC.version];

const u32 = (hex: string, half: 0 | 1): number => parseInt(hex.slice(half * 8, half * 8 + 8), 16) >>> 0;
const hex8 = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');

export function serializeVecIndex(index: VecIndex): Uint8Array {
  const header = new TextEncoder().encode(JSON.stringify({
    v: VEC.version, seed: VEC.seed, dim: D, words: index.wordHash.length, notes: index.recs.length, sections: index.secs.length / D,
    trained: index.trainedSections, trainedNotes: index.trainedNotes, changed: index.changedSince,
  }));
  const rec = new Uint32Array(index.recs.length * 6);
  index.recs.forEach((r, i) => rec.set([u32(r.path, 0), u32(r.path, 1), u32(r.content, 0), u32(r.content, 1), r.first, r.count], i * 6));
  const size = 8 + header.length + index.wordHash.length * 4 + index.wordIdf.length + index.wordVec.length + rec.length * 4 + index.secs.length + 4;
  const out = new Uint8Array(size + ((4 - (size % 4)) % 4));
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, header.length, true);
  let at = 8;
  const put = (bytes: Uint8Array) => {
    out.set(bytes, at);
    at += bytes.length;
  };
  put(header);
  put(new Uint8Array(index.wordHash.buffer, index.wordHash.byteOffset, index.wordHash.byteLength));
  put(index.wordIdf);
  put(new Uint8Array(index.wordVec.buffer, index.wordVec.byteOffset, index.wordVec.byteLength));
  put(new Uint8Array(rec.buffer));
  put(new Uint8Array(index.secs.buffer, index.secs.byteOffset, index.secs.byteLength));
  let sum = 2166136261;
  for (let i = 0; i < out.length - 4; i++) sum = Math.imul(sum ^ out[i], 16777619);
  new DataView(out.buffer).setUint32(out.length - 4, sum >>> 0, true);
  return out;
}

/** Lit un fichier d'index ; `null` si le format, la graine, la dimension ou la somme de contrôle ne correspondent pas. Ne lève jamais. */
export function readVecIndex(bytes: Uint8Array): VecIndex | null {
  try {
    if (bytes.length < 16 || bytes.length > 64_000_000 || MAGIC.some((b, i) => bytes[i] !== b)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = bytes.length - 4;
    let sum = 2166136261;
    for (let i = 0; i < end; i++) sum = Math.imul(sum ^ bytes[i], 16777619);
    // Le fichier est complété à un multiple de 4 : la somme est rangée sur les 4 derniers octets.
    if ((sum >>> 0) !== view.getUint32(bytes.length - 4, true)) return null;
    const hl = view.getUint32(4, true);
    const h = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + hl))) as Record<string, number>;
    if (h.v !== VEC.version || h.seed !== VEC.seed || h.dim !== D) return null;
    for (const key of ['words', 'notes', 'sections', 'trained', 'trainedNotes', 'changed']) {
      if (!Number.isInteger(h[key]) || h[key] < 0 || h[key] > 10_000_000) return null;
    }
    let at = 8 + hl;
    const take = (length: number): Uint8Array => {
      if (at + length > end) throw new Error('short');
      const part = bytes.slice(at, at + length);
      at += length;
      return part;
    };
    const wordHash = new Uint32Array(take(h.words * 4).buffer);
    const wordIdf = new Uint8Array(take(h.words));
    const wordVec = new Int8Array(take(h.words * D).buffer);
    const rec = new Uint32Array(take(h.notes * 24).buffer);
    const secs = new Int8Array(take(h.sections * D).buffer);
    const recs: Rec[] = [];
    for (let i = 0; i < h.notes; i++) {
      const [a, b, c, d, first, count] = rec.subarray(i * 6, i * 6 + 6);
      if (first + count > h.sections) return null;
      recs.push({ path: hex8(a) + hex8(b), content: hex8(c) + hex8(d), first, count });
    }
    return { trainedSections: h.trained, trainedNotes: h.trainedNotes, changedSince: h.changed, wordHash, wordIdf, wordVec, recs, secs };
  } catch {
    return null;
  }
}

export const VECTOR_INDEX_PATH = '.vaultimate/vector-index.bin';

/** Phrase de fraîcheur pour l'agent et pour l'interface. */
export function freshnessText(f: Freshness | null, problem?: string): string {
  if (!f) return `vector index: ${problem ?? 'absent'} (BM25 only; run "index --rebuild")`;
  const parts = [`${f.indexed}/${f.live} notes`];
  if (f.pending) parts.push(`${f.pending} changed notes not yet read (run "index" again)`);
  if (f.removed) parts.push(`${f.removed} removed`);
  if (f.modelOld) parts.push('word model old, "index --rebuild" advised');
  if (f.skipped) parts.push(`${f.skipped} notes over the ${VEC.maxNotes} limit are not indexed`);
  return `vector index: ${f.pending || f.modelOld ? 'partly fresh' : 'fresh'} (${parts.join('; ')})`;
}
