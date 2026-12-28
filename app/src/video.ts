/** Montage vidéo : trois pistes de blocs étiquetés. Pur (ni écran ni disque).
 *  La piste vidéo se suit sans trou ; textes et sons se placent librement.
 *  Une IA modifie le montage directement (`video_edit`) ; l'utilisateur peut tout annuler. */

import { diffVideos } from './videoDiff';
import { measureVideo, videoMeasuresText } from './videoMeasure';
import { deliveryText, isNetwork, NETWORKS } from './networks';
import { badFx, cleanFx, nearestBeat, parseBeat, type Beat } from './videoFx';
import { bannedOp } from './bans';
import { badGrade, forRender, gradeLabel, gradeOf, isNeutral, NEUTRAL, type Grade } from './videoGrade';
import { captionBlocks, CAPTION_TAG, parseWords } from './videoCaptions';
import type { CaptionBand } from './videoDraw';
import { mediaListText, type MediaInfo } from './mediaList';
import { elementDefaults, elementNotes, elementsHint, enterOf, ease, findElement, fitsTrack, parseEase, trackOf, type Curve, type VerreSpec } from './elements';
import { ANIM_FPS, isWordAnim, wordAnimOf, type TimedWord } from './textAnim';

export type Track = 'texte' | 'video' | 'son';
export const ANIMS = [['none', 'Aucune'], ['fade', 'Fondu'], ['slide-up', 'Monte'], ['slide-down', 'Descend'], ['slide-left', 'Vers la gauche'], ['slide-right', 'Vers la droite'], ['pop', 'Jaillit'], ['zoom', 'Zoom doux']] as const;
export type Anim = (typeof ANIMS)[number][0];

/** Une étape d'un mouvement de caméra sur un plan : `t` de 0 (début) à 1 (fin), `zoom` ≥ 1, `x`/`y` de -1 à 1 (dans la marge laissée par le zoom), `rot` en degrés. */
export interface Key { t: number; zoom: number; x: number; y: number; rot: number; /** courbe d'accélération entre cette étape et la suivante (absente : adoucissement d'origine) */ ease?: Curve }
const k = (t: number, zoom: number, x = 0, y = 0, rot = 0, easing?: Curve): Key => (easing ? { t, zoom, x, y, rot, ease: easing } : { t, zoom, x, y, rot });
/** Mouvements de la bibliothèque. Une IA peut aussi écrire ses propres étapes. */
export const MOTIONS: { id: string; label: string; keys: Key[] }[] = [
  { id: 'aucun', label: 'Fixe', keys: [] },
  { id: 'zoom-avant', label: 'Zoom avant', keys: [k(0, 1), k(1, 1.22)] },
  { id: 'zoom-arriere', label: 'Zoom arrière', keys: [k(0, 1.22), k(1, 1)] },
  { id: 'pano-gauche', label: 'Vers la gauche', keys: [k(0, 1.2, 1), k(1, 1.2, -1)] },
  { id: 'pano-droite', label: 'Vers la droite', keys: [k(0, 1.2, -1), k(1, 1.2, 1)] },
  { id: 'pano-haut', label: 'Vers le haut', keys: [k(0, 1.2, 0, 1), k(1, 1.2, 0, -1)] },
  { id: 'pano-bas', label: 'Vers le bas', keys: [k(0, 1.2, 0, -1), k(1, 1.2, 0, 1)] },
  { id: 'impact', label: 'Coup de zoom', keys: [k(0, 1), k(0.15, 1.3), k(0.3, 1.16), k(1, 1.2)] },
  { id: 'bascule', label: 'Bascule', keys: [k(0, 1.18, 0, 0, -2.5), k(1, 1.18, 0, 0, 2.5)] },
  { id: 'respiration', label: 'Respiration', keys: [k(0, 1.04), k(0.5, 1.14), k(1, 1.04)] },
];
/** Passages d'un plan au suivant (noms des fondus de ffmpeg). */
export const TRANSITIONS = [
  ['', 'Coupe franche'], ['fade', 'Fondu'], ['dissolve', 'Dissolution'], ['fadeblack', 'Par le noir'], ['fadewhite', 'Flash'],
  ['slideleft', 'Glisse à gauche'], ['slideright', 'Glisse à droite'], ['slideup', 'Glisse en haut'], ['slidedown', 'Glisse en bas'],
  ['wipeleft', 'Balayage'], ['smoothleft', 'Balayage doux'], ['circleopen', 'Cercle ouvrant'], ['circleclose', 'Cercle fermant'], ['zoomin', 'Plongeon'], ['pixelize', 'Pixels'], ['radial', 'Horloge'], ['flou', 'Flou'],
] as const;
export const TRANS_S = 0.5;
export function motionKeys(v: unknown): Key[] {
  if (typeof v === 'string') return (MOTIONS.find((m) => m.id === v)?.keys ?? []).map((x) => ({ ...x }));
  if (!Array.isArray(v)) return [];
  const keys = v.slice(0, 8).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => { const e = parseEase(x.ease); return k(num(x.t, 0, 1, 0), num(x.zoom, 1, 5, 1), num(x.x, -1, 1, 0), num(x.y, -1, 1, 0), num(x.rot, -45, 45, 0), e === 'bad' ? undefined : e); })
    .sort((a, b) => a.t - b.t);
  return keys.filter((x, i) => !i || x.t - keys[i - 1].t >= 0.01);
}
/** Position de la caméra à l'instant `u` (0 à 1) du plan, avec un départ et une arrivée en douceur entre deux étapes. */
export function motionAt(keys: Key[], u: number): Key {
  if (!keys.length) return k(u, 1);
  if (u <= keys[0].t) return keys[0];
  const last = keys[keys.length - 1];
  if (u >= last.t) return last;
  const i = keys.findIndex((x) => x.t > u), a = keys[i - 1], b = keys[i];
  const f = (u - a.t) / (b.t - a.t), e = a.ease ? ease(a.ease, f) : f * f * (3 - 2 * f), mix = (p: number, q: number): number => p + (q - p) * e;
  return k(u, mix(a.zoom, b.zoom), mix(a.x, b.x), mix(a.y, b.y), mix(a.rot, b.rot));
}
export const motionName = (keys: Key[]): string => (keys.length ? MOTIONS.find((m) => JSON.stringify(m.keys) === JSON.stringify(keys))?.id ?? 'perso' : 'aucun');
export interface Block {
  id: string; tag: string; track: Track; start: number; dur: number;
  /** média (chemin relatif au dossier) ; vide pour un fond uni ou un texte */
  src: string; from: number; speed: number; volume: number; fill: string;
  text: string; style: string; color: string; bg: string; y: number; size: number; in: Anim; out: Anim;
  /** plans seulement : mouvement de caméra, passage depuis le plan précédent (et sa durée), image entière ou plein cadre */
  motion: Key[]; transition: string; tdur: number; fit: 'contain' | 'cover';
  /** textes : couleur du mot mis en valeur ([[mot]]) ; vide = jaune */
  hl: string;
  /** Couleur des mots déjà dits d'une légende karaoké (vide : la couleur du texte). */
  past: string;
  /** plans seulement : effets sur le rythme du film (pulse, flash, shake) */
  fx: string[];
  /** Intensité des effets sur le rythme, 1 par défaut (absente quand elle vaut 1). */
  fxamount?: number;
  /** Profondeur de la baisse de la musique pendant ce plan, en dB (0 = elle ne baisse pas) ; absente : celle du film. */
  duckdepth?: number;
  /** plans seulement : étalonnage (couleurs, contraste, vignette, grain) */
  grade: Grade;
  /** Lien vers l'élément de la bibliothèque appliqué à ce bloc (id) ; vide = bloc libre. Le bloc reste entièrement modifiable. */
  el: string;
  /** textes : mots avec leur instant de début (secondes du film) pour l'animation mot par mot d'un élément ; absent = répartition régulière */
  words?: TimedWord[];
  /** texte sur fond plein, posé avec un élément : il entre d'un seul tenant. Absent des films d'avant la 0.2, qui gardent leur entrée mot par mot. */
  whole?: true;
  /** plans vidéo ou image : recadrage de la source, en parts de la source (x, y, l, h de 0 à 1) */
  crop?: Crop;
  /** transition « flou » : rayon (pixels d'une image de 1080) et courbe d'accélération */
  tradius?: number; tcurve?: Curve;
  /** plans vidéo : nettoyage de la voix du plan (0 à 1) : souffle retiré, graves coupés, niveau égalisé. Absent = son d'origine. */
  clean?: number;
  /** table de couleurs `.cube` du dossier du Studio, appliquée après l'étalonnage */
  lut?: string;
  /** intensité de la table de couleurs (0 à 1, absent = 1 : pleine force) */
  lutmix?: number;
  /** texte-calque : une IMAGE posée sur le film (détourée en PNG pour une parallaxe), au lieu d'un texte. x : centre horizontal (0..1), y (déjà là) : centre vertical, scale : largeur en part du film, opacity, drift : dérive sur toute la durée (parts de la largeur et de la hauteur du film) */
  /** scène 3D : un modèle du dossier du Studio qui tourne (spin degrés par seconde, tilt degrés d'élévation, dist = distance de cadrage) ; x, y, scale, opacity, drift comme une image */
  model?: string; spin?: number; tilt?: number; dist?: number; push?: number; anim?: number; light?: string; /** pose le modèle sur un sol invisible qui reçoit son ombre */ ground?: boolean; /** éclairage d'ambiance de type studio (reflets réalistes, 0 à 2) ; absent = éclairage simple */ env?: number; /** angle de départ de la caméra autour du modèle (degrés, 30 par défaut) */ az?: number; /** champ de vision en degrés (35 par défaut : 15 téléobjectif, 90 grand angle) */ fov?: number; /** les reflets tournent autour du modèle (degrés par seconde) */ envspin?: number; /** matière imposée (couleur, métal, rugosité, vernis, lueur, texture) */ mat?: Material; /** carte d'éclairage .hdr du dossier du Studio */ hdri?: string; /** la scène couvre tout le cadre du film (décor compris) au lieu d'un carré */ full?: boolean; /** décor : sol et fond */ stage?: Stage;
  img?: string; x?: number; scale?: number; opacity?: number; drift?: { x: number; y: number };
}
export interface Crop { x: number; y: number; w: number; h: number }
/** Un passage que l'utilisateur a surligné pour que son IA le retravaille. */
export interface Mark { id: string; tag: string; start: number; end: number; note: string; /** Réponse d'une IA (suggestion) : l'humain la voit sous le passage et décide. */ reply?: string }
/** Un passage retiré par un dérush : bornes dans la source, raison, et phrase pour l'écran. */
export interface Cut { id: string; src: string; from: number; to: number; why: string; note: string }
export interface Video { /** ce qu'un dérush a retiré, pour pouvoir le remettre */ cuts?: Cut[]; id: string; name: string; w: number; h: number; blocks: Block[]; marks?: Mark[]; /** Variante : id du film d'origine et nom de la variante (« B », « accroche question »…). */ variantOf?: string; label?: string; /** Musique et sons ajoutés baissent quand une voix (le son des plans) parle. */ duck?: boolean; /** Tempo du film : les effets des plans y sont calés. */ beat?: Beat; /** Normalisation du son à l'export (cible en LUFS, crête vraie maximale en dBTP). */ loudness?: Loudness; /** Direction artistique du produit (voir da.ts). */ da?: string; /** Ducking par piste : un bloc son désigné (la voix) fait baisser les autres sons. */ ducking?: Ducking }
export interface Loudness { lufs: number; peak: number }
export interface Ducking { voice: string; depth: number; attack: number; release: number; lift: number }

