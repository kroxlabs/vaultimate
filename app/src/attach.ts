/** Pièces jointes des notes : pur, testable. Le disque est du côté de attach.rs. */

export type AttachKind = 'image' | 'pdf' | 'video' | 'audio' | 'model' | 'office' | 'text' | 'other';

const KINDS: Record<Exclude<AttachKind, 'other'>, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico'],
  pdf: ['pdf'],
  video: ['mp4', 'mov', 'webm', 'mkv', 'm4v'],
  audio: ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'opus', 'aac'],
  model: ['glb', 'gltf', 'obj', 'stl', 'fbx'],
  office: ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'pages', 'numbers', 'key'],
  text: ['txt', 'csv', 'json', 'log'],
};
/** Ce que le Rust refuse d'enregistrer : même liste que BLOCKED dans attach.rs. */
const BLOCKED = new Set(['exe', 'bat', 'cmd', 'com', 'msi', 'scr', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'lnk', 'dll', 'sh', 'jar', 'reg', 'hta', 'cpl', 'pif', 'app', 'command', 'html', 'htm', 'xhtml', 'url']);

export const KIND_LABEL: Record<AttachKind, string> = { image: 'Image', pdf: 'PDF', video: 'Vidéo', audio: 'Audio', model: 'Modèle 3D', office: 'Document', text: 'Texte', other: 'Fichier' };

export const extOf = (name: string): string => { const i = name.lastIndexOf('.'); return i < 0 ? '' : name.slice(i + 1).toLowerCase(); };
export const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export function kindOf(name: string): AttachKind {
  const e = extOf(name);
  for (const [k, list] of Object.entries(KINDS)) if (list.includes(e)) return k as AttachKind;
  return 'other';
}
export const isBlocked = (name: string): boolean => BLOCKED.has(extOf(name));

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} Ko`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',')} Mo`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1).replace('.', ',')} Go`;
}

export interface Embed { raw: string; target: string; width: number | null }

const WIKI = /!\[\[([^\]|#\n]+?)(?:#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/g;
const MD = /!\[[^\]\n]*\]\((<[^>\n]+>|[^)\s\n]+)(?:\s+"[^"\n]*")?\)/g;
const URLISH = /^[a-z][a-z0-9+.-]*:/i;

function widthOf(opt: string | undefined): number | null {
  const m = /^\s*(\d{2,4})(?:x\d+)?\s*$/.exec(opt ?? '');
  return m ? Number(m[1]) : null;
}

/** Les fichiers intégrés par une ligne : `![[photo.png|300]]` ou `![alt](dossier/photo.png)`. Les notes (`![[Note]]`) et les adresses web sont ignorées. */
export function embedsOf(line: string): Embed[] {
  const out: Embed[] = [];
  const stripped = line.replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
  for (const m of stripped.matchAll(WIKI)) {
    const target = m[1].trim();
    if (extOf(target) && extOf(target) !== 'md') out.push({ raw: line.slice(m.index, m.index + m[0].length), target, width: widthOf(m[2]) });
  }
  for (const m of stripped.matchAll(MD)) {
    let t = m[1].startsWith('<') ? m[1].slice(1, -1) : m[1];
    if (URLISH.test(t)) continue;
    try { t = decodeURIComponent(t); } catch { /* garde le texte tel quel */ }
    t = t.replace(/^\.?\//, '');
    if (extOf(t) && extOf(t) !== 'md') out.push({ raw: line.slice(m.index, m.index + m[0].length), target: t, width: null });
  }
  return out;
}

/** Les intégrations de chaque ligne d'une note (1ʳᵉ ligne = 0). Rien dans un bloc de code. */
export function embedsByLine(lines: string[]): Map<number, Embed[]> {
  const out = new Map<number, Embed[]>();
  let fence = '';
  lines.forEach((l, i) => {
    const f = /^\s*(```+|~~~+)/.exec(l);
    if (f) { fence = !fence ? f[1][0] : fence === f[1][0] ? '' : fence; return; }
    if (fence) return;
    const e = embedsOf(l);
    if (e.length) out.set(i, e);
  });
  return out;
}

