/** Résolution prudente des références et repérage de tout ce qui désigne un chemin. Fonctions pures. */
import { folderOf } from '../analyze';
import { findLinks, LinkRef, safeDecode } from '../care/links';
import { baseName, resolveFrom, stripMd } from '../care/paths';

/** Clé de comparaison d'un chemin, comme Obsidian le normalise : sans casse, NFC, espaces insécables. */
export const pathKey = (path: string): string => path.replace(/[\u00a0\u202f]/g, ' ').normalize('NFC').toLowerCase();

export interface Resolution {
  /** Tous les fichiers qu'un lien pourrait désigner. Plus d'un : on ne sait pas lequel Obsidian choisit. */
  files: string[];
  /** Atteint par un chemin complet, depuis la racine ou depuis le dossier de la note. */
  exact: boolean;
  /** Atteint depuis le dossier de la note. */
  relative: boolean;
}

/**
 * « ./x » et « ../x » ramenés au dossier de la note, comme Obsidian le fait avant de chercher. `base` : le
 * dossier atteint, avec son « / » ; c'est lui qu'Obsidian préfère ensuite entre plusieurs fins de chemin.
 */
function fromSource(folder: string, wanted: string): { path: string; base: string } {
  let rest = wanted.startsWith('./../') ? wanted.slice(2) : wanted;
  let base = folder;
  if (rest.startsWith('./')) rest = rest.slice(2);
  else {
    // Au-dessus de la racine, Obsidian reste à la racine et continue.
    for (; rest.startsWith('../'); base = folderOf(base)) rest = rest.slice(3);
  }
  const prefix = base ? `${base}/` : '';
  return { path: prefix + rest, base: prefix };
}

const isDotted = (target: string): boolean => /^\.\.?\//.test(target);

export function linkIndex(paths: Iterable<string>) {
  const full = new Map<string, string>();
  const byName = new Map<string, string[]>();
  /** Comme Obsidian : les fichiers qu'il indexe (visibles), rangés par nom complet. */
  const indexed = new Map<string, string[]>();
  const add = (path: string) => {
    const key = pathKey(path);
    if (full.has(key)) return;
    full.set(key, path);
    if (!path.split('/').some((part) => part.startsWith('.'))) {
      const group = indexed.get(baseName(key));
      if (group) group.push(path);
      else indexed.set(baseName(key), [path]);
    }
    for (const name of new Set([baseName(key), stripMd(baseName(key))])) {
      const list = byName.get(name);
      if (list) list.push(path);
      else byName.set(name, [path]);
    }
  };
  for (const path of paths) add(path);

  const exactAll = (path: string | null): string[] => {
    if (!path) return [];
    const key = pathKey(path);
    return [full.get(key), full.get(`${key}.md`)].filter((p): p is string => p !== undefined);
  };

  /**
   * Le fichier qu'Obsidian ouvre pour ce lien, ou null : `MetadataCache.getLinkpathDest` d'obsidian 1.15.1.
   * Entre deux chemins de même longueur, son choix dépend de l'ordre d'indexation : un tel lien a
   * plusieurs candidats et n'est jamais touché.
   */
  function opens(source: string, target: string): string | null {
    let wanted = pathKey(target);
    let name = baseName(wanted);
    let group = name.includes('.') ? indexed.get(name) : undefined;
    if (!group) {
      wanted = pathKey(`${target}.md`);
      name = baseName(wanted);
      group = indexed.get(name);
    }
    if (!group) return null;
    if (name === wanted && group.length === 1) return group[0];
    let folder = pathKey(folderOf(source));
    const candidates = group;
    const at = (key: string) => candidates.find((p) => pathKey(p) === key);
    if (isDotted(wanted)) {
      ({ path: wanted, base: folder } = fromSource(folder, wanted));
      const hit = at(wanted);
      if (hit !== undefined) return hit;
    }
    if (wanted.startsWith('/')) wanted = wanted.slice(1);
    const hit = at(wanted);
    if (hit !== undefined) return hit;
    if (target.startsWith('/')) return null;
    // Fin de chemin, sans exiger de « / » devant : « dev/note » désigne aussi « webdev/note ».
    const ends = candidates.filter((p) => pathKey(p).endsWith(wanted)).sort((a, b) => a.length - b.length);
    return ends.find((p) => pathKey(p).startsWith(folder)) ?? ends[0] ?? null;
  }

  /** Les candidats dont le chemin finit ainsi, avec ou sans « / » devant. */
  const ending = (wanted: string): string[] => (byName.get(baseName(wanted)) ?? [])
    .filter((p) => [pathKey(p), stripMd(pathKey(p))].some((k) => k.endsWith(wanted)));

  function resolve(source: string, target: string): Resolution {
    const found = new Set<string>();
    let exact = false;
    let relative = false;
    const take = (list: string[]) => { for (const path of list) found.add(path); return list.length > 0; };
    if (target.startsWith('/')) exact = take(exactAll(target.slice(1)));
    else {
      relative = take(exactAll(resolveFrom(folderOf(source), target)));
      exact = relative;
      if (!isDotted(target)) {
        if (take(exactAll(target))) exact = true;
        const wanted = pathKey(target);
        // Un nom seul désigne tous les fichiers de ce nom.
        take(wanted.includes('/') ? ending(wanted) : byName.get(wanted) ?? []);
      } else if (!relative) {
        // Rien à l'endroit désigné : Obsidian se rabat sur le chemin exact, puis sur les fins de chemin.
        const wanted = fromSource(pathKey(folderOf(source)), pathKey(target)).path;
        if (!take(exactAll(wanted))) take(ending(wanted));
      }
    }
    // Les candidats contiennent toujours ce qu'Obsidian ouvrirait.
    const opened = opens(source, target);
    if (opened !== null) found.add(opened);
    return { files: [...found].sort(), exact, relative };
  }

  return { resolve, opens };
}