export const VFORMATS = [
  { id: 'vertical', label: 'Vertical', w: 1080, h: 1920 },
  { id: 'paysage', label: 'Paysage', w: 1920, h: 1080 },
  { id: 'carre', label: 'Carré', w: 1080, h: 1080 },
  { id: 'portrait', label: 'Portrait', w: 1080, h: 1350 },
];

const TALL_CAPTION = { y: 0.65, size: 0.065 };

/** `size` : part du petit côté ; `y` : centre vertical (0 en haut, 1 en bas) ; `bg` vide : pas de cartouche. */
export const STYLES = [
  { id: 'titre', label: 'Titre', size: 0.1, color: '#ffffff', bg: '', y: 0.42 },
  { id: 'accroche', label: 'Accroche', size: 0.085, color: '#0a0a0a', bg: '#ffd43b', y: 0.22 },
  { id: 'soustitre', label: 'Sous-titre', size: 0.05, color: '#ffffff', bg: '#000000', y: 0.8 },
  { id: 'bandeau', label: 'Bandeau', size: 0.045, color: '#ffffff', bg: '#ff7a1a', y: 0.7 },
  { id: 'bouton', label: 'Bouton', size: 0.05, color: '#0a0a0a', bg: '#ffffff', y: 0.88 },
];

let seq = 0;
export const uid = (p: string): string => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const num = (v: unknown, lo: number, hi: number, d: number): number => { const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN; return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const str = (v: unknown, max: number, d = ''): string => (typeof v === 'string' ? v.slice(0, max) : d);
const hex = (v: unknown, d: string): string => (typeof v === 'string' && (v === '' || /^#[0-9a-fA-F]{6}$/.test(v)) ? v : d);
const anim = (v: unknown, d: Anim): Anim => (ANIMS.some(([id]) => id === v) ? (v as Anim) : d);
export const cleanTag = (v: unknown): string => (typeof v === 'string' ? v.replace(/^#/, '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 30) : '');
const cleanSrc = (v: unknown): string => { const s = str(v, 300).replace(/\\/g, '/'); return s.startsWith('/') || s.includes(':') || s.split('/').includes('..') ? '' : s; };
export const kindOf = (src: string): 'video' | 'image' | 'audio' | 'model' | '' => (/\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(src) ? 'video' : /\.(png|jpe?g|webp)$/i.test(src) ? 'image' : /\.(mp3|wav|flac|m4a|aac|ogg)$/i.test(src) ? 'audio' : MODEL_RE.test(src) ? 'model' : '');

const transitionOf = (v: unknown): { name: string; dur: number } => {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : { name: v };
  const name = TRANSITIONS.some(([id]) => id === o.name) ? String(o.name) : '';
  return { name, dur: num(o.dur, 0.1, 2, TRANS_S) };
};
export function block(r: Record<string, unknown>): Block {
  const track: Track = r.track === 'texte' || r.track === 'son' ? r.track : 'video';
  const style = STYLES.find((s) => s.id === r.style) ?? STYLES[0];
  const b: Block = {
    id: str(r.id, 40) || uid('b'), tag: cleanTag(r.tag), track,
    start: num(r.start, 0, 3600, 0), dur: num(r.dur, 0.1, 3600, track === 'son' ? 10 : 3),
    src: cleanSrc(r.src), from: num(r.from, 0, 86400, 0), speed: num(r.speed, 0.25, 4, 1), volume: num(r.volume, 0, 4, 1), fill: hex(r.fill, '#0a0a0a') || '#0a0a0a',
    text: str(r.text, 300, track === 'texte' ? 'Ton texte' : ''), style: style.id, color: hex(r.color, style.color) || style.color, bg: hex(r.bg, style.bg),
    y: num(r.y, 0, 1, style.y), size: num(r.size, 0.02, 0.3, style.size), in: anim(r.in, 'fade'), out: anim(r.out, 'none'),
    motion: track === 'video' ? motionKeys(r.motion) : [], transition: track === 'video' ? transitionOf(r.transition).name : '',
    tdur: num((r.transition as { dur?: unknown } | undefined)?.dur ?? r.tdur, 0.1, 2, TRANS_S), fit: r.fit === 'cover' ? 'cover' : 'contain', grade: track === 'video' ? gradeOf(r.grade) : { ...NEUTRAL }, hl: track === 'texte' ? hex(r.hl, '') : '', past: track === 'texte' ? hex(r.past, '') : '', fx: track === 'video' ? cleanFx(r.fx) : [], el: str(r.el, 40),
  };
  // Réglages natifs : présents seulement quand ils servent (un film d'avant n'en porte aucun, et se rend comme avant).
  const words = track === 'texte' ? cleanWords(r.words) : undefined; if (words) b.words = words; if (track === 'texte' && r.whole === true) b.whole = true;
  const crop = track === 'video' ? cleanCrop(r.crop) : undefined; if (crop) b.crop = crop;
  const img = track === 'texte' ? cleanSrc(r.img) : '';
  const model = track === 'texte' ? cleanSrc(r.model) : '';
  if ((img && kindOf(img) === 'image') || (model && kindOf(model) === 'model')) {
    if (img && kindOf(img) === 'image') b.img = img; else { b.model = model; if (r.spin !== undefined) b.spin = num(r.spin, -720, 720, 40); if (r.tilt !== undefined) b.tilt = num(r.tilt, -20, 80, 15); if (r.dist !== undefined) b.dist = num(r.dist, 0.5, 4, 1); if (r.push !== undefined && num(r.push, -0.6, 1, 0) !== 0) b.push = num(r.push, -0.6, 1, 0); if (r.anim !== undefined && num(r.anim, 0, 4, 0) > 0) b.anim = num(r.anim, 0, 4, 0); if (r.light === 'studio' || r.light === 'dramatic') b.light = r.light; if (r.ground === true) b.ground = true; if (r.env !== undefined && num(r.env, 0, 2, 0) > 0) b.env = Math.round(num(r.env, 0, 2, 0) * 100) / 100; if (r.az !== undefined) b.az = num(r.az, -720, 720, 30); if (r.fov !== undefined && num(r.fov, 15, 90, 35) !== 35) b.fov = num(r.fov, 15, 90, 35); if (r.envspin !== undefined && num(r.envspin, -360, 360, 0) !== 0) b.envspin = num(r.envspin, -360, 360, 0); const mat = cleanMaterial(r.mat); if (mat) b.mat = mat; const hdri = assetPath(r.hdri, HDRI_RE); if (hdri) b.hdri = hdri; if (r.full === true) b.full = true; const stage = cleanStage(r.stage); if (stage) b.stage = stage; }
    b.x = num(r.x, 0, 1, 0.5); b.scale = num(r.scale, 0.02, 3, 0.5);
    const op = num(r.opacity, 0, 1, 1); if (op < 1) b.opacity = Math.round(op * 100) / 100;
    const dr = r.drift && typeof r.drift === 'object' ? (r.drift as Record<string, unknown>) : null;
    if (dr && (num(dr.x, -2, 2, 0) !== 0 || num(dr.y, -2, 2, 0) !== 0)) b.drift = { x: Math.round(num(dr.x, -2, 2, 0) * 1000) / 1000, y: Math.round(num(dr.y, -2, 2, 0) * 1000) / 1000 };
    if (r.text === undefined) b.text = '';
  }
  const lutRaw = track === 'video' && typeof r.lut === 'string' ? r.lut.trim().replace(/\\/g, '/') : '';
  const lut = /\.cube$/i.test(lutRaw) && !lutRaw.startsWith('/') && !lutRaw.includes(':') && !lutRaw.split('/').some((p) => p === '..' || p === '') && lutRaw.length < 200 ? lutRaw : '';
  const clean = track === 'video' ? num(r.clean, 0, 1, 0) : 0; if (clean > 0) b.clean = Math.round(clean * 100) / 100;
  if (lut) b.lut = lut;
  const duckdepth = track === 'video' && r.duckdepth !== undefined && r.duckdepth !== null ? num(r.duckdepth, 0, 30, -1) : -1; if (duckdepth >= 0) b.duckdepth = Math.round(duckdepth * 10) / 10;
  const fxamount = track === 'video' && b.fx.length ? num(r.fxamount, 0.2, 2, 1) : 1; if (fxamount !== 1) b.fxamount = Math.round(fxamount * 100) / 100;
  const lutmix = lut ? num(r.lutmix, 0, 1, 1) : 1; if (lut && lutmix < 1) b.lutmix = Math.round(lutmix * 100) / 100;
  if (track === 'video') {
    const tr = r.transition && typeof r.transition === 'object' ? (r.transition as Record<string, unknown>) : {};
    const radius = tr.radius ?? r.tradius, curve = parseEase(tr.curve ?? r.tcurve);
    if (radius !== undefined) b.tradius = num(radius, 0, 80, 24);
    if (curve && curve !== 'bad') b.tcurve = curve;
  }
  return b;
}
/** Mots horodatés d'un bloc texte : [{w, t}] en ordre de temps (jusqu'à 200) ; autre chose = aucun. */
function cleanWords(v: unknown): TimedWord[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: TimedWord[] = [];
  for (const x of v.slice(0, 200)) { const o = x as Record<string, unknown> | null; const w = typeof o?.w === 'string' ? o.w.trim().slice(0, 40) : '', t = typeof o?.t === 'number' && Number.isFinite(o.t) ? o.t : -1; if (!w || t < 0 || t > 3600) return undefined; out.push({ w, t: Math.round(t * 1000) / 1000 }); }
  return out.length && out.every((x, i) => !i || x.t >= out[i - 1].t) ? out : undefined;
}
/** Recadrage {x, y, w (ou l), h} en parts de la source ; plein cadre = aucun. */
function cleanCrop(v: unknown): Crop | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>, w = num(o.w ?? o.l, 0.02, 1, 1), h = num(o.h, 0.02, 1, 1), x = num(o.x, 0, 1 - w, 0), y = num(o.y, 0, 1 - h, 0);
  const r4 = (n: number): number => Math.round(n * 10000) / 10000;
  return x === 0 && y === 0 && w === 1 && h === 1 ? undefined : { x: r4(x), y: r4(y), w: r4(w), h: r4(h) };
}
const cleanLoudness = (v: unknown): Loudness | undefined => {
  if (v === true) return { lufs: -14, peak: -1 };
  if (typeof v === 'number') return Number.isFinite(v) ? { lufs: num(v, -30, -5, -14), peak: -1 } : undefined;
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>; return { lufs: num(o.lufs ?? o.target, -30, -5, -14), peak: num(o.peak, -6, 0, -1) };
};
const cleanDucking = (v: unknown): Ducking | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>, voice = cleanTag(o.voice);
  return voice ? { voice, depth: num(o.depth, 0, 30, 9), attack: num(o.attack, 0.01, 2, 0.05), release: num(o.release, 0.05, 5, 0.5), lift: num(o.lift, 0, 9, 0) } : undefined;
};

export function freeTag(v: Video, base: string, except = ''): string {
  const root = cleanTag(base) || 'bloc';
  let t = root, n = 1;
  while (v.blocks.some((b) => b.tag === t && b.id !== except)) t = `${root}-${++n}`;
  return t;
}
const round = (x: number): number => Math.round(x * 100) / 100;
/** Remet la piste vidéo bout à bout, dans l'ordre de la liste. */
export function reflow(v: Video): void {
  let at = 0;
  for (const b of v.blocks) if (b.track === 'video') { b.start = round(at); at += b.dur; }
}
export const videoEnd = (v: Video): number => round(v.blocks.filter((b) => b.track === 'video').reduce((a, b) => a + b.dur, 0));
/** Durée totale : la fin du dernier bloc, textes compris (le son seul ne rallonge pas la vidéo). */
export const total = (v: Video): number => round(Math.max(videoEnd(v), 0, ...v.blocks.filter((b) => b.track === 'texte').map((b) => b.start + b.dur)));
export const ofTrack = (v: Video, t: Track): Block[] => v.blocks.filter((b) => b.track === t);

export function addBlock(v: Video, r: Record<string, unknown>, after?: string): Block {
  const b = block(r); if (b.track === 'texte' && b.el) b.whole = true;
  b.tag = freeTag(v, b.tag || (b.track === 'texte' ? 'texte' : b.track === 'son' ? 'musique' : 'plan'));
  const i = after ? v.blocks.findIndex((x) => x.id === after) : -1;
  if (i >= 0) v.blocks.splice(i + 1, 0, b); else v.blocks.push(b);
  reflow(v);
  return b;
}
export function removeBlock(v: Video, id: string): void { v.blocks = v.blocks.filter((b) => b.id !== id); reflow(v); }
/** Coupe un bloc en deux à l'instant `at` de la vidéo. */
export function splitBlock(v: Video, id: string, at: number): Block | null {
  const i = v.blocks.findIndex((b) => b.id === id); const b = v.blocks[i];
  if (!b) return null;
  const left = round(at - b.start);
  if (left < 0.1 || b.dur - left < 0.1) return null;
  const right: Block = { ...b, id: uid('b'), tag: freeTag(v, b.tag), start: round(at), dur: round(b.dur - left), from: round(b.from + left * b.speed), in: 'none', transition: '', motion: b.motion.map((x) => ({ ...x })) };
  b.dur = left; b.out = 'none';
  v.blocks.splice(i + 1, 0, right); reflow(v);
  return right;
}
export function pasteBlock(v: Video, copy: Block, at: number, after?: string): Block {
  return addBlock(v, { ...copy, id: '', tag: copy.tag, start: copy.track === 'video' ? 0 : at }, copy.track === 'video' ? after : undefined);
}
/** Déplace un plan de la piste vidéo à la position `index` parmi les plans. */
export function reorder(v: Video, id: string, index: number): void {
  const b = v.blocks.find((x) => x.id === id); if (!b || b.track !== 'video') return;
  const clips = ofTrack(v, 'video').filter((x) => x.id !== id);
  clips.splice(Math.max(0, Math.min(clips.length, index)), 0, b);
  v.blocks = [...clips, ...v.blocks.filter((x) => x.track !== 'video')]; reflow(v);
}

/* ---------- passages : couper, garder, marquer ---------- */
/** Retire le passage [a, b] de toute la vidéo ; ce qui suit avance d'autant. */
export function cutRange(v: Video, a: number, b: number): boolean {
  // Un bord de passage tout près d'une jonction se cale dessus.
  const edges = [0, total(v), ...ofTrack(v, 'video').map((x) => x.start)];
  const snap = (t: number): number => edges.find((e) => Math.abs(e - t) < 0.15) ?? round(t);
  a = snap(Math.max(0, a)); b = snap(Math.min(b, total(v)));
  const len = round(b - a);
  if (len < 0.1) return false;
  for (const at of [a, b]) { const hit = ofTrack(v, 'video').find((x) => at > x.start && at < x.start + x.dur); if (hit) splitBlock(v, hit.id, at); }
  const shift = (t: number): number => (t <= a ? t : t >= b ? round(t - len) : a);
  v.blocks = v.blocks.filter((x) => {
    if (x.track === 'video') { const mid = x.start + x.dur / 2; return mid < a || mid > b; }
    const end = x.start + x.dur, s = shift(x.start), e = shift(end);
    if (e - s < 0.1) return false;
    if (x.src && x.start >= a && x.start < b) x.from = round(x.from + (b - x.start) * x.speed);
    x.start = s; x.dur = round(e - s); return true;
  });
  v.marks = (v.marks ?? []).map((m) => ({ ...m, start: shift(m.start), end: shift(m.end) })).filter((m) => m.end - m.start >= 0.1);
  reflow(v);
  return true;
}
/** Ne garde que le passage [a, b]. */
export function keepRange(v: Video, a: number, b: number): boolean {
  if (b - a < 0.1) return false;
  const end = total(v);
  if (b < end - 0.1) cutRange(v, b, end);
  if (a > 0.1) cutRange(v, 0, a);
  return true;
}
export function addMark(v: Video, a: number, b: number, note = ''): Mark {
  const marks = (v.marks ??= []);
  let n = marks.length + 1;
  while (marks.some((m) => m.tag === `passage-${n}`)) n++;
  const m: Mark = { id: uid('m'), tag: `passage-${n}`, start: round(a), end: round(b), note: note.slice(0, 500) };
  marks.push(m); marks.sort((x, y) => x.start - y.start);
  return m;
}

/** Une vidéo faite d'images, liées par des mouvements et des transitions variés : un point de départ que l'on retouche (ou que l'IA refait à sa façon). */
export function slideshow(images: string[], name: string, format = 'vertical', seconds = 2.5): Video {
  const v = fromModel('vide', name, format);
  const moves = ['zoom-avant', 'pano-gauche', 'zoom-arriere', 'pano-droite', 'impact'], passes = ['fade', 'slideleft', 'circleopen', 'smoothleft', 'zoomin'];
  images.slice(0, 60).forEach((src, i) => { addBlock(v, { track: 'video', tag: `image-${i + 1}`, src, dur: seconds, fit: 'cover', motion: moves[i % moves.length], transition: i ? passes[(i - 1) % passes.length] : '' }); });
  return v;
}

/** Un montage prêt à remplir à partir d'un contenu : l'accroche d'abord, puis un plan par ligne de script, avec son texte à l'écran. */
export function fromScript(name: string, hook: string, lines: string[]): Video {
  const v = fromModel('vide', name, 'vertical');
  const parts = lines.map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]|(?:plan|accroche|scène)\s*\d*\s*:)\s*/i, '').trim()).filter(Boolean).slice(0, 15);
  let at = 0;
  [hook.trim(), ...parts].filter(Boolean).forEach((text, i) => {
    const dur = i ? Math.min(6, Math.max(2, Math.round(text.split(/\s+/).length / 2.5))) : 3;
    addBlock(v, { track: 'video', tag: i ? `plan-${i}` : 'accroche-fond', dur, fill: i % 2 ? '#171717' : '#0a0a0a', transition: i ? 'fade' : '' });
    addBlock(v, { track: 'texte', tag: i ? `texte-${i}` : 'accroche', start: at, dur, text, style: i ? 'soustitre' : 'accroche' });
    at += dur;
  });
  return v;
}

