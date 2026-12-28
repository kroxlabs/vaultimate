/** « Mes vidéos » : où chaque film est rangé (dossier, état, archivé ou non) et quand il a été déposé. Pur : ni écran ni disque.
 *  Gardé à part des films (`bibliotheque.json`) : ranger ne réécrit aucun montage, et une version plus ancienne de l'application lit toujours les films.
 *  Archiver cache, rien de plus : aucun outil ni bouton ne supprime un film d'ici. */
import { total, type Video } from './video';

export const LIBRARY_FILE = 'bibliotheque.json', LIBRARY_TOOL = 'video_library';
export const STATES = [['brouillon', 'Brouillon'], ['a-finir', 'À finir'], ['prete', 'Prête'], ['publiee', 'Publiée']] as const;
export type FilmState = (typeof STATES)[number][0];
export const stateLabel = (s: FilmState): string => STATES.find(([id]) => id === s)![1];
/** `dropped` : instant du dépôt du média ; `src` : ce média ; `was` : anciens noms, pour que les liens écrits avant un renommage tiennent. */
export interface Entry { folder?: string; state?: FilmState; archived?: number; dropped?: number; src?: string; was?: string[] }
export interface Library { films: Record<string, Entry>; folders: string[] }
export const blankLibrary = (): Library => ({ films: {}, folders: [] });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const cleanFolder = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 40) : '');
export const cleanName = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : '');
/** Un état donné par son identifiant ou par son nom à l'écran (« À finir », « prêtes »). */
export function stateOf(v: unknown): FilmState | undefined {
  if (typeof v !== 'string') return undefined;
  const s = fold(v).replace(/[\s_]+/g, '-').replace(/s$/, ''); return STATES.find(([id]) => id === s || id === `${s}e`)?.[0];
}
const at = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

export function parseLibrary(text: string | null): Library {
  const out = blankLibrary(); if (!text?.trim()) return out;
  let raw: unknown; try { raw = JSON.parse(text); } catch { return out; }
  if (!isObj(raw)) return out;
  for (const [id, v] of Object.entries(isObj(raw.films) ? raw.films : {}).slice(0, 5000)) {
    if (!isObj(v)) continue;
    const e: Entry = {}, folder = cleanFolder(v.folder), state = stateOf(v.state), archived = at(v.archived), dropped = at(v.dropped);
    if (folder) e.folder = folder; if (state) e.state = state; if (archived) e.archived = archived; if (dropped) e.dropped = dropped;
    if (typeof v.src === 'string' && v.src) e.src = v.src.slice(0, 300);
    const was = (Array.isArray(v.was) ? v.was : []).map(cleanName).filter(Boolean).slice(0, 5); if (was.length) e.was = was;
    out.films[id] = e;
  }
  out.folders = [...new Set((Array.isArray(raw.folders) ? raw.folders : []).map(cleanFolder).filter(Boolean))];
  return out;
}
export const serializeLibrary = (l: Library): string => JSON.stringify({ v: 1, ...l }, null, 1);

/** Le nom d'un dossier existant s'il ne diffère que par la casse ou les accents ; sinon le nouveau, ajouté. */
export function addFolder(l: Library, name: unknown): string {
  const f = cleanFolder(name); if (!f) return '';
  const had = folders(l).find((x) => fold(x) === fold(f)); if (had) return had;
  l.folders.push(f); return f;
}
export const folders = (l: Library): string[] => [...new Set([...l.folders, ...Object.values(l.films).flatMap((e) => (e.folder ? [e.folder] : []))])].sort((a, b) => a.localeCompare(b, 'fr'));

