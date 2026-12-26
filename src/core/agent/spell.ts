/**
 * Correction des fautes de frappe d'une question, sur le vocabulaire du vault lui-même (et les mots des questions
 * d'ensemble). Un mot inconnu de 5 lettres ou plus est remplacé par le mot du vault le plus fréquent à une
 * distance d'édition de 1 (2 au-delà de 7 lettres), transpositions comprises. Pur.
 */
import { fold, STOP } from './search';

/** Mots qui pilotent une question d'ensemble : leur faute ne doit pas faire perdre le calcul. */
const KEYWORDS = ['combien', 'lesquels', 'lesquelles', 'quels', 'quelles', 'total', 'liste', 'maximum', 'minimum', 'depuis', 'superieur', 'inferieur', 'moins', 'plus', 'which', 'many', 'longest', 'fastest', 'cheapest', 'since'];
/** Mots de comparaison et de période : jamais corrigés, ni cibles de correction (ni leurs accords : « élevé », « élevées »). */
const PROTECT = ['grand', 'grande', 'grands', 'grandes', 'petit', 'petite', 'petits', 'petites', 'haute', 'basse', 'chere', 'ancien', 'ancienne', 'recent', 'recente', 'longue', 'courte', 'rapide', 'elevee', 'faible', 'totale', 'totaux',
  'highest', 'lowest', 'biggest', 'largest', 'smallest', 'before', 'after', 'avant', 'apres', 'least', 'most', 'opened', 'moins', 'eleve', 'elevee', 'eleves', 'elevees'];
const protectedWord = (f: string): boolean => PROTECT.some((p) => p === f || p.length >= 5 && f.length >= 5 && p.slice(0, 5) === f.slice(0, 5) && Math.abs(p.length - f.length) <= 2);

const VOCAB = new WeakMap<Map<string, string>, Map<string, number>>();
export function vocabCounts(files: Map<string, string>): Map<string, number> {
  let v = VOCAB.get(files);
  if (!v) {
    v = new Map();
    for (const [path, text] of files) for (const w of fold(`${path} ${text}`).match(/[\p{L}\p{N}]+/gu) ?? []) v.set(w, (v.get(w) ?? 0) + 1);
    for (const k of KEYWORDS) v.set(k, (v.get(k) ?? 0) + 1);
    VOCAB.set(files, v);
  }
  return v;
}

/** Distance d'édition avec transposition, coupée au-delà de `max`. */
export function near(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let low = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      low = Math.min(low, d[i][j]);
    }
    if (low > max) return false;
  }
  return d[a.length][b.length] <= max;
}

/** La question, mots mal tapés remplacés ; telle quelle si rien n'est sûr. */
export function spellFix(question: string, files: Map<string, string>): string {
  const v = vocabCounts(files);
  return question.replace(/[\p{L}]{5,}/gu, (w) => {
    const f = fold(w);
    if (v.has(f) || STOP.has(f) || protectedWord(f)) return w;
    const max = f.length >= 8 ? 2 : 1;
    let best = ''; let n = 0;
    for (const [x, c] of v) if (c > n && x.length >= 4 && Math.abs(x.length - f.length) <= max && (x[0] === f[0] || x[1] === f[1]) && near(f, x, max)) { best = x; n = c; }
    return best || w;
  });
}
