/** Planche du Studio : un film = des plans, chacun avec son croquis, sa première image puis son clip.
 *  Pur : sans DOM ni disque. L'IA écrit avec `storyboard_set`, l'humain regarde la planche se remplir. */

export const PLANCHE_FILE = 'planches.json';
export const PLANCHE_TOOLS = ['storyboard_read', 'storyboard_set'];
const MAX_BOARDS = 30, MAX_SHOTS = 60, MAX_SKETCH = 20000, MAX_FILE = 3_500_000;
const IMAGE = /\.(png|jpe?g|webp|gif|bmp)$/i, VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i;

export interface Shot { n: number; title: string; text: string; sketch: string; image: string; clip: string }
export interface Board { name: string; shots: Shot[]; updated: number; by: string }
export interface Planches { boards: Board[] }
export type Out = { text: string; isError: boolean; dirty?: boolean };

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const bad = (text: string): Out => ({ text, isError: true });
const shotNo = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 999 ? (v as number) : 0);

export function parsePlanches(text: string | null): Planches {
  try {
    const o = JSON.parse(text ?? '') as { boards?: unknown };
    const boards = (Array.isArray(o.boards) ? o.boards : []).filter(isObj).slice(0, MAX_BOARDS).map((b): Board => ({
      name: clip(b.name, 80), updated: Number(b.updated) || 0, by: clip(b.by, 30),
      shots: (Array.isArray(b.shots) ? b.shots : []).filter(isObj).slice(0, MAX_SHOTS).map((s): Shot => ({ n: shotNo(s.n), title: clip(s.title, 120), text: clip(s.text, 600), sketch: clip(s.sketch, MAX_SKETCH), image: clip(s.image, 300), clip: clip(s.clip, 300) })).filter((s) => s.n),
    })).filter((b) => b.name);
    return { boards };
  } catch { return { boards: [] }; }
}

/** Un croquis est un dessin SVG. Il n'est affiché que comme image (`<img>`) : aucun script ni lien n'y est exécuté. */
function svgOf(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > MAX_SKETCH || !/^<svg[\s>]/i.test(s) || !/<\/svg>$/i.test(s)) return null;
  return /^<svg[^>]*\sxmlns=/i.test(s) ? s : s.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

/** Fichiers du Studio cités par la demande, à vérifier avant d'écrire. */
export function citedFiles(args: Record<string, unknown>): string[] {
  const shots = Array.isArray(args.shots) ? args.shots.filter(isObj) : [];
  return [...new Set(shots.flatMap((s) => [clip(s.image, 300), clip(s.clip, 300)]).filter(Boolean))];
}

function stage(s: Shot): string { return s.clip ? 'clip' : s.image ? 'première image' : s.sketch ? 'croquis' : 'vide'; }

