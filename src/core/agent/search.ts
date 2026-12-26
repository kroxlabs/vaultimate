/**
 * Recherche locale pour l'agent, sans embeddings : sections par titres, BM25 à champs pondérés (nom, titres,
 * tags, alias, texte), accents repliés, racines simples en français et en anglais, bigrammes pour le chinois
 * et le japonais, bonus aux notes liées, plusieurs reformulations fusionnées (RRF). Déterministe. Pur.
 * Les secrets reconnus sont masqués **avant** l'indexation : on ne peut ni les lire ni les deviner.
 */
import { estimateTokens } from '../ai/pack';
import { redact } from '../secrets';
import { entryValue, parseProperties } from '../track/frontmatter';
import { folderMatcher, pathKey } from './paths';

const CHUNK_CHARS = 1600;
const EXCERPT_CHARS = 300;
const PER_NOTE = 2;
const RRF_K = 60;
const K1 = 1.2;
export const DEFAULT_BUDGET = 1500;

/* ---------- mots ---------- */

export const STOP = new Set(('a au aux avec ce ces cet cette comment dans de des du elle en est et eux il ils je la le les leur lui ma mais me mes moi mon ne nos notre nous on ou où par pas pour qu que quel quelle quels quelles qui sa se ses son sont sur ta te tes toi ton tu un une vos votre vous y d l j n s c m t quoi quand combien pourquoi fait faut peut '
  + 'a an and are as at be been but by can do does for from has have how i if in into is it its me my no not of on or our so that the their them then there these they this to was we what when where which who why will with you your').split(' '));

const foldRaw = (text: string): string => text.toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
  // Seules les marques latines sont retirées : le dakuten japonais est gardé.
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
// Les mêmes noms, clés et lignes reviennent des milliers de fois : les chaînes courtes sont gardées en cache (borné).
const FOLDED = new Map<string, string>();
export const fold = (text: string): string => {
  if (text.length > 160) return foldRaw(text);
  let f = FOLDED.get(text);
  if (f === undefined) { if (FOLDED.size >= 200_000) FOLDED.clear(); f = foldRaw(text); FOLDED.set(text, f); }
  return f;
};

const stems = new Map<string, string>();
/** Racine très légère : pluriels et quelques fins de mots, en français et en anglais. */
export function stem(word: string): string {
  let known = stems.get(word);
  if (known !== undefined) return known;
  let w = word;
  if (w.length > 3 && /^[a-z]+$/.test(w)) {
    if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
    else if (w.length > 4 && w.endsWith('aux')) w = `${w.slice(0, -3)}al`;
    else if (/[^s][sx]$/.test(w)) w = w.slice(0, -1);
    const cut = /(?:ement|ation|ment|ing|ed|er|ez|ee)$/.exec(w);
    if (cut && w.length - cut[0].length >= 4) {
      w = w.slice(0, -cut[0].length);
      // « planned » → « plan ».
      if (/([b-df-hj-np-rtv-z])\1$/.test(w)) w = w.slice(0, -1);
    }
    if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  }
  known = w;
  if (stems.size < 200_000) stems.set(word, known);
  return known;
}

const WIDE = '\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff66-\\uff9f';
const PIECES = new RegExp(`[${WIDE}]+|(?:(?![${WIDE}])[\\p{L}\\p{M}\\p{N}])+`, 'gu');
const IS_WIDE = new RegExp(`^[${WIDE}]`, 'u');

export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const piece of fold(text).match(PIECES) ?? []) {
    if (IS_WIDE.test(piece)) {
      const chars = Array.from(piece);
      if (chars.length === 1) out.push(piece);
      else for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
    } else out.push(stem(piece));
  }
  return out;
}

/** Mots d'un texte pour les vecteurs : sans mots vides, racines légères, bigrammes pour le chinois et le japonais. */
export function contentTokens(text: string): string[] {
  const out: string[] = [];
  for (const piece of fold(text).match(PIECES) ?? []) {
    if (IS_WIDE.test(piece)) {
      const chars = Array.from(piece);
      if (chars.length === 1) out.push(piece);
      else for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
    } else if (!STOP.has(piece)) out.push(stem(piece));
  }
  return out;
}

export const queryTerms = (query: string): string[] => {
  const words = fold(query).match(PIECES) ?? [];
  const kept = words.filter((w) => !STOP.has(w));
  // Une question faite seulement de mots vides les garde.
  return [...new Set(tokens((kept.length ? kept : words).join(' ')))].slice(0, 40);
};

