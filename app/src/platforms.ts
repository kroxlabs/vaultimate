/** Réseaux de vidéo verticale : format d'export, durée maximale et zones de sécurité (là où l'interface du réseau recouvre l'image).
 *  Les valeurs sont les repères usuels des créateurs, à reconfirmer sur la page d'aide de chaque réseau avant une publication importante : elles ne viennent pas d'une source officielle lue pendant ce travail. */
import { total, type Video } from './video';

export interface Platform { id: string; label: string; w: number; h: number; fps: number; crf: number; maxSeconds: number; /** parts de la hauteur ou de la largeur recouvertes par l'interface */ safe: { top: number; bottom: number; left: number; right: number } }
export const PLATFORMS: Platform[] = [
  { id: 'tiktok', label: 'TikTok', w: 1080, h: 1920, fps: 30, crf: 21, maxSeconds: 600, safe: { top: 0.08, bottom: 0.22, left: 0.05, right: 0.14 } },
  { id: 'shorts', label: 'YouTube Shorts', w: 1080, h: 1920, fps: 30, crf: 21, maxSeconds: 180, safe: { top: 0.1, bottom: 0.2, left: 0.05, right: 0.12 } },
  { id: 'reels', label: 'Instagram Reels', w: 1080, h: 1920, fps: 30, crf: 21, maxSeconds: 180, safe: { top: 0.12, bottom: 0.25, left: 0.05, right: 0.12 } },
];
export const platformOf = (id: string): Platform | undefined => PLATFORMS.find((p) => p.id === id);

export interface PlatformIssue { level: 'erreur' | 'attention'; text: string }

/** Ce qui ne convient pas à ce réseau : durée, format, textes dans les zones recouvertes par l'interface. */
export function platformCheck(v: Video, p: Platform): PlatformIssue[] {
  const issues: PlatformIssue[] = [];
  const length = total(v);
  if (length > p.maxSeconds) issues.push({ level: 'erreur', text: `${length.toFixed(0)} s : ${p.label} accepte au plus ${p.maxSeconds} s (repère usuel).` });
  if (v.w !== p.w || v.h !== p.h) issues.push({ level: 'attention', text: `Le film fait ${v.w}×${v.h} ; ${p.label} attend ${p.w}×${p.h}.` });
  for (const b of v.blocks.filter((x) => x.track === 'texte')) {
    if (b.y > 1 - p.safe.bottom) issues.push({ level: 'attention', text: `Le texte « ${b.text.slice(0, 30)} » (#${b.tag}) est dans la zone du bas recouverte par l'interface (${Math.round(p.safe.bottom * 100)} % de la hauteur).` });
    else if (b.y < p.safe.top) issues.push({ level: 'attention', text: `Le texte « ${b.text.slice(0, 30)} » (#${b.tag}) est dans la zone du haut recouverte par l'interface (${Math.round(p.safe.top * 100)} %).` });
  }
  return issues;
}

export function platformText(v: Video, p: Platform): string {
  const issues = platformCheck(v, p);
  const head = `${p.label} : ${p.w}×${p.h}, ${p.fps} i/s, ${total(v).toFixed(1)} s sur ${p.maxSeconds} s au plus. Zones recouvertes : haut ${Math.round(p.safe.top * 100)} %, bas ${Math.round(p.safe.bottom * 100)} %, côtés ${Math.round(p.safe.left * 100)} % / ${Math.round(p.safe.right * 100)} %.`;
  return issues.length ? `${head}\n${issues.map((i) => `- ${i.level} : ${i.text}`).join('\n')}` : `${head}\nRien à signaler.`;
}

/** Lignes d'un titre de couverture : coupe aux espaces pour tenir dans `maxWidth`, au plus `maxLines` lignes (la dernière finit par … si elle déborde). `measure` donne la largeur d'un texte. */
export function wrapTitle(title: string, maxWidth: number, maxLines: number, measure: (t: string) => number): string[] {
  const words = title.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const next = current ? `${current} ${w}` : w;
    if (current && measure(next) > maxWidth) { lines.push(current); current = w; } else current = next;
  }
  if (current) lines.push(current);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1]!.replace(/[\s,.;:!?]+$/, '')}…`;
  return kept;
}

/** Dessine la couverture : l'image plein cadre (recadrée), un dégradé sombre en bas, le titre en gros dans la zone de sécurité. */
export function drawCover(ctx: CanvasRenderingContext2D, image: CanvasImageSource & { width: number; height: number }, title: string, p: Platform): void {
  const { w, h } = p;
  const scale = Math.max(w / image.width, h / image.height);
  ctx.drawImage(image, (w - image.width * scale) / 2, (h - image.height * scale) / 2, image.width * scale, image.height * scale);
  const shade = ctx.createLinearGradient(0, h * 0.45, 0, h);
  shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.78)');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, w, h);
  const size = Math.round(w * 0.11);
  ctx.font = `800 ${size}px "Segoe UI", Arial, sans-serif`;
  const left = w * p.safe.left, maxWidth = w * (1 - p.safe.left - p.safe.right);
  const lines = wrapTitle(title.toUpperCase(), maxWidth, 4, (t) => ctx.measureText(t).width);
  ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.12; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
  const bottom = h * (1 - p.safe.bottom);
  lines.forEach((line, i) => { const y = bottom - (lines.length - 1 - i) * size * 1.1; ctx.strokeText(line, left, y); ctx.fillText(line, left, y); });
}