/** Le fichier désigné par un lien : chemin exact, sinon nom seul (comme Obsidian), le chemin le plus court d'abord. */
export function resolveEmbed(target: string, paths: Iterable<string>, noteDir = ''): string | null {
  const t = target.replace(/^\/+/, '').toLowerCase();
  const all = [...paths];
  const rel = noteDir ? `${noteDir}/${t}`.toLowerCase() : '';
  const exact = all.find((p) => p.toLowerCase() === t) ?? (rel ? all.find((p) => p.toLowerCase() === rel) : undefined);
  if (exact) return exact;
  const name = baseOf(t);
  const hits = all.filter((p) => baseOf(p).toLowerCase() === name && (!t.includes('/') || p.toLowerCase().endsWith(`/${t}`)));
  return hits.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0] ?? null;
}

/** Le dossier de dépôt, d'après `.obsidian/app.json` : « / » = racine, « ./sous » = à côté de la note, sinon « attachments ». */
export function attachDir(appJson: string | null, noteDir: string): string {
  let v = '';
  try { const raw = (JSON.parse(appJson ?? '{}') as { attachmentFolderPath?: unknown }).attachmentFolderPath; v = typeof raw === 'string' ? raw.trim().replace(/\\/g, '/') : ''; } catch { v = ''; }
  if (!v) return 'attachments';
  const rel = v === '.' || v.startsWith('./');
  const clean = (s: string): string => s.split('/').filter((x) => x && x !== '.').join('/');
  const dir = rel ? [noteDir, clean(v)].filter(Boolean).join('/') : clean(v);
  return dir.split('/').some((x) => x === '..' || x.startsWith('.')) ? 'attachments' : dir;
}

/** Un nom de fichier sans ce qui casse un lien ou le système de fichiers. */
export function safeName(name: string): string {
  const e = extOf(name);
  const stem = (e ? name.slice(0, -(e.length + 1)) : name).replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/\s+/g, ' ').replace(/^[.\s-]+|[.\s]+$/g, '').slice(0, 100);
  return `${stem || 'fichier'}${e ? `.${e.replace(/[^a-z0-9]/g, '')}` : ''}`;
}

const pad = (n: number): string => String(n).padStart(2, '0');
/** Comme Obsidian : « Pasted image 20261215143012.png ». */
export const pastedName = (ext: string, d: Date): string => `Pasted image ${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext || 'png'}`;
/** Un nom que le navigateur donne à une image collée ou glissée sans nom. */
export const isGenericName = (name: string): boolean => !name || /^(image|capture|screenshot|blob)\.(png|jpe?g|gif|webp)$/i.test(name);

/** Ajoute « 1 », « 2 »… au nom tant qu'il existe déjà dans `taken` (chemins en minuscules). */
export function uniquePath(dir: string, name: string, taken: Set<string>): string {
  const e = extOf(name);
  const stem = e ? name.slice(0, -(e.length + 1)) : name;
  let n = 0; let cand = name;
  while (taken.has((dir ? `${dir}/${cand}` : cand).toLowerCase())) { n += 1; cand = `${stem} ${n}${e ? `.${e}` : ''}`; }
  return dir ? `${dir}/${cand}` : cand;
}

/** Le lien à écrire dans la note : le nom seul si aucun autre fichier du vault ne le porte, sinon le chemin. */
export function embedLink(path: string, others: Iterable<string>): string {
  const name = baseOf(path).toLowerCase();
  const clash = [...others].some((p) => p !== path && baseOf(p).toLowerCase() === name);
  return `![[${clash ? path : baseOf(path)}]]`;
}

/** Ajoute des lignes à la fin d'une note, sans toucher au reste, avec les fins de ligne que la note utilise déjà. */
export function appendLines(text: string, lines: string[]): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return `${text}${text === '' || text.endsWith('\n') ? '' : eol}${lines.join(eol)}${eol}`;
}

/** Texte ajouté à `read_note` pour que l'IA sache qu'une note porte des fichiers. */
export function attachedNote(text: string, paths: Map<string, number>, noteDir = ''): string {
  const seen = new Set<string>(); const rows: string[] = [];
  for (const list of embedsByLine(text.split('\n')).values()) for (const e of list) {
    const p = resolveEmbed(e.target, paths.keys(), noteDir);
    const key = p ?? e.target;
    if (seen.has(key)) continue; seen.add(key);
    rows.push(p ? `- ${p} (${KIND_LABEL[kindOf(p)].toLowerCase()}, ${fmtSize(paths.get(p) ?? 0)})` : `- ${e.target} (missing from the vault)`);
  }
  return rows.length ? `\n\n[Attached files in this note: read the text of a pdf, docx, xlsx, pptx, odt or txt with attachment_read (path as listed here); images, video and 3D models are not read]\n${rows.join('\n')}` : '';
}
