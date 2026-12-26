/** Aperçu de l'étalonnage et des effets sur le rythme : les mêmes réglages que l'export, calculés pour le dessin du canvas.
 *  Pur. C'est une approche de ce que fera ffmpeg (mêmes formules, pas les mêmes pixels) : la netteté, la stabilisation, le flou de mouvement et le ralenti lissé ne sont montrés qu'à l'export. */
import type { Grade } from './videoGrade';
import type { Beat } from './videoFx';

const lim = (x: number, lo: number, hi: number, d: number): number => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
/** Les réglages bornés comme à l'export (`grade_filter`, côté Rust). */
function bounded(g: Grade): { b: number; ct: number; sa: number; ga: number; w: number; vg: number; gr: number } {
  return { b: lim(g.brightness, -0.4, 0.4, 0), ct: lim(g.contrast, 0.5, 1.8, 1), sa: lim(g.saturation, 0, 2.5, 1), ga: lim(g.gamma, 0.6, 1.6, 1), w: lim(g.warmth, -1, 1, 0), vg: lim(g.vignette, 0, 1, 0), gr: lim(g.grain, 0, 1, 0) };
}
/** Le chaud et le froid : `colorbalance` de l'export pousse le rouge et tire le bleu de 6 à 12 % ; en moyenne 9 %. */
const WARM_SHIFT = 0.09;
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Un réglage qui ne change rien à l'image (hors vignette et grain, dessinés à part). */
export const isColorNeutral = (g: Grade): boolean => { const x = bounded(g); return x.b === 0 && x.ct === 1 && x.sa === 1 && x.ga === 1 && x.w === 0; };

/** Matrice 4×5 de `feColorMatrix` (valeurs 0 à 1, par ligne R, G, B, A) : saturation, contraste autour du gris moyen, luminosité, chaleur. */
export function gradeMatrix(g: Grade): number[] {
  const { b, ct, sa, w } = bounded(g), shift = WARM_SHIFT * w;
  const row = (i: 0 | 1 | 2): number[] => {
    const sat = [0, 1, 2].map((j) => (1 - sa) * LUMA[j]! + (i === j ? sa : 0));
    const off = 0.5 * (1 - ct) + b + (i === 0 ? shift : i === 2 ? -shift : 0);
    return [...sat.map((s) => s * ct), 0, off];
  };
  return [...row(0), ...row(1), ...row(2), 0, 0, 0, 1, 0];
}
/** Exposant de la courbe de gamma de l'export (`eq=gamma` : sortie = entrée^(1/gamma)). */
export const gradeExponent = (g: Grade): number => 1 / bounded(g).ga;

/** Ce que la matrice et le gamma font à une couleur (0 à 1) : sert aux tests, et montre en clair ce que verra l'aperçu. */
export function gradeRgb(rgb: [number, number, number], g: Grade): [number, number, number] {
  const m = gradeMatrix(g), e = gradeExponent(g);
  return [0, 1, 2].map((i) => {
    const v = m[i * 5]! * rgb[0] + m[i * 5 + 1]! * rgb[1] + m[i * 5 + 2]! * rgb[2] + m[i * 5 + 4]!;
    return Math.pow(Math.min(1, Math.max(0, v)), e);
  }) as [number, number, number];
}
/** Le filtre SVG de l'étalonnage, à poser dans la page et à nommer dans `ctx.filter = url(#id)` ; `null` si les couleurs ne changent pas. */
export function gradeSvg(id: string, g: Grade): string | null {
  if (isColorNeutral(g)) return null;
  const e = gradeExponent(g).toFixed(4), fn = (c: string): string => `<feFunc${c} type="gamma" amplitude="1" exponent="${e}" offset="0"/>`;
  return `<filter id="${id}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%"><feColorMatrix type="matrix" values="${gradeMatrix(g).map((v) => Math.round(v * 10000) / 10000).join(' ')}"/><feComponentTransfer>${fn('R')}${fn('G')}${fn('B')}</feComponentTransfer></filter>`;
}
/** Force du vignettage au coin (0 à 1 de noir) ; le centre reste intact jusqu'à `VIGNETTE_FROM` du rayon. */
export const vignetteAlpha = (g: Grade): number => Math.round(0.85 * bounded(g).vg * 1000) / 1000;
export const VIGNETTE_FROM = 0.35;
/** Force du grain (opacité de la trame de bruit). */
export const grainAlpha = (g: Grade): number => Math.round(0.35 * bounded(g).gr * 1000) / 1000;

/** Ce que les effets sur le rythme font au plan à un instant : zoom (pulsation, ou 1,05 fixe pour la secousse), décalage en parts du cadre, éclair ajouté à la luminosité. */
export interface FxFrame { zoom: number; dx: number; dy: number; flash: number }
/** `at` : secondes depuis le début du plan ; `filmT` : instant du film. Mêmes formules que `fx_filters` (côté Rust) : u = temps depuis le dernier temps fort. */
export function beatFxAt(kinds: readonly string[], beat: Beat | undefined, filmT: number, at: number, amount = 1): FxFrame {
  const out: FxFrame = { zoom: 1, dx: 0, dy: 0, flash: 0 };
  if (!beat || !kinds.length) return out;
  const a = lim(amount, 0.2, 2, 1), every = [1, 2, 4, 8].includes(beat.every) ? beat.every : 1, period = (60 / lim(beat.bpm, 40, 220, 120)) * every;
  const u = (((filmT - beat.first) % period) + period) % period;
  for (const k of kinds.slice(0, 3)) {
    if (k === 'pulse') out.zoom *= 1 + 0.06 * a * Math.exp(-6 * u);
    else if (k === 'flash') out.flash += 0.2 * a * Math.exp(-7 * u);
    else if (k === 'shake') { const s = 0.012 * a * Math.exp(-8 * u); out.zoom *= 1.05; out.dx += s * Math.sin(70 * at); out.dy += s * Math.cos(63 * at); }
  }
  return out;
}
