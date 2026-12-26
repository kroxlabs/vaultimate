/** Éléments du Studio : des DONNÉES (JSON versionné et validé), pas du code. Texte, animation de texte, transition, verre, son.
 *  Une IA (via MCP) ou l'humain en crée, en importe depuis un fichier local, ou n'en utilise aucun (bloc libre).
 *  Appliqué à un film, un élément devient des blocs NORMAUX sur les pistes, avec un champ `el` qui garde le lien : jamais un pré-rendu aplati.
 *  Pur : ni écran ni disque. */
import { HUMAN } from './project';
import { bannedWord, refusal } from './bans';

export const ELEMENT_FORMAT = 1;
export const TYPES = [['texte', 'Texte'], ['animation', 'Animation de texte'], ['transition', 'Transition'], ['verre', 'Verre'], ['son', 'Son']] as const;
export type ElType = (typeof TYPES)[number][0];
export const ORIGINS = [['livre', 'Livré avec Vaultimate'], ['humain', 'Créé par l’humain'], ['agent', 'Créé par un agent'], ['importe', 'Importé']] as const;
export type Origin = (typeof ORIGINS)[number][0];
export const typeLabel = (t: string): string => TYPES.find(([id]) => id === t)?.[1] ?? t;
export const originLabel = (o: string): string => ORIGINS.find(([id]) => id === o)?.[1] ?? o;

/** Polices intégrées (« famille » → nom de la police chargée dans l'app). Jamais de téléchargement automatique. */
export const BUILTIN_FONTS: Record<string, string> = { Inter: 'VA Sans', 'DM Mono': 'VA Mono', 'Bricolage Grotesque': 'VA Display' };
let loadedFonts: string[] = [];
/** Polices trouvées dans le dossier polices/ du Studio (et l'ancien marque/polices) (chargées par l'app, déjà présentes sur le disque). */
export const setLoadedFonts = (names: string[]): void => { loadedFonts = names.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim().slice(0, 60)).slice(0, 50); };
export const availableFonts = (): string[] => [...Object.keys(BUILTIN_FONTS), ...loadedFonts.filter((f) => !(f in BUILTIN_FONTS))];
/** Nom de police à donner au dessin : la police du dossier du Studio si elle y est (graisses exactes), sinon celle intégrée à l'app. */
export const cssFamily = (family: string): string => (loadedFonts.includes(family) ? family : BUILTIN_FONTS[family] ?? family);


