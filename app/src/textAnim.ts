/** Animation d'entrée des textes (« flou vers net, mot par mot ») : calculs purs, partagés par l'aperçu et l'export.
 *  Un mot est décrit par son instant de début ; son état à l'instant t (opacité, flou, montée) vient de la courbe de l'élément.
 *  Ni écran ni disque : le dessin est dans videoDraw.ts, qui n'utilise que ces fonctions. */
import { ease, enterOf, findElement, type Enter, type TexteSpec } from './elements';

/** Images par seconde des bandes animées de l'export (celles du film). */
export const ANIM_FPS = 30;
/** Un mot d'un bloc texte avec son instant de début (secondes, sur la ligne de temps du film). */
export interface TimedWord { w: string; t: number }
/** [[plusieurs mots]] : chaque mot porte sa marque, pour que la ligne puisse se couper entre eux. */
export const spread = (text: string): string => text.replace(/\[\[([^\[\]\n]* [^\[\]\n]*)\]\]/g, (_, w: string) => w.split(' ').filter(Boolean).map((x) => `[[${x}]]`).join(' '));
/** Texte découpé comme le dessin le fait : par espaces, [[mot]] compris comme un seul mot. */
export const tokenize = (text: string): string[] => spread(text).split('\n').flatMap((l) => l.split(' ').filter((x) => x !== '')).map((w) => w.replace(/\[\[(.+?)\]\]/g, '$1'));

/** Cette animation d'élément se joue mot par mot dans le dessin (et non comme un fondu du bloc entier). */
export const isWordAnim = (en: Enter | undefined): en is Enter => !!en && en.kind !== 'monte' && en.kind !== 'fondu';
/** L'entrée d'un bloc quand elle se dessine mot par mot (ou avec une mise en valeur qui se trace). Un texte sur fond plein entre d'un seul tenant (`whole`), sauf dans les films d'avant. */
export function wordAnimOf(b: { el: string; in: string; bg: string; whole?: boolean }): Enter | undefined {
  if (!b.el || (b.bg && b.whole) || (b.in !== 'fade' && b.in !== 'slide-up')) return undefined;
  const e = findElement(b.el), en = enterOf(e); if (!e || e.type === 'verre' || !en) return undefined;
  return isWordAnim(en) || (e.type === 'texte' && (e.spec as TexteSpec).mark) ? en : undefined;
}

/** Instants de début de chaque mot. Avec une liste de mots horodatés de même longueur : ces instants (jamais avant le bloc).
 *  Sans horodatage (ou nombre différent) : répartition régulière, un mot tous les `stagger` secondes depuis le début du bloc. */
export function wordStarts(block: { start: number; dur: number; words?: TimedWord[] }, n: number, en: Enter, lines?: number[]): number[] {
  const w = block.words;
  if (en.kind === 'lignes') return Array.from({ length: n }, (_, i) => block.start + (lines?.[i] ?? i) * en.stagger);
  if (w && en.kind !== 'compteur' && w.length === n && n > 0) return w.map((x) => Math.max(block.start, x.t));
  // 'flou' (bloc entier) : tous les mots en même temps ; 'flou-mot' sans horodatage : régulier
  const step = en.kind === 'flou-mot' || en.kind === 'rideau' ? Math.max(0, en.stagger) : 0;
  return Array.from({ length: n }, (_, i) => block.start + i * step);
}

