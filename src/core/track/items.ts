/** Ce que les notes disent du suivi : éléments, équipe, repères de pack. Lecture seule, tolérante. */
import { isTemplateFolder } from '../names';
import { forClaude } from '../agent/names';
import { entryValue, oneLine, parseProperties, Refusal, refusalFor, validDate } from './frontmatter';
import { Field, FIELDS, isClosed, PACK_PROP, PRIORITIES, statusesOf, TEAM_TYPE, TYPE_PROP } from './schema';

export interface NoteMeta {
  /** Valeur de la propriété `vaultimate`, vide si la note n'est pas un élément. */
  type: string;
  /** Repère stable d'une note créée par un pack. */
  pack: string;
  /** Valeurs telles qu'elles sont écrites. */
  fields: Record<Field, string>;
  /** Propriétés que l'on ne réécrira pas, avec la raison. */
  locked: Partial<Record<Field, Refusal>>;
  /** Note d'équipe seulement. */
  members: string[];
  agent?: string;
}

const MAX_MEMBERS = 100;

/** Texte montré pour un lien `[[chemin|nom]]`, sinon le texte tel quel. */
export function displayName(value: string): string {
  const link = /^\s*\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]\s*$/.exec(value);
  if (!link) return value.trim();
  return (link[2] ?? '').trim() || (link[1].split('/').pop() as string).replace(/\.md$/i, '').trim();
}

export const personKey = (name: string): string => displayName(name).normalize('NFC').toLowerCase();