export type Curve = [number, number, number, number];
export const DEFAULT_CURVE: Curve = [0.22, 1, 0.36, 1];
export const ENTER_KINDS = [['flou-mot', 'Flou vers net, mot par mot'], ['flou', 'Flou vers net'], ['monte', 'Montée'], ['fondu', 'Fondu']] as const;
export interface Enter { kind: (typeof ENTER_KINDS)[number][0]; blur: number; rise: number; dur: number; stagger: number; curve: Curve }
export interface Font { family: string; weight: number }
export interface TexteSpec { font: Font; size: number; color: string; bg: string; lineHeight: number; letterSpacing: number; y?: number; enter?: Enter; enterRef?: string }
export interface TransSpec { kind: 'flou'; radius: number; dur: number; curve: Curve }
export interface VerreSpec { radius: number; blur: number; /** fenêtre (plan vidéo/image) : marge autour du média, part de la largeur (0 à 0,3) */ inset: number; fill: string; border: { color: string; width: number }; shadow: { blur: number; y: number; color: string }; label: { font: Font; size: number; color: string } }
export interface SonSpec { src: string; volume: number; fadeIn: number; fadeOut: number }
export type Spec = TexteSpec | Enter | TransSpec | VerreSpec | SonSpec;
export interface Element {
  v: number; id: string; name: string; type: ElType;
  /** classement : une catégorie (« Titres », « Passages »…) et des étiquettes libres */
  category: string; tags: string[];
  origin: Origin; by: string; license: string; source: string; updated: number;
  /** Quand l'utiliser : aide l'IA à choisir. */
  use?: string;
  spec: Spec;
}

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const color = (v: unknown): string | null => (typeof v === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(v) ? v : null);
function range(o: Record<string, unknown>, k: string, lo: number, hi: number, d: number, errs: string[], label: string): number {
  const v = o[k]; if (v === undefined || v === null) return d;
  const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN;
  if (!Number.isFinite(x) || x < lo || x > hi) { errs.push(`${label}.${k} doit être un nombre entre ${lo} et ${hi}`); return d; }
  return x;
}
function parseCurve(v: unknown, errs: string[], label: string): Curve {
  if (v === undefined || v === null || v === '') return [...DEFAULT_CURVE];
  let a: unknown[] | null = null;
  if (Array.isArray(v)) a = v;
  else if (typeof v === 'string') { const m = /^\s*(?:cubic-bezier\()?\s*([^)]*?)\s*\)?\s*$/.exec(v); a = m ? m[1].split(/\s*,\s*/).map(Number) : null; }
  const n = a && a.length === 4 ? a.map((x) => Number(x)) : null;
  if (!n || n.some((x) => !Number.isFinite(x))) { errs.push(`${label}.curve : quatre nombres (ex. [0.22, 1, 0.36, 1] ou "cubic-bezier(.22,1,.36,1)")`); return [...DEFAULT_CURVE]; }
  // Courbe sobre : x et y entre 0 et 1, donc jamais de dépassement ni de rebond.
  if (n.some((x) => x < 0 || x > 1)) { errs.push(`${label}.curve : chaque valeur doit rester entre 0 et 1 (pas de dépassement ni de rebond)`); }
  return [n[0], n[1], n[2], n[3]];
}
/** Courbes nommées pour les images clés de mouvement (« doux » = l'adoucissement d'origine, sans courbe). */
export const EASE_NAMES: Record<string, Curve | undefined> = { doux: undefined, lineaire: [0, 0, 1, 1], linear: [0, 0, 1, 1], entree: [0.42, 0, 1, 1], sortie: [0, 0, 0.58, 1], 'entree-sortie': [0.42, 0, 0.58, 1] };
/** Une courbe donnée par un nom, quatre nombres ou « cubic-bezier(a,b,c,d) ». `undefined` : aucune courbe choisie ; `'bad'` : valeur refusée (hors 0 à 1 : pas de dépassement ni de rebond). */
export function parseEase(v: unknown): Curve | undefined | 'bad' {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v === 'string' && v.trim() in EASE_NAMES) return EASE_NAMES[v.trim()] ? [...(EASE_NAMES[v.trim()] as Curve)] as Curve : undefined;
  let a: unknown[] | null = null;
  if (Array.isArray(v)) a = v;
  else if (typeof v === 'string') { const m = /^\s*cubic-bezier\(\s*([^)]*?)\s*\)\s*$/i.exec(v); a = m ? m[1].split(/\s*,\s*/).map(Number) : null; }
  const n = a && a.length === 4 ? a.map((x) => Number(x)) : null;
  if (!n || n.some((x) => !Number.isFinite(x) || x < 0 || x > 1)) return 'bad';
  return [n[0], n[1], n[2], n[3]];
}
function parseFont(v: unknown, errs: string[], label: string, d: Font): Font {
  if (v === undefined) return d;
  if (!isObj(v)) { errs.push(`${label}.font : {family, weight}`); return d; }
  const family = clip(v.family, 60) || d.family;
  if (!availableFonts().includes(family)) errs.push(`${label}.font.family « ${family} » n'est pas chargée. Polices disponibles : ${availableFonts().join(', ')}. Les polices s'ajoutent dans le dossier polices/ du Studio (à la main ou par un pack validé) ; rien n'est téléchargé sans validation.`);
  return { family, weight: range(v, 'weight', 100, 900, d.weight, errs, `${label}.font`) };
}
function parseEnter(v: unknown, errs: string[], label: string): Enter | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isObj(v)) { errs.push(`${label} : objet {kind, blur, rise, dur, stagger, curve}`); return undefined; }
  const kind = ENTER_KINDS.find(([id]) => id === v.kind)?.[0];
  if (!kind) errs.push(`${label}.kind doit être : ${ENTER_KINDS.map(([id]) => id).join(', ')} (animations sobres seulement)`);
  return { kind: kind ?? 'fondu', blur: range(v, 'blur', 0, 40, kind === 'flou-mot' || kind === 'flou' ? 8 : 0, errs, label), rise: range(v, 'rise', 0, 80, 0, errs, label), dur: range(v, 'dur', 0.1, 3, 0.6, errs, label), stagger: range(v, 'stagger', 0, 1, kind === 'flou-mot' ? 0.08 : 0, errs, label), curve: parseCurve(v.curve, errs, label) };
}

