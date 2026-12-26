/** Dessin d'une affiche : UN SEUL code pour l'aperçu, l'export et la vue de l'IA (`poster_view`).
 *  Pur par rapport à l'écran : il reçoit un contexte de dessin, jamais l'éditeur. */
import type { PLayer } from './poster';
import { drawLayer, textHeight } from './studioDraw';

/** Dessine une affiche (fond + couches) dans un contexte de largeur w, hauteur h, à l'échelle k.
 *  `wantImage` est appelé avec le chemin de chaque image à dessiner (l'éditeur s'en sert pour la charger). */
export function renderPosterCanvas(ctx: CanvasRenderingContext2D, p: { bg: string; layers: PLayer[] }, w: number, h: number, k: number, wantImage?: (src: string) => void): void {
  ctx.fillStyle = p.bg; ctx.fillRect(0, 0, w, h);
  for (const l of p.layers) {
    if (l.type === 'image') wantImage?.(l.src);
    const box = l.type === 'text' ? { ...l, h: textHeight(l, 1) } : l;
    drawLayer(ctx, box, k, { alpha: l.opacity, dx: 0, dy: 0, scale: 1, chars: 1 }, { x: l.x * k, y: l.y * k });
  }
}
