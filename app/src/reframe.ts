/** Recadrage automatique (lot 6) : un plan large mis dans un cadre vertical (ou l'inverse) en suivant ce qui compte.
 *  Pur. Entrée : la piste d'intérêt mesurée par ffmpeg (`studio_reframe_scan` : visage trouvé par un détecteur maison, sinon mouvement et détail).
 *  Sortie : des morceaux, chacun avec son recadrage ; l'interface remplace le plan par ces morceaux (version avant, annulable). */
export const REFRAME_TOOLS = ['video_reframe'];
export interface Crop { x: number; y: number; w: number; h: number }
export interface Piece { from: number; to: number; at: number; crop: Crop }
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0.5; };

/** Part de la source gardée dans le cadre, et sur quel axe le cadre bouge. */
export function window(src: { w: number; h: number }, film: { w: number; h: number }): { axis: 'x' | 'y' | null; w: number; h: number } {
  const sa = src.w / src.h, fa = film.w / film.h;
  if (Math.abs(sa - fa) < 0.02) return { axis: null, w: 1, h: 1 };
  return fa < sa ? { axis: 'x', w: r4(fa / sa), h: 1 } : { axis: 'y', w: 1, h: r4(sa / fa) };
}
const cropAt = (win: ReturnType<typeof window>, c: number): Crop => (win.axis === 'x' ? { x: r4(clamp(c - win.w / 2, 0, 1 - win.w)), y: 0, w: win.w, h: 1 } : win.axis === 'y' ? { x: 0, y: r4(clamp(c - win.h / 2, 0, 1 - win.h)), w: 1, h: win.h } : { x: 0, y: 0, w: 1, h: 1 });

/** `track` : (instant source, x, y). `from`/`to` : la partie de la source utilisée par le plan. Un morceau dure au moins `minPiece` s ;
 *  la caméra ne change de morceau que si le centre s'éloigne de plus de `minMove` (part de la largeur ou de la hauteur de la source). */
export function planReframe(track: [number, number, number][], from: number, to: number, src: { w: number; h: number }, film: { w: number; h: number }, opts: { minPiece?: number; minMove?: number } = {}): Piece[] {
  const win = window(src, film), minPiece = clamp(opts.minPiece ?? 2, 0.8, 20), minMove = clamp(opts.minMove ?? 0.12, 0.03, 0.5);
  if (!win.axis || to - from < 0.5) return [{ from, to, at: 0.5, crop: cropAt(win, 0.5) }];
  const pts = track.filter((p) => p[0] >= from - 0.01 && p[0] <= to + 0.01).map((p) => ({ t: p[0], c: win.axis === 'x' ? p[1] : p[2] }));
  if (!pts.length) return [{ from, to, at: 0.5, crop: cropAt(win, 0.5) }];
  const centerOf = (a: number, b: number): number => median(pts.filter((p) => p.t >= a && p.t < b).map((p) => p.c).concat(pts.filter((p) => p.t >= a && p.t < b).length ? [] : [0.5]));
  const pieces: Piece[] = [];
  let start = from, cur = centerOf(from, from + minPiece);
  for (let t = from + minPiece; t < to - minPiece * 0.5; t += 0.5) {
    const here = centerOf(t, t + minPiece * 0.75);
    if (Math.abs(here - cur) > minMove && t - start >= minPiece) { pieces.push({ from: start, to: t, at: cur, crop: cropAt(win, cur) }); start = t; cur = here; }
  }
  pieces.push({ from: start, to, at: cur, crop: cropAt(win, cur) });
  return pieces.map((p) => ({ ...p, from: Math.round(p.from * 100) / 100, to: Math.round(p.to * 100) / 100 }));
}

export interface BlockLike { tag: string; src: string; from: number; dur: number; speed: number; volume: number; transition: string; tdur: number; motion: unknown[]; grade?: unknown; clean?: number }
/** Les opérations `video_edit` qui remplacent le plan par ses morceaux. Le son suit : chaque morceau lit la même source à la suite. */
export function reframeOps(b: BlockLike, pieces: Piece[]): Record<string, unknown>[] {
  const ops: Record<string, unknown>[] = []; let prev = b.tag;
  pieces.forEach((p, i) => {
    const tag = `${b.tag}-r${i + 1}`;
    ops.push({ op: 'add', track: 'video', tag, after: prev, src: b.src, from: p.from, dur: Math.round(((p.to - p.from) / b.speed) * 100) / 100, speed: b.speed, volume: b.volume, fit: 'cover', crop: p.crop,
      ...(i === 0 && b.transition ? { transition: { name: b.transition, dur: b.tdur } } : {}), ...(b.grade ? { grade: b.grade } : {}), ...(b.clean ? { clean: b.clean } : {}) });
    prev = tag;
  });
  ops.push({ op: 'delete', tag: b.tag });
  return ops;
}

export function reframeText(tag: string, pieces: Piece[], win: ReturnType<typeof window>, contrast: number, applied: boolean, faces = 0): string {
  const l = [`${applied ? 'Reframed' : 'Reframe plan (nothing changed yet)'} #${tag}: ${pieces.length} piece(s), camera follows the ${win.axis === 'x' ? 'horizontal' : 'vertical'} interest; each piece keeps ${Math.round((win.axis === 'x' ? win.w : win.h) * 100)}% of the source.`];
  l.push(...pieces.slice(0, 30).map((p, i) => `${i + 1}. source ${p.from}s–${p.to}s: centre ${Math.round(p.at * 100)}% (crop x ${p.crop.x}, y ${p.crop.y})`));
  if (contrast < 0.3) l.push('Weak signal: little moves or stands out in this shot, so the centre is a guess. Look with video_sheet and fix a piece with video_edit update {set:{crop}}.');
  l.push(faces >= 0.2
    ? `A face was found in ${Math.round(faces * 100)}% of the sampled images and the camera follows it (home-made skin-tone detector: it can be fooled by skin-coloured walls or very dark or bright lighting).`
    : 'No face was found reliably, so this follows movement and detail: check the result with video_sheet before keeping it.');
  l.push('Always check the result with video_sheet. The cuts between pieces are hard cuts.');
  return l.join('\n');
}
