/** Aperçu vivant d'un élément : le MÊME dessin que le film (drawText), joué au survol ou à la demande. Rien n'est écrit sur le disque. */
import { t as say } from './i18n';
import { changeSpec, cssFamily, ease, elementDefaults, findElement, setTrial, TRIAL, type Element, type TexteSpec, type TransSpec, type VerreSpec } from './elements';
import { block } from './video';
import { drawText } from './videoDraw';

const HOLD = 1.1;
/** Durée d'un passage de l'aperçu : l'arrivée, puis un temps pour lire. */
function length(e: Element): number {
  const s = e.spec as Partial<TexteSpec & TransSpec>, en = s.enter; if (e.type === 'transition') return 0.5 + (s.dur ?? 0.4) + 0.5;
  return (en ? en.dur * 2 + en.stagger * 8 : 0.4) + HOLD;
}
function scene(ctx: CanvasRenderingContext2D, W: number, H: number, light: boolean): void {
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, light ? '#F4F4F5' : '#1B1B20'); g.addColorStop(1, light ? '#C9C9D1' : '#050507'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}
/** Une fausse capture : assez pour juger un cadre ou un passage, sans aucune vraie donnée. */
function screenshot(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, light: boolean): void {
  ctx.fillStyle = light ? '#FFFFFF' : '#26262C'; ctx.fillRect(x, y, w, h); ctx.fillStyle = light ? '#D9D9DF' : '#3C3C45';
  for (let i = 0; i < 4; i++) ctx.fillRect(x + w * 0.08, y + h * (0.16 + i * 0.19), w * [0.36, 0.78, 0.66, 0.5][i]!, h * 0.07);
}
function paint(cv: HTMLCanvasElement, e: Element, t: number, card: boolean): void {
  const ctx = cv.getContext('2d'); if (!ctx) return; const W = cv.width, H = cv.height, k = Math.min(W, H) / 1080;
  scene(ctx, W, H, false);
  if (e.type === 'transition') {
    const s = e.spec as TransSpec, p = Math.max(0, Math.min(1, (t - 0.5) / s.dur)), q = ease(s.curve, p), one = (): void => screenshot(ctx, 0, 0, W, H, false), two = (): void => screenshot(ctx, 0, 0, W, H, true);
    ctx.save();
    if (s.kind === 'noir') { (p < 0.5 ? one : two)(); ctx.globalAlpha = 1 - Math.abs(p - 0.5) * 2; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
    else if (s.kind === 'glisse') { one(); ctx.beginPath(); ctx.rect(W * (1 - p), 0, W * p, H); ctx.clip(); two(); }
    else { const px = s.kind === 'flou' ? s.radius * k * 2 * Math.sin(Math.PI * q) : 0; if (px > 0.3) ctx.filter = `blur(${px}px)`; one(); ctx.globalAlpha = q; two(); }
    ctx.restore(); return;
  }
  if (e.type === 'verre' && e.category === 'Cadres') {
    const g = e.spec as VerreSpec, m = g.inset * W, h = H - m * 2, r = g.radius * k * 2; ctx.save(); ctx.shadowColor = g.shadow.color; ctx.shadowBlur = g.shadow.blur * k; ctx.shadowOffsetY = g.shadow.y * k; ctx.beginPath(); ctx.roundRect(m, m, W - m * 2, h, r); ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.roundRect(m, m, W - m * 2, h, r); ctx.clip(); screenshot(ctx, m, m, W - m * 2, h, true); ctx.restore(); return;
  }
  if (e.type === 'son') return;
  const b = block({ ...elementDefaults(e), id: 'essai', track: 'texte', text: say(e.sample || 'Une phrase courte'), start: 0, dur: 60, y: 0.5, whole: true });
  // Sur une petite carte, un texte discret serait illisible : il est montré plus grand, le grand aperçu garde la vraie taille.
  if (card) b.size = Math.max(b.size, e.type === 'verre' ? 0.1 : 0.125);
  if (e.type === 'verre') screenshot(ctx, W * 0.08, H * 0.12, W * 0.84, H * 0.76, false);
  const en = (e.spec as VerreSpec).enter, whole = e.type === 'verre' || b.bg;
  const p = whole && en ? ease(en.curve, Math.min(1, t / en.dur)) : 1;
  ctx.save(); ctx.globalAlpha = p; if (en && whole) ctx.translate(0, en.rise * k * (1 - p)); drawText(ctx, b, W, H, { t, backdrop: true }); ctx.restore();
}

export interface Tune { name: string; changes: Record<string, unknown> }
/** Les réglages du panneau, tels quels. */
export function readTune(form: HTMLElement): Tune {
  const changes: Record<string, unknown> = {}; let name = '';
  for (const i of form.querySelectorAll<HTMLInputElement>('[data-tune]')) { const k = i.dataset.tune!; if (k === 'name') name = i.value.trim(); else changes[k] = i.type === 'color' ? i.value : Number(i.value); }
  return { name, changes };
}
const running = new WeakMap<HTMLCanvasElement, number>();
function play(cv: HTMLCanvasElement, get: () => Element | undefined, still: boolean): void {
  cancelAnimationFrame(running.get(cv) ?? 0);
  const box = cv.getBoundingClientRect(), r = window.devicePixelRatio || 1, w = Math.max(2, Math.round(box.width * r)), h = Math.max(2, Math.round(box.height * r)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const calm = still || window.matchMedia('(prefers-reduced-motion: reduce)').matches; let t0 = 0;
  const frame = (now: number): void => {
    if (!cv.isConnected) return; const e = get(); if (!e) return; t0 ||= now; const end = length(e), t = calm ? (e.type === 'transition' ? 0.5 + (e.spec as TransSpec).dur * 0.3 : end) : (now - t0) / 1000;
    paint(cv, e, t, !('elLive' in cv.dataset)); if (!calm && t < end) running.set(cv, requestAnimationFrame(frame));
  };
  running.set(cv, requestAnimationFrame(frame));
}
/** Dessine tous les aperçus d'une zone. Les cartes jouent au survol et au clavier ; le grand aperçu joue tout de suite et suit les réglages. */
export function mountElements(root: ParentNode, replay = false): void {
  const all = [...root.querySelectorAll<HTMLCanvasElement>('canvas[data-el-canvas]')], fonts = new Set<string>();
  for (const cv of all) {
    const e = findElement(cv.dataset.elCanvas), f = e && ((e.spec as Partial<TexteSpec>).font ?? (e.spec as Partial<VerreSpec>).label?.font); if (f) fonts.add(`${f.weight} 24px "${cssFamily(f.family)}"`);
    const form = cv.closest('[data-el-stage]')?.querySelector<HTMLElement>('[data-el-tune-form]');
    const tuned = (): Element | undefined => { if (!form || !e) return e; const spec = changeSpec(e, readTune(form).changes); if (typeof spec === 'string') return e; const t = { ...e, id: TRIAL, spec: spec as unknown as Element['spec'] }; setTrial(t); return t; };
    const live = 'elLive' in cv.dataset;
    if (!cv.dataset.elReady) {
      cv.dataset.elReady = '1'; const card = cv.closest('button');
      card?.addEventListener('pointerenter', () => play(cv, tuned, false)); card?.addEventListener('focus', () => { if (card.matches(':focus-visible')) play(cv, tuned, false); });
      form?.addEventListener('input', () => { for (const o of form.querySelectorAll<HTMLOutputElement>('output[data-for]')) { const i = form.querySelector<HTMLInputElement>(`[data-tune="${o.dataset.for}"]`); if (i) o.textContent = tuneLabel(o.dataset.for!, Number(i.value)); } play(cv, tuned, false); });
    }
    play(cv, tuned, !(live || replay));
  }
  // Les polices arrivent après le premier dessin : on redessine une fois qu'elles sont là.
  void Promise.all([...fonts].filter((f) => !document.fonts.check(f)).map((f) => document.fonts.load(f))).then((l) => { if (l.length) for (const cv of all) if (!('elLive' in cv.dataset)) play(cv, () => findElement(cv.dataset.elCanvas), true); }).catch(() => undefined);
}
export const tuneLabel = (k: string, v: number): string => (k === 'size' ? `${String(Math.round(v * 1000) / 10).replace('.', ',')} %` : `${v.toFixed(2).replace('.', ',')} s`);