/* ---------- modèles prêts à remplir ---------- */
type Part = Record<string, unknown>;
const card = (tag: string, dur: number, fill: string, more: Part = {}): Part => ({ track: 'video', tag, dur, fill, ...more });
const text = (tag: string, start: number, dur: number, t: string, style: string, over: Part = {}): Part => ({ track: 'texte', tag, start, dur, text: t, style, in: 'slide-up', ...over });
export const MODELS: { id: string; label: string; format: string; parts: Part[] }[] = [
  { id: 'vide', label: 'Vierge', format: 'vertical', parts: [] },
  { id: 'reel', label: 'Reel 12 s', format: 'vertical', parts: [
    card('accroche-fond', 3, '#0a0a0a'), card('demo', 6, '#171717'), card('fin', 3, '#ff7a1a'),
    text('accroche', 0, 3, 'Tu perds du temps ?', 'accroche'), text('benefice', 3, 6, 'Voici comment faire en 1 clic', 'titre'), text('action', 9, 3, 'Essaie maintenant', 'bouton'),
  ] },
  { id: 'demo', label: 'Démo d’écran', format: 'paysage', parts: [
    card('titre-fond', 3, '#0a0a0a'), card('capture', 10, '#262626'), card('fin', 3, '#0a0a0a'),
    text('titre', 0, 3, 'Comment ça marche', 'titre'), text('etape-1', 3, 5, '1. Ouvre l’application', 'soustitre'), text('etape-2', 8, 5, '2. Clique sur Créer', 'soustitre'), text('action', 13, 3, 'À vous de jouer', 'bouton'),
  ] },
  { id: 'annonce', label: 'Annonce animée', format: 'carre', parts: [
    card('fond-1', 2.5, '#ff7a1a'), card('fond-2', 2.5, '#0a0a0a'), card('fond-3', 3, '#f4f1ea'),
    text('nouveau', 0, 2.5, 'NOUVEAU', 'titre', { in: 'slide-left', size: 0.16 }), text('quoi', 2.5, 2.5, 'Ton produit', 'titre', { in: 'slide-right' }), text('quand', 5, 3, 'Disponible aujourd’hui', 'titre', { color: '#0a0a0a' }),
  ] },
  { id: 'avant-apres', label: 'Avant / après', format: 'vertical', parts: [
    card('avant', 4, '#262626'), card('apres', 4, '#f4f1ea', { transition: 'wipeleft' }), card('fin', 3, '#0a0a0a', { transition: 'fade' }),
    text('titre-avant', 0, 4, 'Avant', 'accroche'), text('titre-apres', 4, 4, 'Après', 'accroche'), text('action', 8, 3, 'Passe à l’après', 'bouton'),
  ] },
  { id: 'liste', label: 'Top 3', format: 'vertical', parts: [
    card('intro', 2.5, '#ff7a1a'), card('point-1', 3, '#0a0a0a', { transition: 'slideleft' }), card('point-2', 3, '#171717', { transition: 'slideleft' }), card('point-3', 3, '#0a0a0a', { transition: 'slideleft' }),
    text('titre', 0, 2.5, '3 choses à savoir', 'titre'), text('un', 2.5, 3, '1. La première', 'titre'), text('deux', 5.5, 3, '2. La deuxième', 'titre'), text('trois', 8.5, 3, '3. La meilleure', 'titre'),
  ] },
  { id: 'avis', label: 'Avis client', format: 'portrait', parts: [
    card('fond', 6, '#f4f1ea'), card('fin', 3, '#0a0a0a', { transition: 'circleopen' }),
    text('citation', 0, 6, '« Une phrase de ton client »', 'titre', { color: '#0a0a0a' }), text('auteur', 1, 5, 'Prénom, métier', 'bandeau', { y: 0.68 }), text('action', 6, 3, 'Prends rendez-vous', 'bouton'),
  ] },
];
/** Un modèle enregistré par l'utilisateur : la copie d'une de ses vidéos. */
export interface Template { id: string; name: string; w: number; h: number; blocks: Block[] }
export const toTemplate = (v: Video, name: string): Template => ({ id: uid('t'), name: name.slice(0, 80), w: v.w, h: v.h, blocks: JSON.parse(JSON.stringify(v.blocks)) as Block[] });
export function fromTemplate(t: Template, name: string): Video {
  return { id: uid('v'), name, w: t.w, h: t.h, blocks: t.blocks.map((b) => ({ ...(JSON.parse(JSON.stringify(b)) as Block), id: uid('b') })), marks: [] };
}
export const parseTemplates = (raw: string | null): Template[] => parseVideos(raw).map((v) => ({ id: v.id, name: v.name, w: v.w, h: v.h, blocks: v.blocks }));
export function fromModel(id: string, name: string, format?: string): Video {
  const m = MODELS.find((x) => x.id === id) ?? MODELS[0];
  const f = VFORMATS.find((x) => x.id === (format ?? m.format)) ?? VFORMATS[0];
  const v: Video = { id: uid('v'), name, w: f.w, h: f.h, blocks: [] };
  for (const p of m.parts) addBlock(v, p);
  return v;
}

