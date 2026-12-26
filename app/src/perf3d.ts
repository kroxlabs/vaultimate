// Lisibilité et fluidité de la 3D : (1) masque les étiquettes qui se chevauchent, (2) baisse la
// résolution si la machine rame, (3) expose une mesure de fps pour le rapport de diagnostic.
export interface LabelBox { el: HTMLElement; x: number; y: number; w: number; h: number; prio: number }

/** Garde les étiquettes les plus prioritaires ; masque celles qui en recouvrent une déjà gardée. */
export function declutter(items: LabelBox[]): number {
  const kept: LabelBox[] = []; let hidden = 0;
  for (const it of [...items].sort((a, b) => b.prio - a.prio)) {
    const x0 = it.x - it.w / 2, x1 = it.x + it.w / 2, y0 = it.y, y1 = it.y + it.h;
    const clash = kept.some((k) => x0 < k.x + k.w / 2 && x1 > k.x - k.w / 2 && y0 < k.y + k.h && y1 > k.y);
    if (clash) { hidden++; it.el.style.visibility = 'hidden'; } else { kept.push(it); it.el.style.visibility = 'visible'; }
  }
  return hidden;
}
export const textWidth = (s: string, px = 12): number => s.length * px * 0.62 + 4;

export interface Perf { fps: number; ratio: number; frames: number; slow: boolean }
const stats: Perf = { fps: 0, ratio: 1, frames: 0, slow: false };
export const perfNow = (): Perf => ({ ...stats });

/** À appeler à chaque image : moyenne sur ~1 s, puis ajuste le pixel ratio (jamais sous 0,6, jamais au-dessus de l'écran). */
export function governor(setRatio: (r: number) => void, max: number): (now: number) => void {
  let last = 0, acc = 0, n = 0, ratio = max;
  return (now) => {
    if (last) { acc += now - last; n++; }
    last = now;
    if (acc < 1000 || n < 5) return;
    const ms = acc / n; stats.fps = Math.round(1000 / ms); stats.frames += n; acc = 0; n = 0;
    if (ms > 34 && ratio > 0.6) { ratio = Math.max(0.6, +(ratio - 0.25).toFixed(2)); setRatio(ratio); }
    else if (ms < 18 && ratio < max) { ratio = Math.min(max, +(ratio + 0.25).toFixed(2)); setRatio(ratio); }
    stats.ratio = ratio; stats.slow = ms > 34;
  };
}