/** Valide une spécification selon le type. Retourne la forme nettoyée, ou les erreurs (toutes, pour que l'IA corrige d'un coup). */
function parseSpec(type: ElType, raw: unknown, errs: string[]): Spec {
  const o = isObj(raw) ? raw : (errs.push('spec : un objet est attendu'), {} as Record<string, unknown>);
  const hex = (k: string, d: string, label: string): string => { if (o[k] === undefined) return d; const c = color(o[k]); if (!c && !(k === 'bg' && o[k] === '')) errs.push(`${label}.${k} : couleur #RRGGBB (ou #RRGGBBAA)`); return c ?? d; };
  if (type === 'texte') {
    const e = parseEnter(o.enter, errs, 'spec.enter');
    const s: TexteSpec = { font: parseFont(o.font, errs, 'spec', { family: 'Inter', weight: 600 }), size: range(o, 'size', 0.02, 0.3, 0.06, errs, 'spec'), color: hex('color', '#F4F4F2', 'spec'), bg: o.bg === '' ? '' : hex('bg', '', 'spec'), lineHeight: range(o, 'lineHeight', 0.8, 2.5, 1.22, errs, 'spec'), letterSpacing: range(o, 'letterSpacing', -0.1, 0.5, 0, errs, 'spec') };
    if (o.y !== undefined) s.y = range(o, 'y', 0, 1, 0.5, errs, 'spec');
    if (e) s.enter = e; if (typeof o.enterRef === 'string' && o.enterRef.trim()) s.enterRef = clip(o.enterRef, 80);
    return s;
  }
  if (type === 'animation') return parseEnter(o, errs, 'spec') ?? { kind: 'fondu', blur: 0, rise: 0, dur: 0.6, stagger: 0, curve: [...DEFAULT_CURVE] };
  if (type === 'transition') {
    if (o.kind !== undefined && o.kind !== 'flou') errs.push('spec.kind : « flou » est la seule transition décrite pour l’instant');
    return { kind: 'flou', radius: range(o, 'radius', 0, 80, 24, errs, 'spec'), dur: range(o, 'dur', 0.1, 2, 0.35, errs, 'spec'), curve: parseCurve(o.curve, errs, 'spec') };
  }
  if (type === 'verre') {
    const b = isObj(o.border) ? o.border : {}, sh = isObj(o.shadow) ? o.shadow : {}, lb = isObj(o.label) ? o.label : {};
    const sub = (m: Record<string, unknown>, k: string, d: string, label: string): string => { if (m[k] === undefined) return d; const c = color(m[k]); if (!c) errs.push(`${label}.${k} : couleur #RRGGBB (ou #RRGGBBAA)`); return c ?? d; };
    return {
      radius: range(o, 'radius', 0, 200, 14, errs, 'spec'), blur: range(o, 'blur', 0, 80, 18, errs, 'spec'), inset: range(o, 'inset', 0, 0.3, 0.06, errs, 'spec'), fill: hex('fill', '#F4F4F21F', 'spec'),
      border: { color: sub(b, 'color', '#F4F4F233', 'spec.border'), width: range(b, 'width', 0, 8, 1, errs, 'spec.border') },
      shadow: { blur: range(sh, 'blur', 0, 80, 24, errs, 'spec.shadow'), y: range(sh, 'y', -40, 40, 8, errs, 'spec.shadow'), color: sub(sh, 'color', '#0B0B0F66', 'spec.shadow') },
      label: { font: parseFont(lb.font, errs, 'spec.label', { family: 'DM Mono', weight: 500 }), size: range(lb, 'size', 0.02, 0.3, 0.04, errs, 'spec.label'), color: sub(lb, 'color', '#F4F4F2', 'spec.label') },
    };
  }
  const src = typeof o.src === 'string' ? o.src.replace(/\\/g, '/').slice(0, 300) : '';
  if (src && (src.startsWith('/') || src.includes(':') || src.split('/').includes('..'))) errs.push('spec.src doit être un chemin dans le dossier du Studio');
  return { src, volume: range(o, 'volume', 0, 4, 1, errs, 'spec'), fadeIn: range(o, 'fadeIn', 0, 5, 0, errs, 'spec'), fadeOut: range(o, 'fadeOut', 0, 5, 0, errs, 'spec') };
}

