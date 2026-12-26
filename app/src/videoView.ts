/** `video_view` : l'IA voit une image du montage à l'instant t. Partie pure : validation, taille, légende.
 *  L'image vient du MÊME moteur que l'export (ffmpeg, `filter_graph`, une seule image à t) : ce que l'IA voit est ce qui sera exporté. */
import { ofTrack, total, type Block, type Video } from './video';

export const FRAME_MIN = 256, FRAME_MAX = 1024, FRAME_DEFAULT = 640;
export interface FramePlan { video: Video; t: number; w: number; h: number; scale: number }
const even = (n: number): number => Math.max(16, Math.round(n / 2) * 2);

export function planFrame(list: Video[], a: Record<string, unknown>): FramePlan | string {
  const video = list.find((v) => v.id === String(a.id ?? ''));
  if (!video) return 'unknown video id';
  const end = total(video);
  if (!end) return 'this video is empty: nothing to see';
  const t = a.t === undefined ? 0 : typeof a.t === 'number' && Number.isFinite(a.t) ? a.t : NaN;
  if (!(t >= 0 && t <= end)) return `t must be a number of seconds between 0 and ${end}`;
  const max = a.max === undefined ? FRAME_DEFAULT : typeof a.max === 'number' ? a.max : NaN;
  if (!(max >= FRAME_MIN && max <= FRAME_MAX)) return `max must be a number between ${FRAME_MIN} and ${FRAME_MAX}`;
  const scale = max / Math.max(video.w, video.h);
  return { video, t: Math.min(t, Math.max(0, end - 0.05)), w: even(video.w * scale), h: even(video.h * scale), scale };
}

const at = (b: Block, t: number): boolean => t >= b.start - 1e-6 && t < b.start + b.dur - 1e-6;
/** Légende : ce qui est à l'écran à cet instant (repli pour un agent qui ne lit pas les images). */
export function frameCaption(p: FramePlan, file?: string): string {
  const v = p.video;
  const shot = ofTrack(v, 'video').find((b) => at(b, p.t)), texts = ofTrack(v, 'texte').filter((b) => at(b, p.t));
  const saved = file ? `\nSaved as ${file} in the vault (open it if you cannot read images in tool results).` : '';
  return `Video "${v.name}" (${v.w}x${v.h}, ${total(v)}s), frame at ${p.t}s, image ${p.w}x${p.h}px. Rendered by ffmpeg, the same engine as the export.${saved}\nOn screen: ${shot ? `shot #${shot.tag || shot.id} ${shot.start}s-${Math.round((shot.start + shot.dur) * 100) / 100}s${shot.src ? ` (${shot.src})` : ` (solid ${shot.fill})`}` : 'no shot (black)'}${shot?.motion.length ? `, camera move` : ''}${shot?.transition ? `, arriving by ${shot.transition}` : ''}.\nTexts visible: ${texts.map((b) => `#${b.tag || b.id} ${JSON.stringify(b.text)}`).join('; ') || 'none'}.`;
}
