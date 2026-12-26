/**
 * Dossiers privés : jamais analysés, cités, résumés ni modifiés. Reconnus à leur nom dans les huit langues,
 * sans aucun réglage à faire ; l'utilisateur peut en ajouter ou en rendre un visible.
 */
import type { Config, VaultSnapshot } from './analyze';

const PRIVATE = /^(perso|personnel|priv[ée]|private|personal|privat|pers[öo]nlich|privado|privada|privato|personale|pessoal|particular|私人|个人|個人|プライベート)$/iu;
const PREFIX = /^\d+\s*[-_.)]?\s*/;

export const isPrivateName = (segment: string): boolean => PRIVATE.test(segment.normalize('NFC').replace(PREFIX, '').trim());

const trim = (folder: string): string => folder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
const key = (folder: string): string => trim(folder).normalize('NFC').toLowerCase();

/** Ce chemin est-il ce dossier, ou dedans ? */
export const isInside = (path: string, folder: string): boolean =>
  key(path) === key(folder) || key(path).startsWith(`${key(folder)}/`);

/** Dossiers existants dont le nom dit « privé » : le plus haut suffit, ses sous-dossiers le suivent. */
export function detectedPrivate(folders: Iterable<string>): string[] {
  const found = new Set<string>();
  for (const folder of folders) {
    const parts = trim(folder).split('/');
    const rank = parts.findIndex(isPrivateName);
    if (rank >= 0) found.add(parts.slice(0, rank + 1).join('/'));
  }
  return [...found].sort();
}

/** Les dossiers d'un relevé, y compris ceux qu'on ne connaît que par le chemin d'une note. */
export function foldersOf(snapshot: Pick<VaultSnapshot, 'folders' | 'notes'>): string[] {
  const all = new Set(snapshot.folders);
  for (const note of snapshot.notes) {
    const parts = note.path.split('/').slice(0, -1);
    parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join('/')));
  }
  return [...all];
}

export function privateFolders(folders: Iterable<string>, config: Config): string[] {
  const all = [...detectedPrivate(folders), ...(config.private ?? []).map(trim).filter(Boolean)];
  const shared = new Set((config.shared ?? []).map(key));
  return [...new Set(all)].filter((folder) => !shared.has(key(folder))).sort();
}

/** Dossiers à ne jamais toucher : les dossiers ignorés et les dossiers privés. */
export const hiddenFolders = (folders: Iterable<string>, config: Config): string[] =>
  [...new Set([...config.excluded.map(trim).filter(Boolean), ...privateFolders(folders, config)])];

/** La même configuration, dossiers privés compris. L'appliquer deux fois ne change rien. */
export const guarded = (config: Config, snapshot: Pick<VaultSnapshot, 'folders' | 'notes'>): Config =>
  ({ ...config, excluded: hiddenFolders(foldersOf(snapshot), config) });