let seq = 0;
/** Valide et nettoie un élément venu de l'extérieur (IA, fichier, disque). Retourne l'élément ou un message d'erreur complet. */
export function parseElement(raw: unknown, meta: { by: string; origin: Origin; now: number; id?: string }): Element | string {
  if (!isObj(raw)) return 'Un élément est un objet JSON : {name, type, category, tags, spec}.';
  const errs: string[] = [];
  if (raw.v !== undefined && Number(raw.v) !== ELEMENT_FORMAT) errs.push(`format v${String(raw.v)} inconnu (ce Vaultimate lit le format v${ELEMENT_FORMAT})`);
  const name = clip(raw.name, 80); if (!name) errs.push('name est obligatoire');
  const type = TYPES.find(([id]) => id === raw.type)?.[0];
  if (!type) errs.push(`type doit être : ${TYPES.map(([id]) => id).join(', ')}`);
  const category = clip(raw.category, 40) || 'Divers';
  const tags = [...new Set((Array.isArray(raw.tags) ? raw.tags : typeof raw.tags === 'string' ? raw.tags.split(',') : []).map((t) => clip(t, 30).toLowerCase()).filter(Boolean))].slice(0, 12);
  if (!type) return errs.join('\n');
  const spec = parseSpec(type, raw.spec, errs);
  if (errs.length) return `Élément refusé (rien n'a été enregistré) :\n- ${errs.join('\n- ')}`;
  return { v: ELEMENT_FORMAT, id: meta.id ?? `e${meta.now.toString(36)}${(seq++).toString(36)}`, name, type, category, tags, origin: meta.origin, by: meta.by, license: clip(raw.license, 80), source: clip(raw.source, 200), updated: meta.now, ...(clip(raw.use, 200) ? { use: clip(raw.use, 200) } : {}), spec };
}

