/** Versions d'un film : des instantanés qu'on n'écrase jamais (`ver-<film>-<n>.json`), à côté du film lui-même.
 *  Une version = le film tel qu'il était + qui l'a rangée, quand, pourquoi. Restaurer ne perd rien : l'état d'avant est rangé lui aussi.
 *  Les versions dont le nom est automatique (« avant … ») sont élaguées au-delà de MAX_AUTO ; celles qu'un humain ou une IA a nommées, jamais. */
import { parseVideos, total, type Video } from './video';
import { diffVideos, type BlockChange } from './videoDiff';
import { measureVideo } from './videoMeasure';
import type { StoreIO } from './videoStore';

export interface Version { n: number; label: string; note: string; by: string; t: number; auto: boolean; film: Video }
export const MAX_AUTO = 30, MAX_TOTAL = 120;

/** Clé courte et sûre d'un film dans un nom de fichier (le nom entier tient en 40 signes). */
export function filmKey(id: string): string {
  if (/^[A-Za-z0-9_]{1,16}$/.test(id)) return id;
  let h = 5381; for (const c of id) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return `h${h.toString(36)}`;
}
export const versionPrefix = (id: string): string => `ver-${filmKey(id)}-`;
export const versionFile = (id: string, n: number): string => `${versionPrefix(id)}${n}.json`;
const numOf = (id: string, name: string): number => { const m = new RegExp(`^${versionPrefix(id).replace(/[-]/g, '\\-')}(\\d+)\\.json$`).exec(name); return m ? Number(m[1]) : -1; };

export const serializeVersion = (v: Version): string => JSON.stringify({ v: 1, n: v.n, label: v.label, note: v.note, by: v.by, t: v.t, auto: v.auto, film: v.film }, null, 1);
export function parseVersion(text: string | null): Version | null {
  if (!text?.trim()) return null;
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    const film = parseVideos(JSON.stringify([j.film]))[0]; const n = j.n;
    if (!film || typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null;
    const s = (x: unknown, max: number): string => (typeof x === 'string' ? x.slice(0, max) : '');
    return { n, label: s(j.label, 80), note: s(j.note, 300), by: s(j.by, 40) || 'humain', t: typeof j.t === 'number' ? j.t : 0, auto: j.auto === true, film };
  } catch { return null; }
}

export async function listVersions(io: StoreIO, id: string): Promise<Version[]> {
  const out: Version[] = [];
  for (const name of await io.list(versionPrefix(id))) {
    if (numOf(id, name) < 0) continue;
    try { const v = parseVersion(await io.get(name)); if (v && v.film.id === id && numOf(id, name) === v.n) out.push(v); } catch { /* version abîmée : on la saute, on ne l'écrase pas */ }
  }
  return out.sort((a, b) => a.n - b.n);
}
/** Même film ? Comparé après la même normalisation que la lecture (un film relu d'un fichier n'a pas le même ordre de champs). */
const norm = (v: Video): string => JSON.stringify(parseVideos(JSON.stringify([v]))[0]);
const same = (a: Video, b: Video): boolean => norm(a) === norm(b);

/** Range une version. Refuse l'oubli : si le film est identique à la dernière version, rien n'est ajouté (renvoie celle-ci). */
export async function saveVersion(io: StoreIO, film: Video, meta: { label?: string; note?: string; by: string; auto?: boolean; now: number }): Promise<{ version: Version; created: boolean; pruned: number[] }> {
  const all = await listVersions(io, film.id);
  const last = all[all.length - 1];
  // Le numéro suit le plus grand fichier présent, lisible ou non : une version abîmée n'est jamais écrasée.
  const top = Math.max(0, ...(await io.list(versionPrefix(film.id))).map((nm) => numOf(film.id, nm)));
  if (last && same(last.film, film)) return { version: last, created: false, pruned: [] };
  if (all.length >= MAX_TOTAL && !all.some((x) => x.auto)) throw new Error(`too many versions (${MAX_TOTAL}) and none is automatic: remove some by hand`);
  const n = top + 1;
  const version: Version = { n, label: (meta.label ?? '').slice(0, 80) || (meta.auto ? '' : `Version ${n}`), note: (meta.note ?? '').slice(0, 300), by: meta.by.slice(0, 40), t: meta.now, auto: !!meta.auto, film: JSON.parse(JSON.stringify(film)) as Video };
  await io.put(versionFile(film.id, n), serializeVersion(version));
  // Élagage : seules les versions automatiques les plus anciennes partent (mises de côté, jamais effacées).
  const autos = [...all, version].filter((x) => x.auto), over = Math.max(autos.length - MAX_AUTO, 0), pruned: number[] = [];
  for (const old of autos.slice(0, over)) { await io.remove(versionFile(film.id, old.n)); pruned.push(old.n); }
  return { version, created: true, pruned };
}

export interface Comparison { a: string; b: string; blocks: BlockChange[]; order: boolean; durationA: number; durationB: number; shotsA: number; shotsB: number; textsA: number; textsB: number }
export function compareFilms(a: Video, b: Video, la: string, lb: string): Comparison {
  const d = diffVideos(a, b), ma = measureVideo(a), mb = measureVideo(b);
  return { a: la, b: lb, blocks: d.blocks, order: d.order, durationA: total(a), durationB: total(b), shotsA: ma.shots.count, shotsB: mb.shots.count, textsA: ma.texts.length, textsB: mb.texts.length };
}
export function comparisonText(c: Comparison): string {
  const lines = c.blocks.map((x) => (x.kind === 'added' ? `+ ${x.key} added` : x.kind === 'removed' ? `- ${x.key} removed` : `~ ${x.key} changed: ${x.fields.join(', ')}`));
  if (c.order) lines.push('~ the order of the shots changed');
  return [`${c.a} -> ${c.b}`, `duration ${c.durationA}s -> ${c.durationB}s; shots ${c.shotsA} -> ${c.shotsB}; texts ${c.textsA} -> ${c.textsB}`, ...(lines.length ? lines : ['no difference'])].join('\n');
}
export const versionLine = (v: Version): string => `v${v.n}${v.auto ? ' (auto)' : ''} "${v.label || '(no name)'}" by ${v.by} at ${new Date(v.t).toISOString().slice(0, 16).replace('T', ' ')}, ${total(v.film)}s, ${v.film.blocks.length} blocks${v.note ? ` — ${v.note}` : ''}`;
