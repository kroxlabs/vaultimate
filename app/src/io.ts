/** Accès au vault pour le journal de corrections : en mémoire (démonstration) ou sur disque (commandes Tauri). */
import { StaleError, type VaultIO } from '../../src/core/changes';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
const no = (what: string) => async (): Promise<never> => { throw new Error(`${what} : non pris en charge par Vaultimate`); };

export function memoryIO(files: Map<string, string>): VaultIO {
  return {
    read: async (p) => files.get(p) ?? null,
    exists: async (p) => files.has(p),
    create: no('créer'),
    rewritable: async (p) => files.has(p),
    movable: async () => false,
    write: async (p, content, expected) => { if (files.get(p) !== expected) throw new StaleError(p); files.set(p, content); },
    move: no('déplacer'), trash: no('corbeille'), moveRaw: no('déplacer'),
    fingerprint: async (p) => (files.has(p) ? `${(files.get(p) as string).length}:mem` : null),
    pruneFolder: async () => false,
  };
}

export function diskIO(root: string, invoke: Invoke): VaultIO {
  const read = async (path: string): Promise<string | null> => (await invoke('fs_read', { root, path })) as string | null;
  return {
    read,
    exists: async (p) => (await read(p)) !== null,
    create: no('créer'),
    rewritable: async (p) => (await invoke('fs_rewritable', { root, path: p })) as boolean,
    movable: async () => false,
    write: async (p, content, expected) => {
      // Revérifié juste avant d'écrire : si la note a changé depuis l'aperçu, rien n'est écrit.
      if ((await read(p)) !== expected) throw new StaleError(p);
      await invoke('fs_write', { root, path: p, text: content });
    },
    move: no('déplacer'), trash: no('corbeille'), moveRaw: no('déplacer'),
    fingerprint: async (p) => { const t = await read(p); return t === null ? null : `${t.length}:disk`; },
    pruneFolder: async () => false,
  };
}