/* ---------- livrés avec Vaultimate (lecture seule) ---------- */
const mk = (id: string, name: string, type: ElType, category: string, tags: string[], spec: unknown, use?: string): Element => {
  const e = parseElement({ name, type, category, tags, spec, use, license: 'Vaultimate', source: 'livré avec Vaultimate' }, { by: 'Vaultimate', origin: 'livre', now: 0, id });
  if (typeof e === 'string') throw new Error(`élément livré invalide : ${e}`);
  return e;
};
export const SHIPPED: Element[] = [
  mk('el-phrase-mot-a-mot', 'Phrase mot à mot', 'texte', 'Titres', ['phrase', 'flou', 'mot-a-mot'], { font: { family: 'Inter', weight: 600 }, size: 0.06, color: '#F4F4F2', bg: '', lineHeight: 1.25, letterSpacing: -0.01, y: 0.5, enter: { kind: 'flou-mot', blur: 8, rise: 12, dur: 0.6, stagger: 0.08, curve: [0.22, 1, 0.36, 1] } }, 'Une phrase clé qu’on doit lire en entier, au rythme de la voix.'),
  mk('el-etiquette-verre', 'Étiquette verre', 'verre', 'Étiquettes', ['pastille', 'verre', 'etiquette'], { radius: 14, blur: 18, fill: '#F4F4F21F', border: { color: '#F4F4F233', width: 1 }, shadow: { blur: 24, y: 8, color: '#0B0B0F66' }, label: { font: { family: 'DM Mono', weight: 500 }, size: 0.04, color: '#F4F4F2' } }, 'Nommer une chose à l’écran : une fonction, une date, une source.'),
  mk('el-grand-titre', 'Grand titre', 'texte', 'Titres', ['titre', 'accroche'], { font: { family: 'Bricolage Grotesque', weight: 700 }, size: 0.1, color: '#F4F4F2', lineHeight: 1.05, letterSpacing: -0.02, y: 0.45, enter: { kind: 'monte', rise: 30, dur: 0.5 } }, 'La toute première image : une accroche courte, de 2 à 6 mots.'),
  mk('el-titre-doux', 'Titre en fondu', 'texte', 'Titres', ['titre', 'calme'], { font: { family: 'Inter', weight: 600 }, size: 0.075, color: '#F4F4F2', lineHeight: 1.15, y: 0.5, enter: { kind: 'fondu', dur: 0.8 } }, 'Un ton posé : chapitre, conclusion, message important.'),
  mk('el-chiffre-cle', 'Chiffre clé', 'texte', 'Données', ['chiffre', 'preuve'], { font: { family: 'DM Mono', weight: 500 }, size: 0.16, color: '#F4F4F2', y: 0.42, enter: { kind: 'flou', blur: 14, dur: 0.6 } }, 'Un seul chiffre fort, seul à l’écran.'),
  mk('el-legende-bas', 'Légende en bas', 'texte', 'Sous-titres', ['sous-titre', 'legende'], { font: { family: 'Inter', weight: 500 }, size: 0.042, color: '#F4F4F2', bg: '#0B0B0FCC', lineHeight: 1.3, y: 0.82, enter: { kind: 'fondu', dur: 0.2 } }, 'Sous-titres lisibles sur une image ou une capture.'),
  mk('el-source', 'Mention discrète', 'texte', 'Étiquettes', ['mention', 'discret'], { font: { family: 'DM Mono', weight: 400 }, size: 0.028, color: '#B9B9B3', y: 0.93, enter: { kind: 'fondu', dur: 0.4 } }, 'Source, « données fictives », précision légale.'),
  mk('el-appel-action', 'Bouton d’action', 'verre', 'Étiquettes', ['appel', 'bouton'], { radius: 40, blur: 16, fill: '#F4F4F2E6', border: { color: '#F4F4F2', width: 0 }, shadow: { blur: 30, y: 10, color: '#0B0B0F80' }, label: { font: { family: 'Inter', weight: 600 }, size: 0.045, color: '#0B0B0F' } }, 'La fin de la vidéo : ce que la personne doit faire.'),
  mk('el-fenetre-verre', 'Fenêtre autour d’une capture', 'verre', 'Cadres', ['fenetre', 'capture'], { radius: 28, blur: 22, inset: 0.07, fill: '#F4F4F214', border: { color: '#F4F4F22E', width: 1 }, shadow: { blur: 50, y: 18, color: '#00000066' }, label: { font: { family: 'DM Mono', weight: 500 }, size: 0.03, color: '#F4F4F2' } }, 'Montrer une capture d’écran sans qu’elle remplisse tout.'),
  mk('el-fondu-flou', 'Fondu flou', 'transition', 'Passages', ['flou', 'fondu'], { kind: 'flou', radius: 24, dur: 0.35, curve: [0.4, 0, 0.2, 1] }, 'Passer d’un plan à l’autre sans heurt.'),
  mk('el-passage-long', 'Passage lent', 'transition', 'Passages', ['lent', 'chapitre'], { kind: 'flou', radius: 40, dur: 0.8, curve: [0.4, 0, 0.2, 1] }, 'Changer de chapitre ou d’idée.'),
  mk('el-passage-vif', 'Passage vif', 'transition', 'Passages', ['rapide'], { kind: 'flou', radius: 14, dur: 0.18, curve: [0.4, 0, 0.2, 1] }, 'Montage rythmé, plans courts.'),
];

/* ---------- bibliothèque ---------- */
export interface ElementState { items: Element[]; loaded: boolean; error: string; sel: string | null; q: string; type: string; tag: string; origin: string }
export const elementsBlank = (): ElementState => ({ items: [], loaded: false, error: '', sel: null, q: '', type: '', tag: '', origin: '' });
const MAX_E = 300;
export const allElements = (st: ElementState): Element[] => [...SHIPPED, ...st.items];

