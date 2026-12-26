/** `video_sheet` : la planche-contact. L'IA voit tout le film d'un coup d'œil : n images régulièrement espacées dans une seule image,
 *  en une seule passe de ffmpeg (même moteur que l'export). Partie pure : validation, taille, légende. */
import { ofTrack, total, type Block, type Video } from './video';

export const SHEET_N = [3, 6, 9, 12], SHEET_DEFAULT = 6, THUMB_MIN = 160, THUMB_MAX = 480, THUMB_DEFAULT = 320;
export interface SheetPlan { video: Video; n: number; w: number; h: number; times: number[]; /** instants choisis (un par plan) au lieu d'instants réguliers */ shots: boolean }
const even = (n: number): number => Math.max(16, Math.round(n / 2) * 2);

export function planSheet(list: Video[], a: Record<string, unknown>): SheetPlan | string {
  const video = list.find((v) => v.id === String(a.id ?? ''));
  if (!video) return 'unknown video id';
  const end = total(video);
  if (!end) return 'this video is empty: nothing to see';
  if (a.frames !== undefined && a.frames !== 'even' && a.frames !== 'shots') return "frames must be 'even' (default: evenly spaced) or 'shots' (one frame per shot)";
  const shots = a.frames === 'shots';
  const n = a.n === undefined ? SHEET_DEFAULT : a.n;
  if (!shots && (typeof n !== 'number' || !SHEET_N.includes(n))) return `n must be one of ${SHEET_N.join(', ')} (3 columns, n/3 rows)`;
  const max = a.max === undefined ? THUMB_DEFAULT : a.max;
  if (typeof max !== 'number' || !(max >= THUMB_MIN && max <= THUMB_MAX)) return `max must be a number between ${THUMB_MIN} and ${THUMB_MAX} (width of one thumbnail in pixels)`;
  const k = max / video.w;
  if (shots) {
    const keys = shotTimes(video);
    if (!keys.length) return 'this video has no shot (only texts or sounds): use frames "even"';
    return { video, n: keys.length, w: even(video.w * k), h: even(video.h * k), times: keys, shots: true };
  }
  return { video, n: n as number, w: even(video.w * k), h: even(video.h * k), times: Array.from({ length: n as number }, (_, i) => Math.round(((i * end) / (n as number)) * 100) / 100), shots: false };
}

/** Un instant par plan : un peu après son début (le plan est installé, la transition est passée) ; au-delà de 12 plans, 12 plans régulièrement choisis, premier et dernier compris. */
export function shotTimes(v: Video): number[] {
  const shots = ofTrack(v, 'video');
  const pick = shots.length <= 12 ? shots : Array.from({ length: 12 }, (_, i) => shots[Math.round((i * (shots.length - 1)) / 11)]);
  return [...new Set(pick.map((b) => Math.round((b.start + Math.min(0.5, b.dur / 2)) * 100) / 100))];
}
const at = (b: Block, t: number): boolean => t >= b.start - 1e-6 && t < b.start + b.dur - 1e-6;
/** Légende : pour chaque vignette (gauche à droite, haut en bas), l'instant, le plan et les textes à l'écran. */
export function sheetCaption(p: SheetPlan, file?: string): string {
  const v = p.video;
  const rows = p.times.map((t, i) => {
    const shot = ofTrack(v, 'video').find((b) => at(b, t)), texts = ofTrack(v, 'texte').filter((b) => at(b, t));
    return `${i + 1}. ${t}s: ${shot ? `shot #${shot.tag || shot.id}` : 'nothing'}${texts.length ? `, text ${texts.map((x) => `"${x.text}"`).join(' + ')}` : ''}`;
  });
  return [`Contact sheet of "${v.name}" (${v.w}x${v.h}, ${total(v)}s): ${p.n} frames ${p.shots ? 'one per shot (a moment just after each shot begins; the first 12 chosen if more)' : 'evenly spaced'}, 3 per row, read left to right then top to bottom. One ffmpeg pass, the same engine as the export.${file ? ` Saved as ${file} in the vault.` : ''}`, ...rows, 'Use video_view for one frame at full size.'].join('\n');
}
