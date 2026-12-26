/** Lot C : relier une pièce de contenu à son film, pour savoir ce qui marche.
 *  `Snap` = les mesures du montage au moment du lien (photo figée, avec le numéro de version du film conservé), et la référence suivie.
 *  `editStats` = pour les pièces publiées avec métriques : vues par moitié de chaque mesure, avec les effectifs. Corrélation, jamais cause. */
import type { RefSheet } from './reference';
import type { VideoMeasures } from './videoMeasure';

export interface Snap {
  at: number; film: string; filmName: string; version: number | null; duration: number; shots: number; avgS: number | null; cutsPer10s: number; firstCutS: number | null;
  texts: number; maxCps: number | null; minSizePct: number | null; ref: string; refCutsPer10s: number | null; refFirstCutS: number | null; refAvgS: number | null;
}
const r2 = (n: number): number => Math.round(n * 100) / 100;
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '');

export function makeSnap(m: VideoMeasures, film: { id: string; name: string }, version: number | null, ref: RefSheet | null, now: number): Snap {
  return {
    at: now, film: film.id, filmName: film.name, version, duration: m.duration, shots: m.shots.count, avgS: m.shots.avgS, cutsPer10s: m.shots.cutsPer10s,
    firstCutS: m.shots.list.length > 1 ? r2(m.shots.list[1].start) : null, texts: m.texts.length,
    maxCps: m.texts.length ? Math.max(...m.texts.map((t) => t.cps)) : null, minSizePct: m.texts.length ? Math.min(...m.texts.map((t) => t.sizePct)) : null,
    ref: ref?.path ?? '', refCutsPer10s: ref?.cutsPer10s ?? null, refFirstCutS: ref?.firstCutS ?? null, refAvgS: ref?.avgS ?? null,
  };
}
export function parseSnap(v: unknown): Snap | null {
  const r = v as Record<string, unknown> | null; if (!r || typeof r !== 'object' || typeof r.film !== 'string' || !Number.isFinite(r.duration as number)) return null;
  return {
    at: numOrNull(r.at) ?? 0, film: str(r.film, 60), filmName: str(r.filmName, 120), version: numOrNull(r.version), duration: numOrNull(r.duration) ?? 0, shots: numOrNull(r.shots) ?? 0, avgS: numOrNull(r.avgS), cutsPer10s: numOrNull(r.cutsPer10s) ?? 0,
    firstCutS: numOrNull(r.firstCutS), texts: numOrNull(r.texts) ?? 0, maxCps: numOrNull(r.maxCps), minSizePct: numOrNull(r.minSizePct), ref: str(r.ref, 300), refCutsPer10s: numOrNull(r.refCutsPer10s), refFirstCutS: numOrNull(r.refFirstCutS), refAvgS: numOrNull(r.refAvgS),
  };
}
export function snapText(s: Snap): string {
  return `film "${s.filmName}"${s.version ? ` (kept as version ${s.version})` : ''}: ${s.duration}s, ${s.shots} shot(s), ${s.cutsPer10s} cut(s) per 10 s, first cut ${s.firstCutS ?? 'none'}${s.texts ? `, ${s.texts} text(s), fastest reading ${s.maxCps} chars/s` : ''}${s.ref ? `; reference ${s.ref}` : ''}`;
}

export interface Item { id: string; views: number; snap: Snap }
export const MIN_ITEMS = 6, MIN_GROUP = 3;
const med = (a: number[]): number => { const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length ? (b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) : 0; };
const k = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} k` : String(Math.round(n)));

/** Pour une mesure : pièces sous / au-dessus de la médiane de la mesure, avec les vues médianes de chaque moitié. Null si trop peu de pièces ou mesure constante. */
export function split(items: Item[], label: string, get: (s: Snap) => number | null, unit = ''): string | null {
  const v = items.map((i) => ({ i, x: get(i.snap) })).filter((e): e is { i: Item; x: number } => e.x !== null);
  if (v.length < MIN_ITEMS) return null;
  const m = med(v.map((e) => e.x)), lo = v.filter((e) => e.x <= m), hi = v.filter((e) => e.x > m);
  if (lo.length < MIN_GROUP || hi.length < MIN_GROUP) return null;
  return `  - ${label}: up to ${r2(m)}${unit} → ${lo.length} piece(s), median ${k(med(lo.map((e) => e.i.views)))} views; above → ${hi.length} piece(s), median ${k(med(hi.map((e) => e.i.views)))} views`;
}
export function editStats(items: Item[]): string[] {
  if (!items.length) return ['Edit measures vs results: no published piece with metrics is linked to a film yet (use content_link).'];
  if (items.length < MIN_ITEMS) return [`Edit measures vs results: ${items.length} linked piece(s) with metrics; at least ${MIN_ITEMS} are needed before any comparison means anything.`];
  const L = [`Edit measures vs results (${items.length} published pieces linked to a film; split at the median of each measure; correlation only, not cause; groups under ${MIN_GROUP} pieces are not shown):`];
  const rows = [
    split(items, 'first cut at', (s) => s.firstCutS, 's'), split(items, 'cuts per 10 s', (s) => s.cutsPer10s), split(items, 'duration', (s) => s.duration, 's'),
    split(items, 'average shot', (s) => s.avgS, 's'), split(items, 'fastest text reading', (s) => s.maxCps, ' chars/s'),
  ].filter((x): x is string => x !== null);
  const near = items.filter((i) => i.snap.refCutsPer10s !== null).map((i) => ({ i, d: Math.abs(i.snap.cutsPer10s - (i.snap.refCutsPer10s as number)) <= Math.max(0.5, 0.25 * (i.snap.refCutsPer10s as number)) }));
  if (near.filter((e) => e.d).length >= MIN_GROUP && near.filter((e) => !e.d).length >= MIN_GROUP) rows.push(`  - cut rhythm within 25% of the reference's: ${near.filter((e) => e.d).length} piece(s), median ${k(med(near.filter((e) => e.d).map((e) => e.i.views)))} views; otherwise ${near.filter((e) => !e.d).length} piece(s), median ${k(med(near.filter((e) => !e.d).map((e) => e.i.views)))} views`);
  L.push(...(rows.length ? rows : ['  (no measure has two groups of at least 3 pieces yet)']));
  L.push('  Other differences between pieces (topic, hook, day, account size) are not controlled: treat each line as a hypothesis to test with a new piece, then record the decision (decision_log).');
  return L;
}
