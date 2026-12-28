/** Vignette d'un film pour « Mes vidéos » : une image du premier plan et le texte qui passe dessus. Dessinée à l'écran, rien n'est écrit dans le Studio. */
import { kindOf, ofTrack, total, type Block, type Video } from './video';
import { drawText } from './videoDraw';

const LONG = 360, WAIT_MS = 8000;
/** L'instant qui résume le film : quand son premier texte est installé, sinon vers le premier tiers. Pur. */
export function thumbTime(v: Video): number {
  const end = total(v), text = ofTrack(v, 'texte').filter((b) => b.text && !b.model).sort((a, b) => a.start - b.start)[0];
  const t = text ? text.start + Math.min(text.dur * 0.6, 1.5) : end * 0.3; return Math.max(0, Math.min(t, end - 0.05));
}
const once = (el: HTMLElement, good: string): Promise<boolean> => new Promise((ok) => { const t = setTimeout(() => ok(false), WAIT_MS), end = (x: boolean) => () => { clearTimeout(t); ok(x); }; el.addEventListener(good, end(true), { once: true }); el.addEventListener('error', end(false), { once: true }); });

async function draw(ctx: CanvasRenderingContext2D, clip: Block, at: number, url: string): Promise<boolean> {
  const { width: W, height: H } = ctx.canvas, fit = (el: CanvasImageSource, w: number, h: number): boolean => {
    if (!w || !h) return false; const k = clip.fit === 'cover' ? Math.max(W / w, H / h) : Math.min(W / w, H / h); ctx.drawImage(el, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k); return true;
  };
  if (kindOf(clip.src) === 'image') { const img = new Image(); const seen = once(img, 'load'); img.src = url; return (await seen) && fit(img, img.naturalWidth, img.naturalHeight); }
  const el = document.createElement('video'); el.muted = true; el.preload = 'auto';
  try {
    const open = once(el, 'loadeddata'); el.src = url; if (!(await open)) return false;
    const there = once(el, 'seeked'); el.currentTime = Math.min(clip.from + at * clip.speed, Math.max(0, (el.duration || 0) - 0.1)); return (await there) && fit(el, el.videoWidth, el.videoHeight);
  } finally { el.removeAttribute('src'); el.load(); }
}
/** Rien à montrer (film vide, plan uni sans texte, fichier illisible) : pas d'image, la carte garde le nom du film. */
export async function filmThumb(v: Video, urlOf: (rel: string) => Promise<string>): Promise<HTMLCanvasElement | null> {
  if (!total(v)) return null;
  const c = document.createElement('canvas'), k = LONG / Math.max(v.w, v.h); c.width = Math.round(v.w * k); c.height = Math.round(v.h * k);
  const ctx = c.getContext('2d'); if (!ctx) return null;
  const t = thumbTime(v), on = (b: Block): boolean => t >= b.start && t < b.start + b.dur, clip = ofTrack(v, 'video').find(on);
  ctx.fillStyle = clip && !clip.src ? clip.fill : '#000'; ctx.fillRect(0, 0, c.width, c.height);
  let seen = clip?.src ? await draw(ctx, clip, t - clip.start, await urlOf(clip.src)) : false;
  for (const b of ofTrack(v, 'texte')) if (on(b) && b.text && !b.model && !b.img) { drawText(ctx, b, c.width, c.height); seen = true; }
  return seen ? c : null;
}