/** Bibliothèque active que le rendu et `video_edit` consultent (mise à jour par l'app quand l'espace change). */
let LIB: Element[] = [...SHIPPED];
export const setLibrary = (items: Element[]): void => { LIB = [...SHIPPED, ...items.filter((i) => i.origin !== 'livre')]; };
/** Trouve un élément par identifiant ou par nom. */
export const findElement = (ref: unknown): Element | undefined => { const r = typeof ref === 'string' ? ref.trim() : ''; if (!r) return undefined; return LIB.find((e) => e.id === r) ?? LIB.find((e) => norm(e.name) === norm(r)); };

export function parseElements(text: string | null): Element[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as unknown; if (!Array.isArray(raw)) return [];
    const out: Element[] = [];
    for (const r of raw.slice(0, MAX_E)) {
      if (!isObj(r) || typeof r.id !== 'string') continue;
      const by = clip(r.by, 40) || HUMAN, origin = ORIGINS.find(([id]) => id === r.origin)?.[0] ?? 'humain';
      const e = parseElement(r, { by, origin: origin === 'livre' ? 'humain' : origin, now: Number(r.updated) || 0, id: r.id.slice(0, 40) });
      if (typeof e !== 'string') out.push(e);
    }
    return out;
  } catch { return []; }
}
export const serializeElements = (items: Element[]): string => JSON.stringify(items, null, 1);

/** Crée ou met à jour (par nom). Un agent ne remplace jamais l'élément d'un autre ni celui de l'humain ; un élément livré ne se remplace pas. */
export function saveElement(st: ElementState, raw: unknown, by: string, now: number, origin?: Origin): Element | string {
  const o: Origin = origin ?? (by === HUMAN ? 'humain' : 'agent');
  const e = parseElement(raw, { by, origin: o, now }); if (typeof e === 'string') return e;
  if (by !== HUMAN) {
    for (const s of [e.name, e.category, ...e.tags, e.type === 'son' ? (e.spec as SonSpec).src ?? '' : '']) { const b = bannedWord(s); if (b) return refusal(b); }
  }
  if (SHIPPED.some((s) => norm(s.name) === norm(e.name))) return `« ${e.name} » est un élément livré avec Vaultimate : choisis un autre nom pour ta variante.`;
  const ex = st.items.find((t) => norm(t.name) === norm(e.name));
  if (ex) {
    if (by !== HUMAN && ex.by !== by) return `L'élément « ${ex.name} » appartient à ${ex.by} : choisis un autre nom.`;
    Object.assign(ex, { ...e, id: ex.id, origin: ex.origin === 'importe' ? 'importe' : o }); return ex;
  }
  if (st.items.length >= MAX_E) return 'Trop d’éléments.';
  st.items.unshift(e); return e;
}
/** Suppression : réservée à l'humain (interface). Aucun outil MCP ne supprime. */
export const removeElement = (st: ElementState, id: string): void => { st.items = st.items.filter((t) => t.id !== id); if (st.sel === id) st.sel = null; };

/** Fichier d'élément (un élément, une liste, ou {elements:[…]}). Lu depuis un fichier local seulement, jamais depuis le réseau. */
export function importElements(st: ElementState, text: string, by: string, now: number): { added: Element[]; errors: string[] } {
  const added: Element[] = [], errors: string[] = [];
  let raw: unknown; try { raw = JSON.parse(text.replace(/^﻿/, '')); } catch { return { added, errors: ['le fichier n’est pas du JSON valide'] }; }
  const list = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.elements) ? raw.elements : [raw];
  for (const r of list.slice(0, 50)) {
    const e = saveElement(st, isObj(r) ? { ...r, v: r.v ?? ELEMENT_FORMAT } : r, by, now, 'importe');
    if (typeof e === 'string') errors.push(e); else added.push(e);
  }
  return { added, errors };
}
export function exportElement(e: Element): string {
  const { id: _id, origin: _o, by: _b, updated: _u, ...rest } = e; void _id; void _o; void _b; void _u;
  return JSON.stringify({ vaultimate: 'element', ...rest }, null, 1);
}

