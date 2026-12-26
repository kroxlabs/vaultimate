/** `poster_diff` : ce qu'une proposition change par rapport à l'affiche actuelle. Pur : couches comparées par étiquette
 *  (à défaut par identifiant), jamais par position dans la liste. */
import type { PLayer, Poster } from './poster';
import type { Box } from './posterMeasure';

export interface LayerChange { key: string; kind: 'added' | 'removed' | 'changed'; fields: string[]; before?: Box; after?: Box }
export interface PosterDiff { bg: boolean; format: boolean; changes: LayerChange[] }

const FIELDS = ['type', 'text', 'color', 'fill', 'size', 'font', 'weight', 'align', 'x', 'y', 'w', 'h', 'opacity', 'radius', 'fit', 'src'] as const;
const keyOf = (l: PLayer): string => (l.tag ? `#${l.tag}` : `(${l.type} ${l.id})`);
const boxOf = (l: PLayer): Box => ({ x: l.x, y: l.y, w: l.w, h: l.h });
/** L'ordre d'empilement compte aussi : une couche qui passe devant ou derrière change l'image. */
const order = (ls: PLayer[]): string[] => ls.map(keyOf);

export function diffPosters(p: Poster): PosterDiff | null {
  const q = p.pending; if (!q) return null;
  const was = new Map(p.layers.map((l) => [keyOf(l), l])), now = new Map(q.layers.map((l) => [keyOf(l), l]));
  const changes: LayerChange[] = [];
  for (const [k, a] of was) {
    const b = now.get(k);
    if (!b) { changes.push({ key: k, kind: 'removed', fields: [], before: boxOf(a) }); continue; }
    const fields = FIELDS.filter((f) => (a as unknown as Record<string, unknown>)[f] !== (b as unknown as Record<string, unknown>)[f]);
    if (fields.length) changes.push({ key: k, kind: 'changed', fields: [...fields], before: boxOf(a), after: boxOf(b) });
  }
  for (const [k, b] of now) if (!was.has(k)) changes.push({ key: k, kind: 'added', fields: [], after: boxOf(b) });
  const kept = order(p.layers).filter((k) => now.has(k)), kept2 = order(q.layers).filter((k) => was.has(k));
  if (kept.join('|') !== kept2.join('|')) for (const k of kept) if (!changes.some((c) => c.key === k)) changes.push({ key: k, kind: 'changed', fields: ['order'], before: boxOf(was.get(k)!), after: boxOf(now.get(k)!) });
  return { bg: q.bg !== p.bg, format: false, changes };
}

export function diffText(d: PosterDiff, p: Poster): string {
  const fmt = (b?: Box): string => (b ? `x=${b.x} y=${b.y} w=${b.w} h=${b.h}` : '');
  const lines = d.changes.map((c) => c.kind === 'added' ? `+ ${c.key} added (${fmt(c.after)})` : c.kind === 'removed' ? `- ${c.key} removed (was ${fmt(c.before)})` : `~ ${c.key} changed: ${c.fields.join(', ')}`);
  if (d.bg) lines.unshift(`~ background ${p.bg} -> ${p.pending!.bg}`);
  return lines.length ? lines.join('\n') : 'No difference: the proposal is identical to the current poster.';
}
/** Zones à surligner sur l'image : l'ancien et le nouvel emplacement de chaque couche touchée ; tout le cadre si le fond change. */
export function highlightBoxes(d: PosterDiff, p: Poster): { box: Box; kind: LayerChange['kind'] | 'bg' }[] {
  const out: { box: Box; kind: LayerChange['kind'] | 'bg' }[] = [];
  if (d.bg) out.push({ box: { x: 0, y: 0, w: p.w, h: p.h }, kind: 'bg' });
  for (const c of d.changes) { if (c.before) out.push({ box: c.before, kind: c.kind }); if (c.after) out.push({ box: c.after, kind: c.kind }); }
  return out;
}
