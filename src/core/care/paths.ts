/** Calculs de chemins du vault. */
import { folderOf } from '../analyze';

export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const stripMd = (path: string): string => path.replace(/\.md$/i, '');
export const noteName = (path: string): string => stripMd(baseName(path));
export const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);

/** Chemin désigné depuis un dossier ; null s'il sort du vault. */
export function resolveFrom(folder: string, relative: string): string | null {
  const parts = folder ? folder.split('/') : [];
  for (const part of relative.split('/')) {
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export function relativeTo(folder: string, path: string): string {
  const from = folder ? folder.split('/') : [];
  const to = path.split('/');
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/');
}

/** Niveau 1 (strict) : seulement la casse et les accents ; espaces, tirets et traits bas comptent. */
export const strictName = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Niveau 2 (souple) : nom comparable sans casse, accents, espaces, tirets ni traits bas. */
export const normalizeName = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s_\-\u2010-\u2015\u2212]+/g, '');

export type LinkMode = 'relative' | 'root' | 'suffix' | 'name';

/** Index des fichiers connus, sans tenir compte de la casse. */
export function fileIndex(paths: Iterable<string>) {
  const byLower = new Map<string, string>();
  for (const path of paths) if (!byLower.has(path.toLowerCase())) byLower.set(path.toLowerCase(), path);
  /** Fichiers rangés par nom, avec et sans « .md », pour ne pas tout parcourir à chaque lien. */
  const byName = new Map<string, string[]>();
  for (const [low, path] of byLower) {
    for (const name of new Set([baseName(low), stripMd(baseName(low))])) {
      const list = byName.get(name);
      if (list) list.push(path);
      else byName.set(name, [path]);
    }
  }

  const exact = (path: string | null): string | undefined =>
    path ? byLower.get(path.toLowerCase()) ?? byLower.get(`${path.toLowerCase()}.md`) : undefined;

  /** Fichier désigné par un chemin écrit dans la note `source`. */
  function resolve(source: string, target: string, kind: 'wiki' | 'md'): { path: string; mode: LinkMode } | null {
    const hit = (path: string | undefined, mode: LinkMode) => (path ? { path, mode } : null);
    if (target.startsWith('/')) return hit(exact(target.slice(1)), 'root');
    const dotted = /^\.\.?\//.test(target);
    if (dotted || kind === 'md') {
      const found = hit(exact(resolveFrom(folderOf(source), target)), 'relative');
      if (found || dotted) return found;
    }
    const wanted = target.toLowerCase();
    const named = byName.get(baseName(wanted)) ?? [];
    if (!target.includes('/')) return named.length ? { path: named[0], mode: 'name' } : null;
    const full = exact(target);
    if (full) return { path: full, mode: 'root' };
    const ends = named.filter((p) => [p.toLowerCase(), stripMd(p.toLowerCase())].some((c) => c.endsWith(`/${wanted}`)));
    return ends.length === 1 ? { path: ends[0], mode: 'suffix' } : null;
  }

  return { resolve };
}