/* ---------- découpage ---------- */

export interface Section {
  /** Rang de la note dans l'index. */
  note: number;
  /** Titres englobants, « H1 > H2 » ; vide avant le premier titre. */
  heading: string;
  /** Ligne de début dans le fichier, à partir de 1. */
  line: number;
  text: string;
}

export interface NoteDoc {
  path: string;
  name: string;
  tags: string[];
  aliases: string[];
  /** Valeur de la propriété `vaultimate`. */
  type: string;
  links: string[];
  /** Note de rang inférieur : archive, ou marquée périmée. Facultatif (absent = note ordinaire). */
  stale?: boolean;
  /** Jour de la note (AAAA-MM-JJ lu dans ses propriétés ou son nom), en jours depuis 1970 ; absent si aucun. */
  day?: number;
}

/** Facteur sur le score d'une section d'une note périmée ou archivée. */
export const STALE_FACTOR = 0.55;
/** Bonus maximal donné à la note la plus récente, parmi les notes datées de l'index. */
export const RECENCY_BONUS = 0.08;

const STALE_FOLDER = /(?:^|\/)(?:archives?|archived|archiv[eé]s?|old|anciens?|obsol[eè]tes?|deprecated|trash|corbeille)(?:\/|$)/i;
// Bornes Unicode : le \b de JavaScript ne connaît pas les accents (« périmé » en fin de nom n'était pas vu).
const STALE_NAME = /(?<![\p{L}\p{N}])(?:p[eé]rim[eé]e?s?|obsol[eè]tes?|outdated|deprecated|archiv[eé]e?s?|archived|superseded|remplac[eé]e?s?)(?![\p{L}\p{N}])/iu;
const STALE_STATUS = /^(?:p[eé]rim[eé]e?s?|obsol[eè]tes?|outdated|deprecated|archiv[eé]e?s?|archived|superseded|remplac[eé]e?s?|abandonn[eé]e?s?)$/i;

const dayOf = (text: string): number | undefined => {
  const found = /(?<!\d)(20\d\d|19\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)/.exec(text);
  if (!found) return undefined;
  const time = Date.UTC(Number(found[1]), Number(found[2]) - 1, Number(found[3]));
  return Number.isFinite(time) ? Math.floor(time / 86_400_000) : undefined;
};

