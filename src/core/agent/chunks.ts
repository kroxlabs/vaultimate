/**
 * Récupération par morceaux (BM25 Okapi), en complément de `search` : chaque note est coupée par section puis en
 * fenêtres de 240 mots, et chaque morceau porte son chemin et son titre. C'est ce qu'un RAG classique fait le mieux :
 * trouver le passage qui contient les mots de la question, même dans une note longue ou mal titrée.
 * Index construit une fois par vault (mémoïsé), secrets masqués avant tout découpage. Pur.
 */
import { redact } from '../secrets';
import { contentTokens } from './search';

export interface Chunk { path: string; heading: string; text: string; line: number }
interface ChunkIndex { chunks: Chunk[]; tf: Map<string, number>[]; len: number[]; df: Map<string, number>; avg: number }

const WINDOW = 240;
const CACHE = new WeakMap<Map<string, string>, ChunkIndex>();

export function chunkNote(path: string, source: string): Chunk[] {
  const out: Chunk[] = [];
  let heading = path.replace(/\.md$/i, '').split('/').pop()!;
  let buf: string[] = []; let start = 1;
  const flush = () => {
    const ws = buf.join('\n').split(/(\s+)/);
    for (let i = 0; i < ws.length; i += WINDOW * 2) { const text = ws.slice(i, i + WINDOW * 2).join('').trim(); if (text) out.push({ path, heading, text, line: start }); }
    buf = [];
  };
  const lines = redact(source).split(/\r?\n/);
  let inFront = lines[0]?.trim() === '---';
  lines.forEach((line, i) => {
    if (inFront) { if (i > 0 && line.trim() === '---') inFront = false; buf.push(line); return; }
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) { flush(); heading = h[1].trim(); start = i + 1; } else { if (!buf.length) start = i + 1; buf.push(line); }
  });
  flush();
  return out;
}

function build(files: Map<string, string>): ChunkIndex {
  const chunks: Chunk[] = [];
  for (const [path, source] of files) if (/\.md$/i.test(path)) chunks.push(...chunkNote(path, source));
  const df = new Map<string, number>();
  const tf = chunks.map((c) => {
    const m = new Map<string, number>();
    for (const w of contentTokens(`${c.path} ${c.heading} ${c.text}`)) m.set(w, (m.get(w) ?? 0) + 1);
    for (const w of m.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    return m;
  });
  const len = tf.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  return { chunks, tf, len, df, avg: len.reduce((a, b) => a + b, 0) / Math.max(1, len.length) };
}

/** Les morceaux les plus proches de la question (BM25, k1 1,2, b 0,75), meilleurs d'abord. */
export function topChunks(files: Map<string, string>, question: string, limit = 12): (Chunk & { score: number })[] {
  let ix = CACHE.get(files);
  if (!ix) CACHE.set(files, (ix = build(files)));
  const qs = [...new Set(contentTokens(question))];
  const N = ix.chunks.length;
  const scored: [number, number][] = [];
  ix.tf.forEach((m, i) => {
    let s = 0;
    for (const w of qs) {
      const f = m.get(w); if (!f) continue;
      const d = ix!.df.get(w)!;
      s += Math.log(1 + (N - d + 0.5) / (d + 0.5)) * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * ix!.len[i] / ix!.avg));
    }
    if (s > 0) scored.push([i, s]);
  });
  return scored.sort((a, b) => b[1] - a[1]).slice(0, limit).map(([i, s]) => ({ ...ix!.chunks[i], score: s }));
}
