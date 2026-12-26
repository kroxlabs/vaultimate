/** Références et styles du Studio : ce qu'on dépose (vidéo, image, lien) et les styles tirés de plusieurs références.
 *  Une référence garde ce que l'humain en dit et ce que l'IA y a vu ; les mesures d'une vidéo restent dans `references.json`.
 *  Un style est une recette écrite, pas un modèle entraîné. Étude seulement : aucune image ni aucun son n'en est repris. Pur. */
import { refText, type RefSheet } from './reference';
import { mediaKind } from './studio';

export const REFS_FILE = 'styles.json', REFS_DIR = 'medias/references';
export const MAX_ITEMS = 300, MAX_STYLES = 40;
const MAX_NOTE = 1500, MAX_SEEN = 6000, MAX_RECIPE = 6000;

export type RefKind = 'video' | 'image' | 'link';
export interface RefItem { id: string; kind: RefKind; title: string; path: string; url: string; note: string; seen: string; by: string; added: number }
export interface RefStyle { name: string; recipe: string; refs: string[]; by: string; updated: number }
export interface Library { items: RefItem[]; styles: RefStyle[] }
export const emptyLibrary = (): Library => ({ items: [], styles: [] });

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Seulement des adresses web : jamais `javascript:`, `file:` ni autre. */
export const cleanUrl = (v: unknown): string => { const s = clip(v, 500); return /^https?:\/\/[^\s<>"']+$/i.test(s) ? s : ''; };

export function parseLibrary(text: string | null | undefined): Library {
  if (!text) return emptyLibrary();
  let raw: unknown;
  // Un fichier abîmé n'est jamais pris pour vide : on écraserait la bibliothèque à la prochaine écriture.
  try { raw = JSON.parse(text); } catch { throw new Error(`${REFS_FILE} is unreadable`); }
  const r = isObj(raw) ? raw : {};
  const items = (Array.isArray(r.items) ? r.items : []).flatMap((x): RefItem[] => {
    if (!isObj(x) || !clip(x.id, 60)) return [];
    const kind: RefKind = x.kind === 'image' ? 'image' : x.kind === 'link' ? 'link' : 'video';
    return [{ id: clip(x.id, 60), kind, title: clip(x.title, 120), path: clip(x.path, 300), url: cleanUrl(x.url), note: clip(x.note, MAX_NOTE), seen: clip(x.seen, MAX_SEEN), by: clip(x.by, 40), added: Number(x.added) || 0 }];
  }).slice(0, MAX_ITEMS);
  const known = new Set(items.map((i) => i.id));
  const styles = (Array.isArray(r.styles) ? r.styles : []).flatMap((x): RefStyle[] => {
    if (!isObj(x) || !clip(x.name, 60)) return [];
    return [{ name: clip(x.name, 60), recipe: clip(x.recipe, MAX_RECIPE), refs: (Array.isArray(x.refs) ? x.refs : []).filter((i): i is string => typeof i === 'string' && known.has(i)), by: clip(x.by, 40), updated: Number(x.updated) || 0 }];
  }).slice(0, MAX_STYLES);
  return { items, styles };
}
export const serializeLibrary = (l: Library): string => JSON.stringify({ v: 1, ...l }, null, 1);

/** Retrouve une référence par identifiant, chemin ou adresse. */
export const findRef = (l: Library, key: string): RefItem | undefined => (key ? l.items.find((i) => i.id === key || i.path === key || i.url === key) : undefined);
export const findStyle = (l: Library, name: string): RefStyle | undefined => l.styles.find((s) => fold(s.name) === fold(name));

const titleOf = (path: string, url: string): string => (path ? path.slice(path.lastIndexOf('/') + 1).replace(/\.[a-z0-9]+$/i, '') : url.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 80));

export interface Outcome { text: string; isError: boolean; item?: RefItem }
const fail = (text: string): Outcome => ({ text, isError: true });

/** Ajoute une référence, ou complète celle qui a déjà ce chemin, cette adresse ou cet identifiant. Un champ absent garde sa valeur. */
export function addRef(l: Library, a: Record<string, unknown>, by: string, now: number, media: string[] | null): Outcome {
  const path = clip(a.path, 300).replace(/\\/g, '/'), rawUrl = clip(a.url, 500), url = cleanUrl(rawUrl);
  if (rawUrl && !url) return fail('url must start with http:// or https://');
  const old = findRef(l, clip(a.id, 60)) ?? findRef(l, path) ?? findRef(l, url);
  if (!old && !path && !url) return fail('give a path (a video or image file of the Studio folder), a url, or the id of an existing reference');
  if (path && path !== old?.path) {
    const k = mediaKind(path);
    if (k !== 'video' && k !== 'image') return fail(`"${path}" is not a video or an image`);
    if (media && !media.includes(path)) return fail(`"${path}" is not a file of the Studio folder (see video_list)`);
  }
  if (!old && l.items.length >= MAX_ITEMS) return fail(`the library is full (${MAX_ITEMS} references)`);
  const p = path || old?.path || '', u = url || old?.url || '';
  const has = (k: string): boolean => typeof a[k] === 'string';
  const item: RefItem = {
    id: old?.id ?? `ref${now.toString(36)}${l.items.length.toString(36)}`,
    kind: p ? (mediaKind(p) === 'image' ? 'image' : 'video') : 'link',
    title: (has('title') ? clip(a.title, 120) : old?.title) || titleOf(p, u),
    path: p, url: u,
    note: has('note') ? clip(a.note, MAX_NOTE) : old?.note ?? '',
    seen: has('observation') ? clip(a.observation, MAX_SEEN) : old?.seen ?? '',
    by: old?.by ?? by, added: old?.added ?? now,
  };
  if (old) l.items[l.items.indexOf(old)] = item; else l.items.unshift(item);
  return { text: `${old ? 'Updated' : 'Added'} reference ${item.id} "${item.title}" (${item.kind}).`, isError: false, item };
}
/** Retire de la bibliothèque et des styles ; le fichier du dossier n'est pas touché. */
export function removeRef(l: Library, id: string): boolean {
  const n = l.items.length;
  l.items = l.items.filter((i) => i.id !== id);
  for (const s of l.styles) s.refs = s.refs.filter((r) => r !== id);
  return l.items.length < n;
}

export function saveStyle(l: Library, a: Record<string, unknown>, by: string, now: number): Outcome {
  const name = clip(a.name, 60);
  if (!name) return fail('give the style a name');
  const old = findStyle(l, name);
  let refs = old?.refs ?? [];
  if (Array.isArray(a.refs)) {
    const found: string[] = [], unknown: string[] = [];
    for (const k of a.refs) { const r = findRef(l, String(k)); if (r) found.push(r.id); else unknown.push(String(k)); }
    if (unknown.length) return fail(`unknown reference(s): ${unknown.join(', ')} (see reference_list)`);
    refs = [...new Set(found)];
  }
  if (!old && l.styles.length >= MAX_STYLES) return fail(`too many styles (${MAX_STYLES})`);
  const style: RefStyle = { name: old?.name ?? name, recipe: typeof a.recipe === 'string' ? clip(a.recipe, MAX_RECIPE) : old?.recipe ?? '', refs, by, updated: now };
  if (old) l.styles[l.styles.indexOf(old)] = style; else l.styles.push(style);
  return { text: `Style "${style.name}" saved with ${refs.length} reference(s).`, isError: false };
}

const median = (v: number[]): number | null => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 100) / 100;
};
/** Ce que les vidéos mesurées d'un style ont en commun : des médianes, et combien de vidéos les portent. */
export interface StyleStats { measured: number; videos: number; duration: number | null; shot: number | null; cuts: number | null; bpm: number | null; motion: number | null; palette: string[] }
export function styleStats(l: Library, s: RefStyle, sheets: RefSheet[]): StyleStats {
  const videos = s.refs.map((id) => findRef(l, id)).filter((i): i is RefItem => i?.kind === 'video');
  const m = videos.map((i) => sheets.find((x) => x.path === i.path)).filter((x): x is RefSheet => !!x);
  const nums = (f: (x: RefSheet) => number | null | undefined): number[] => m.map(f).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  const colors = new Map<string, number>();
  for (const x of m) for (const c of x.look?.palette ?? []) colors.set(c.hex, (colors.get(c.hex) ?? 0) + c.share);
  return {
    measured: m.length, videos: videos.length, duration: median(nums((x) => x.duration)), shot: median(nums((x) => x.avgS)), cuts: median(nums((x) => x.cutsPer10s)),
    bpm: median(nums((x) => x.tempo?.bpm)), motion: median(nums((x) => x.look?.motion)), palette: [...colors].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([h]) => h),
  };
}
export function statsLine(s: StyleStats): string {
  if (!s.measured) return s.videos ? `${s.videos} video(s), none measured yet (run reference_analyse on them)` : 'no video in this style';
  const part = (label: string, v: number | null, u = ''): string => (v === null ? '' : `${label} ${v}${u}`);
  return [`measured on ${s.measured}/${s.videos} video(s)`, part('duration', s.duration, 's'), part('average shot', s.shot, 's'), part('cuts per 10 s', s.cuts), part('tempo', s.bpm, ' BPM'), part('motion', s.motion), s.palette.length ? `colours ${s.palette.join(' ')}` : '']
    .filter(Boolean).join('; ');
}

