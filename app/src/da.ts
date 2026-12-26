/** Direction artistique (DA) d'un produit : quels éléments, polices, couleurs, tempo, niveau sonore et effets à éviter.
 *  Dictée par l'humain à son IA ou définie par l'IA ; c'est l'IA qui choisit ensuite ce qu'elle met. « Général » vaut pour tout. Pur. */
import { BANS, type BanId } from './bans';

export const GENERAL = 'Général';
export interface Da {
  name: string; notes: string;
  elements: string[]; fonts: { titre?: string; texte?: string }; colors: string[];
  bpm?: number; loudness?: number; bans: BanId[];
  by: string; updated: number;
}
const MAX_DA = 40, MAX_NOTES = 2000;
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function parseDaList(text: string | null | undefined): Da[] {
  try {
    const raw = JSON.parse(text ?? '[]') as unknown;
    return (Array.isArray(raw) ? raw : []).flatMap((r) => { if (!isObj(r) || !clip(r.name, 60)) return []; return [clean(r, clip(r.by, 40) || 'IA', Number(r.updated) || 0)]; }).slice(0, MAX_DA);
  } catch { return []; }
}
function clean(r: Record<string, unknown>, by: string, now: number, base?: Da): Da {
  const has = (k: string): boolean => r[k] !== undefined;
  const fonts = isObj(r.fonts) ? r.fonts : {};
  const num = (v: unknown, lo: number, hi: number): number | undefined => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) && n >= lo && n <= hi ? n : undefined; };
  const bpm = has('bpm') ? num(r.bpm, 40, 220) : base?.bpm, loud = has('loudness') ? num(r.loudness, -30, -5) : base?.loudness;
  return {
    name: clip(r.name, 60), notes: has('notes') ? clip(r.notes, MAX_NOTES) : base?.notes ?? '',
    elements: has('elements') ? (Array.isArray(r.elements) ? r.elements : []).map((e) => clip(e, 80)).filter(Boolean).slice(0, 60) : base?.elements ?? [],
    fonts: has('fonts') ? { ...(clip(fonts.titre, 60) ? { titre: clip(fonts.titre, 60) } : {}), ...(clip(fonts.texte, 60) ? { texte: clip(fonts.texte, 60) } : {}) } : base?.fonts ?? {},
    colors: has('colors') ? (Array.isArray(r.colors) ? r.colors : []).filter((c): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 8) : base?.colors ?? [],
    ...(bpm !== undefined ? { bpm } : {}), ...(loud !== undefined ? { loudness: loud } : {}),
    bans: has('bans') ? BANS.map((b) => b.id).filter((id) => Array.isArray(r.bans) && r.bans.includes(id)) : base?.bans ?? [],
    by, updated: now,
  };
}
export const findDa = (list: Da[], name: unknown): Da | undefined => { const n = norm(String(name ?? '')); return n ? list.find((d) => norm(d.name) === n) : undefined; };

/** Crée ou complète une DA (les champs absents restent). `fonts` : polices réellement disponibles. */
export function saveDa(list: Da[], raw: unknown, by: string, now: number, fonts: string[], elements: string[]): { list: Da[]; text: string; isError: boolean } {
  const fail = (text: string) => ({ list, text, isError: true });
  if (!isObj(raw) || !clip(raw.name, 60)) return fail('da: an object with a name (the product or "Général"), then notes, elements, fonts {titre, texte}, colors, bpm, loudness, bans.');
  const prev = findDa(list, raw.name);
  if (!prev && list.length >= MAX_DA) return fail('Too many art directions.');
  const unknownFont = Object.values(isObj(raw.fonts) ? raw.fonts : {}).filter((f) => typeof f === 'string' && f && !fonts.includes(f));
  if (unknownFont.length) return fail(`Unknown font(s): ${unknownFont.join(', ')}. Available: ${fonts.join(', ')} (others can be proposed with addon_propose).`);
  const unknownEl = (Array.isArray(raw.elements) ? raw.elements : []).filter((e) => typeof e !== 'string' || !elements.some((x) => norm(x) === norm(e)));
  if (unknownEl.length) return fail(`Unknown element(s): ${unknownEl.join(', ')}. See element_list.`);
  if (Array.isArray(raw.bans)) { const bad = raw.bans.filter((b) => !BANS.some((x) => x.id === b)); if (bad.length) return fail(`Unknown ban(s): ${bad.join(', ')}. Valid: ${BANS.map((b) => b.id).join(', ')}.`); }
  const next = clean(raw, by, now, prev);
  if (prev) next.name = prev.name;
  return { list: [...list.filter((d) => d !== prev), next], text: `Art direction "${next.name}" saved. The human sees it in Elements. Set it on a film with video_edit {op:"film", da:"${next.name}"}.`, isError: false };
}
export const removeDa = (list: Da[], name: string): Da[] => { const d = findDa(list, name); return list.filter((x) => x !== d); };

/** DA qui s'appliquent à un film : « Général » puis celle du produit. */
export function activeDa(list: Da[], filmDa?: string): Da[] {
  const general = findDa(list, GENERAL), own = findDa(list, filmDa);
  return [general, own && own !== general ? own : undefined].filter((d): d is Da => !!d);
}
export const bansOf = (das: Da[]): BanId[] => [...new Set(das.flatMap((d) => d.bans))];
export function daText(d: Da): string {
  const bits = [d.elements.length ? `elements: ${d.elements.join(', ')}` : '', d.fonts.titre || d.fonts.texte ? `fonts: title ${d.fonts.titre ?? 'free'}, text ${d.fonts.texte ?? 'free'}` : '', d.colors.length ? `colors: ${d.colors.join(' ')}` : '', d.bpm ? `tempo: ${d.bpm} BPM` : '', d.loudness !== undefined ? `loudness: ${d.loudness} LUFS` : '', d.bans.length ? `never: ${d.bans.join(', ')}` : '', d.notes ? `notes: ${d.notes}` : ''].filter(Boolean);
  return `ART DIRECTION "${d.name}" — ${bits.join(' · ') || 'empty'}`;
}
export function daListText(list: Da[]): string {
  return list.length ? `${list.map(daText).join('\n')}\nPick the one of the product, set it on the film (video_edit {op:"film", da:"<name>"}) and choose what to use.` : 'No art direction yet. When the human describes one (or if you define it yourself for a product), save it with da_save. You decide what to use: library elements are optional.';
}

let LIST: Da[] = [];
export const daList = (): Da[] => LIST;
export const setDaList = (l: Da[]): Da[] => (LIST = l);