export interface WordState { alpha: number; blur: number; dy: number; /** part du mot encore cachée sous son bord (rideau) */ hidden?: number; /** avancement d'un chiffre qui défile */ count?: number }
/** Flou en pixels arrondi au demi-pixel : peu de niveaux différents, donc des mots flous mis en mémoire et réutilisés (aperçu et export identiques). */
export const quantBlur = (b: number): number => (b < 0.25 ? 0 : Math.round(b * 2) / 2);
/** État d'un mot à l'instant t. `k` = échelle (côté court de l'image / 1080) : flou et montée sont décrits pour une image de 1080 px. */
export function wordState(en: Enter, start: number, t: number, k: number): WordState {
  if (t < start) return { alpha: 0, blur: quantBlur(en.blur * k), dy: en.rise * k };
  const u = Math.max(0, Math.min(1, (t - start) / en.dur)), p = ease(en.curve, u);
  if (en.kind === 'rideau') return { alpha: 1, blur: 0, dy: 0, hidden: 1 - p };
  if (en.kind === 'compteur') return { alpha: Math.min(1, u * 5), blur: 0, dy: 0, count: p };
  return { alpha: p, blur: quantBlur(en.blur * (1 - p) * k), dy: en.rise * (1 - p) * k };
}
/** Le chiffre d'un texte à l'avancement p : même écriture qu'à la fin (espaces des milliers, décimales, signes autour). */
export function countText(text: string, p: number): string {
  if (p >= 1) return text;
  return text.replace(/\d+(?:[ \u00a0\u202f.]\d{3})*(?:[.,]\d+)?/, (m) => {
    const dec = /[.,](\d+)$/.exec(m), decimals = dec && (dec[1]!.length !== 3 || dec[0]![0] === ',') ? dec[1]!.length : 0, whole = decimals ? m.slice(0, -decimals - 1) : m, sep = /[^\d]/.exec(whole)?.[0] ?? '';
    const v = (Number(whole.replace(/\D/g, '')) + (decimals ? Number(`0.${dec![1]}`) : 0)) * Math.max(0, p), [i, d] = v.toFixed(decimals).split('.');
    return i!.replace(/\B(?=(\d{3})+$)/g, sep) + (decimals ? dec![0]![0] + d! : '');
  });
}
/** La mise en valeur se trace juste après l'arrivée de son premier mot. */
export const markTime = (en: Enter, kind: 'trait' | 'bloc'): { delay: number; dur: number } => ({ delay: kind === 'trait' ? en.dur * 0.5 : 0, dur: Math.max(0.35, en.dur * 0.9) });
/** Nombre d'images d'une bande de mot : du début du mot jusqu'à la fin de son animation (+ une image nette). */
export const animFrames = (en: Enter, fps = ANIM_FPS): number => Math.max(2, Math.ceil(en.dur * fps) + 1);

/** Flou gaussien approché (trois passes de boîte) sur des pixels RGBA non prémultipliés, comme `ImageData`.
 *  Le calcul se fait en alpha prémultiplié : le bord d'un mot ne prend pas de frange sombre. Pur et déterministe. */
export function blurRGBA(src: Uint8ClampedArray, w: number, h: number, sigma: number): Uint8ClampedArray {
  const n = w * h, buf = new Float32Array(n * 4), tmp = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { const a = src[i * 4 + 3] / 255; buf[i * 4] = src[i * 4] * a; buf[i * 4 + 1] = src[i * 4 + 1] * a; buf[i * 4 + 2] = src[i * 4 + 2] * a; buf[i * 4 + 3] = src[i * 4 + 3]; }
  if (sigma > 0.01) for (const r of boxRadii(sigma)) { boxPass(buf, tmp, w, h, r, true); boxPass(tmp, buf, w, h, r, false); }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const a = buf[i * 4 + 3] / 255;
    if (a <= 0.0005) continue;
    out[i * 4] = buf[i * 4] / a; out[i * 4 + 1] = buf[i * 4 + 1] / a; out[i * 4 + 2] = buf[i * 4 + 2] / a; out[i * 4 + 3] = buf[i * 4 + 3];
  }
  return out;
}
/** Rayons des trois boîtes dont l'enchaînement approche une gaussienne d'écart-type `sigma` (méthode classique). */
export function boxRadii(sigma: number): number[] {
  const n = 3, wi = Math.sqrt((12 * sigma * sigma) / n + 1), wl0 = Math.floor(wi), wl = wl0 % 2 === 0 ? wl0 - 1 : wl0, wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  return Array.from({ length: n }, (_, i) => Math.max(0, ((i < m ? wl : wu) - 1) / 2));
}
function boxPass(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, horizontal: boolean): void {
  const len = horizontal ? w : h, lines = horizontal ? h : w, step = horizontal ? 4 : w * 4, lineStep = horizontal ? w * 4 : 4, size = 2 * r + 1;
  for (let l = 0; l < lines; l++) {
    const base = l * lineStep;
    for (let c = 0; c < 4; c++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += src[base + Math.min(len - 1, Math.max(0, i)) * step + c];
      for (let i = 0; i < len; i++) {
        dst[base + i * step + c] = acc / size;
        const add = Math.min(len - 1, i + r + 1), sub = Math.max(0, i - r);
        acc += src[base + add * step + c] - src[base + sub * step + c];
      }
    }
  }
}
