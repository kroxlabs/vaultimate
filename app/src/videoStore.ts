/** Stockage des films : UN FICHIER PAR FILM (`film-<id>.json`), au lieu d'un seul `videos.json` pour tous.
 *  Deux films n'ont plus de fichier commun : on peut en modifier un sans réécrire les autres, un fichier abîmé ne touche pas les autres,
 *  et chaque film pourra avoir ses versions. L'ancien fichier n'est jamais effacé : il reste en sauvegarde après la migration. */
import { parseVideos, type Video } from './video';
import { readStore, type Invoke } from './disk';

/** Les fichiers d'un espace, par les commandes de l'application. `get` refuse un fichier abîmé (jamais écrasé par un départ à vide). */
export const storeIO = (invoke: Invoke, root: string): StoreIO => ({
  list: async (prefix) => ((await invoke('store_list', { root, prefix })) as string[] | null) ?? [],
  get: (name) => readStore(invoke, root, name),
  put: async (name, text) => { await invoke('store_put', { root, name, text }); },
  remove: async (name) => { await invoke('store_remove', { root, name }); },
});

export interface StoreIO {
  list(prefix: string): Promise<string[]>;
  /** null si le fichier n'existe pas ; lève si le fichier est abîmé. */
  get(name: string): Promise<string | null>;
  put(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}
export const FILM_PREFIX = 'film-', LEGACY = 'videos.json', MARKER = 'films.json';

/** Nom du fichier d'un film : son identifiant s'il est sûr, sinon une empreinte courte (l'identifiant fait foi dans le fichier). */
export function filmFile(id: string): string {
  if (/^[A-Za-z0-9_-]{1,29}$/.test(id)) return `${FILM_PREFIX}${id}.json`;
  let h = 5381; for (const c of id) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return `${FILM_PREFIX}h${h.toString(36)}.json`;
}
export const serializeFilm = (v: Video): string => JSON.stringify({ v: 1, film: v }, null, 1);
export function parseFilm(text: string | null): Video | null {
  if (!text?.trim()) return null;
  try { const j = JSON.parse(text) as { film?: unknown }; return parseVideos(JSON.stringify([j.film]))[0] ?? null; } catch { return null; }
}

export interface Loaded { videos: Video[]; saved: Map<string, string>; migrated: boolean; skipped: string[] }
/** Lit tous les films. Si le marqueur de migration manque, les films de l'ancien `videos.json` sont recopiés un par un
 *  (l'ancien fichier reste intact), puis le marqueur est écrit EN DERNIER : une migration interrompue recommence. */
export async function loadFilms(io: StoreIO): Promise<Loaded> {
  const marker = await io.get(MARKER);
  const names = await io.list(FILM_PREFIX);
  const videos = new Map<string, Video>(), saved = new Map<string, string>(), skipped: string[] = [];
  for (const n of names) {
    let text: string | null = null;
    try { text = await io.get(n); } catch { skipped.push(n); continue; }
    const v = parseFilm(text);
    if (!v) { skipped.push(n); continue; }
    if (!videos.has(v.id)) { videos.set(v.id, v); saved.set(v.id, text!); }
  }
  let migrated = false;
  if (marker === null) {
    const old = parseVideos(await io.get(LEGACY));
    for (const v of old) {
      if (videos.has(v.id)) continue; // déjà recopié par une migration interrompue (ou modifié depuis : on garde le plus récent)
      const text = serializeFilm(v); await io.put(filmFile(v.id), text);
      videos.set(v.id, v); saved.set(v.id, text); migrated = true;
    }
    await io.put(MARKER, JSON.stringify({ v: 1, migratedFrom: LEGACY, at: new Date().toISOString().slice(0, 10), films: videos.size }));
  }
  // Les plus récents d'abord (un identifiant contient l'heure de création), comme la liste l'a toujours montré.
  return { videos: [...videos.values()].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)), saved, migrated, skipped };
}

/** Écrit seulement les films qui ont changé, et met de côté ceux qui n'existent plus. `saved` est mis à jour. */
export async function saveFilms(io: StoreIO, videos: Video[], saved: Map<string, string>): Promise<{ written: string[]; removed: string[] }> {
  const written: string[] = [], removed: string[] = [];
  const ids = new Set(videos.map((v) => v.id));
  for (const v of videos) {
    const text = serializeFilm(v);
    if (saved.get(v.id) === text) continue;
    await io.put(filmFile(v.id), text); saved.set(v.id, text); written.push(v.id);
  }
  for (const id of [...saved.keys()]) if (!ids.has(id)) { await io.remove(filmFile(id)); saved.delete(id); removed.push(id); }
  return { written, removed };
}
