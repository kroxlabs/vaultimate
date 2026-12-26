/** Un geste d'une IA sur le montage : ce qui a changé, dit en français simple, et annulable seul. Pur : sans DOM. */
import type { Video } from './video';
import { diffVideos } from './videoDiff';

/** `was` : le geste d'avant, retrouvé quand on annule celui-ci. */
export interface Gesture { by: string; text: string; ids: string[]; depth: number; film: string; was: Gesture | null }

const WORDS: [string, string[]][] = [
  ['le texte', ['text', 'words', 'hl', 'past']], ['le moment', ['start']], ['la durée', ['dur', 'speed']], ['le passage choisi', ['from', 'src']], ['le volume', ['volume', 'duckdepth', 'clean']],
  ['la transition', ['transition', 'tdur', 'tcurve', 'tradius']], ['le mouvement', ['motion', 'in', 'out', 'anim', 'drift', 'push', 'spin', 'fx', 'fxamount']], ['les couleurs', ['grade', 'lut', 'lutmix', 'color', 'bg', 'fill', 'opacity']],
  ['le cadrage', ['crop', 'fit', 'scale', 'x', 'y', 'full']], ['le style', ['style', 'size', 'el', 'img']], ['la scène 3D', ['model', 'mat', 'hdri', 'env', 'envspin', 'light', 'ground', 'stage', 'az', 'fov', 'tilt', 'dist']], ['le nom', ['tag']],
];
const some = (l: string[], n = 3): string => (l.length <= n ? l.join(', ') : `${l.slice(0, n).join(', ')} et ${l.length - n} autre${l.length - n > 1 ? 's' : ''}`);
const and = (l: string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} et ${l.at(-1)}`);

export function gestureText(before: Video | undefined, after: Video): string {
  if (!before) return `crée « ${after.name} » (${after.blocks.length} bloc${after.blocks.length > 1 ? 's' : ''})`;
  const d = diffVideos(before, after), of = (k: string): string[] => d.blocks.filter((b) => b.kind === k).map((b) => b.key), out: string[] = [];
  const added = of('added'), removed = of('removed'), changed = d.blocks.filter((b) => b.kind === 'changed');
  if (added.length) out.push(`ajoute ${some(added)}`);
  if (removed.length) out.push(`retire ${some(removed)}`);
  if (changed.length) {
    const what = WORDS.filter(([, f]) => changed.some((c) => c.fields.some((x) => f.includes(x)))).map(([w]) => w);
    out.push(`change ${what.length && what.length <= 3 ? and(what) : 'plusieurs réglages'} de ${some(changed.map((c) => c.key))}`);
  }
  if (d.order) out.push('réordonne les plans');
  const set = (v: Video): string => JSON.stringify([v.duck, v.ducking, v.loudness, v.beat]);
  if (set(before) !== set(after)) out.push('règle le son du film');
  if ((before.da ?? '') !== (after.da ?? '')) out.push(after.da ? `applique le style « ${after.da} »` : 'retire le style du film');
  if (d.marks.length || JSON.stringify(before.marks) !== JSON.stringify(after.marks)) out.push('répond à tes remarques');
  return and(out) || 'n’a rien changé de visible';
}
export const count = (g: Gesture | null): number => { let n = 0; for (let x = g; x; x = x.was) n++; return n; };

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export function gestureHtml(g: Gesture | null): string {
  if (!g) return '';
  const n = count(g);
  return `<div class="vd-ai" role="status"><span><b>${esc(g.by)}</b> ${esc(g.text)}.${n > 1 ? ` <small>${n} gestes à relire</small>` : ''}</span><button class="btn" data-vd="undo-ai">Annuler ce geste</button><button class="btn fill" data-vd="keep-ai">${n > 1 ? 'Tout garder' : 'Garder'}</button></div>`;
}
