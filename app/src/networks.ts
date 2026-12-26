/** Réseaux visés : ce que chacun attend d'une vidéo (format, durée, texte de publication, zones de l'écran masquées par l'interface).
 *  Valeurs d'usage courant, À RE-VÉRIFIER auprès de chaque réseau : elles changent. Les vérifications ne bloquent jamais, elles informent. Pur. */
import { measureVideo } from './videoMeasure';
import { ofTrack, total, type Video } from './video';

export type Network = 'tiktok' | 'reels' | 'shorts' | 'youtube';
export const NETWORKS: Network[] = ['tiktok', 'reels', 'shorts', 'youtube'];
export interface Profile {
  label: string; platform: 'tiktok' | 'reels' | 'shorts' | 'autre';
  /** formats d'image acceptés (largeur / hauteur) */ ratios: { name: string; r: number }[]; ideal: string;
  minS: number; maxS: number | null; /** longueur du texte de publication (légende ou description) */ textMax: number; titleMax: number | null; hashtagsMax: number | null;
  /** part de l'image masquée par l'interface du réseau, en bas et à droite : y garder les textes importants est risqué */ bottom: number; right: number;
  where: string; note: string;
}
const V = { name: 'vertical 9:16', r: 9 / 16 }, H = { name: 'horizontal 16:9', r: 16 / 9 }, S = { name: 'square 1:1', r: 1 };
export const PROFILES: Record<Network, Profile> = {
  tiktok: { label: 'TikTok', platform: 'tiktok', ratios: [V], ideal: '1080x1920', minS: 3, maxS: 600, textMax: 2200, titleMax: null, hashtagsMax: null, bottom: 0.2, right: 0.12, where: 'TikTok (publication directe depuis Vaultimate, ou application)', note: 'the allowed maximum length depends on the account' },
  reels: { label: 'Instagram Reels', platform: 'reels', ratios: [V], ideal: '1080x1920', minS: 3, maxS: 180, textMax: 2200, titleMax: null, hashtagsMax: 30, bottom: 0.3, right: 0.12, where: 'Instagram : Créer > Reel (upload manuel ; la publication par programme demande un compte professionnel et une application Meta validée)', note: 'Reels can be up to 3 minutes but the best reach is usually under 90 s' },
  shorts: { label: 'YouTube Shorts', platform: 'shorts', ratios: [V, S], ideal: '1080x1920', minS: 1, maxS: 180, textMax: 5000, titleMax: 100, hashtagsMax: 15, bottom: 0.25, right: 0.12, where: 'YouTube Studio > Créer > Importer (upload manuel)', note: 'a video up to 3 minutes in vertical or square format is treated as a Short' },
  youtube: { label: 'YouTube (vidéo longue)', platform: 'autre', ratios: [H], ideal: '1920x1080', minS: 1, maxS: null, textMax: 5000, titleMax: 100, hashtagsMax: 15, bottom: 0, right: 0, where: 'YouTube Studio > Créer > Importer (upload manuel)', note: 'put the hook in the first 5 seconds; the thumbnail and title matter as much as the video' },
};
export const isNetwork = (v: unknown): v is Network => typeof v === 'string' && (NETWORKS as string[]).includes(v);

export interface Facts { width: number; height: number; duration: number }
/** Écarts entre une vidéo (ses mesures réelles) et ce que le réseau attend. Une ligne par écart. */
export function formatIssues(n: Network, f: Facts): string[] {
  const p = PROFILES[n], out: string[] = [];
  if (f.width && f.height) {
    const r = f.width / f.height;
    if (!p.ratios.some((x) => Math.abs(x.r - r) / x.r < 0.03)) out.push(`the image is ${f.width}x${f.height} (${r > 1.05 ? 'horizontal' : r < 0.95 ? 'vertical' : 'square'}) but ${p.label} expects ${p.ratios.map((x) => x.name).join(' or ')}, ideally ${p.ideal}`);
    else if (Math.min(f.width, f.height) < 720) out.push(`the resolution is low (${f.width}x${f.height}): ${p.ideal} is the usual target`);
  }
  if (f.duration && f.duration < p.minS) out.push(`the video lasts ${f.duration}s, under the ${p.minS}s minimum`);
  if (f.duration && p.maxS && f.duration > p.maxS) out.push(`the video lasts ${f.duration}s, over the ${p.maxS}s limit (${p.note})`);
  return out;
}
export const countHashtags = (s: string): number => (s.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
/** Écarts de texte de publication (légende ou description) et de titre. */
export function textIssues(n: Network, caption: string, title = ''): string[] {
  const p = PROFILES[n], out: string[] = [];
  if (caption.length > p.textMax) out.push(`the text is ${caption.length} characters, over the ${p.textMax} limit`);
  if (p.titleMax && title.length > p.titleMax) out.push(`the title is ${title.length} characters, over the ${p.titleMax} limit`);
  const h = countHashtags(caption); if (p.hashtagsMax && h > p.hashtagsMax) out.push(`${h} hashtags: ${p.label} ignores or penalises more than ${p.hashtagsMax}`);
  return out;
}

/** Le montage face à un réseau : format, durée, textes dans les zones masquées par l'interface, rythme de l'accroche. */
export function deliveryText(v: Video, n: Network): string {
  const p = PROFILES[n], d = total(v), m = measureVideo(v);
  const lines = formatIssues(n, { width: v.w, height: v.h, duration: d }).map((x) => `✗ ${x}`);
  const risky = ofTrack(v, 'texte').filter((b) => b.text.trim() && p.bottom > 0 && b.y + b.size * 0.6 > 1 - p.bottom);
  if (risky.length) lines.push(`✗ ${risky.length} text(s) sit in the bottom ${Math.round(p.bottom * 100)}% of the frame, where ${p.label}'s caption and buttons cover the image: ${risky.slice(0, 5).map((b) => (b.tag ? `#${b.tag}` : b.id)).join(', ')} (move them up with y < ${(1 - p.bottom - 0.05).toFixed(2)}); approximate zone`);
  if (p.right > 0 && v.w < v.h) lines.push(`i keep important elements out of the right ${Math.round(p.right * 100)}% too (like/share buttons); the Studio cannot measure that for images and video, only for text`);
  const first = m.shots.list[0]; if (first && first.dur > 4 && n !== 'youtube') lines.push(`i the first shot lasts ${first.dur}s: on ${p.label} a cut or a visible change in the first 3 seconds usually holds the viewer`);
  const ok = lines.filter((x) => x.startsWith('✗')).length === 0;
  return [`${v.name} for ${p.label} (${v.w}x${v.h}, ${d}s): ${ok ? 'the measurable points are met' : `${lines.filter((x) => x.startsWith('✗')).length} point(s) to fix`}.`, ...lines,
    `Text limits: ${p.textMax} characters${p.titleMax ? `, title ${p.titleMax}` : ''}${p.hashtagsMax ? `, ${p.hashtagsMax} hashtags at most` : ''}. Upload: ${p.where}.`,
    'Rules of thumb from usage, to re-check with the network: they change. Numbers only, you and the human decide.'].join('\n');
}
