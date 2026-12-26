/** Journal d'activité des IA dans le Studio : une ligne JSON par appel d'outil, rangée dans `<Studio>/.vaultimate/journal.jsonl`.
 *  Pur (ni écran ni disque) : fabrique, relit et filtre les lignes. L'écriture passe par la commande `studio_journal_append`. */
import { loggedTools, STUDIO } from './toolCard';
import { kindOf } from './rights';

/** Ce qu'un outil sait dire du film touché : rempli par l'éditeur, repris tel quel dans le journal. */
export interface ToolMeta {
  film?: string; filmName?: string;
  /** Étiquettes des blocs changés. */
  touched?: string[];
  /** Numéro de la version automatique qui garde l'état d'AVANT (on peut y revenir). */
  versionBefore?: number;
  /** Empreintes courtes du film avant et après : égales = rien n'a changé. */
  hashBefore?: string; hashAfter?: string;
  created?: boolean;
}
export interface JournalEntry extends ToolMeta {
  t: number; who: string; tool: string; kind: 'read' | 'propose' | 'write';
  ok: boolean; summary: string; error?: string;
}

/** Les outils du Studio : vidéo, affiche, repères et contrôle du dossier. */
export const STUDIO_JOURNAL_TOOLS: string[] = loggedTools(STUDIO);
export const isStudioTool = (tool: string): boolean => STUDIO_JOURNAL_TOOLS.includes(tool);

/** Empreinte courte (FNV-1a 32 bits) : sert à dire « changé / pas changé », pas à protéger quoi que ce soit. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

const oneLine = (s: string, n: number): string => s.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** Résumé court des arguments : de quoi comprendre l'appel sans copier de contenu volumineux. */
export function summarizeArgs(tool: string, a: Record<string, unknown>): string {
  const parts: string[] = [];
  const ops = Array.isArray(a.operations) ? (a.operations as Record<string, unknown>[]) : null;
  if (ops) {
    const kinds = new Map<string, number>();
    for (const o of ops) { const k = oneLine(String(o && typeof o === 'object' ? o.op ?? '?' : '?'), 20); kinds.set(k, (kinds.get(k) ?? 0) + 1); }
    parts.push(`${ops.length} operation(s): ${[...kinds].map(([k, n]) => (n > 1 ? `${k}×${n}` : k)).join(', ')}`);
  }
  for (const k of ['id', 'name', 'model', 'format', 'path', 'kind', 'action', 'network', 'tag', 'at', 'n', 'text']) {
    const v = a[k];
    if (typeof v === 'string' && v) parts.push(`${k}=${oneLine(v, 60)}`);
    else if (typeof v === 'number' && Number.isFinite(v)) parts.push(`${k}=${v}`);
  }
  if (!parts.length && Object.keys(a).filter((k) => k !== 'space').length) parts.push(oneLine(Object.keys(a).filter((k) => k !== 'space').join(','), 80));
  return oneLine(`${tool}${parts.length ? ' ' + parts.join(' ') : ''}`, 300);
}

/** Une ligne de journal (JSON sur une seule ligne, 3 900 caractères au plus). */
export function journalLine(e: JournalEntry): string {
  const clean: JournalEntry = { ...e, who: oneLine(e.who, 40) || 'IA', tool: oneLine(e.tool, 60), summary: oneLine(e.summary, 300), ...(e.error ? { error: oneLine(e.error, 200) } : {}), ...(e.touched ? { touched: e.touched.slice(0, 40).map((x) => oneLine(x, 40)) } : {}), ...(e.filmName ? { filmName: oneLine(e.filmName, 80) } : {}) };
  for (const k of Object.keys(clean)) if ((clean as unknown as Record<string, unknown>)[k] === undefined) delete (clean as unknown as Record<string, unknown>)[k];
  const s = JSON.stringify(clean);
  return s.length <= 3900 ? s : JSON.stringify({ ...clean, summary: clean.summary.slice(0, 80), touched: undefined, error: clean.error?.slice(0, 80) });
}

export function makeEntry(p: { tool: string; args: Record<string, unknown>; client: string; now: number }, out: { text: string; isError: boolean; meta?: ToolMeta }): JournalEntry {
  const film = out.meta?.film ?? (typeof p.args?.id === 'string' ? p.args.id : undefined);
  return {
    t: p.now, who: (p.client.trim().split(/\s+/)[0] || 'IA'), tool: p.tool, kind: kindOf(p.tool), ok: !out.isError,
    summary: summarizeArgs(p.tool, p.args ?? {}), ...(out.isError ? { error: out.text } : {}),
    ...out.meta, ...(film ? { film } : {}),
  };
}

const KINDS = ['read', 'propose', 'write'];
/** Relit des lignes de journal ; ce qui n'est pas lisible est ignoré (le fichier peut avoir été édité à la main). */
export function parseJournal(lines: string[]): JournalEntry[] {
  const out: JournalEntry[] = [];
  for (const l of lines) {
    try {
      const o = JSON.parse(l) as Record<string, unknown>;
      if (!o || typeof o !== 'object' || typeof o.t !== 'number' || typeof o.tool !== 'string') continue;
      const s = (v: unknown, n: number): string | undefined => (typeof v === 'string' && v ? oneLine(v, n) : undefined);
      const e: JournalEntry = { t: o.t, who: s(o.who, 40) ?? 'IA', tool: oneLine(o.tool, 60), kind: KINDS.includes(String(o.kind)) ? (o.kind as JournalEntry['kind']) : 'read', ok: o.ok !== false, summary: s(o.summary, 300) ?? o.tool };
      const err = s(o.error, 200); if (err) e.error = err;
      const film = s(o.film, 40); if (film) e.film = film;
      const fn = s(o.filmName, 80); if (fn) e.filmName = fn;
      if (Array.isArray(o.touched)) e.touched = o.touched.filter((x): x is string => typeof x === 'string').slice(0, 40);
      if (typeof o.versionBefore === 'number') e.versionBefore = o.versionBefore;
      const hb = s(o.hashBefore, 16), ha = s(o.hashAfter, 16); if (hb) e.hashBefore = hb; if (ha) e.hashAfter = ha;
      if (o.created === true) e.created = true;
      out.push(e);
    } catch { /* ligne abîmée : ignorée */ }
  }
  return out;
}

export const agentsOf = (es: JournalEntry[]): string[] => [...new Set(es.map((e) => e.who))].sort((a, b) => a.localeCompare(b));
export const filterJournal = (es: JournalEntry[], who: string, onlyChanges = false): JournalEntry[] => es.filter((e) => (!who || e.who === who) && (!onlyChanges || (e.ok && e.hashBefore !== undefined && e.hashBefore !== e.hashAfter) || (e.ok && e.created === true)));

/** « avant : v3, changé » : ce que l'humain doit retenir d'une ligne. */
export function changeText(e: JournalEntry): string {
  if (!e.ok) return 'refusé ou en échec';
  if (e.created) return 'film créé';
  if (e.hashBefore === undefined) return e.kind === 'read' ? 'lecture' : 'sans changement de film';
  const same = e.hashBefore === e.hashAfter;
  return `${same ? 'film inchangé' : 'film modifié'}${e.versionBefore ? ` · état d’avant gardé : version ${e.versionBefore}` : ''}`;
}
