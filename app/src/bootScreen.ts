/** Écran de chargement des vaults au démarrage : affiché jusqu'à ce que chaque vault enregistré soit lu et construit. */
export interface BootState { total: number; done: number; current: string; failed: string[] }

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

/** Nom lisible d'un vault : le dernier dossier du chemin. */
export const vaultName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export const startBoot = (paths: string[]): BootState => ({ total: paths.length, done: 0, current: paths[0] ? vaultName(paths[0]) : '', failed: [] });

/** Avance d'un vault : `next` est le suivant à ouvrir, `failedName` le vault qui vient d'échouer. */
export function advanceBoot(b: BootState, next: string | undefined, failedName?: string): BootState {
  return { total: b.total, done: Math.min(b.total, b.done + 1), current: next ? vaultName(next) : '', failed: failedName ? [...b.failed, failedName] : b.failed };
}

export const bootPercent = (b: BootState): number => (b.total ? Math.round((b.done / b.total) * 100) : 100);

export function bootView(b: BootState): string {
  const pct = bootPercent(b);
  const line = b.current ? `Lecture de « ${esc(b.current)} »` : 'Finalisation…';
  return `<div class="splash boot" role="status" aria-live="polite"><img src="vaultimate.svg" alt=""><i class="spin"></i>
    <span>Chargement de tes vaults · ${b.done} sur ${b.total}</span><small>${line}</small>
    <div class="bootbar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div></div>`;
}

/** Message à montrer une fois le chargement fini si des vaults n'ont pas pu s'ouvrir. */
export const bootFailureNote = (b: BootState): string => (b.failed.length ? `${b.failed.length === 1 ? 'Ce vault n’a pas pu s’ouvrir' : 'Ces vaults n’ont pas pu s’ouvrir'} : ${b.failed.join(', ')}.` : '');
