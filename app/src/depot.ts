/** Déposer un média sur l'accueil du Studio : un brouillon est créé, et l'IA le retrouve sous le nom « last ». Pur : ni écran ni disque. */
import { cleanName } from './filmLibrary';

export interface DroppedMedia { rel: string; name: string; kind: string; duration: number; width: number; height: number }
/** Nom lisible d'un film tiré d'un fichier : « IMG_0012.MOV » → « IMG 0012 ». */
export const filmNameOf = (file: string): string => cleanName(file.replace(/\.\w{2,5}$/, '').replace(/[_]+/g, ' ')) || 'Vidéo';
/** Le format le plus proche de l'image déposée. */
export function formatFor(w: number, h: number): 'vertical' | 'paysage' | 'carre' | 'portrait' {
  if (!(w > 0 && h > 0)) return 'vertical';
  const r = w / h, list = [['vertical', 9 / 16], ['paysage', 16 / 9], ['carre', 1], ['portrait', 4 / 5]] as const;
  return [...list].sort((a, b) => Math.abs(Math.log(r / a[1])) - Math.abs(Math.log(r / b[1])))[0]![0];
}
/** Un dépôt donne un brouillon par vidéo. Sans vidéo, les images (et les sons) font un seul brouillon ensemble. Un modèle 3D reste un média. */
export function draftsFor(media: DroppedMedia[]): DroppedMedia[][] {
  const films = media.filter((m) => m.kind === 'video'); if (films.length) return films.map((m) => [m]);
  const rest = media.filter((m) => m.kind === 'image' || m.kind === 'audio'); return rest.length ? [rest] : [];
}
/** Plein cadre si l'image a la forme du film ; sinon on la montre en entier plutôt que d'en couper les bords. */
export const fitFor = (m: { width: number; height: number }, v: { w: number; h: number }): 'cover' | 'contain' => (m.width > 0 && m.height > 0 && Math.abs(Math.log(m.width / m.height / (v.w / v.h))) > 0.06 ? 'contain' : 'cover');
