/** Une référence et ce qu'on en a refait, comparés image par image par le moteur Rust : mise en texte pour l'IA. Des chiffres, pas d'avis. Pur. */
export interface MotionCompared { seconds: number; fps: number; late: number; rhythm: number; amount: number; mismatch: number; worst: { t: number; mismatch: number }[]; reference: number[]; copy: number[]; sheet: string }
const BARS = '▁▂▃▄▅▆▇█';
const curve = (v: number[]): string => v.slice(0, 80).map((x) => BARS[Math.min(7, Math.max(0, Math.round(x * 7)))]).join('');
export function motionText(reference: string, copy: string, r: MotionCompared): string {
  const late = Math.abs(r.late) < 0.5 / r.fps ? 'starts at the same time' : r.late > 0 ? `moves ${r.late} s LATER than the reference` : `moves ${-r.late} s EARLIER than the reference`;
  return [
    `Movement of "${copy}" against "${reference}", ${r.seconds} s at ${r.fps} images per second.`,
    `Timing: the copy ${late}. Same moments of movement: ${r.rhythm} (1 = exactly together, 0 = unrelated), once that shift is removed.`,
    `Amount of movement: ${Math.round(r.amount * 100)} % of the reference.${r.amount > 1.4 ? ' The copy moves more.' : r.amount < 0.7 ? ' The copy moves less.' : ''}`,
    `Gap between the images: ${r.mismatch} % on average. It includes colours, texts and content: only judge it for an exact copy.`,
    ...(r.worst.length ? [`Largest gaps, in reference time: ${r.worst.map((w) => `${w.t} s (${w.mismatch} %)`).join(', ')}.`] : []),
    `Movement every quarter second\n  reference ${curve(r.reference)}\n  copy      ${curve(r.copy)}`,
    `Image: 8 instants, reference on top, copy below, shift removed (also saved as ${r.sheet}).`,
  ].join('\n');
}
