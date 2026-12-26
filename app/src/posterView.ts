/** `poster_view` : ce que l'IA demande de voir (partie pure : géométrie, légende, refus). Le dessin lui-même
 *  vient de posterDraw.ts (le même code que l'aperçu et l'export) et se fait dans l'éditeur, qui a un canevas. */
import { describe, type PLayer, type Poster } from './poster';

export const VIEW_MIN = 256, VIEW_MAX = 1536, VIEW_DEFAULT = 1024;

export interface Zoom { x: number; y: number; w: number; h: number }
export interface ViewPlan {
  poster: Poster; which: 'current' | 'pending';
  /** Ce qui est dessiné : le fond et les couches de la version regardée. */
  shown: { bg: string; layers: PLayer[] };
  /** Échelle (pixels de l'image par pixel de l'affiche) et décalage en pixels de l'affiche. */
  k: number; offX: number; offY: number;
  /** Taille de l'image de sortie et de l'affiche entière à cette échelle. */
  outW: number; outH: number; fullW: number; fullH: number;
  zoom?: Zoom;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Valide la demande et calcule la géométrie. Renvoie un texte d'erreur au lieu de lever. */
export function planView(list: Poster[], a: Record<string, unknown>): ViewPlan | string {
  const poster = list.find((p) => p.id === String(a.id ?? ''));
  if (!poster) return 'unknown poster id';
  const which = a.which === undefined || a.which === 'current' ? 'current' : a.which === 'pending' ? 'pending' : null;
  if (!which) return 'which must be "current" or "pending"';
  if (which === 'pending' && !poster.pending) return 'this poster has no pending proposal: use which "current"';
  const max = a.max === undefined ? VIEW_DEFAULT : num(a.max);
  if (max === undefined || max < VIEW_MIN || max > VIEW_MAX) return `max must be a number between ${VIEW_MIN} and ${VIEW_MAX}`;
  let zoom: Zoom | undefined;
  if (a.zoom !== undefined) {
    const z = a.zoom as Record<string, unknown> | null;
    const x = num(z?.x), y = num(z?.y), w = num(z?.w), h = num(z?.h);
    if (x === undefined || y === undefined || w === undefined || h === undefined) return 'zoom must be {x, y, w, h}, each a number from 0 to 1';
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.0000001 || y + h > 1.0000001) return 'zoom must stay inside the poster: x,y >= 0, w,h > 0, x+w <= 1, y+h <= 1';
    zoom = { x, y, w, h };
  }
  const regW = poster.w * (zoom?.w ?? 1), regH = poster.h * (zoom?.h ?? 1);
  const k = max / Math.max(regW, regH);
  const outW = Math.max(1, Math.round(regW * k)), outH = Math.max(1, Math.round(regH * k));
  const shown = which === 'pending' ? { bg: poster.pending!.bg, layers: poster.pending!.layers } : { bg: poster.bg, layers: poster.layers };
  return { poster, which, shown, k, offX: poster.w * (zoom?.x ?? 0), offY: poster.h * (zoom?.y ?? 0), outW, outH, fullW: Math.round(poster.w * k), fullH: Math.round(poster.h * k), zoom };
}

/** Légende texte : ce qui est montré, et la description des couches (repli d'un agent qui ne lit pas les images). */
export function viewCaption(v: ViewPlan, file?: string): string {
  const p = v.poster;
  const head = `Poster "${p.name}" (${p.w}x${p.h}), ${v.which === 'pending' ? `the PROPOSAL by ${p.pending!.by} (not accepted yet)` : 'the current version'}. Image ${v.outW}x${v.outH}px, scale ${v.k.toFixed(3)}${v.zoom ? `, zoom on x=${v.zoom.x} y=${v.zoom.y} w=${v.zoom.w} h=${v.zoom.h} of the poster` : ', whole poster'}.`;
  const saved = file ? `\nSaved as ${file} in the vault (open it if you cannot read images in tool results).` : '';
  return `${head}${saved}\nBackground ${v.shown.bg}. Layers, back to front:\n${v.shown.layers.map(describe).join('\n') || 'empty'}`;
}

/** Nom du fichier de la vue : sans donnée personnelle, lié à l'affiche seulement. */
export const viewFileName = (p: Poster, which: string, now: number): string => `vue-${p.id.replace(/[^a-z0-9]/gi, '').slice(0, 12)}-${which}-${now.toString(36)}.png`;
