/** Fiche de provenance d'un média : d'où vient-il, de qui, sous quelle licence ou quel fondement.
 *  Règle du Studio : un film qui utilise un média de tiers sans source ni fondement renseignés ne s'exporte pas.
 *  Vaultimate ne juge pas le droit : il garde les déclarations (qui, quand) et refuse l'export si elles manquent. */
import { ofTrack, type Track, type Video } from './video';
import { unknownPathReason, type MediaInfo } from './mediaList';

export type Origin = 'own' | 'generated' | 'licensed' | 'third_party';
export const ORIGINS: Origin[] = ['own', 'generated', 'licensed', 'third_party'];
export interface Source { path: string; origin: Origin; source: string; author: string; license: string; note: string; by: string; t: number }
export const PROV_FILE = 'provenance.json', MAX_SOURCES = 2000;
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');

export function parseSources(text: string | null): Source[] {
  if (!text) return [];
  let j: unknown; try { j = JSON.parse(text); } catch { throw new Error('provenance.json is unreadable'); }
  const arr = (j as { items?: unknown })?.items; if (!Array.isArray(arr)) return [];
  const out: Source[] = [];
  for (const r of arr.slice(0, MAX_SOURCES) as Record<string, unknown>[]) {
    const o = r?.origin; if (typeof r?.path !== 'string' || !r.path || !ORIGINS.includes(o as Origin)) continue;
    out.push({ path: r.path.slice(0, 300), origin: o as Origin, source: clip(r.source, 500), author: clip(r.author, 200), license: clip(r.license, 300), note: clip(r.note, 500), by: clip(r.by, 40), t: typeof r.t === 'number' ? r.t : 0 });
  }
  return out;
}
export const serializeSources = (s: Source[]): string => JSON.stringify({ v: 1, items: s }, null, 1);

/** Ce qui manque à une fiche pour que le média soit exportable (liste vide = en règle). */
export function missing(s: Source | undefined): string[] {
  if (!s) return ['no provenance declared'];
  const m: string[] = [];
  if (s.origin === 'third_party') { if (!s.source) m.push('source (url or reference)'); if (!s.license) m.push('license or legal basis (e.g. "citation", "licence CC-BY 4.0", "written permission")'); if (!s.author) m.push('author'); }
  if (s.origin === 'licensed' && !s.license) m.push('license');
  if (s.origin === 'generated' && !s.source) m.push('source (tool or model that generated it)');
  return m;
}

/** Définit ou remplace la fiche d'un média ; `path` doit être un média connu du dossier. Les champs non passés gardent leur valeur. */
export function setSource(list: Source[], a: Record<string, unknown>, known: string[], by: string, now: number, info?: MediaInfo): { text: string; isError: boolean; dirty?: boolean } {
  const path = typeof a.path === 'string' ? a.path : '';
  if (!path || !known.includes(path)) return { text: `unknown media path: ${unknownPathReason(path, known, info)}`, isError: true };
  const origin = a.origin as Origin;
  if (!ORIGINS.includes(origin)) return { text: `origin must be one of ${ORIGINS.join(', ')}`, isError: true };
  const ex = list.find((x) => x.path === path);
  const keep = (k: 'source' | 'author' | 'license' | 'note', n: number): string => (a[k] === undefined ? ex?.[k] ?? '' : clip(a[k], n));
  const s: Source = { path, origin, source: keep('source', 500), author: keep('author', 200), license: keep('license', 300), note: keep('note', 500), by: clip(by, 40) || 'IA', t: now };
  if (!ex && list.length >= MAX_SOURCES) return { text: 'too many provenance records', isError: true };
  if (ex) Object.assign(ex, s); else list.push(s);
  const m = missing(s);
  return { text: `Provenance of ${path}: ${origin}${m.length ? `. Still missing for export: ${m.join(', ')}.` : '. Complete.'}`, isError: false, dirty: true };
}

/** Les médias utilisés par un film (pistes vidéo et son). */
export function usedMedia(v: Video): string[] {
  const set = new Set<string>();
  for (const t of ['video', 'son'] as Track[]) for (const b of ofTrack(v, t)) if (b.src) set.add(b.src);
  // Les calques-images et les modèles 3D de la piste texte sont des fichiers du dossier comme les autres : leur provenance compte aussi.
  for (const b of ofTrack(v, 'texte')) { if (b.img) set.add(b.img); if (b.model) set.add(b.model); if (b.mat?.map) set.add(b.mat.map); }
  return [...set];
}
export interface SourceLine { path: string; ok: boolean; origin: Origin | null; missing: string[]; by: string }
export function sourceLines(v: Video, list: Source[]): SourceLine[] {
  return usedMedia(v).map((path) => { const s = list.find((x) => x.path === path); const m = missing(s); return { path, ok: !m.length, origin: s?.origin ?? null, missing: m, by: s?.by ?? '' }; });
}
export function sourcesText(v: Video, lines: SourceLine[]): string {
  if (!lines.length) return `"${v.name}" uses no media file (only colors and texts): nothing to declare.`;
  const bad = lines.filter((l) => !l.ok);
  const head = `Provenance of the media used by "${v.name}": ${lines.length - bad.length} of ${lines.length} in order.${bad.length ? ' The export is REFUSED while any is missing.' : ' The export is allowed.'}`;
  return [head, ...lines.map((l) => `${l.ok ? 'OK     ' : 'MISSING'} ${l.path}: ${l.origin ?? 'undeclared'}${l.by ? ` (declared by ${l.by})` : ''}${l.missing.length ? `; needs ${l.missing.join(', ')}` : ''}`), ...(bad.length ? ['Declare with media_source {path, origin: own|generated|licensed|third_party, source, author, license}. Only declare what is true: the human can see who declared each line.'] : [])].join('\n');
}