export function plancheTool(p: Planches, tool: string, args: Record<string, unknown>, by: string, now: number): Out {
  const name = clip(args.film, 80);
  if (tool === 'storyboard_read') {
    const boards = name ? p.boards.filter((b) => b.name === name) : p.boards;
    if (!boards.length) return { text: name ? `No board "${name}". Create it with storyboard_set.` : 'No board yet. Create one with storyboard_set.', isError: false };
    return { isError: false, text: boards.map((b) => `BOARD ${b.name}\n${b.shots.map((s) => `${s.n}. [${stage(s)}] ${s.title}${s.text ? ` — ${s.text}` : ''}${s.image ? ` | image ${s.image}` : ''}${s.clip ? ` | clip ${s.clip}` : ''}`).join('\n')}`).join('\n\n') };
  }
  if (!name) return bad('film is required: a short name for this board.');
  const list = Array.isArray(args.shots) ? args.shots : [];
  if (!list.length) return bad('shots is required: [{n, title, text, sketch, image, clip}].');
  const old = p.boards.find((b) => b.name === name);
  if (!old && p.boards.length >= MAX_BOARDS) return bad(`Too many boards (${MAX_BOARDS}). Reuse one: ${p.boards.map((b) => b.name).join(', ')}.`);
  let shots = args.replace === true ? [] : [...(old?.shots ?? [])].map((s) => ({ ...s }));
  for (const raw of list) {
    const n = isObj(raw) ? shotNo(raw.n) : 0;
    if (!n || !isObj(raw)) return bad('each shot needs n, its number (1, 2, 3…).');
    if (raw.remove === true) { shots = shots.filter((s) => s.n !== n); continue; }
    let s = shots.find((x) => x.n === n);
    if (!s) { s = { n, title: '', text: '', sketch: '', image: '', clip: '' }; shots.push(s); }
    if (raw.title !== undefined) s.title = clip(raw.title, 120);
    if (raw.text !== undefined) s.text = clip(raw.text, 600);
    if (raw.sketch !== undefined) {
      const svg = raw.sketch === '' ? '' : svgOf(raw.sketch);
      if (svg === null) return bad(`shot ${n}: sketch must be one <svg>…</svg> drawing of ${MAX_SKETCH} characters at most.`);
      s.sketch = svg;
    }
    if (raw.image !== undefined) { const f = clip(raw.image, 300); if (f && !IMAGE.test(f)) return bad(`shot ${n}: image must be a picture of the Studio (png, jpg, webp).`); s.image = f; }
    if (raw.clip !== undefined) { const f = clip(raw.clip, 300); if (f && !VIDEO.test(f)) return bad(`shot ${n}: clip must be a video of the Studio (mp4, mov, webm).`); s.clip = f; }
  }
  if (shots.length > MAX_SHOTS) return bad(`Too many shots (${MAX_SHOTS} at most).`);
  const board: Board = { name, shots: shots.sort((a, b) => a.n - b.n), updated: now, by };
  const boards = [board, ...p.boards.filter((b) => b.name !== name)];
  if (JSON.stringify({ boards }).length > MAX_FILE) return bad('The boards are too heavy: simplify the sketches.');
  p.boards = boards;
  const left = (k: 'sketch' | 'image' | 'clip'): number => board.shots.filter((s) => !s[k]).length;
  return { isError: false, dirty: true, text: `Board "${name}" shown to the human: ${board.shots.length} shot(s). Still missing: ${left('sketch')} sketch(es), ${left('image')} first image(s), ${left('clip')} clip(s).` };
}

/** `url` rend l'adresse affichable d'un fichier du Studio, vide tant qu'elle n'est pas connue. */
export function plancheHtml(p: Planches, chosen: string, url: (rel: string) => string): string {
  const head = '<div class="cmd"><div class="fhead"><div><div class="cap">Studio · avant le montage</div><div class="h1" style="font-size:34px">Planche</div></div></div>';
  const b = p.boards.find((x) => x.name === chosen) ?? p.boards[0];
  if (!b) return `${head}<div class="panel"><div class="cap" style="text-transform:none">Aucune planche pour l’instant. Demande à ton IA dans le chat, par exemple : « fais-moi une vidéo de 30 secondes sur mon sujet ». Les croquis apparaissent ici, puis les premières images, puis les clips.</div></div></div>`;
  const pick = p.boards.length > 1 ? `<div class="panel"><label>Film <select data-planche="film">${p.boards.map((x) => `<option value="${esc(x.name)}"${x.name === b.name ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div>` : '';
  const slot = (label: string, body: string): string => `<div class="pch-slot"><div class="cap">${label}</div><div class="pch-frame">${body || '<span class="cap">à venir</span>'}</div></div>`;
  const cards = b.shots.map((s) => {
    const img = s.image ? url(s.image) : '', vid = s.clip ? url(s.clip) : '';
    return `<div class="panel pch-card"><div class="pch-title"><b>Plan ${s.n}</b> ${esc(s.title)}</div>${s.text ? `<div class="cap" style="text-transform:none">${esc(s.text)}</div>` : ''}<div class="pch-row">${slot('Croquis', s.sketch ? `<img alt="Croquis du plan ${s.n}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.sketch)}">` : '')}${slot('Première image', img ? `<img alt="Première image du plan ${s.n}" src="${esc(img)}">` : '')}${slot('Clip', vid ? `<video controls muted preload="metadata" src="${esc(vid)}#t=0.1"></video>` : '')}</div></div>`;
  }).join('');
  return `${head}${pick}<div class="cap">${esc(b.name)} · ${b.shots.length} plan${b.shots.length > 1 ? 's' : ''}</div>${cards}</div>`;
}