/* ---------- lire ---------- */
export interface Card { id: string; name: string; folder: string; state: FilmState; archived: boolean; duration: number; w: number; h: number; dropped: number }
export const card = (l: Library, v: Video): Card => { const e = l.films[v.id] ?? {}; return { id: v.id, name: v.name, folder: e.folder ?? '', state: e.state ?? 'brouillon', archived: !!e.archived, duration: total(v), w: v.w, h: v.h, dropped: e.dropped ?? 0 }; };
export const SORTS = [['recent', 'Plus récentes'], ['nom', 'Nom'], ['duree', 'Durée']] as const;
export type Sort = (typeof SORTS)[number][0];
/** `folder` absent : tous ; vide : les films sans dossier. */
export interface Filter { folder?: string; state?: FilmState | ''; q?: string; archived?: boolean; sort?: Sort }
/** Les films dans l'ordre reçu (du plus récent au plus ancien), filtrés puis triés. */
export function filmCards(l: Library, videos: Video[], f: Filter = {}): Card[] {
  const words = fold(f.q ?? '').split(/\s+/).filter(Boolean);
  const list = videos.map((v) => card(l, v)).filter((c) => c.archived === !!f.archived && (f.folder === undefined || c.folder === f.folder) && (!f.state || c.state === f.state) && words.every((w) => fold(`${c.name} ${c.folder}`).includes(w)));
  if (f.sort === 'nom') list.sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
  if (f.sort === 'duree') list.sort((a, b) => b.duration - a.duration);
  return list;
}
/** La dernière vidéo déposée par l'utilisateur, encore présente et non archivée. */
export function lastDropped(l: Library, videos: Video[]): Video | undefined {
  return videos.filter((v) => l.films[v.id]?.dropped && !l.films[v.id]!.archived).sort((a, b) => l.films[b.id]!.dropped! - l.films[a.id]!.dropped!)[0];
}
export const isLast = (id: unknown): boolean => typeof id === 'string' && /^(last|latest|derni[eè]re?)$/i.test(id.trim());
/** Un film par son nom, son identifiant ou un ancien nom. */
export const findFilm = (l: Library, videos: Video[], ref: string): Video | undefined => videos.find((v) => v.id === ref) ?? videos.find((v) => v.name === ref) ?? videos.find((v) => l.films[v.id]?.was?.includes(ref));

/* ---------- ranger ---------- */
export interface Change { id: string; folder?: string; state?: FilmState; name?: string; archived?: boolean }
/** Applique des changements et rend le nombre de films touchés. Une valeur absente ne change rien ; un dossier vide sort le film de son dossier. */
export function applyChanges(l: Library, videos: Video[], changes: Change[], now: number): number {
  let n = 0;
  for (const c of changes) {
    const v = videos.find((x) => x.id === c.id); if (!v) continue;
    const e = (l.films[v.id] ??= {}), before = JSON.stringify([e, v.name]);
    if (c.folder !== undefined) { const f = addFolder(l, c.folder); if (f) e.folder = f; else delete e.folder; }
    if (c.state) e.state = c.state;
    if (c.archived === true) e.archived ??= now; else if (c.archived === false) delete e.archived;
    const name = c.name === undefined ? '' : cleanName(c.name);
    if (name && name !== v.name) { e.was = [v.name, ...(e.was ?? []).filter((x) => x !== v.name && x !== name)].slice(0, 5); v.name = name; }
    if (JSON.stringify([e, v.name]) !== before) n++;
  }
  return n;
}
/** Renommer plusieurs films d'un coup : « Pub » devient « Pub 1 », « Pub 2 »… dans l'ordre affiché. Un seul film garde le nom exact. */
export const renameAll = (ids: string[], name: string): Change[] => { const base = cleanName(name); return base ? ids.map((id, i) => ({ id, name: ids.length > 1 ? `${base} ${String(i + 1).padStart(String(ids.length).length, '0')}` : base })) : []; };

/** De quoi revenir en arrière : le rangement et les noms, jamais le contenu des montages. */
export interface Undo { library: string; names: [string, string][]; text: string }
export const snapshotLibrary = (l: Library, videos: Video[], text: string): Undo => ({ library: serializeLibrary(l), names: videos.map((v) => [v.id, v.name]), text });
export function restoreLibrary(u: Undo, videos: Video[]): Library {
  const names = new Map(u.names); for (const v of videos) { const n = names.get(v.id); if (n) v.name = n; }
  return parseLibrary(u.library);
}

const plural = (n: number, one: string, many: string): string => (n > 1 ? `${n} ${many}` : `1 ${one}`);
/** Ce qui vient d'être fait, en une phrase. */
export function changeText(changes: Change[], n: number): string {
  const all = <K extends keyof Change>(k: K): Change[K] | undefined => { const first = changes[0]?.[k]; return first !== undefined && changes.every((c) => c[k] === first) ? first : undefined; };
  const what = plural(n, 'vidéo', 'vidéos'), s = n > 1 ? 's' : '', only = (k: keyof Change): boolean => changes.every((c) => Object.keys(c).every((x) => x === 'id' || x === k));
  if (only('archived') && all('archived') === true) return `${what} archivée${s}`;
  if (only('archived') && all('archived') === false) return `${what} sortie${s} des archives`;
  if (only('state') && all('state')) return `${what} : ${stateLabel(all('state')!).toLowerCase()}`;
  if (only('folder') && all('folder')) return `${what} dans « ${all('folder')} »`;
  if (only('folder') && all('folder') === '') return `${what} sans dossier`;
  if (only('name')) return `${what} renommée${s}`;
  return `${what} rangée${s}`;
}

