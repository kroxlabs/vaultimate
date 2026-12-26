/** Repères du Studio : il n'y en a qu'UN système, les passages surlignés des films (`marks`). Pur.
 *  `marker_list` et `marker_reply` sont des alias qui lisent et répondent sur ces passages, tous films confondus. */
import type { Video } from './video';

const clock = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/** Les passages à retravailler de tous les films (ou d'un seul). */
export function markersText(videos: Video[], film = ''): { text: string; isError: boolean } {
  const films = videos.filter((v) => !film || v.id === film);
  if (film && !films.length) return { text: `unknown video id "${film}" (see video_list)`, isError: true };
  const rows = films.flatMap((v) => (v.marks ?? []).map((m) => `${v.id}#${m.tag} film "${v.name}" ${clock(m.start)} → ${clock(m.end)}${m.note ? ` : ${m.note}` : ''}${m.reply ? `\n   reply already given: ${m.reply}` : ''}`));
  return { text: rows.length ? `PASSAGES THE USER MARKED TO REWORK (${rows.length}). These are the highlighted passages of the films of the Studio (the same ones video_read shows). Answer with marker_reply {id, text}, or once handled with video_edit {op:'resolve', tag}.\n${rows.join('\n')}` : 'No marked passage in any film of the Studio.', isError: false };
}

/** Retrouve un passage par `film#tag`, ou par son étiquette seule si elle est unique. */
export function findMark(videos: Video[], id: string): { film: Video; tag: string } | string {
  const key = id.trim();
  const hits = videos.flatMap((v) => (v.marks ?? []).map((m) => ({ film: v, tag: m.tag }))).filter((h) => `${h.film.id}#${h.tag}` === key || (!key.includes('#') && h.tag === key));
  if (hits.length === 1) return hits[0];
  return hits.length ? `"${key}" matches ${hits.length} passages: use the full id film#tag from marker_list.` : `Unknown marker "${key}". Use marker_list (ids look like film#passage-1).`;
}