/** Membres : les puces de la note d'équipe, hors code et commentaires. */
export function readMembers(body: string): string[] {
  const visible = body.replace(/^ {0,3}(```|~~~)[\s\S]*?(^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, '').replace(/<!--[\s\S]*?(-->|$)/g, '');
  const found = new Map<string, string>();
  for (const line of visible.split(/\r?\n/)) {
    const bullet = /^[-*+][ \t]+(?!\[[ xX]\])(.+)$/.exec(line);
    if (!bullet) continue;
    const name = oneLine(displayName(bullet[1]), 80);
    if (name && !found.has(personKey(name))) found.set(personKey(name), name);
    if (found.size >= MAX_MEMBERS) break;
  }
  return [...found.values()];
}

/** Clé d'un projet : le nom de la note visée par le lien. */
export function linkKey(value: string): string {
  const link = /\[\[([^\]|#]*)/.exec(value);
  const written = link ? link[1] : value;
  return (written.split('/').pop() as string).replace(/\.md$/i, '').trim().normalize('NFC').toLowerCase();
}

export function readMeta(content: string): NoteMeta | null {
  // Filtre rapide : la plupart des notes n'ont rien à voir avec le suivi.
  if (!content.includes(TYPE_PROP)) return null;
  const parsed = parseProperties(content);
  if (parsed.close < 0) return null;
  const read = (name: string): string => {
    const entry = parsed.entries.find((e) => e.key === name);
    return entry ? oneLine(entryValue(entry), name === 'owner' ? 6000 : 300) : '';
  };
  const type = read(TYPE_PROP);
  const pack = read(PACK_PROP);
  if (!type && !pack) return null;
  const fields = {} as Record<Field, string>;
  const locked: NoteMeta['locked'] = {};
  for (const field of FIELDS) {
    fields[field] = read(field);
    const reason = refusalFor(parsed, field);
    if (reason) locked[field] = reason;
  }
  const body = type === TEAM_TYPE ? parsed.lines.slice(parsed.close + 1).map((l) => l.text).join('\n') : '';
  const agent = read('agent');
  return { ...(agent ? { agent } : {}), type, pack, fields, locked, members: body ? readMembers(body) : [] };
}

export interface Item {
  path: string;
  name: string;
  type: string;
  fields: Record<Field, string>;
  locked: NoteMeta['locked'];
  /** Propriété « agent » : vide ou « claude… » quand Claude peut la prendre. */
  agent?: string;
}

interface Noted { path: string; name: string; meta?: NoteMeta }

export const inTemplates = (path: string): boolean => path.split('/').slice(0, -1).some(isTemplateFolder);

const excludedBy = (excluded: string[]) => {
  const keys = excluded.map((f) => f.trim().replace(/^\/+|\/+$/g, '').normalize('NFC').toLowerCase()).filter(Boolean);
  return (path: string) => keys.some((f) => path.normalize('NFC').toLowerCase().startsWith(`${f}/`));
};

/** Les éléments suivis : les modèles et les dossiers ignorés n'en font pas partie. */
export function collectItems(notes: Noted[], excluded: string[] = []): Item[] {
  const skip = excludedBy(excluded);
  const items: Item[] = [];
  for (const { path, name, meta } of notes) {
    if (!meta?.type || meta.type === TEAM_TYPE || inTemplates(path) || skip(path)) continue;
    items.push({ path, name, type: meta.type, fields: { ...meta.fields }, locked: meta.locked, ...(meta.agent ? { agent: meta.agent } : {}) });
  }
  return items;
}

export interface Team {
  /** Notes d'équipe trouvées, la première sert à l'ouverture. */
  notes: string[];
  members: string[];
}

export function collectTeam(notes: Noted[], excluded: string[] = []): Team {
  const skip = excludedBy(excluded);
  const found = notes.filter((n) => n.meta?.type === TEAM_TYPE && !inTemplates(n.path) && !skip(n.path))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const members = new Map<string, string>();
  for (const note of found) for (const name of note.meta!.members) if (!members.has(personKey(name))) members.set(personKey(name), name);
  return { notes: found.map((n) => n.path), members: [...members.values()] };
}

export const isOverdue = (item: Item, today: string): boolean =>
  validDate(item.fields.due) && item.fields.due < today && !isClosed(item.type, item.fields.status);

export interface Filters {
  type: string;
  /** Vide : tout le monde ; « - » : sans responsable ; sinon la clé d'une personne. */
  owner: string;
  project: string;
  mine: boolean;
  /** Seulement les tâches que Claude peut prendre. */
  claude?: boolean;
}

/** Éléments d'une liste écrite dans une valeur : les virgules entre guillemets ou crochets ne coupent pas. */
function splitList(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if ((c === '"' || c === '\'') && !current.trim()) quote = c;
    else if (c === '[') depth++;
    else if (c === ']') depth--;
    else if (c === ',' && depth <= 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  parts.push(current);
  return parts.map((part) => part.trim().replace(/^(["'])([\s\S]*)\1$/, '$2').trim()).filter(Boolean);
}

/**
 * Les personnes écrites dans la propriété du responsable, quelle que soit la forme :
 * `Alex`, `Alex, Sam`, `[Alex, Sam]`, `[[Alex]]`, ou une liste de liens.
 */
export function ownerNames(value: string): string[] {
  let text = value.trim();
  if (!text) return [];
  // Une liste en ligne `[a, b]` ; un lien `[[a]]` seul n'en est pas une.
  const single = /^\[\[[^\]]*\]\]$/.test(text);
  if (!single && text.startsWith('[') && text.endsWith(']') && !(text.startsWith('[[') && text.includes(']],'))) text = text.slice(1, -1);
  return [...new Set(splitList(text).map(displayName).filter(Boolean))];
}

/** Ce que l'on montre pour un responsable. */
export const ownerLabel = (value: string): string => ownerNames(value).join(', ') || (isEmptyList(value) ? '' : value.trim());

/** `[]` ne désigne personne. */
export const isEmptyList = (value: string): boolean => /^\[\s*\]$/.test(value.trim());

/** Clés des responsables : une liste compte pour chacun. */
export const ownersOf = (item: Item): string[] => {
  const written = item.fields.owner.trim();
  if (!written || isEmptyList(written)) return [];
  // La valeur entière reste une clé : un membre peut s'appeler « Nom, Prénom ».
  return [...new Set([personKey(written), ...ownerNames(written).map(personKey)])];
};

export function filterItems(items: Item[], filters: Filters, me: string): Item[] {
  const mine = me ? personKey(me) : '';
  return items.filter((item) => {
    if (filters.type && item.type !== filters.type) return false;
    if (filters.claude && !(item.type === 'task' && forClaude(item.agent ?? ''))) return false;
    const owners = ownersOf(item);
    if (filters.mine && !(mine && owners.includes(mine))) return false;
    if (filters.owner === '-' ? owners.length > 0 : filters.owner && !owners.includes(filters.owner)) return false;
    if (filters.project) {
      const own = item.type === 'project' ? linkKey(item.path) : '';
      if (own !== filters.project && !(item.fields.project && linkKey(item.fields.project) === filters.project)) return false;
    }
    return true;
  });
}

export const SORTS = ['urgency', 'due', 'name', 'priority', 'status'] as const;
export type SortBy = (typeof SORTS)[number];

/** Tri de la liste et des colonnes ; à égalité, l'ordre d'urgence reste. */
export function orderItems(items: Item[], by: SortBy, today: string): Item[] {
  const urgent = sortItems(items, today);
  if (by === 'urgency') return urgent;
  if (by === 'name') return urgent.sort((a, b) => a.name.localeCompare(b.name));
  const rank = (item: Item): string => {
    if (by === 'due') return validDate(item.fields.due) ? item.fields.due : '9999-99-99';
    const list: readonly string[] = by === 'priority' ? PRIORITIES : statusesOf(item.type);
    const at = list.indexOf(by === 'priority' ? item.fields.priority : item.fields.status);
    return String(at < 0 ? list.length : at).padStart(2, '0');
  };
  return urgent.map((item) => [rank(item), item] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, item]) => item);
}

/** Retards d'abord, puis par échéance (sans date à la fin), puis par nom. */
export function sortItems(items: Item[], today: string): Item[] {
  const rank = (item: Item) => `${isOverdue(item, today) ? 0 : 1}${validDate(item.fields.due) ? item.fields.due : '9999-99-99'}`;
  return items.map((item) => [rank(item), item] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1].name.localeCompare(b[1].name) || (a[1].path < b[1].path ? -1 : 1)))
    .map(([, item]) => item);
}
