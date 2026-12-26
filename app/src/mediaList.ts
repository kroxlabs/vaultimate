/** Liste des médias du Studio, honnête : jamais coupée en silence. Pur (ni écran ni disque).
 *  `video_list` dit le total réel, les dossiers, ce qui est affiché, et comment filtrer le reste. */

export interface MediaInfo { total: number; truncated: boolean; capped?: boolean; folders: { dir: string; count: number }[] }
export const DEFAULT_LIMIT = 200;
export const MAX_LIMIT = 1000;
const TYPES = ['video', 'audio', 'image'] as const;
const kind = (p: string): string => (/\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(p) ? 'video' : /\.(png|jpe?g)$/i.test(p) ? 'image' : /\.(mp3|wav|flac)$/i.test(p) ? 'audio' : '');
export const SUPPORTED = 'mp4, mov, mkv, webm, avi, m4v, mp3, wav, flac, m4a, aac, ogg, png, jpg, jpeg, webp';

/** Filtres : dossier (préfixe), type, texte du chemin. Renvoie tout ce qui correspond (la pagination vient après). */
export function matchMedia(media: string[], a: Record<string, unknown>): { rows: string[]; error?: string } {
  const dir = typeof a.dir === 'string' ? a.dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
  const type = typeof a.type === 'string' ? a.type : '';
  const q = typeof a.q === 'string' ? a.q.trim().toLowerCase() : '';
  if (type && !(TYPES as readonly string[]).includes(type)) return { rows: [], error: `type must be one of: ${TYPES.join(', ')}` };
  return { rows: media.filter((p) => (!dir || p === dir || p.startsWith(dir + '/')) && (!type || kind(p) === type) && (!q || p.toLowerCase().includes(q))) };
}

/** Le bloc « médias » de `video_list`. */
export function mediaListText(media: string[], info: MediaInfo | undefined, a: Record<string, unknown>): string {
  const known = info?.total ?? media.length;
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(a.limit)) || DEFAULT_LIMIT));
  const offset = Math.max(0, Math.floor(Number(a.offset)) || 0);
  const m = matchMedia(media, a);
  if (m.error) return `MEDIA: ${m.error}`;
  const filtered = !!(a.dir || a.type || a.q);
  const out: string[] = [];
  out.push(`MEDIA IN THE STUDIO FOLDER: ${known}${info?.capped ? '+' : ''} file(s) in total${filtered ? `, ${m.rows.length} match your filter` : ''}.`);
  if (info?.folders.length) out.push(`FOLDERS (media count): ${info.folders.map((f) => `${f.dir === '.' ? '(root)' : f.dir + '/'} ${f.count}`).join(', ')}`);
  const page = m.rows.slice(offset, offset + limit);
  out.push(page.join('\n') || (m.rows.length ? `(nothing at offset ${offset}: ${m.rows.length} match)` : 'none'));
  const left = m.rows.length - offset - page.length;
  if (left > 0) out.push(`... ${left} more not shown (showing ${offset + 1}-${offset + page.length} of ${m.rows.length}). Narrow with dir="<folder>", type="video|audio|image", q="<text in the path>", or page with offset=${offset + page.length} (limit up to ${MAX_LIMIT}).`);
  if (info?.truncated) out.push(`WARNING: the folder holds ${known}${info.capped ? '+' : ''} media files but only ${media.length} are kept in memory: files beyond that cannot be found here nor declared with media_source. Use studio_check, and ask the human to move rarely used media out of the Studio folder.`);
  return out.join('\n');
}

/** Pourquoi `media_source` ne connaît pas ce chemin : la vraie cause, pas un message générique. */
export function unknownPathReason(path: string, known: string[], info?: MediaInfo): string {
  const p = path.replace(/\\/g, '/');
  if (!p) return 'media_source needs a "path": the path of a media file as listed by video_list (relative to the Studio folder, with "/").';
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.split('/').includes('..')) return `"${path}" is not a path inside the Studio folder: give it relative to the Studio folder with "/" separators (see video_list).`;
  const ext = p.includes('.') ? p.slice(p.lastIndexOf('.') + 1).toLowerCase() : '';
  if (!kind(p)) return `"${path}": ${ext ? `.${ext}` : 'no extension'} is not a media type the Studio handles (${SUPPORTED}).`;
  const base = p.slice(p.lastIndexOf('/') + 1).toLowerCase();
  const near = known.filter((k) => k.slice(k.lastIndexOf('/') + 1).toLowerCase() === base).slice(0, 5);
  if (near.length) return `"${path}" is not in the Studio folder, but a file of that name is at: ${near.join(', ')}. Use one of these paths exactly.`;
  if (info?.truncated) return `"${path}" was not found among the ${known.length} media kept in memory, and the folder holds ${info.total}${info.capped ? '+' : ''} (the list is capped). The file may be beyond the cap: check with video_list q="${base}" and tell the human if it is missing.`;
  return `"${path}" does not exist in the Studio folder (${known.length} media checked, at any depth). Check the exact spelling with video_list q="${base.slice(0, 40)}"; the file must be inside the Studio folder.`;
}

/* ---------- rangement à l'écran ---------- */
export interface MediaFolder { id: string; section: string; label: string; paths: string[] }
const SECTIONS = ['Mes médias', 'Sons', 'Vidéos terminées', 'Autres'];
const pretty = (s: string): string => { const t = s.replace(/[-_]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

/** Les médias rangés par dossier, avec des noms lisibles. Exports et rendus sont réunis : un dossier par fichier n'aide personne. */
export function mediaFolders(paths: string[]): MediaFolder[] {
  const by = new Map<string, MediaFolder>();
  for (const p of paths) {
    const parts = p.split('/'), top = parts.length > 1 ? parts[0]! : '', flat = top === 'exports' || top === 'rendus';
    const id = flat ? top : parts.slice(0, -1).join('/');
    let f = by.get(id);
    if (!f) {
      const rest = id.split('/').slice(1).join(' / ');
      const section = top === 'medias' ? SECTIONS[0]! : top === 'sons' || top === 'voix' ? SECTIONS[1]! : flat ? SECTIONS[2]! : SECTIONS[3]!;
      const label = id === 'exports' ? 'Exportées' : id === 'rendus' ? 'Brouillons' : top === 'medias' ? pretty(rest || 'Divers') : top === 'sons' ? pretty(rest || 'Divers') : pretty(id || 'Divers');
      by.set(id, (f = { id, section, label, paths: [] }));
    }
    f.paths.push(p);
  }
  return [...by.values()].sort((a, b) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || a.label.localeCompare(b.label, 'fr'));
}
