/** Dessin des scènes sur canvas : l'aperçu et les calques envoyés à ffmpeg viennent du même code, donc les mêmes polices. */
import { BG, poseAt, type Layer, type Pose, type Scene } from './studio';
import type { SubStyle } from './subs';

/** Images déjà chargées (clé = chemin relatif dans le coffre). Rempli par main.ts. */
export const imgs = new Map<string, HTMLImageElement>();
function drawImage(ctx: CanvasRenderingContext2D, l: Layer, x: number, y: number, w: number, h: number, k: number): void {
  const im = imgs.get(l.src);
  if (!im || !im.naturalWidth) { ctx.fillStyle = '#2a2a2a'; ctx.fillRect(x, y, w, h); ctx.strokeStyle = '#777'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h); ctx.fillStyle = '#999'; ctx.font = `${Math.round(14 * k + 8)}px system-ui, sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.fillText(l.src ? 'image…' : 'aucune image', x + w / 2, y + h / 2); return; }
  const iw = im.naturalWidth, ih = im.naturalHeight;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  if (l.fit === 'stretch') ctx.drawImage(im, x, y, w, h);
  else { const r = l.fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih); const dw = iw * r, dh = ih * r; ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); }
  ctx.restore();
}

function lines(ctx: CanvasRenderingContext2D, text: string, w: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let cur = '';
    for (const word of para.split(/(\s+)/)) {
      const t = cur + word;
      if (cur && ctx.measureText(t).width > w) { out.push(cur.trimEnd()); cur = word.trimStart(); } else cur = t;
    }
    out.push(cur.trimEnd());
  }
  return out;
}
const fontOf = (l: Layer, k: number): string => `${l.weight} ${Math.round(l.size * k)}px "${l.font}", system-ui, sans-serif`;
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const q = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + q, y); ctx.arcTo(x + w, y, x + w, y + h, q); ctx.arcTo(x + w, y + h, x, y + h, q); ctx.arcTo(x, y + h, x, y, q); ctx.arcTo(x, y, x + w, y, q); ctx.closePath();
}
/** Dessine un calque dans son rectangle (x, y) à l'échelle k. `pose` applique l'animation de l'aperçu. */
export function drawLayer(ctx: CanvasRenderingContext2D, l: Layer, k: number, pose: Pose | null, at: { x: number; y: number }): void {
  const p = pose ?? { alpha: 1, dx: 0, dy: 0, scale: 1, chars: 1 };
  ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha));
  const w = l.w * k, h = l.h * k, x = at.x + p.dx * k, y = at.y + p.dy * k;
  if (p.scale !== 1) { ctx.translate(x + w / 2, y + h / 2); ctx.scale(p.scale, p.scale); ctx.translate(-(x + w / 2), -(y + h / 2)); }
  if (l.type === 'image') drawImage(ctx, l, x, y, w, h, k);
  else if (l.type === 'rect') { ctx.fillStyle = l.fill; roundRect(ctx, x, y, w, h, l.radius * k); ctx.fill(); }
  else {
    ctx.font = fontOf(l, k); ctx.fillStyle = l.color; ctx.textBaseline = 'top'; ctx.textAlign = l.align;
    const full = l.text; const shown = p.chars < 1 ? full.slice(0, Math.floor(full.length * p.chars)) : full;
    const lh = l.size * k * 1.2; const ax = l.align === 'center' ? x + w / 2 : l.align === 'right' ? x + w : x;
    lines(ctx, shown, w).forEach((t, i) => ctx.fillText(t, ax, y + i * lh));
  }
  ctx.restore();
}
/** Hauteur dont un texte a vraiment besoin une fois renvoyé à la ligne (sans marge, sans minimum) : pour mesurer les débordements. */
export function textNeeded(l: Layer, k: number): number {
  if (l.type !== 'text') return l.h * k;
  const c = document.createElement('canvas').getContext('2d'); if (!c) return l.h * k;
  c.font = fontOf(l, k); return lines(c, l.text, l.w * k).length * l.size * k * 1.2;
}
/** Hauteur réelle d'un texte (pour ne pas le couper dans le PNG). */
export function textHeight(l: Layer, k: number): number {
  if (l.type !== 'text') return l.h * k;
  const c = document.createElement('canvas').getContext('2d'); if (!c) return l.h * k;
  c.font = fontOf(l, k); return Math.max(l.h * k, lines(c, l.text, l.w * k).length * l.size * k * 1.2 + 4);
}
export function drawScene(cv: HTMLCanvasElement, sc: Scene, t: number, sel: string | null): void {
  const ctx = cv.getContext('2d'); if (!ctx) return;
  const k = cv.width / sc.w; ctx.clearRect(0, 0, cv.width, cv.height);
  const s = 24; for (let y = 0; y < cv.height; y += s) for (let x = 0; x < cv.width; x += s) { ctx.fillStyle = ((x / s + y / s) & 1) ? '#2b2b2b' : '#202020'; ctx.fillRect(x, y, s, s); }
  if (sc.bg !== '#00000000') { ctx.fillStyle = sc.bg; ctx.fillRect(0, 0, cv.width, cv.height); }
  for (const l of sc.layers) { const pose = poseAt(l, t); if (pose) drawLayer(ctx, l, k, pose, { x: l.x * k, y: l.y * k }); }
  const s0 = sc.layers.find((l) => l.id === sel);
  if (s0) { ctx.save(); ctx.strokeStyle = '#ff7a1a'; ctx.lineWidth = 2; ctx.setLineDash([8, 5]); ctx.strokeRect(s0.x * k, s0.y * k, s0.w * k, s0.h * k); ctx.fillStyle = '#ff7a1a'; ctx.fillRect(s0.x * k + s0.w * k - 6, s0.y * k + s0.h * k - 6, 12, 12); ctx.restore(); }
}
/** Calque le plus haut sous le point (coordonnées de la scène). `corner` : la poignée de taille en bas à droite. */
export function hitLayer(sc: Scene, x: number, y: number, sel: string | null, k: number): { id: string; corner: boolean } | null {
  const s0 = sc.layers.find((l) => l.id === sel);
  if (s0 && Math.abs(x - (s0.x + s0.w)) < 14 / k && Math.abs(y - (s0.y + s0.h)) < 14 / k) return { id: s0.id, corner: true };
  for (let i = sc.layers.length - 1; i >= 0; i--) { const l = sc.layers[i]; if (x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) return { id: l.id, corner: false }; }
  return null;
}
/** Le PNG transparent d'un calque (ou du fond) à la taille d'export. */
export function layerPng(sc: Scene, layerId: string, exportW: number, exportH: number): { png: string; w: number; h: number } | null {
  const k = exportW / sc.w; const c = document.createElement('canvas'); const ctx = c.getContext('2d'); if (!ctx) return null;
  if (layerId === BG) { c.width = exportW; c.height = exportH; ctx.fillStyle = sc.bg; ctx.fillRect(0, 0, exportW, exportH); return { png: c.toDataURL('image/png'), w: c.width, h: c.height }; }
  const l = sc.layers.find((x) => x.id === layerId); if (!l) return null;
  c.width = Math.max(2, Math.ceil(l.w * k)); c.height = Math.max(2, Math.ceil(textHeight(l, k)));
  drawLayer(ctx, { ...l, h: c.height / k }, k, { alpha: l.opacity, dx: 0, dy: 0, scale: 1, chars: 1 }, { x: 0, y: 0 });
  return { png: c.toDataURL('image/png'), w: c.width, h: c.height };
}

/** Hauteur de la bande de sous-titres (3 lignes max) à la taille d'export : le texte s'ancre en bas, la bande ne bouge pas. */
export function subBand(st: SubStyle, exportW: number): number { const k = exportW / 1920; return Math.ceil(st.size * k * 1.25 * 3 + 40 * k); }
/** Une réplique en PNG transparent (largeur d'export × bande), texte centré, fond arrondi au plus près du texte. */
export function subPng(text: string, st: SubStyle, exportW: number): { png: string; w: number; h: number } | null {
  const k = exportW / 1920; const c = document.createElement('canvas'); const ctx = c.getContext('2d'); if (!ctx) return null;
  c.width = Math.max(2, Math.round(exportW)); c.height = subBand(st, exportW);
  paintSub(ctx, text, st, k, c.width, c.height); return { png: c.toDataURL('image/png'), w: c.width, h: c.height };
}
function hex2rgba(h: string, a: number): string { return `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`; }
export function paintSub(ctx: CanvasRenderingContext2D, text: string, st: SubStyle, k: number, W: number, H: number): void {
  const px = st.size * k; ctx.font = `${st.weight} ${Math.round(px)}px "${st.font}", system-ui, sans-serif`; ctx.textBaseline = 'top'; ctx.textAlign = 'center';
  const maxW = W * st.maxWidth - 40 * k; const ls = lines(ctx, text, maxW).slice(0, 3); const lh = px * 1.25; const pad = 14 * k;
  const tw = Math.min(maxW, Math.max(...ls.map((t) => ctx.measureText(t).width))); const th = ls.length * lh; const bx = (W - tw) / 2 - pad * 1.5, by = H - th - pad * 1.2;
  if (st.bgOpacity > 0) { ctx.fillStyle = hex2rgba(st.bg, st.bgOpacity); roundRect(ctx, bx, by - pad * 0.4, tw + pad * 3, th + pad * 1.6, 12 * k); ctx.fill(); }
  ctx.fillStyle = st.color; ls.forEach((t, i) => ctx.fillText(t, W / 2, by + i * lh));
}