/** Tri et filtre : par type, étiquette, origine et recherche libre (nom, catégorie, étiquettes). */
export function filterElements(items: Element[], f: { type?: string; tag?: string; origin?: string; q?: string }): Element[] {
  const q = norm(f.q ?? ''), tag = norm(f.tag ?? '');
  return items.filter((e) => (!f.type || e.type === f.type) && (!f.origin || e.origin === f.origin) && (!tag || e.tags.includes(tag)) && (!q || norm(`${e.name} ${e.category} ${e.tags.join(' ')} ${e.by}`).includes(q)));
}
export interface Group { type: ElType; label: string; cats: { category: string; items: Element[] }[]; count: number }
/** Groupé par type puis par catégorie, dans un ordre stable. */
export function groupElements(items: Element[]): Group[] {
  return TYPES.map(([type, label]) => {
    const mine = items.filter((e) => e.type === type);
    const cats = [...new Set(mine.map((e) => e.category))].sort((a, b) => a.localeCompare(b, 'fr')).map((category) => ({ category, items: mine.filter((e) => e.category === category).sort((a, b) => a.name.localeCompare(b.name, 'fr')) }));
    return { type, label, cats, count: mine.length };
  }).filter((g) => g.count);
}
export const allTags = (items: Element[]): string[] => [...new Set(items.flatMap((e) => e.tags))].sort((a, b) => a.localeCompare(b, 'fr'));

/* ---------- application à un film ---------- */
/** Piste d'un élément appliqué. */
export const trackOf = (e: Element): 'texte' | 'video' | 'son' => (e.type === 'son' ? 'son' : e.type === 'transition' ? 'video' : 'texte');
/** Pistes où un élément peut se poser : le verre est une pastille sur un texte, ou une fenêtre autour d'un plan vidéo ou image. */
export const fitsTrack = (e: Element, track: string): boolean => track === trackOf(e) || (e.type === 'verre' && track === 'video');
export const enterOf = (e: Element | undefined): Enter | undefined => {
  if (!e) return undefined;
  if (e.type === 'animation') return e.spec as Enter;
  if (e.type === 'texte') { const s = e.spec as TexteSpec; return s.enter ?? (s.enterRef ? enterOf(findElement(s.enterRef)) : undefined); }
  return undefined;
};
/** Valeurs de départ d'un bloc qui référence l'élément : le bloc reste libre de tout modifier ensuite. */
export function elementDefaults(e: Element, track?: string): Record<string, unknown> {
  const base = { el: e.id, track: track && fitsTrack(e, track) ? track : trackOf(e) } as Record<string, unknown>;
  if (e.type === 'verre' && base.track === 'video') return base; // fenêtre autour d'un plan : tout vient de l'élément
  const en = enterOf(e), anim = en ? (en.rise > 0 ? 'slide-up' : 'fade') : undefined;
  if (e.type === 'texte') { const s = e.spec as TexteSpec; return { ...base, size: s.size, color: s.color.slice(0, 7), bg: s.bg ? s.bg.slice(0, 7) : '', ...(s.y !== undefined ? { y: s.y } : {}), ...(anim ? { in: anim } : {}) }; }
  if (e.type === 'animation') return { ...base, ...(anim ? { in: anim } : {}) };
  if (e.type === 'verre') { const s = e.spec as VerreSpec; return { ...base, size: s.label.size, color: s.label.color.slice(0, 7), bg: s.fill.slice(0, 7), y: 0.5, in: 'fade' }; }
  if (e.type === 'son') { const s = e.spec as SonSpec; return { ...base, ...(s.src ? { src: s.src } : {}), volume: s.volume }; }
  const s = e.spec as TransSpec; return { ...base, transition: 'flou', tdur: s.dur, tradius: s.radius, tcurve: s.curve };
}

/** Courbe cubic-bezier (x1, y1, x2, y2) évaluée à l'avancement t (0 à 1). */
export function ease(c: Curve, t: number): number {
  if (t <= 0) return 0; if (t >= 1) return 1;
  const bez = (a: number, b: number, u: number): number => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 24; i++) { u = (lo + hi) / 2; if (bez(c[0], c[2], u) < t) lo = u; else hi = u; }
  return bez(c[1], c[3], u);
}

/** Ce que l'export ne rend pas : depuis le rendu natif, seul un élément introuvable (le bloc est alors rendu comme un bloc libre). */
export function elementNotes(e: Element | undefined, ref: string): string | null {
  if (!e) return ref ? `élément « ${ref} » introuvable dans la bibliothèque : le bloc est rendu comme un bloc libre` : null;
  return null;
}

