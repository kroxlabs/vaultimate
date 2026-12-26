/** Le dossier du Studio : UN seul par machine, fixe (créé par l'app, ni choisi ni déplacé), indépendant des espaces ouverts.
 *  Ce module garde ce que le moteur (Rust) en dit ; les éditeurs vidéo et affiche y travaillent toujours. */
export type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
export interface StudioInfo {
  dir: string;
  exists: boolean;
  /** Ancien schéma `Studio/Studio` : lu comme le reste, jamais déplacé. */
  nested: string | null;
  /** Version de la structure codée (`studio.json`). */
  structure?: number;
}

let info: StudioInfo | null = null;
let pending: Promise<StudioInfo | null> | null = null;

export const studioInfo = (): StudioInfo | null => info;
/** Chemin du dossier, ou '' tant qu'il n'est pas connu. */
export const studioRoot = (): string => info?.dir ?? '';

/** Demande le dossier au moteur (une seule fois, sauf `force`). Hors application de bureau : null. */
export function loadStudioDir(invoke: Invoke | undefined, force = false): Promise<StudioInfo | null> {
  if (!invoke) return Promise.resolve(null);
  if (!pending || force) {
    pending = (async () => {
      try { info = (await invoke('studio_dir_get')) as StudioInfo; } catch { info = null; }
      return info;
    })();
  }
  return pending;
}

/** Où travaillent les outils du Studio : le dossier unique sur le bureau ; hors bureau (aperçu web), l'espace courant sans disque.
 *  Sur le bureau, tant que le dossier n'est pas connu : null (rien ne doit être créé dans un espace par erreur). */
export function studioTarget(desktop: boolean, fallbackRoot: string): { root: string; disk: boolean } | null {
  if (!desktop) return { root: fallbackRoot, disk: false };
  return info ? { root: info.dir, disk: true } : null;
}

/** Phrase pour l'humain quand l'ancien schéma est présent. */
export const nestedNotice = (i: StudioInfo | null): string => (i?.nested ? `Un ancien sous-dossier « Studio » existe dans le dossier du Studio (${i.nested}). Il est lu comme le reste ; rien n'a été déplacé. Le ranger est une décision humaine.` : '');

/** Pour les tests : repart d'un état vide. */
export function clearStudioDirCache(): void { info = null; pending = null; }
