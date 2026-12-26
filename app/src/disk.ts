/** Lecture et écriture des fichiers d'un espace (.vaultimate/store), sans jamais perdre ce qui y est. */
export type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

/** Lit un fichier JSON. Un fichier illisible ou abîmé lève une erreur : repartir d'une liste vide l'écraserait au prochain enregistrement. */
export async function readStore(invoke: Invoke, root: string, name: string): Promise<string | null> {
  const raw = (await invoke('store_get', { root, name })) as string | null;
  if (raw?.trim()) {
    try { JSON.parse(raw); } catch { throw new Error(`le fichier .vaultimate/store/${name} est abîmé. Rien ne sera écrit par-dessus.`); }
  }
  return raw;
}

const waiting = new Map<string, ReturnType<typeof setTimeout>>();
/** Enregistre après une courte pause. Chaque fichier de chaque espace a la sienne : en modifier un n'annule pas l'écriture d'un autre. */
export function saveLater(invoke: Invoke, root: string, name: string, text: () => string, failed: (message: string) => void, delay = 300): void {
  const key = `${root}\n${name}`;
  clearTimeout(waiting.get(key));
  waiting.set(key, setTimeout(() => { waiting.delete(key); void invoke('store_put', { root, name, text: text() }).catch((e) => failed(`Enregistrement impossible : ${String(e)}`)); }, delay));
}