export type LinkIndex = ReturnType<typeof linkIndex>;

export interface CanvasString {
  /** Clé JSON dont la chaîne est la valeur. */
  key: string;
  /** Bornes du littéral, guillemets compris. */
  start: number;
  end: number;
  value: string;
}

/** Chaînes « file », « background » et « text » d'un Canvas, avec leur position ; null si le JSON est illisible. */
export function canvasStrings(content: string): CanvasString[] | null {
  try {
    if (content.trim()) JSON.parse(content);
  } catch {
    return null;
  }
  const out: CanvasString[] = [];
  const literal = /"(?:[^"\\]|\\.)*"/g;
  let key = '';
  let match: RegExpExecArray | null;
  while ((match = literal.exec(content))) {
    const end = match.index + match[0].length;
    const value = JSON.parse(match[0]) as string;
    if (/^\s*:/.test(content.slice(end, end + 40))) key = value;
    else if (key === 'file' || key === 'background' || key === 'text') out.push({ key, start: match.index, end, value });
  }
  return out;
}

export { findLinks };
export type { LinkRef };

/** Chemins écrits dans du HTML (`src`, `href`), hors adresses externes et ancres. */
export function htmlRefs(content: string): string[] {
  const out: string[] = [];
  const attribute = /\b(?:src|href)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/gi;
  let match: RegExpExecArray | null;
  while ((match = attribute.exec(content))) {
    const raw = (match[1] ?? match[2]).trim().split('#')[0].split('?')[0];
    if (raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw) && !raw.startsWith('//')) out.push(safeDecode(raw));
  }
  return out;
}

/** Wikilinks que `findLinks` ne rend pas (code, commentaires) : certains plugins les lisent quand même. */
export function hiddenWikiLinks(content: string, known: LinkRef[]): string[] {
  const starts = new Set(known.map((l) => l.start));
  const out: string[] = [];
  const wiki = /\[\[([^[\]\n]+?)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = wiki.exec(content))) {
    const path = match[1].split(/\\?\||#|\^/)[0];
    const lead = path.length - path.replace(/^\s+/, '').length;
    if (path.trim() && !starts.has(match.index + 2 + lead)) out.push(path.trim());
  }
  return out;
}

const QUERY_BLOCK = /^[ \t>]*(`{3,}|~{3,})[ \t]*(?:dataviewjs|dataview|tasks|query|base|tracker|button|chart|meta-bind[\w-]*)\b[^\n]*\n([\s\S]*?)(?:^[ \t>]*\1|(?![\s\S]))/gim;

/** Blocs et expressions que des plugins interprètent : Dataview, Tasks, recherche, bases. */
export function queryTexts(content: string): string[] {
  const out: string[] = [];
  for (const match of content.matchAll(QUERY_BLOCK)) out.push(match[2]);
  for (const match of content.matchAll(/`\s*\$?=[^`\n]*`/g)) out.push(match[0]);
  return out;
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Une requête ou un fichier de configuration nomme-t-il ce dossier ? */
export const namesFolder = (folder: string): RegExp =>
  new RegExp(`(?:^|["'\\s(:=,/])${escapeRegex(folder)}(?=$|["'\\s),/])`, 'imu');

/** Positions où « dossier/ » est écrit en toutes lettres (texte déjà en minuscules). */
export function pathMentions(lower: string, folderLower: string): number[] {
  const out: number[] = [];
  const wanted = `${folderLower}/`;
  for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, at + 1)) {
    if (at === 0 || /[\s"'`([<:=>,|]/.test(lower[at - 1])) out.push(at);
  }
  return out;
}