/** Plus que tout ce qu'un film peut porter (plans, textes, légendes, sons) : relire un film n'en perd jamais un bloc. */
const MAX_SAVED = 6000;
export function parseVideos(raw: string | null): Video[] {
  if (!raw) return [];
  try {
    const a = JSON.parse(raw) as unknown; if (!Array.isArray(a)) return [];
    return (a as Record<string, unknown>[]).filter((r) => r && typeof r.id === 'string').slice(0, 200).map((r) => {
      const v: Video = { id: String(r.id).slice(0, 40), name: str(r.name, 80) || 'Vidéo', w: num(r.w, 64, 4096, 1080), h: num(r.h, 64, 4096, 1920), blocks: (Array.isArray(r.blocks) ? r.blocks : []).slice(0, MAX_SAVED).map((b) => block(b as Record<string, unknown>)) };
      v.marks = (Array.isArray(r.marks) ? (r.marks as Record<string, unknown>[]) : []).slice(0, 50).filter((m) => m && typeof m === 'object')
        .map((m) => ({ id: str(m.id, 40) || uid('m'), tag: cleanTag(m.tag) || 'passage', start: num(m.start, 0, 3600, 0), end: num(m.end, 0, 3600, 0), note: str(m.note, 500), ...(str(m.reply, 1000) ? { reply: str(m.reply, 1000) } : {}) })).filter((m) => m.end > m.start);
      const cuts = (Array.isArray(r.cuts) ? (r.cuts as Record<string, unknown>[]) : []).slice(0, 1000).filter((c) => c && typeof c === 'object').map((c) => ({ id: str(c.id, 40) || uid('c'), src: cleanSrc(c.src), from: num(c.from, 0, 86400, 0), to: num(c.to, 0, 86400, 0), why: str(c.why, 20), note: str(c.note, 200) })).filter((c) => c.src && c.to > c.from);
      if (cuts.length) v.cuts = cuts;
      if (r.duck === true) v.duck = true;
      const loud = cleanLoudness(r.loudness); if (loud) v.loudness = loud;
      const dk = cleanDucking(r.ducking); if (dk) v.ducking = dk;
      if (typeof r.da === 'string' && r.da.trim()) v.da = r.da.trim().slice(0, 60);
      if (r.beat && typeof parseBeat(r.beat) !== 'string') v.beat = parseBeat(r.beat) as Beat;
      if (typeof r.variantOf === 'string' && r.variantOf) { v.variantOf = r.variantOf.slice(0, 40); v.label = str(r.label, 60); }
      reflow(v); return v;
    });
  } catch { return []; }
}

