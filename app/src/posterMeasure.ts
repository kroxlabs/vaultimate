/** Mesures d'une affiche : des chiffres, jamais une impression. Fonctions pures (la hauteur réelle d'un texte,
 *  qui demande un canevas, est fournie par l'appelant). Lot 1 : texte lisible (taille, contraste), débordements, chevauchements. */
import type { PLayer } from './poster';

export interface Shown { w: number; h: number; bg: string; layers: PLayer[] }
export interface Box { x: number; y: number; w: number; h: number }
export interface TextMeasure { tag: string; text: string; sizePx: number; sizePct: number; contrast: number | null; over: string; box: Box }
export interface Overflow { tag: string; kind: 'frame' | 'box'; detail: string }
export interface Overlap { a: string; b: string; kind: 'texte-texte' | 'texte-cache'; areaPct: number }
export interface Measures { texts: TextMeasure[]; overflows: Overflow[]; overlaps: Overlap[] }

const name = (l: PLayer): string => (l.tag ? `#${l.tag}` : `(${l.type} ${l.id})`);
const round = (n: number, d = 2): number => Math.round(n * 10 ** d) / 10 ** d;

function rgb(hex: string): [number, number, number] { return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]; }
function lum(c: [number, number, number]): number {
  const f = (v: number): number => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
/** Rapport de contraste WCAG entre deux couleurs '#rrggbb' (1 à 21). */
export function contrastRatio(a: string, b: string): number {
  const la = lum(rgb(a)), lb = lum(rgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function mix(top: string, bottom: string, alpha: number): string {
  const t = rgb(top), b = rgb(bottom);
  return '#' + t.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('');
}
const inter = (a: Box, b: Box): number => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const contains = (outer: Box, inner: Box): boolean => outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;

/** Fond uni sous un texte : la couleur, ou null quand elle n'est pas connue (image dessous, forme à moitié recouverte, forme transparente). */
function solidUnder(p: Shown, i: number, box: Box, boxes: Box[]): string | null {
  let bg = p.bg;
  for (let j = 0; j < i; j++) {
    const l = p.layers[j]; const lb = boxes[j];
    if (inter(lb, box) <= 0) continue;
    if (l.type === 'image') return null;
    if (l.type === 'rect') {
      if (!contains(lb, box) || l.opacity < 1) return null;
      bg = l.fill;
    } else return null; // un texte sous un texte : fond incertain
  }
  return bg;
}

/** `textH(l)` : hauteur réelle (px de l'affiche) qu'un texte occupe une fois renvoyé à la ligne. */
export function measurePoster(p: Shown, textH: (l: PLayer) => number): Measures {
  const boxes: Box[] = p.layers.map((l) => ({ x: l.x, y: l.y, w: l.w, h: l.type === 'text' ? Math.max(textH(l), 0) : l.h }));
  const out: Measures = { texts: [], overflows: [], overlaps: [] };
  p.layers.forEach((l, i) => {
    const b = boxes[i];
    if (l.type === 'text') {
      const under = solidUnder(p, i, b, boxes);
      const fg = under && l.opacity < 1 ? mix(l.color, under, Math.max(0, l.opacity)) : l.color;
      out.texts.push({ tag: name(l), text: l.text.slice(0, 40), sizePx: l.size, sizePct: round((l.size / p.h) * 100), contrast: under ? round(contrastRatio(fg, under)) : null, over: under ?? 'inconnu (image ou forme partielle dessous)', box: b });
      if (b.h > l.h + 1) out.overflows.push({ tag: name(l), kind: 'box', detail: `le texte a besoin de ${Math.round(b.h)} px de haut mais sa boîte en fait ${Math.round(l.h)}` });
      const side = [b.x < 0 ? `${Math.round(-b.x)} px à gauche` : '', b.y < 0 ? `${Math.round(-b.y)} px en haut` : '', b.x + b.w > p.w ? `${Math.round(b.x + b.w - p.w)} px à droite` : '', b.y + b.h > p.h ? `${Math.round(b.y + b.h - p.h)} px en bas` : ''].filter(Boolean);
      if (side.length) out.overflows.push({ tag: name(l), kind: 'frame', detail: `dépasse du cadre : ${side.join(', ')}` });
    } else if (b.x >= p.w || b.y >= p.h || b.x + b.w <= 0 || b.y + b.h <= 0) {
      out.overflows.push({ tag: name(l), kind: 'frame', detail: 'entièrement hors du cadre' });
    }
  });
  const total = p.w * p.h;
  p.layers.forEach((l, i) => {
    if (l.type !== 'text') return;
    for (let j = 0; j < p.layers.length; j++) {
      if (j === i) continue;
      const o = p.layers[j]; const a = inter(boxes[i], boxes[j]);
      if (a <= 0) continue;
      if (o.type === 'text' && j > i) out.overlaps.push({ a: name(l), b: name(o), kind: 'texte-texte', areaPct: round((a / total) * 100) });
      // Un calque plein posé PAR-DESSUS le texte le cache.
      else if (o.type !== 'text' && j > i && o.opacity >= 0.9) out.overlaps.push({ a: name(l), b: name(o), kind: 'texte-cache', areaPct: round((a / total) * 100) });
    }
  });
  return out;
}

export function measuresText(m: Measures, p: { w: number; h: number }): string {
  const t = m.texts.map((x) => `${x.tag} "${x.text}": size ${x.sizePx}px = ${x.sizePct}% of the height; contrast ${x.contrast === null ? 'unknown (not a solid background)' : `${x.contrast}:1 on ${x.over}`}`);
  const o = m.overflows.map((x) => `${x.tag}: ${x.detail}`);
  const v = m.overlaps.map((x) => `${x.a} / ${x.b}: ${x.kind === 'texte-texte' ? 'two texts overlap' : 'a layer in front hides part of the text'}, ${x.areaPct}% of the poster`);
  return [`Measures for ${p.w}x${p.h} (numbers, no opinion):`, 'TEXT', ...(t.length ? t : ['(no text)']), 'OVERFLOWS', ...(o.length ? o : ['none']), 'OVERLAPS', ...(v.length ? v : ['none'])].join('\n');
}
