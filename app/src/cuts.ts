/** Ce qu'un dérush a retiré d'un film : chaque coupe garde sa raison et se remet une par une. Pur : ni écran ni disque. */
import type { Plan, Removed } from './derush';
import { freeTag, ofTrack, reflow, uid, type Block, type Cut, type Video } from './video';

const r2 = (n: number): number => Math.round(n * 100) / 100;
const NEAR = 0.25;
const lands = (b: Block): number => b.from + b.dur * b.speed;
/** Les coupes d'un plan qui touchent vraiment ces blocs (les bornes sont celles de la source). */
export function cutsOf(blocks: Block[], src: string, plan: Plan): Cut[] {
  const inside = (r: Removed): boolean => blocks.some((b) => b.src === src && Math.min(r.to, lands(b)) - Math.max(r.from, b.from) >= 0.1);
  return plan.removed.filter(inside).map((r) => ({ id: uid('c'), src, from: r.from, to: r.to, why: r.why, note: r.note.slice(0, 200) }));
}
/** Remet un passage coupé à sa place, avec les réglages du plan voisin. Les textes et les sons qui suivent se décalent d'autant. */
export function restoreCut(v: Video, id: string): boolean {
  const c = v.cuts?.find((x) => x.id === id); if (!c) return false;
  const clips = ofTrack(v, 'video').filter((b) => b.src === c.src), before = clips.find((b) => Math.abs(lands(b) - c.from) < NEAR), after = clips.find((b) => Math.abs(b.from - c.to) < NEAR), near = before ?? after;
  if (!near) return false;
  // Les bords exacts viennent des voisins : ni trou ni mot répété.
  const from = before ? lands(before) : c.from, to = after ? after.from : c.to, dur = r2((to - from) / near.speed); if (dur < 0.1) return false;
  const at = before ? before.start + before.dur : near.start;
  const back: Block = { ...(JSON.parse(JSON.stringify(near)) as Block), id: uid('b'), from: r2(from), dur, transition: '' }; back.tag = freeTag(v, near.tag);
  for (const b of v.blocks) if (b.track !== 'video' && b.start >= at - 0.01) b.start = r2(b.start + dur);
  v.blocks.splice(v.blocks.indexOf(near) + (before ? 1 : 0), 0, back);
  v.cuts = v.cuts!.filter((x) => x !== c); if (!v.cuts.length) delete v.cuts;
  reflow(v); return true;
}
const clock = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
export const cutLines = (v: Video): string => (v.cuts ?? []).map((c, i) => `${i + 1}. ${clock(c.from)}–${clock(c.to)} of ${c.src} (${c.why}): ${c.note}`).join('\n') || 'no recorded cut';
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** La liste à l'écran : ce qui a été coupé, pourquoi, et le bouton pour le remettre. */
export function cutsHtml(v: Video): string {
  const list = v.cuts ?? []; if (!list.length) return '';
  return `<details class="vd-cuts"><summary>Ce qui a été coupé <small>${list.length}</small></summary>${list.map((c) => `<div><span>${esc(c.note)}<small>${clock(c.from)} · ${r2(c.to - c.from)} s</small></span><button class="btn" data-vd="cut-back" data-arg="${esc(c.id)}">Remettre</button></div>`).join('')}</details>`;
}
