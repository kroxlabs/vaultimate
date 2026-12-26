/**
 * « Prêt pour l'IA » : résumés déduits du texte et test de recherche. Pur, déterministe, sans IA.
 * Le résumé est la première phrase utile de la note : il ne dit rien que la note n'ait déjà dit.
 */

/** Noms de propriété reconnus comme résumé, dans les huit langues. */
export const SUMMARY_KEYS = ['résumé', 'resume', 'summary', 'description', 'resumen', 'zusammenfassung', 'riassunto', 'resumo', '摘要', '概要', '要約'];

const normalized = (key: string): string => key.normalize('NFC').toLowerCase();

/** La propriété de résumé d'une note, telle qu'elle est écrite, ou undefined. */
export const summaryKeyOf = (keys: string[]): string | undefined => keys.find((k) => SUMMARY_KEYS.includes(normalized(k)));

/** La clé que la majorité des notes du vault utilise déjà, sinon `fallback`. */
export function dominantSummaryKey(found: (string | undefined)[], fallback: string): string {
  const counts = new Map<string, number>();
  for (const key of found) if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? fallback;
}

/** Types de propriété des notes que Vaultimate écrit lui-même. */
export const GENERATED_TYPES = ['memory-index', 'memory-decisions', 'vault-map', 'folder-summary', 'vaultimate-schema'];
export const isGeneratedType = (type: unknown): boolean => typeof type === 'string' && GENERATED_TYPES.includes(type);

export const SUMMARY_MAX = 160;

/** Première phrase de texte courant : ni titre, ni code, ni liste de liens, ni citation d'une autre note. */
export function deriveSummary(body: string): string | null {
  const text = body
    .replace(/```[\s\S]*?(```|$)|~~~[\s\S]*?(~~~|$)/g, ' ')
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, ' ');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
      .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, target: string, alias?: string) => alias || target.split('/').pop() || '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~=]{1,3}/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (line.length < 20 || /^(\|.*\||-{3,}|={3,}|↑)/.test(line) || /^[\p{P}\s]+$/u.test(line)) continue;
    const sentence = /^(.{20,}?[.!?。！？])(\s|$)/u.exec(line)?.[1] ?? line;
    if (sentence.length <= SUMMARY_MAX) return sentence;
    const cut = sentence.slice(0, SUMMARY_MAX - 1);
    return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 60)).replace(/[\s,;:(\-–—]+$/, '')}…`;
  }
  return null;
}

/* ---------- test de recherche ---------- */

export interface Searchable { path: string; name: string; text: string }

const STOP = new Set(('le la les un une des de du et ou en au aux ce ces que qui pour par sur dans avec sans est sont pas plus the and for with that this from are not you your its has have was were will can but all any one out').split(' '));

const tokens = (text: string): string[] =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[a-z0-9぀-ヿ一-鿿]{3,}/g)?.filter((w) => !STOP.has(w)) ?? [];

const TEXT_MAX = 4000;
export const SAMPLE = 150;
export const TOP = 5;
const MIN_NOTES = 20;
const MAX_NOTES = 3000;

export interface FindResult { checked: number; missed: string[] }

/**
 * Pour un échantillon de notes, forme une requête avec leurs mots les plus rares qui ne sont pas dans leur titre,
 * puis vérifie qu'une recherche par mots (BM25) les remet dans les 5 premières. Une note qui n'y est pas se
 * confond avec d'autres ou ne dit rien de précis : une IA aura du mal à la retrouver.
 */
export function findability(notes: Searchable[]): FindResult {
  if (notes.length < MIN_NOTES || notes.length > MAX_NOTES) return { checked: 0, missed: [] };
  const docs = notes.map((n) => {
    const own = tokens(n.name);
    const body = tokens(n.text.slice(0, TEXT_MAX));
    const tf = new Map<string, number>();
    for (const w of [...own, ...own, ...own, ...body]) tf.set(w, (tf.get(w) ?? 0) + 1);
    return { path: n.path, title: new Set(own), tf, length: own.length * 3 + body.length };
  });
  const average = docs.reduce((sum, d) => sum + d.length, 0) / docs.length || 1;
  const postings = new Map<string, number[]>();
  docs.forEach((d, i) => d.tf.forEach((_, w) => {
    const list = postings.get(w);
    if (list) list.push(i);
    else postings.set(w, [i]);
  }));
  const idf = (w: string) => Math.log(1 + (docs.length - (postings.get(w)?.length ?? 0) + 0.5) / ((postings.get(w)?.length ?? 0) + 0.5));
  const score = (query: string[]): number[] => {
    const scores = new Float64Array(docs.length);
    for (const w of query) {
      for (const i of postings.get(w) ?? []) {
        const f = docs[i].tf.get(w) as number;
        scores[i] += idf(w) * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * docs[i].length / average));
      }
    }
    return [...scores];
  };

  const step = Math.max(1, Math.floor(docs.length / SAMPLE));
  const missed: string[] = [];
  let checked = 0;
  for (let i = 0; i < docs.length; i += step) {
    const d = docs[i];
    const query = [...d.tf.entries()].filter(([w]) => !d.title.has(w))
      .sort((a, b) => idf(b[0]) * b[1] - idf(a[0]) * a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5).map(([w]) => w);
    if (query.length < 3) continue;
    checked++;
    const scores = score(query);
    // Les ex æquo comptent contre la note : deux notes qui se ressemblent trop se confondent.
    const better = scores.filter((s, j) => j !== i && s >= scores[i]).length;
    if (better >= TOP) missed.push(d.path);
  }
  return { checked, missed };
}
