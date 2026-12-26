/** Ce qu'une série d'opérations change dans un montage : par bloc (étiquette), jamais par position.
 *  La position d'un plan vidéo se déduit de l'ordre (le montage se recolle seul) : on compare l'ordre, pas `start`, pour ne pas
 *  accuser tous les plans qui suivent un plan supprimé. Pur. */
import type { Block, Video } from './video';

export interface BlockChange { key: string; kind: 'added' | 'removed' | 'changed'; fields: string[] }
const FIELDS: (keyof Block)[] = ['track', 'start', 'dur', 'src', 'from', 'speed', 'volume', 'fill', 'text', 'style', 'color', 'bg', 'y', 'size', 'in', 'out', 'motion', 'transition', 'tdur', 'fit', 'grade', 'hl', 'fx', 'el'];
const keyOf = (b: Block): string => (b.tag ? `#${b.tag}` : `(${b.track} ${b.id})`);

export function diffVideos(a: Video, b: Video): { blocks: BlockChange[]; order: boolean; marks: string[] } {
  const was = new Map(a.blocks.map((x) => [x.id, x])), now = new Map(b.blocks.map((x) => [x.id, x]));
  const blocks: BlockChange[] = [];
  for (const [id, x] of was) {
    const y = now.get(id);
    if (!y) { blocks.push({ key: keyOf(x), kind: 'removed', fields: [] }); continue; }
    const fields = FIELDS.filter((f) => !(f === 'start' && x.track === 'video') && JSON.stringify(x[f]) !== JSON.stringify(y[f]));
    if (x.tag !== y.tag) fields.push('tag' as keyof Block);
    if (fields.length) blocks.push({ key: keyOf(y), kind: 'changed', fields: fields as string[] });
  }
  for (const [id, y] of now) if (!was.has(id)) blocks.push({ key: keyOf(y), kind: 'added', fields: [] });
  const vo = (v: Video): string => v.blocks.filter((x) => x.track === 'video' && now.has(x.id) && was.has(x.id)).map((x) => x.id).join('|');
  const ma = new Set((a.marks ?? []).map((m) => m.tag)), mb = new Set((b.marks ?? []).map((m) => m.tag));
  return { blocks, order: vo(a) !== vo(b), marks: [...new Set([...ma, ...mb])].filter((t) => ma.has(t) !== mb.has(t)).map((t) => `#${t}`) };
}