/** Liste pour l'IA : groupée par type puis catégorie, filtrable. */
export function listText(items: Element[], f: { type?: string; tag?: string; origin?: string; q?: string }): string {
  const shown = filterElements(items, f);
  if (!shown.length) return `No element${f.type || f.tag || f.origin || f.q ? ' matches this filter' : ''}. Types: ${TYPES.map(([id]) => id).join(', ')}; origins: ${ORIGINS.map(([id]) => id).join(', ')}.`;
  const out = groupElements(shown).map((g) => `${g.type.toUpperCase()} (${g.count})\n${g.cats.map((c) => `  ${c.category}:\n${c.items.map((e) => `    - ${e.name} [id ${e.id}] [${e.origin}${e.origin === 'agent' || e.origin === 'importe' ? ' ' + e.by : ''}] tags: ${e.tags.join(', ') || 'none'}${e.use ? ` — ${e.use}` : ''}`).join('\n')}`).join('\n')}`);
  return `${out.join('\n')}\n\nThese are optional: you choose, or write free blocks, or create your own reusable element with element_save. Apply one with video_edit {op:"add", el:"<name or id>", text:"…", start, dur} (it becomes normal editable blocks linked to the element), or ignore the library and write free blocks.`;
}

export const ELEMENT_TOOLS = ['element_list', 'element_read', 'element_save', 'element_import', 'element_export'];
/** Outils MCP. `fileText` : contenu du fichier local déjà lu par l'app pour element_import (null si illisible). */
export function elementTool(st: ElementState, tool: string, a: Record<string, unknown>, client: string, now: number, fileText?: string | null): { text: string; isError: boolean; dirty: boolean } {
  const who = (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
  const bad = (text: string) => ({ text, isError: true, dirty: false });
  const pick = (): Element | undefined => findInList(allElements(st), a.name ?? a.id);
  if (tool === 'element_list') return { text: listText(allElements(st), { type: typeof a.type === 'string' ? a.type : '', tag: typeof a.tag === 'string' ? a.tag : '', origin: typeof a.origin === 'string' ? a.origin : '', q: typeof a.q === 'string' ? a.q : '' }), isError: false, dirty: false };
  if (tool === 'element_read') { const e = pick(); return e ? { text: JSON.stringify(e, null, 1), isError: false, dirty: false } : bad('Unknown element name or id (see element_list).'); }
  if (tool === 'element_export') { const e = pick(); return e ? { text: exportElement(e), isError: false, dirty: false } : bad('Unknown element name or id (see element_list).'); }
  if (tool === 'element_save') {
    const r = saveElement(st, a.element, who, now);
    return typeof r === 'string' ? bad(r) : { text: `Element "${r.name}" (${r.type}, ${r.category}) saved as a proposal from ${who}. The user sees it marked as yours. Use it with video_edit {op:"add", el:"${r.id}", …}.`, isError: false, dirty: true };
  }
  if (tool === 'element_import') {
    if (typeof a.path !== 'string' || !a.path.trim()) return bad('path: a local .json file inside the workspace (relative path). Nothing is ever fetched from the network.');
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(a.path)) return bad('Network sources are not supported: give a local file path.');
    if (fileText === null || fileText === undefined) return bad(`Cannot read "${a.path}" (missing file, or outside the workspace).`);
    if (fileText.length > 200_000) return bad('File too large (200 KB max).');
    const r = importElements(st, fileText, who, now);
    return { text: `${r.added.length} element(s) imported as yours${r.added.length ? ': ' + r.added.map((e) => `"${e.name}"`).join(', ') : ''}.${r.errors.length ? `\nRefused:\n${r.errors.join('\n')}` : ''}`, isError: !r.added.length && r.errors.length > 0, dirty: r.added.length > 0 };
  }
  return bad(`unknown tool: ${tool}`);
}
const findInList = (items: Element[], ref: unknown): Element | undefined => { const r = typeof ref === 'string' ? ref.trim() : ''; return r ? items.find((e) => e.id === r) ?? items.find((e) => norm(e.name) === norm(r)) : undefined; };