const listOf = (entry: { kind: string; raw: string; items: string[] } | undefined, value: string): string[] => {
  if (!entry) return [];
  if (entry.items.length) return entry.items;
  return (entry.kind === 'flow' ? entry.raw.replace(/^\[|\]$/g, '') : value).split(',')
    .map((v) => v.trim().replace(/^["']|["']$/g, '').replace(/^#/, '')).filter(Boolean);
};

export function splitNote(path: string, source: string, note: number): { doc: NoteDoc; sections: Section[] } {
  const content = redact(source.replace(/^\ufeff/, ''));
  const parsed = parseProperties(content);
  const prop = (...keys: string[]) => parsed.entries.find((e) => keys.includes(e.key.toLowerCase()));
  const values = (...keys: string[]) => {
    const entry = parsed.close > 0 ? prop(...keys) : undefined;
    return entry ? listOf(entry, entryValue(entry)) : [];
  };
  const lines = content.split(/\r?\n/);
  const first = parsed.close > 0 ? parsed.close + 1 : 0;
  const sections: Section[] = [];
  const trail: string[] = [];
  const tags = new Set<string>(values('tags', 'tag'));
  const links = new Set<string>();
  let heading = '';
  let buffer: string[] = [];
  let start = first + 1;
  let size = 0;
  let fence = '';
  const flush = (next: number) => {
    const text = buffer.join('\n').trim();
    if (text || heading) sections.push({ note, heading, line: start, text });
    buffer = [];
    size = 0;
    start = next;
  };
  for (let i = first; i < lines.length; i++) {
    const line = lines[i];
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = '';
    }
    const title = !fence && !mark ? /^(#{1,6})[ \t]+(.*?)[ \t#]*$/.exec(line) : null;
    if (title) {
      flush(i + 1);
      trail.length = title[1].length - 1;
      trail[title[1].length - 1] = title[2];
      heading = trail.filter(Boolean).join(' > ').slice(0, 200);
      continue;
    }
    // Une longue section est coupée à une ligne vide, ou de force bien plus loin.
    if ((size > CHUNK_CHARS && !line.trim()) || size > CHUNK_CHARS * 2) flush(i + 1);
    buffer.push(line.length > 4000 ? line.slice(0, 4000) : line);
    size += line.length + 1;
    if (!fence) {
      if (line.includes('#')) for (const found of line.matchAll(/(?<=^|\s)#([\p{L}_/-][\p{L}\p{N}_/-]*)/gu)) tags.add(found[1]);
      if (line.includes('[[')) for (const found of line.matchAll(/\[\[([^[\]|#^\n]{1,240})/g)) links.add(found[1].trim());
    }
  }
  flush(lines.length);
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  if (!sections.length) sections.push({ note, heading: '', line: 1, text: '' });
  const type = parsed.close > 0 ? prop('vaultimate') : undefined;
  const status = values('status', 'statut', 'etat', 'état', 'state');
  const stale = STALE_FOLDER.test(path) || STALE_NAME.test(name) || status.some((v) => STALE_STATUS.test(v.trim()));
  const dated = values('date', 'updated', 'modified', 'modifie', 'modifié', 'created', 'creation', 'création');
  let day: number | undefined;
  for (const value of dated) day = Math.max(day ?? -Infinity, dayOf(value) ?? -Infinity);
  if (day === undefined || !Number.isFinite(day)) day = dayOf(name);
  return {
    doc: {
      path, name, tags: [...tags].slice(0, 60), aliases: values('aliases', 'alias').slice(0, 20), type: type ? entryValue(type) : '', links: [...links],
      ...(stale ? { stale: true } : {}), ...(day !== undefined && Number.isFinite(day) ? { day } : {}),
    },
    sections,
  };
}

export interface SearchIndex { notes: NoteDoc[]; sections: Section[] }

export function buildIndex(files: Iterable<[string, string]>): SearchIndex {
  const notes: NoteDoc[] = [];
  const sections: Section[] = [];
  for (const [path, content] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const split = splitNote(path, content, notes.length);
    notes.push(split.doc);
    for (const section of split.sections) sections.push(section);
  }
  return { notes, sections };
}

/* ---------- classement ---------- */

const FIELDS = [
  { weight: 3, b: 0.3 }, // nom
  { weight: 2, b: 0.3 }, // titres
  { weight: 2.5, b: 0.3 }, // tags
  { weight: 2.5, b: 0.3 }, // alias
  { weight: 1, b: 0.75 }, // texte
];

export interface Filters { folder?: string; tag?: string; type?: string }

export interface Hit { path: string; heading: string; line: number; excerpt: string; score: number }

/** Notes voisines (liens dans les deux sens), par noms ou chemins écrits. */
function neighbours(index: SearchIndex): (note: number) => Set<number> {
  const byKey = new Map<string, number>();
  index.notes.forEach((n, i) => {
    for (const key of [pathKey(n.path.replace(/\.md$/i, '')), pathKey(n.name)]) if (!byKey.has(key)) byKey.set(key, i);
  });
  const graph = new Map<number, Set<number>>();
  const join = (a: number, b: number) => {
    const set = graph.get(a);
    if (set) set.add(b);
    else graph.set(a, new Set([b]));
  };
  index.notes.forEach((n, i) => {
    for (const link of n.links) {
      const target = byKey.get(pathKey(link.replace(/\.md$/i, '')));
      if (target === undefined || target === i) continue;
      join(i, target);
      join(target, i);
    }
  });
  const none = new Set<number>();
  return (note) => graph.get(note) ?? none;
}

function excerptOf(section: Section, terms: Set<string>): string {
  const lines = section.text.split('\n').map((l) => l.trim()).filter(Boolean);
  let best = 0;
  let bestScore = -1;
  lines.forEach((line, i) => {
    const score = new Set(tokens(line).filter((t) => terms.has(t))).size;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  const text = lines.slice(best).join(' ').replace(/\s+/g, ' ');
  if (text.length <= EXCERPT_CHARS) return text;
  // Une très longue ligne est montrée autour du premier mot trouvé.
  const folded = fold(text);
  const at = Math.min(...[...terms].map((t) => folded.indexOf(t)).filter((n) => n >= 0), folded.length);
  const from = at < folded.length && at > 100 ? at - 80 : 0;
  return `${from ? '…' : ''}${Array.from(text.slice(from)).slice(0, EXCERPT_CHARS).join('')}…`;
}

export const hitText = (hit: Hit): string => `${hit.path}${hit.heading ? ` § ${hit.heading}` : ''} (L${hit.line})\n  ${hit.excerpt}`;

/** Classement par le sens fourni par le module de vecteurs : sections [rang, similarité], les plus proches d'abord. */
export interface VectorRanker { mode: 'hybrid' | 'vector'; rank: (query: string, allowed: boolean[]) => [number, number][] }

/** Poids d'une liste par le sens face à une liste BM25 (1) dans la fusion : le mot exact reste prioritaire. */
export const VECTOR_WEIGHT = 0.5;

/** Un identifiant ou un nom propre présent dans ce nombre de sections au plus désigne ce qu'on cherche. */
const RARE = 5;

/** Mots de la question qui désignent : ceux qui portent un chiffre, et les noms propres (majuscule hors début). */
function namedTerms(queries: string[]): string[] {
  const out = new Set<string>();
  for (const query of queries.slice(0, 8)) {
    const words = query.match(/[\p{L}\p{N}]+/gu) ?? [];
    words.forEach((word, i) => {
      if (/\p{N}/u.test(word) ? word.length >= 3 : (i > 0 || words.length === 1) && /^\p{Lu}/u.test(word)) for (const term of queryTerms(word)) out.add(term);
    });
  }
  return [...out];
}

export interface SearchOptions extends Filters { budget?: number; limit?: number; vec?: VectorRanker }

export function search(index: SearchIndex, queries: string[], options: SearchOptions = {}): { hits: Hit[]; more: number } {
  const lists = queries.map(queryTerms).filter((t) => t.length).slice(0, 8);
  if (!lists.length && !options.vec) return { hits: [], more: 0 };
  const wanted = new Set(lists.flat());
  const onlyVector = options.vec?.mode === 'vector';
  const inFolder = options.folder ? folderMatcher([options.folder]) : null;
  const tag = options.tag ? fold(options.tag.replace(/^#/, '')) : '';
  const allowed = index.notes.map((n) => (!inFolder || inFolder(n.path))
    && (!tag || n.tags.some((t) => fold(t) === tag || fold(t).startsWith(`${tag}/`)))
    && (!options.type || n.type === options.type));

  // Un seul passage : on ne compte que les mots des questions.
  interface Counted { tf: Map<string, number[]>; length: number[] }
  const meta = index.notes.map((n) => [tokens(n.name), null, tokens(n.tags.join(' ')), tokens(n.aliases.join(' '))]);
  const totals = FIELDS.map(() => 0);
  const df = new Map<string, number>();
  const counted: Counted[] = index.sections.map((section) => {
    const own = meta[section.note];
    const fields = [own[0]!, tokens(section.heading), own[2]!, own[3]!, tokens(section.text)];
    const tf = new Map<string, number[]>();
    fields.forEach((list, f) => {
      totals[f] += list.length;
      for (const token of list) {
        if (!wanted.has(token)) continue;
        let row = tf.get(token);
        if (!row) tf.set(token, (row = [0, 0, 0, 0, 0]));
        row[f]++;
      }
    });
    for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
    return { tf, length: fields.map((l) => l.length) };
  });
  const count = index.sections.length;
  const average = totals.map((t) => Math.max(1, t / Math.max(1, count)));
  const near = neighbours(index);
  // Notes périmées en retrait ; les plus récentes, parmi les notes datées, passent très légèrement devant.
  const days = index.notes.flatMap((n) => (n.day === undefined ? [] : [n.day]));
  const oldest = days.length ? Math.min(...days) : 0;
  const newest = days.length ? Math.max(...days) : 0;
  const standing = index.notes.map((n) => (n.stale ? STALE_FACTOR : 1)
    * (n.day !== undefined && days.length > 1 && newest > oldest ? 1 + RECENCY_BONUS * ((n.day - oldest) / (newest - oldest)) : 1));
  const order = (a: [number, number], b: [number, number]) => b[1] - a[1] || a[0] - b[0];

  const ranked = (onlyVector ? [] : lists).map((terms) => {
    const scored: [number, number][] = [];
    counted.forEach((c, i) => {
      if (!allowed[index.sections[i].note]) return;
      let score = 0;
      let matched = 0;
      for (const term of terms) {
        const row = c.tf.get(term);
        if (!row) continue;
        matched++;
        let tf = 0;
        FIELDS.forEach((field, f) => {
          if (row[f]) tf += (field.weight * row[f]) / (1 - field.b + (field.b * c.length[f]) / average[f]);
        });
        const n = df.get(term) ?? 0;
        score += Math.log(1 + (count - n + 0.5) / (n + 0.5)) * ((tf * (K1 + 1)) / (tf + K1));
      }
      // Couvrir plus de mots de la question compte un peu.
      if (score > 0) scored.push([i, score * (1 + 0.25 * (matched / terms.length)) * standing[index.sections[i].note]]);
    });
    scored.sort(order);
    const top = new Set<number>();
    for (const [i] of scored) {
      top.add(index.sections[i].note);
      if (top.size >= 10) break;
    }
    return scored.map(([i, score]): [number, number] => {
      let linked = 0;
      for (const other of near(index.sections[i].note)) if (top.has(other)) linked++;
      return [i, score * (1 + 0.06 * Math.min(3, linked))];
    }).sort(order);
  });

  // Listes par le sens : mêmes bonus de liens ; fusion pondérée, le mot exact garde la priorité.
  const vectorLists: [number, number][][] = [];
  if (options.vec) {
    for (const query of queries.slice(0, 8)) {
      const found = options.vec.rank(query, allowed);
      if (!found.length) continue;
      const top = new Set<number>();
      for (const [i] of found) {
        top.add(index.sections[i].note);
        if (top.size >= 10) break;
      }
      vectorLists.push(found.map(([i, score]): [number, number] => {
        let linked = 0;
        for (const other of near(index.sections[i].note)) if (top.has(other)) linked++;
        return [i, score * (1 + 0.06 * Math.min(3, linked)) * standing[index.sections[i].note]];
      }).sort(order));
    }
  }
  const weighted: [[number, number][], number][] = [...ranked.filter((l) => l.length).map((l): [[number, number][], number] => [l, 1]), ...vectorLists.map((l): [[number, number][], number] => [l, VECTOR_WEIGHT])];
  let final: [number, number][] = [];
  if (weighted.length === 1) final = weighted[0][0];
  else if (weighted.length > 1) {
    const fused = new Map<number, number>();
    for (const [list, weight] of weighted) list.forEach(([i], r) => fused.set(i, (fused.get(i) ?? 0) + weight / (RRF_K + r + 1)));
    final = [...fused].sort(order);
    // Mêlé au classement par le sens, le passage qui porte seul un numéro ou un nom rare passait derrière le bruit :
    // il revient en tête, dans l'ordre des mots exacts.
    const named = namedTerms(queries).filter((term) => { const n = df.get(term) ?? 0; return n > 0 && n <= RARE; });
    if (named.length && vectorLists.length) {
      const exact = new Map<number, number>();
      for (const list of ranked) list.forEach(([i], r) => { if (named.some((term) => counted[i].tf.has(term))) exact.set(i, Math.min(r, exact.get(i) ?? r)); });
      const first = [...exact].sort((a, b) => a[1] - b[1] || a[0] - b[0]).slice(0, RARE).map(([i]) => i);
      if (first.length) {
        const top = final[0]?.[1] ?? 0;
        final = [...first.map((i, k): [number, number] => [i, top + (first.length - k) / (RRF_K * RRF_K)]), ...final.filter(([i]) => !exact.has(i) || !first.includes(i))];
      }
    }
  }

  const budget = Math.max(100, Math.min(20_000, options.budget ?? DEFAULT_BUDGET));
  const limit = Math.max(1, Math.min(50, options.limit ?? 8));
  const perNote = new Map<number, number>();
  const hits: Hit[] = [];
  let used = 0;
  let more = 0;
  for (const [i, score] of final) {
    const section = index.sections[i];
    const taken = perNote.get(section.note) ?? 0;
    if (taken >= PER_NOTE) continue;
    if (hits.length >= limit) {
      more++;
      continue;
    }
    const hit: Hit = { path: index.notes[section.note].path, heading: section.heading, line: section.line, excerpt: excerptOf(section, wanted), score };
    const cost = estimateTokens(hitText(hit)) + 1;
    if (used + cost > budget) {
      more++;
      continue;
    }
    used += cost;
    perNote.set(section.note, taken + 1);
    hits.push(hit);
  }
  return { hits, more };
}