const itemText = (i: RefItem, sheets: RefSheet[]): string => {
  const m = i.path ? sheets.find((x) => x.path === i.path) : undefined;
  return [
    `- ${i.id} [${i.kind}] "${i.title}"${i.path ? ` file ${i.path}` : ''}${i.url ? ` link ${i.url}` : ''}`,
    i.note ? `  Human's note: ${i.note}` : '',
    i.seen ? `  Seen: ${i.seen.replace(/\n/g, '\n  ')}` : '  Not described yet.',
    m ? `  ${refText(m).replace(/\n/g, '\n  ')}` : i.kind === 'video' ? '  Not measured yet (reference_analyse).' : '',
  ].filter(Boolean).join('\n');
};
const RULE = 'Study only: take the structure, rhythm and craft; never reuse their images, sounds, texts, logos or brands. A link alone has no content here: ask the human to drop the file.';
/** Ce que l'IA lit. Avec `style`, la recette et ses références seulement. */
export function libraryText(l: Library, sheets: RefSheet[], style?: string): Outcome {
  if (style) {
    const s = findStyle(l, style);
    if (!s) return fail(`no style "${style}". Styles: ${l.styles.map((x) => x.name).join(', ') || 'none yet'}`);
    return { isError: false, text: [`STYLE "${s.name}" (${statsLine(styleStats(l, s, sheets))})`, s.recipe ? `Recipe:\n${s.recipe}` : 'No recipe yet: look at each reference (reference_look), then write it with reference_style.', 'References:', ...s.refs.map((id) => itemText(findRef(l, id)!, sheets)), RULE].join('\n') };
  }
  if (!l.items.length) return { isError: false, text: 'No reference yet. The human drops videos, images or links in Studio > Références, or you add one with reference_add.' };
  return { isError: false, text: [
    `STYLES (${l.styles.length}):`, ...l.styles.map((s) => `- "${s.name}": ${s.refs.length} reference(s)${s.recipe ? '' : ', recipe to write'}; ${statsLine(styleStats(l, s, sheets))}`),
    `REFERENCES (${l.items.length}):`, ...l.items.map((i) => itemText(i, sheets)), RULE,
  ].join('\n') };
}