/* ---------- pour les IA ---------- */
const sec = (n: number): string => `${Math.round(n * 10) / 10}s`;
const line = (c: Card, l: Library): string => `${c.id} "${c.name}" ${c.w}x${c.h} ${sec(c.duration)} [folder: ${c.folder || 'none'}] [state: ${c.state}]${c.archived ? ' [archived]' : ''}${c.dropped ? ` [dropped ${new Date(c.dropped).toISOString().slice(0, 16)} from ${l.films[c.id]?.src ?? '?'}]` : ''}`;
export function filmLines(l: Library, videos: Video[], a: Record<string, unknown> = {}): string {
  const cards = filmCards(l, videos, { archived: a.archived === true, ...(typeof a.folder === 'string' ? { folder: a.folder } : {}), state: stateOf(a.state) ?? '', q: typeof a.q === 'string' ? a.q : '' });
  const last = lastDropped(l, videos), put = videos.filter((v) => l.films[v.id]?.archived).length;
  return `${cards.map((c) => line(c, l)).join('\n') || 'none'}${last ? `\nLAST DROPPED BY THE HUMAN: ${last.id} "${last.name}" (any tool also takes id "last")` : ''}${put && a.archived !== true ? `\n${put} archived video(s) not shown (video_library {archived:true}).` : ''}`;
}
export interface LibraryResult { text: string; isError: boolean; dirty?: boolean; undo?: Undo; said?: string }
/** `video_library` : lister, ranger, revenir en arrière. Tout ou rien : un seul changement refusé et rien ne bouge. */
export function libraryTool(l: Library, videos: Video[], a: Record<string, unknown>, now: number): LibraryResult {
  const bad = (text: string): LibraryResult => ({ text, isError: true });
  if (a.changes === undefined) {
    if (a.state !== undefined && a.state !== '' && !stateOf(a.state)) return bad(`state must be one of: ${STATES.map(([id]) => id).join(', ')}`);
    return { text: `VIDEOS\n${filmLines(l, videos, a)}\nFOLDERS: ${folders(l).join(', ') || 'none yet'}\nSTATES: ${STATES.map(([id]) => id).join(', ')}`, isError: false };
  }
  if (!Array.isArray(a.changes) || !a.changes.length) return bad('changes: a non-empty list of {id, folder?, state?, name?, archived?}');
  if (a.changes.length > 500) return bad('500 changes at most per call');
  const list: Change[] = [], errs: string[] = [];
  for (const raw of a.changes) {
    if (!isObj(raw)) { errs.push('each change is an object {id, …}'); continue; }
    const v = isLast(raw.id) ? lastDropped(l, videos) : videos.find((x) => x.id === raw.id); if (!v) { errs.push(`unknown video id "${String(raw.id)}"`); continue; }
    const c: Change = { id: v.id };
    if (raw.folder !== undefined) { if (typeof raw.folder !== 'string') errs.push(`${v.id}: folder is a text ("" = no folder)`); else c.folder = cleanFolder(raw.folder); }
    if (raw.state !== undefined) { const s = stateOf(raw.state); if (s) c.state = s; else errs.push(`${v.id}: state must be one of ${STATES.map(([id]) => id).join(', ')}`); }
    if (raw.name !== undefined) { const n = cleanName(raw.name); if (n) c.name = n; else errs.push(`${v.id}: name cannot be empty`); }
    if (raw.archived !== undefined) { if (typeof raw.archived === 'boolean') c.archived = raw.archived; else errs.push(`${v.id}: archived is true or false`); }
    if (Object.keys(c).length === 1) errs.push(`${v.id}: nothing to change (folder, state, name or archived)`);
    list.push(c);
  }
  if (errs.length) return bad(`Nothing was changed:\n- ${errs.slice(0, 20).join('\n- ')}`);
  const undo = snapshotLibrary(l, videos, ''), n = applyChanges(l, videos, list, now);
  if (!n) return { text: 'Already so: nothing to change.', isError: false };
  const said = changeText(list, n); undo.text = said;
  return { text: `Done: ${n} video(s) filed. The human sees it at once and can undo it in one click. Nothing is ever deleted: archived videos come back with archived:false.\nFOLDERS: ${folders(l).join(', ') || 'none'}`, isError: false, dirty: true, undo, said };
}