/* ---------- ce que voit et fait l'IA ---------- */
/** Ce que l'IA lit d'une prise de vue 3D : le modèle et tout ce qui règle la caméra, la lumière et la matière. */
function describeShot(b: Block): string {
  const parts = [`model=${b.model}`, ...(['az', 'spin', 'tilt', 'dist', 'push', 'fov', 'anim', 'light', 'env', 'envspin', 'hdri', 'full'] as const).filter((k) => b[k] !== undefined).map((k) => `${k}=${b[k]}`)];
  if (b.ground) parts.push('ground'); if (b.stage) parts.push(`stage=${JSON.stringify(b.stage)}`); if (b.mat) parts.push(`mat=${JSON.stringify(b.mat)}`);
  return ` ${parts.join(' ')}`;
}
const describe = (b: Block): string => `#${b.tag} [${b.track}] ${b.start}s → ${round(b.start + b.dur)}s${b.el ? ` el=${findElement(b.el)?.name ?? b.el}` : ''}${b.track === 'texte' ? ` text=${JSON.stringify(b.text)} style=${b.style} in=${b.in} out=${b.out}${b.words ? ` words=${b.words.length}timed` : ''}${b.model ? describeShot(b) : ''}` : `${b.src ? ` src=${b.src} from=${b.from}s speed=${b.speed} volume=${b.volume} fit=${b.fit}` : ` fill=${b.fill}`}${b.crop ? ` crop=${JSON.stringify(b.crop)}` : ''}${b.track === 'video' ? ` motion=${motionName(b.motion) === 'perso' ? JSON.stringify(b.motion) : motionName(b.motion)}${b.transition ? ` transition=${b.transition}(${b.tdur}s${b.transition === 'flou' ? `, radius ${b.tradius ?? 24}px${b.tcurve ? `, curve ${JSON.stringify(b.tcurve)}` : ''}` : ''})` : ''}${isNeutral(b.grade) ? '' : ` grade=${gradeLabel(b.grade)}`}${b.fx.length ? ` fx=${b.fx.join('+')}${b.fxamount !== undefined ? `(x${b.fxamount})` : ''}` : ''}${b.duckdepth !== undefined ? ` duck=${b.duckdepth}dB` : ''}` : ''}`}`;
const toRework = (v: Video): string => (v.marks?.length ? `\nPASSAGES THE USER MARKED TO REWORK (when one is handled, send {"op":"resolve","tag":…}):\n${v.marks.map((m) => `#${m.tag} ${m.start}s → ${m.end}s${m.note ? ` note=${JSON.stringify(m.note)}` : ''}${m.reply ? ` reply=${JSON.stringify(m.reply)}` : ''}`).join('\n')}` : '');
/** Les blocs lus par l'IA, un par ligne. Au-delà de 12 légendes simples, elles sont résumées (un film peut en porter des milliers) : l'IA les retouche par leur étiquette (`sub`, `sub-2`…) ou les refait avec video_captions. */
const CAPTION_LINES_SHOWN = 12;
function blockLines(blocks: Block[]): string {
  const plain = blocks.filter(isPlainCaption).sort((a, b) => a.start - b.start);
  const shown = plain.length > CAPTION_LINES_SHOWN ? new Set(plain.slice(0, CAPTION_LINES_SHOWN)) : new Set(plain), hidden = plain.length - shown.size;
  const lines = [...blocks].filter((b) => !isPlainCaption(b) || shown.has(b)).sort((a, b) => a.track.localeCompare(b.track) || a.start - b.start).map(describe);
  if (hidden > 0) { const last = plain[plain.length - 1]!; lines.push(`... and ${hidden} more caption block(s) tagged "${CAPTION_TAG}"/"${CAPTION_TAG}-N" up to ${round(last.start + last.dur)}s (hidden to keep this short; they all export as one caption track)`); }
  return lines.join('\n');
}
export const videoText = (v: Video): string => `${v.id} "${v.name}" ${v.w}x${v.h}, ${total(v)}s${v.da ? `, art direction "${v.da}"` : ''}${v.beat ? `, beat ${v.beat.bpm} BPM (a beat at ${v.beat.first}s, effects every ${v.beat.every})` : ''}${v.duck ? ', music ducks under voice' : ''}${v.ducking ? `, sounds duck ${v.ducking.depth} dB under #${v.ducking.voice}${v.ducking.lift ? ` (+${v.ducking.lift} dB in silences)` : ''}${v.blocks.some((b) => b.track === 'son' && b.tag === v.ducking!.voice) ? '' : ' [WARNING: no sound block has that tag: ducking is ignored]'}` : ''}${v.loudness ? `, export loudness ${v.loudness.lufs} LUFS, true peak ≤ ${v.loudness.peak} dBTP` : ''}${!v.beat && v.blocks.some((b) => b.fx.length) ? ' [WARNING: shots have fx but the film has no beat: effects are ignored until you set {op:\'film\', beat:{bpm, first}}]' : ''}\n${blockLines(v.blocks) || '(empty)'}${toRework(v)}`;

import { ATELIER_TOOLS } from './atelier';
import { RESEARCH_TOOLS } from './recherche';
import { RENDU_TOOLS } from './rendus';
import { PHOTO_TOOLS } from './photo';
import { QUALITY_TOOLS } from './quality';
import { REFRAME_TOOLS } from './reframe';
import { assetPath, cleanMaterial, cleanStage, HDRI_RE, MODEL_RE, type Material, type Stage } from './scene3d';
export const VIDEO_TOOLS = [...ATELIER_TOOLS, ...RESEARCH_TOOLS, ...RENDU_TOOLS, ...PHOTO_TOOLS, ...QUALITY_TOOLS, ...REFRAME_TOOLS, 'video_list', 'video_library', 'video_read', 'video_edit', 'video_from_script', 'character_list', 'character_talk', 'video_platform_check', 'video_cover', 'video_captions', 'video_measures', 'video_check', 'video_view', 'video_listen', 'video_sheet', 'audio_tempo', 'sfx_make', 'reference_text', 'audio_inspect', 'motion_compare', 'video_derush', 'video_deliver', 'video_sources', 'media_source', 'reference_analyse', 'video_compare', 'video_variant', 'video_version', 'reference_add', 'reference_list', 'reference_look', 'reference_style'];
/** Un Studio tient plusieurs saisons de vidéos ; la liste des fichiers du disque s'arrête à 200. */
export const MAX_FILMS = 190;
/** La bibliothèque de références et de styles. */
export const REF_TOOLS = ['reference_add', 'reference_list', 'reference_look', 'reference_style'];
export interface ToolResult { text: string; isError: boolean; dirty: boolean; id?: string; touched?: string[] }
const SETTABLE = ['text', 'style', 'color', 'bg', 'y', 'size', 'in', 'out', 'start', 'dur', 'from', 'speed', 'volume', 'fill', 'src', 'tag', 'motion', 'transition', 'fit', 'grade', 'hl', 'past', 'fx', 'el', 'words', 'crop', 'tradius', 'tcurve', 'clean', 'lut', 'lutmix', 'fxamount', 'duckdepth', 'az', 'fov', 'envspin', 'mat', 'hdri', 'full', 'stage', 'img', 'model', 'spin', 'tilt', 'dist', 'push', 'anim', 'light', 'ground', 'env', 'x', 'scale', 'opacity', 'drift'];

/** Un mouvement ou une transition inconnus sont refusés plutôt qu'ignorés : l'IA doit savoir. */
function badLook(o: Record<string, unknown>): string | null {
  const gr = badGrade(o.grade) ?? badFx(o.fx) ?? bannedOp(o); if (gr) return gr;
  if (typeof o.motion === 'string' && !MOTIONS.some((m) => m.id === o.motion)) return `unknown motion "${o.motion}". Library: ${MOTIONS.map((m) => m.id).join(', ')}; or give your own keyframes [{"t":0,"zoom":1,"x":0,"y":0,"rot":0},…]`;
  if (Array.isArray(o.motion)) for (let i = 0; i < o.motion.length; i++) { const e = (o.motion[i] as { ease?: unknown } | null)?.ease; if (e !== undefined && parseEase(e) === 'bad') return `motion[${i}].ease: a name (doux, lineaire, entree, sortie, entree-sortie), four numbers between 0 and 1, or "cubic-bezier(a,b,c,d)" with values between 0 and 1`; }
  const tc = o.transition && typeof o.transition === 'object' ? (o.transition as { curve?: unknown }).curve : o.tcurve;
  if (tc !== undefined && parseEase(tc) === 'bad') return 'transition curve: a name, four numbers between 0 and 1, or "cubic-bezier(a,b,c,d)" with values between 0 and 1';
  if (o.crop !== undefined && o.crop !== null && (typeof o.crop !== 'object' || ['x', 'y', 'h'].some((k) => typeof (o.crop as Record<string, unknown>)[k] !== 'number') || typeof ((o.crop as Record<string, unknown>).w ?? (o.crop as Record<string, unknown>).l) !== 'number')) return 'crop: {x, y, w, h} as parts of the source between 0 and 1 (e.g. {"x":0.25,"y":0,"w":0.5,"h":1}), or null';
  if (o.words !== undefined && o.words !== null && !cleanWords(o.words)) return 'words: a list of {"w": word, "t": start in seconds on the film timeline} in time order, or null';
  const t = o.transition && typeof o.transition === 'object' ? (o.transition as { name?: unknown }).name : o.transition;
  if (t !== undefined && !TRANSITIONS.some(([id]) => id === t)) return `unknown transition "${String(t)}". Library: ${TRANSITIONS.slice(1).map(([id]) => id).join(', ')}; "" for a hard cut`;
  return null;
}
const SHOT_KEYS = ['dur', 'az', 'spin', 'tilt', 'dist', 'push', 'fov', 'anim', 'light', 'ground', 'env', 'envspin', 'mat', 'hdri', 'full', 'stage', 'x', 'y', 'scale', 'opacity', 'drift', 'in', 'out'] as const;
const MAX_SHOTS = 24;
/** Plan de scène : plusieurs prises de vue d'un même modèle, posées bout à bout (une coupe entre chaque), chacune avec sa caméra, sa lumière et sa matière.
 *  `common` donne les réglages partagés ; chaque prise peut les remplacer. Les prises sont des blocs normaux : on les règle ensuite une à une. */
function addShots(v: Video, op: Record<string, unknown>, touched: Set<string>): string | null {
  const model = cleanSrc(op.model);
  if (!model || kindOf(model) !== 'model') return 'shots: "model" must be a .glb, .gltf, .obj, .stl or .fbx file of the studio folder';
  const list = Array.isArray(op.shots) ? op.shots : null;
  if (!list || !list.length) return 'shots: give shots, a list of {dur, az?, spin?, tilt?, dist?, push?, fov?, light?, env?, envspin?, mat?, ground?, anim?} (one per camera shot)';
  if (list.length > MAX_SHOTS) return `shots: at most ${MAX_SHOTS} shots per call`;
  if (v.blocks.filter((b) => !isPlainCaption(b)).length + list.length > 200) return 'too many blocks';
  const common = op.common && typeof op.common === 'object' ? (op.common as Record<string, unknown>) : {};
  const prefix = cleanTag(op.tag) || 'shot';
  let at = num(op.start, 0, 3600, 0);
  for (const [i, raw] of list.entries()) {
    const shot = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const dur = num(shot.dur ?? common.dur, 0.2, 20, 3);
    const picked = Object.fromEntries(SHOT_KEYS.filter((k) => shot[k] !== undefined || common[k] !== undefined).map((k) => [k, shot[k] ?? common[k]]));
    const added = addBlock(v, { ...picked, track: 'texte', model, text: '', start: at, dur, tag: `${prefix}${i + 1}`, id: '' });
    touched.add(added.id); at = round(at + dur);
  }
  return null;
}
/** Cale un bloc sur le temps fort le plus proche : la coupe de fin d'un plan vidéo, ou le début des autres blocs. */
function snapToBeat(v: Video, b: Block, touched: Set<string>): string | null {
  if (!v.beat) return 'snap needs the film beat: first set it with {op:\'film\', beat:{bpm, first}}';
  if (b.track === 'video') {
    const end = nearestBeat(b.start + b.dur, v.beat);
    if (end - b.start < 0.1) return `cannot snap #${b.tag}: the nearest beat (${end}s) would leave the block shorter than 0.1s`;
    b.dur = round(end - b.start); reflow(v);
  } else b.start = nearestBeat(b.start, v.beat);
  touched.add(b.id); return null;
}
function apply(v: Video, op: Record<string, unknown>, touched: Set<string>): string | null {
  const kind = String(op.op ?? '');
  const find = (tag: unknown): Block | undefined => v.blocks.find((b) => b.tag === cleanTag(tag));
  if (kind === 'film') {
    if (op.duck === undefined && op.beat === undefined && op.loudness === undefined && op.ducking === undefined && op.da === undefined) return 'film: give da (art direction name or null), duck (true|false), beat ({bpm, first, every?} or null), loudness (-14 | {lufs, peak} | null) and/or ducking ({voice: sound tag, depth?, attack?, release?, lift?} or null)';
    if (op.da !== undefined) { const n = typeof op.da === 'string' ? op.da.trim().slice(0, 60) : ''; if (n) v.da = n; else delete v.da; }
    if (op.duck !== undefined) { if (typeof op.duck !== 'boolean') return 'film: duck must be true or false'; if (op.duck) v.duck = true; else delete v.duck; }
    if (op.beat !== undefined) { if (op.beat === null) delete v.beat; else { const bt = parseBeat(op.beat); if (typeof bt === 'string') return `film: ${bt}`; v.beat = bt; } }
    if (op.loudness !== undefined) {
      if (op.loudness === null || op.loudness === false) delete v.loudness;
      else { const l = cleanLoudness(op.loudness); if (!l) return 'film: loudness is a target in LUFS (e.g. -14 for TikTok/Reels, -16, -23) or {lufs, peak}, or null to switch it off'; v.loudness = l; }
    }
    if (op.ducking !== undefined) {
      if (op.ducking === null || op.ducking === false) delete v.ducking;
      else {
        const d = cleanDucking(op.ducking); if (!d) return 'film: ducking needs {voice: tag of the sound block that carries the voice, depth (dB, default 9), attack (s), release (s), lift (dB in silences, default 0)}';
        const voice = v.blocks.find((x) => x.track === 'son' && x.tag === d.voice);
        if (!voice) return `film: no sound block tagged #${d.voice} (the voice must be a block of the sound track)`;
        v.ducking = d;
      }
    }
    return null;
  }
  if (kind === 'reply') {
    const m = (v.marks ?? []).find((x) => x.tag === cleanTag(op.tag));
    if (!m) return `no marked passage #${cleanTag(op.tag)}`;
    const text = str(op.text, 1000).trim(); if (!text) return 'reply: "text" is required';
    m.reply = text; return null;
  }
  if (kind === 'resolve') {
    const i = (v.marks ?? []).findIndex((m) => m.tag === cleanTag(op.tag));
    if (i < 0) return `no marked passage #${cleanTag(op.tag)}`;
    v.marks!.splice(i, 1); return null;
  }
  if (kind === 'cut') return cutRange(v, num(op.from, 0, 3600, -1), num(op.to, 0, 3600, -1)) ? null : '"from" and "to" must delimit at least 0.1 s of the video';
  const wrong = badLook((op.set && typeof op.set === 'object' ? op.set : op) as Record<string, unknown>);
  if (wrong) return wrong;
  if (kind === 'add') {
    if (v.blocks.filter((b) => !isPlainCaption(b)).length >= 200) return 'too many blocks';
    const after = op.after !== undefined ? find(op.after)?.id : undefined;
    if (op.after !== undefined && !after) return `no block tagged #${cleanTag(op.after)}`;
    // Un élément appliqué devient un bloc NORMAL (modifiable, déplaçable, supprimable) qui garde le lien `el`.
    let o: Record<string, unknown> = op;
    if (op.el !== undefined && op.el !== '') {
      const e = findElement(op.el); if (!e) return `unknown element "${String(op.el)}": see element_list`;
      if (op.track !== undefined && !fitsTrack(e, String(op.track))) return `element "${e.name}" (${e.type}) goes on the ${trackOf(e)} track, not "${String(op.track)}"`;
      o = { ...elementDefaults(e, typeof op.track === 'string' ? op.track : undefined), ...op, el: e.id };
    }
    const track = o.track ?? (o.text !== undefined ? 'texte' : kindOf(String(o.src ?? '')) === 'audio' ? 'son' : 'video');
    if (typeof o.src === 'string' && o.src && !cleanSrc(o.src)) return 'src must be a path inside the studio folder';
    // Un format que le rendu refuserait est refusé ici : sinon le film ne s'exporte plus, bien après le « Done ».
    if (typeof o.src === 'string' && o.src && !kindOf(o.src)) return `"${o.src}" is not a media type the Studio handles (video mp4 mov mkv webm avi m4v, sound mp3 wav flac m4a aac ogg, image png jpg webp)`;
    const style = STYLES.find((s) => s.id === o.style);
    touched.add(addBlock(v, { ...(style ? { color: style.color, bg: style.bg, y: style.y, size: style.size } : {}), ...o, id: '', track }, after).id);
    return null;
  }
  if (kind === 'shots') return addShots(v, op, touched);
  const b = find(op.tag);
  if (!b) return `no block tagged #${cleanTag(op.tag)}`;
  if (kind === 'delete') { removeBlock(v, b.id); return null; }
  if (kind === 'duplicate') { touched.add(pasteBlock(v, b, round(b.start + b.dur), b.id).id); return null; }
  if (kind === 'split') {
    const right = splitBlock(v, b.id, num(op.at, 0, 3600, -1));
    if (!right) return `cannot split #${b.tag}: "at" must be a time inside the block`;
    touched.add(b.id); touched.add(right.id); return null;
  }
  if (kind === 'snap') return snapToBeat(v, b, touched);
  if (kind === 'move') {
    if (b.track === 'video') {
      const ref = find(op.before ?? op.after);
      if (!ref || ref.track !== 'video') return 'move a video block with "before" or "after" set to another video tag';
      const others = ofTrack(v, 'video').filter((x) => x.id !== b.id);
      reorder(v, b.id, others.indexOf(ref) + (op.before === undefined ? 1 : 0));
    } else b.start = num(op.start, 0, 3600, b.start);
    touched.add(b.id); return null;
  }
  if (kind === 'update') {
    let set = (op.set && typeof op.set === 'object' ? op.set : {}) as Record<string, unknown>;
    // Remplacer l'élément d'un bloc (set.el) en reprend les valeurs de départ ; set.el = "" détache le bloc sans rien changer d'autre.
    if (typeof set.el === 'string' && set.el) {
      const e = findElement(set.el); if (!e) return `unknown element "${set.el}": see element_list`;
      if (!fitsTrack(e, b.track)) return `element "${e.name}" (${e.type}) goes on the ${trackOf(e)} track, but #${b.tag} is on the ${b.track} track`;
      const { track: _t, ...defaults } = elementDefaults(e, b.track); void _t;
      set = { ...defaults, ...set, el: e.id };
    }
    const keys = Object.keys(set).filter((k) => SETTABLE.includes(k));
    if (!keys.length) return `"set" needs at least one of: ${SETTABLE.join(', ')}`;
    if (typeof set.src === 'string' && set.src && !cleanSrc(set.src)) return 'src must be a path inside the studio folder';
    const style = STYLES.find((s) => s.id === set.style);
    const next = block({ ...b, ...(style ? { color: style.color, bg: style.bg, y: style.y, size: style.size } : {}), ...Object.fromEntries(keys.map((k) => [k, set[k]])), id: b.id });
    next.tag = freeTag(v, next.tag || b.tag, b.id); if (set.el && next.track === 'texte') next.whole = true;
    Object.assign(b, next); for (const k of ['fxamount', 'duckdepth', 'az', 'fov', 'envspin', 'mat', 'hdri', 'full', 'stage'] as const) if (next[k] === undefined) delete b[k];
    reflow(v); touched.add(b.id); return null;
  }
  return 'op must be add, update, delete, split, duplicate, move, snap, shots, cut, resolve, reply or film';
}

export function videoTool(list: Video[], tool: string, a: Record<string, unknown>, media: string[], templates: Template[] = [], mediaInfo?: MediaInfo, films?: string): ToolResult {
  const ok = (t: string): ToolResult => ({ text: t, isError: false, dirty: false });
  const fail = (t: string): ToolResult => ({ text: t, isError: true, dirty: false });
  if (tool === 'video_list') return ok(`VIDEOS:\n${films ?? (list.map((v) => `${v.id} "${v.name}" ${v.w}x${v.h} ${total(v)}s`).join('\n') || 'none')}\n${mediaListText(media, mediaInfo, a)}\nTEMPLATES ("model" of a new video): ${[...MODELS.map((m) => m.id), ...templates.map((t) => JSON.stringify(t.name))].join(', ')}\nCAMERA MOTIONS: ${MOTIONS.map((m) => m.id).join(', ')} (or your own keyframes)\nTRANSITIONS: ${TRANSITIONS.slice(1).map(([id]) => id).join(', ')}\n${elementsHint()}`);
  const found = list.find((v) => v.id === String(a.id ?? ''));
  if (tool === 'video_read') return found ? ok(videoText(found)) : fail('unknown video id');
  if (tool === 'video_deliver') {
    if (!found) return fail('unknown video id');
    return isNetwork(a.network) ? ok(deliveryText(found, a.network)) : fail(`network must be one of: ${NETWORKS.join(', ')}`);
  }
  if (tool === 'video_measures') return found ? ok(videoMeasuresText(measureVideo(found), found)) : fail('unknown video id');
  if (tool === 'video_captions') {
    if (!found) return fail('unknown video id');
    const words = parseWords(a, a.auto === true ? MAX_CAPTIONS : undefined); if (typeof words === 'string') return fail(words);
    const mode = a.mode === 'mot' ? 'mot' : a.mode === 'karaoke' ? 'karaoke' : 'phrase';
    const style = STYLES.some((x) => x.id === a.style) ? String(a.style) : 'soustitre';
    const v = JSON.parse(JSON.stringify(found)) as Video;
    const old = v.blocks.filter((b) => b.track === 'texte' && (b.tag === CAPTION_TAG || b.tag.startsWith(CAPTION_TAG + '-')));
    if (old.length && a.replace !== true) return fail(`this film already has ${old.length} caption block(s) tagged "${CAPTION_TAG}": pass replace=true to redo them, or edit them with video_edit`);
    v.blocks = v.blocks.filter((b) => !old.includes(b));
    // Film 9:16 : le bas est couvert par la légende et les boutons des réseaux (jusqu'à 30 % sur Reels), et un téléphone demande plus grand.
    const tall = v.h / v.w > 1.6 && style === 'soustitre' && (a.el === undefined || a.el === '');
    const elForWords = a.el !== undefined && a.el !== '' ? findElement(a.el) : undefined;
    const recs = captionBlocks(words, { withWords: !!elForWords && isWordAnim(enterOf(elForWords)), mode, per: typeof a.per === 'number' ? Math.round(a.per) : 3, style, y: typeof a.y === 'number' ? a.y : tall ? TALL_CAPTION.y : undefined, color: typeof a.color === 'string' ? a.color : undefined, bg: typeof a.bg === 'string' ? a.bg : undefined, size: typeof a.size === 'number' ? a.size : tall ? TALL_CAPTION.size : undefined, past: typeof a.past === 'string' ? a.past : undefined, hl: typeof a.hl === 'string' ? a.hl : undefined, replace: a.replace === true });
    // Sans élément, les légendes passent toutes dans une seule piste à l'export : seul le plafond des légendes compte. Avec un élément, chacune est un calque.
    const others = v.blocks.filter((b) => b.track === 'texte' && !isPlainCaption(b)).length, withEl = a.el !== undefined && a.el !== '';
    if (withEl ? others + recs.length > MAX_TEXTS : others > MAX_TEXTS || v.blocks.filter(isPlainCaption).length + recs.length > MAX_CAPTIONS) return fail(withEl ? `too many text blocks (max ${MAX_TEXTS} per film when an element is applied): use mode "phrase" with a larger per, or fewer words` : `too many caption blocks (max ${MAX_CAPTIONS} per film, other texts max ${MAX_TEXTS}): use mode "phrase" with a larger per`);
    const touched: string[] = [];
    // Avec `el` : chaque légende est un bloc normal lié à l'élément (ex. « Phrase mot à mot »), à retoucher un par un.
    const el = a.el !== undefined && a.el !== '' ? findElement(a.el) : undefined;
    if (a.el !== undefined && a.el !== '' && (!el || trackOf(el) !== 'texte')) return fail(`el must be a text, text-animation or glass element of the library (see element_list); got "${String(a.el)}"`);
    for (const r of recs) touched.push(addBlock(v, el ? { ...elementDefaults(el), ...r, el: el.id } : r).id);
    Object.assign(found, v);
    return { text: `Done: ${recs.length} caption block(s) "${CAPTION_TAG}", ${mode === 'mot' ? 'one word each' : mode === 'karaoke' ? 'karaoke: one block per word, the spoken word highlighted' : 'phrases'}, style ${style}. Look with video_view / video_sheet; fix single ones with video_edit (tag ${CAPTION_TAG}, ${CAPTION_TAG}-2…).\n${videoText(found)}`, isError: false, dirty: true, id: found.id, touched };
  }
  if (tool !== 'video_edit') return fail(`unknown tool: ${tool}`);
  if (a.id !== undefined && !found) return fail('unknown video id');
  const ops = (Array.isArray(a.operations) ? a.operations : []).slice(0, 100).filter((o): o is Record<string, unknown> => !!o && typeof o === 'object');
  if (found && !ops.length) return fail('operations must be a non-empty list');
  if (!found && list.length >= MAX_FILMS) return fail('too many videos');
  // Tout ou rien : on travaille sur une copie.
  const mine = templates.find((t) => t.name === a.model);
  const images = !found && Array.isArray(a.images) ? a.images.map((s) => cleanSrc(s)).filter((s) => kindOf(s) === 'image') : [];
  const format = typeof a.format === 'string' ? a.format : undefined, name = str(a.name, 80) || 'Vidéo';
  const v: Video = found ? (JSON.parse(JSON.stringify(found)) as Video) : images.length ? slideshow(images, name, format) : mine ? fromTemplate(mine, name) : fromModel(typeof a.model === 'string' ? a.model : 'vide', name, format);
  const touched = new Set<string>(found ? [] : v.blocks.map((b) => b.id));
  for (let i = 0; i < ops.length; i++) { const err = apply(v, ops[i], touched); if (err) return fail(`operation ${i + 1}: ${err}. Nothing was changed.`); }
  // Garantie de localité : avec `touches`, rien d'autre que ces blocs ne doit changer (le plus petit changement possible).
  if (found && a.touches !== undefined) {
    if (!Array.isArray(a.touches)) return fail('touches must be a list of block tags');
    const allowed = new Set(a.touches.map((t) => '#' + cleanTag(t)));
    const d = diffVideos(found, v);
    const bad = [...d.blocks.filter((c) => !allowed.has(c.key)).map((c) => `${c.key} (${c.kind}${c.fields.length ? ': ' + c.fields.join(', ') : ''})`), ...d.marks.filter((m) => !allowed.has(m)).map((m) => `marked passage ${m}`)];
    if (bad.length) return fail(`refused: you declared touches=[${[...allowed].join(', ')}] but these operations also change: ${bad.join('; ')}. Nothing was changed. Narrow the operations, or declare those blocks in touches.`);
  }
  if (found) { Object.assign(found, v); if (!v.duck) delete found.duck; if (!v.beat) delete found.beat; if (!v.loudness) delete found.loudness; if (!v.ducking) delete found.ducking; if (!v.da) delete found.da; } else list.unshift(v);
  const notes = elementWarnings(v), again = ops.some((o) => o.text !== undefined || o.set) ? handmade(v) : null;
  return { text: `Done. The user sees the change and can undo it.\n${videoText(v)}${again ? `\nREUSE: ${again.map((b) => '#' + b.tag).join(', ')} share a look you set by hand. Make it an element once: element_save {"name":"…","from":{"video":"${v.id}","tag":"${again[0]!.tag}"}}, then write el:"<its name>" in this video and the next ones.` : ''}${notes.length ? `\nNOT YET RENDERED AT EXPORT (still visible and editable):\n${notes.join('\n')}` : ''}`, isError: false, dirty: true, id: v.id, touched: [...touched] };
}

/** Des textes réglés à la main avec le même look (couleur, fond, taille, entrée) : le signe qu'un élément manque. */
export function handmade(v: Video): Block[] | null {
  const by = new Map<string, Block[]>();
  for (const b of ofTrack(v, 'texte')) { if (b.el || b.img || b.model || !b.text.trim() || isPlainCaption(b) || b.tag.startsWith(CAPTION_TAG)) continue; const k = `${b.color}|${b.bg}|${b.size}|${b.in}`; by.set(k, [...(by.get(k) ?? []), b]); }
  return [...by.values()].filter((l) => l.length > 1).sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Ce qu'un export ne rend pas encore pour les éléments appliqués (le bloc reste visible et modifiable ; l'export le dit au lieu de l'omettre). */
export function elementWarnings(v: Video): string[] {
  const out = new Set<string>();
  for (const b of v.blocks) { if (!b.el) continue; const n = elementNotes(findElement(b.el), b.el); if (n) out.add(`#${b.tag} ${n}`); }
  return [...out];
}

/* ---------- rendu ---------- */
export interface Overlay {
  png: string; x: number; y: number; start: number; end: number; fade_in: number; fade_out: number; dx: number; dy: number; pop?: boolean;
  /** bande animée d'un mot : `frames` images de `fh` pixels de haut empilées dans `png`, une image par image du film (ou par `step` images) à partir de `start` */
  frames?: number; fh?: number; step?: number;
  /** pastille de verre : le fond du film, flouté, derrière la boîte (x, y, l, h, rayon, flou en pixels) */
  glass?: { x: number; y: number; w: number; h: number; radius: number; blur: number };
}
export const ANIM_S = 0.4;
/** « Zoom doux » : le texte part à 125 % de sa taille et se pose à 100 % en 0,6 s (ralentissement cubique), en se fondant. */
export const ZOOM_FROM = 1.25, ZOOM_S = 0.6;
/** Sortie « Zoom doux » : le texte grossit de 100 à 112 % (ralentissement) pendant qu'il se fond, sur la durée du fondu de sortie. */
export const ZOOM_OUT = 1.12;
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
/** Échelle d'un texte à l'instant `t` pour les entrées et sorties « zoom » (1 si aucune). Même courbe que l'export (studio.rs). */
export function zoomScale(b: { in: string; out: string; start: number; dur: number }, t: number): number {
  let s = 1;
  if (b.in === 'zoom') s *= 1 + (ZOOM_FROM - 1) * (1 - clamp01((t - b.start) / ZOOM_S)) ** 3;
  if (b.out === 'zoom') s *= 1 + (ZOOM_OUT - 1) * (1 - (1 - clamp01((t - (b.start + b.dur - ANIM_S)) / ANIM_S)) ** 3);
  return s;
}
/** Plafond de blocs de texte : mesuré le 19/12 (1080 × 1920, 150 calques sur 60 s : 6,4 s de rendu ; le coût croît avec calques × durée), la limite vraie est MAX_OVERLAYS. */
export const MAX_TEXTS = 400;
/** Légendes (étiquette `sub`) : une seule piste pour toutes, donc beaucoup plus que les autres textes (limite de la piste du moteur). */
export const MAX_CAPTIONS = 4000;
/** Une légende simple (sans élément, mouvement, image ni modèle, sans entrée ni sortie animées) peut passer dans la piste unique des légendes. */
export const isPlainCaption = (b: Block): boolean => (b.tag === CAPTION_TAG || b.tag.startsWith(CAPTION_TAG + '-')) && !b.el && !b.model && !b.img && !b.drift && b.in === 'none' && b.out === 'none' && !b.words && !!b.text.trim();
/** Parmi des légendes simples, celles qui ne se chevauchent pas dans le temps (dans l'ordre) : la piste ne montre qu'un état à la fois. */
export function bandCaptions(texts: Block[]): Block[] {
  const out: Block[] = []; let until = -1;
  for (const b of texts.filter(isPlainCaption).sort((a, c) => a.start - c.start)) { if (b.start >= until - 0.001) { out.push(b); until = b.start + b.dur; } }
  return out;
}
/** Au plus autant de calques (blocs de texte et mots animés) dans un rendu. */
export const MAX_OVERLAYS = 600;
/** Un mot animé tel que le dessin le rend : sa bande d'images (PNG), sa place, son instant de début. */
export interface WordSprite { png: string; x: number; y: number; start: number; frames: number; fh: number; step: number }
/** Le dessin d'un texte : son image, sa place, et la boîte de la pastille quand le bloc porte un élément verre. */
export interface Drawn { png: string; x: number; y: number; /** scène 3D déjà rendue : dossier de la séquence et nombre d'images */ seq?: { dir: string; frames: number; still?: boolean }; glass?: { x: number; y: number; w: number; h: number; radius: number; blur: number } }
/** Le plan envoyé au moteur ffmpeg. `draw` fabrique l'image d'un texte à la taille de la vidéo ; `drawWords` celle des mots animés d'un bloc (absent : le bloc est rendu d'un seul tenant). */
/** Passages du film où un plan a sa propre profondeur de baisse de la musique (le film garde la sienne ailleurs). */
function duckZones(v: Video): { zones?: { from: number; to: number; depth: number }[] } {
  const zones = ofTrack(v, 'video').filter((b) => b.duckdepth !== undefined).map((b) => ({ from: round(b.start), to: round(b.start + b.dur), depth: b.duckdepth as number })).slice(0, 64);
  return zones.length ? { zones } : {};
}
export function renderSpec(v: Video, hasAudio: (src: string) => boolean, draw: (b: Block) => Drawn, name: string, folder: string, drawWords?: (b: Block) => WordSprite[], drawBand?: (blocks: Block[]) => CaptionBand | null): Record<string, unknown> | string {
  const end = total(v);
  if (!end) return 'La vidéo est vide : ajoute un plan ou un texte.';
  const texts = ofTrack(v, 'texte').filter((b) => b.img || b.model || b.text.trim()).sort((a, b) => a.start - b.start);
  // Les légendes simples passent toutes dans UNE piste (voir `drawCaptionBand`) ; seuls les autres textes deviennent un calque chacun.
  const banded = drawBand ? bandCaptions(texts) : [];
  const bandSet = new Set(banded);
  if (texts.length - banded.length > MAX_TEXTS) return `Trop de textes pour un rendu (${MAX_TEXTS} au plus, légendes simples exclues).`;
  if (banded.length > MAX_CAPTIONS) return `Trop de légendes pour un rendu (${MAX_CAPTIONS} au plus).`;
  const kmin = Math.min(v.w, v.h) / 1080;
  const clips = ofTrack(v, 'video').map((b) => {
    const image = !b.src || kindOf(b.src) === 'image';
    const flou = b.transition === 'flou';
    const win = b.el ? findElement(b.el) : undefined, glassWin = win?.type === 'verre' ? (win.spec as VerreSpec) : undefined;
    const look = { motion: b.motion, transition: b.transition, transition_dur: b.transition ? Math.min(b.tdur, b.dur) : 0, cover: b.fit === 'cover', ...(isNeutral(b.grade) ? {} : { grade: forRender(b.grade) }), ...(v.beat && b.fx.length ? { fx: b.fx, ...(b.fxamount !== undefined ? { fx_amount: b.fxamount } : {}) } : {}),
      ...(b.crop && (image ? b.src : true) ? { crop: [b.crop.x, b.crop.y, b.crop.w, b.crop.h] } : {}),
      ...(flou ? { transition_radius: round((b.tradius ?? 24) * kmin), ...(b.tcurve ? { transition_curve: b.tcurve } : {}) } : {}),
      ...(glassWin ? { window: { inset: glassWin.inset, radius: round(glassWin.radius * kmin), blur: round(glassWin.blur * kmin), border_w: round(glassWin.border.width * kmin), border_color: glassWin.border.color, shadow_blur: round(glassWin.shadow.blur * kmin), shadow_y: round(glassWin.shadow.y * kmin), shadow_color: glassWin.shadow.color } } : {}) };
    return image ? { src: b.src, color: b.src ? null : b.fill, start: 0, end: b.dur, speed: 1, volume: 0, audio: false, image: true, ...look }
      : { src: b.src, color: null, start: b.from, end: round(b.from + b.dur * b.speed), speed: b.speed, volume: b.volume, audio: hasAudio(b.src), image: false, ...(b.clean ? { clean: b.clean } : {}), ...(b.lut ? { lut: b.lut, ...(b.lutmix !== undefined && b.lutmix < 1 ? { lut_mix: b.lutmix } : {}) } : {}), ...look };
  });
  if (clips.length) { clips[0].transition = ''; clips[0].transition_dur = 0; delete (clips[0] as Record<string, unknown>).transition_radius; delete (clips[0] as Record<string, unknown>).transition_curve; }
  const gap = round(end - videoEnd(v));
  if (gap > 0.05) clips.push({ src: '', color: '#000000', start: 0, end: gap, speed: 1, volume: 0, audio: false, image: true, motion: [], transition: '', transition_dur: 0, cover: false });
  const overlays: Overlay[] = [];
  for (const b of texts) {
    if (bandSet.has(b)) continue;
    // Élément à animation d'entrée : durée et montée de l'élément (tant que le bloc garde l'animation fondu / monte que l'élément a posée).
    const en = b.el && (b.in === 'fade' || b.in === 'slide-up') ? enterOf(findElement(b.el)) : undefined;
    const fade_out = b.out === 'none' ? 0 : ANIM_S, stop = round(b.start + b.dur);
    // Flou vers net (mot par mot) : un calque par mot, dont l'image change à chaque image du film ; le fondu de sortie du bloc reste.
    if (wordAnimOf(b) && drawWords) {
      const words = drawWords(b);
      if (words.length) { for (const w of words) overlays.push({ png: w.png, x: w.x, y: w.y, start: w.start, end: stop, fade_in: 0, fade_out: Math.min(fade_out, Math.max(0, stop - w.start)), dx: 0, dy: 0, frames: w.frames, fh: w.fh, step: w.step }); continue; }
    }
    const d = draw(b);
    const slide = (a: Anim): [number, number] => (a === 'slide-up' ? [0, 60] : a === 'slide-down' ? [0, -60] : a === 'slide-left' ? [120, 0] : a === 'slide-right' ? [-120, 0] : [0, 0]);
    let [dx, dy] = slide(b.in);
    if (en) dy = b.in === 'slide-up' ? en.rise : 0;
    overlays.push({ png: d.png, x: d.x, y: d.y, ...(d.seq ? { seq: d.seq.frames, seq_dir: d.seq.dir, ...(d.seq.still ? { seq_still: true } : {}) } : {}), ...(b.drift ? { drift_x: round(b.drift.x * v.w), drift_y: round(b.drift.y * v.h) } : {}), start: b.start, end: stop, fade_in: b.in === 'none' ? 0 : b.in === 'pop' ? 0.1 : en ? en.dur : ANIM_S, fade_out, dx, dy, ...(b.in === 'pop' ? { pop: true } : {}), ...(b.in === 'zoom' ? { zoom: ZOOM_FROM } : {}), ...(b.out === 'zoom' ? { zoom_out: ZOOM_OUT } : {}), ...(d.glass ? { glass: d.glass } : {}) });
  }
  if (overlays.length > MAX_OVERLAYS) return `Trop de calques pour un rendu (${MAX_OVERLAYS} au plus : ${overlays.length}, mots animés compris). Raccourcisse les phrases animées.`;
  const voice = v.ducking ? ofTrack(v, 'son').find((b) => b.tag === v.ducking!.voice) : undefined;
  const audio = ofTrack(v, 'son').filter((b) => b.src && b.start < end).map((b) => ({ src: b.src, at: b.start, from: b.from, dur: round(Math.min(b.dur, end - b.start)), volume: b.volume, ...(voice && b.id === voice.id ? { voice: true } : {}) }));
  const ducking = v.ducking && audio.some((a) => 'voice' in a) && audio.some((a) => !('voice' in a));
  const band = drawBand && banded.length ? drawBand(banded) : null;
  return { name, folder, width: v.w, height: v.h, fps: ANIM_FPS, crf: 21, clips, overlays, ...(band ? { subs: [band] } : {}), audio, ...(v.duck && audio.length && !ducking ? { duck: true } : {}), ...(ducking ? { ducking: { depth: v.ducking!.depth, attack: v.ducking!.attack, release: v.ducking!.release, lift: v.ducking!.lift, ...duckZones(v) } } : {}), ...(v.loudness ? { loudness: v.loudness } : {}), ...(v.beat && clips.some((c) => 'fx' in c) ? { beat: v.beat } : {}) };
}
