/** Dessin des textes d'un film (canvas) : le MÊME code sert à l'aperçu et à l'export.
 *  - texte libre ou lié à un élément (police, graisse, interlignage, espacement, pastille de verre) ;
 *  - animation « flou vers net, mot par mot » : état de chaque mot calculé par textAnim.ts, dessiné ici ;
 *    à l'export, chaque mot devient une bande d'images (une par image du film) que ffmpeg pose au bon moment. */
import { cssFamily, ease, findElement, setLoadedFonts, type Enter, type Mark, type TexteSpec, type VerreSpec } from './elements';
import { ANIM_FPS, animFrames, blurRGBA, countText, markTime, spread, wordAnimOf, wordStarts, wordState, type WordState } from './textAnim';
import type { Block, Drawn, WordSprite } from './video';

export interface Box { x: number; y: number; w: number; h: number }
interface Tok { w: string; hl: boolean; past?: boolean }
/** Un mot placé : son texte, son bord gauche, le centre de sa ligne et sa largeur. */
export interface Placed { text: string; hl: boolean; x: number; yc: number; wid: number; line: number; /** posé sur un bloc plein : pas d'ombre */ flat?: boolean }
interface Look { font: string; spacing: string; color: string; hlColor: string; shadow: boolean; px: number; lh: number; mark?: Mark }
/** `t` : instant du film (animation mot par mot). `collect` : ne rien peindre, rendre la mise en page. `backdrop` : flouter le fond derrière une pastille de verre (aperçu). */
export interface DrawOpts { t?: number; collect?: { placed: Placed[]; look: Look; box: Box }; backdrop?: boolean }
type Ctx = CanvasRenderingContext2D & { letterSpacing?: string };
const mkCanvas = (w: number, h: number): HTMLCanvasElement => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };

/** Dessine un texte (cartouche comprise) centré sur x = W/2, à la hauteur voulue. Sert à l'aperçu et au rendu. */
/** Images des calques, chargées par l'éditeur avant le dessin ou l'export (le dessin lui-même ne charge rien). */
const pics = new Map<string, CanvasImageSource & { naturalWidth?: number; naturalHeight?: number }>();
export const setPic = (src: string, el: CanvasImageSource & { naturalWidth?: number; naturalHeight?: number }): void => { pics.set(src, el); };
export const hasPic = (src: string): boolean => pics.has(src);
/** Un calque-image : l'image à sa place (centre x, y), sa largeur en part du film, son opacité. Rend la boîte occupée. */
function drawLayer(ctx: CanvasRenderingContext2D, b: Block, W: number, H: number): Box {
  const el = pics.get(b.img!); const nw = el?.naturalWidth || 0, nh = el?.naturalHeight || 0;
  if (!el || !nw || !nh) return { x: 0, y: 0, w: 1, h: 1 };
  const w = (b.scale ?? 0.5) * W, h = (w * nh) / nw, x = (b.x ?? 0.5) * W - w / 2, y = b.y * H - h / 2;
  ctx.save(); ctx.globalAlpha = b.opacity ?? 1; ctx.drawImage(el, x, y, w, h); ctx.restore();
  return { x, y, w, h };
}
export function drawText(ctx: CanvasRenderingContext2D, b: Block, W: number, H: number, opts: DrawOpts = {}): Box {
  if (b.img) return drawLayer(ctx, b, W, H);
  const c2 = ctx as Ctx;
  const px = b.size * Math.min(W, H);
  // Bloc lié à un élément : police, interlignage, espacement (texte) ou pastille de verre. Sans élément : exactement comme avant.
  const el = b.el ? findElement(b.el) : undefined, ts = el?.type === 'texte' ? (el.spec as TexteSpec) : undefined, gl = el?.type === 'verre' ? (el.spec as VerreSpec) : undefined;
  const fnt = ts?.font ?? gl?.label.font, kx = Math.min(W, H) / 1080;
  const font = fnt ? `${fnt.weight} ${px}px "${cssFamily(fnt.family)}", system-ui, sans-serif` : `800 ${px}px "Space Grotesk", system-ui, sans-serif`;
  ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const lsp = ts ? ts.letterSpacing * px : 0; c2.letterSpacing = `${lsp}px`;
  const max = W * 0.86;
  const lines: Tok[][] = [];
  const wid = (l: Tok[]): number => ctx.measureText(l.map((t) => t.w).join(' ')).width;
  for (const part of spread(b.text).split('\n')) {
    // [[mot]] : mot mis en valeur (karaoké)
    const toks: Tok[] = part.split(' ').filter((x) => x !== '').flatMap((w): Tok[] => { const m = /^(.*?)\[\[(.+?)\]\](.*)$/.exec(w); if (m) return [{ w: m[1] + m[2] + m[3], hl: true }]; const q = /^(.*?)\{\{(.+?)\}\}(.*)$/.exec(w); return q ? [{ w: q[1] + q[2] + q[3], hl: false, past: true }] : [{ w, hl: false }]; });
    let cur: Tok[] = [];
    for (const t of toks) { const next = [...cur, t]; if (cur.length && wid(next) > max) { lines.push(cur); cur = [t]; } else cur = next; }
    lines.push(cur);
  }
  const lh = px * (ts?.lineHeight ?? 1.22), tw = Math.max(...lines.map(wid)), pad = px * 0.35;
  const w = Math.min(W, tw + pad * 2.4), h = lines.length * lh + pad, x = (W - w) / 2, y = b.y * H - h / 2;
  const space = ctx.measureText(' ').width;
  const look: Look = { font, spacing: `${lsp}px`, color: b.color, hlColor: ts?.mark ? (ts.mark.kind === 'bloc' ? ts.mark.ink : b.color) : b.hl || '#ffd43b', shadow: !gl && !b.bg, px, lh, ...(ts?.mark ? { mark: { ...ts.mark, color: b.hl || ts.mark.color } } : {}) };
  // Mise en page des mots (animation mot par mot) : mêmes positions que le dessin ligne par ligne.
  const placed: Placed[] = [];
  const en = opts.t !== undefined || opts.collect ? wordAnimOf(b) : undefined, wantWords = opts.collect || en || ts?.mark;
  const allMarked = !!ts?.mark && !lines.some((l) => l.some((t) => t.hl));
  if (wantWords) {
    lines.forEach((l, i) => {
      let cx = W / 2 - wid(l) / 2;
      // Un chiffre qui défile est un seul morceau : « 1 240 € » ne se compte pas en deux fois.
      const toks = en?.kind === 'compteur' ? [{ w: l.map((t) => t.w).join(' '), hl: l.some((t) => t.hl) }] : l;
      for (const t of toks) { const ww = ctx.measureText(t.w).width, hl = t.hl || allMarked; placed.push({ text: t.w, hl, x: cx, yc: y + pad / 2 + lh * (i + 0.5), wid: ww, line: i, ...(hl && ts?.mark?.kind === 'bloc' ? { flat: true } : {}) }); cx += ww + space; }
    });
  }
  if (opts.collect) { opts.collect.placed = placed; opts.collect.look = look; opts.collect.box = { x, y, w, h }; return { x, y, w, h }; }
  if (gl) glass(ctx, b, gl, { x, y, w, h }, kx, !!opts.backdrop);
  else if (b.bg) { ctx.fillStyle = b.bg; ctx.beginPath(); ctx.roundRect(x, y, w, h, px * 0.25); ctx.fill(); }
  else { ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = px * 0.18; }
  if (en || look.mark) {
    const k = Math.min(W, H) / 1080, t = opts.t as number, starts = en ? wordStarts(b, placed.length, en, placed.map((p) => p.line)) : [];
    if (look.mark) for (const m of marksOf(placed, look)) paintMark(ctx, m, look.mark, en ? markAt(en, look.mark, starts[m.first]!, t) : 1, 0, 0);
    placed.forEach((p, i) => paintWord(ctx, p, en ? wordState(en, starts[i], t, k) : DONE, look, 0, 0));
  } else lines.forEach((l, i) => {
    if (!l.some((t) => t.hl || t.past)) { ctx.fillStyle = b.color; ctx.fillText(l.map((t) => t.w).join(' '), W / 2, y + pad / 2 + lh * (i + 0.5)); return; }
    ctx.textAlign = 'left';
    let cx = W / 2 - wid(l) / 2;
    for (const t of l) { ctx.fillStyle = t.hl ? b.hl || '#ffd43b' : t.past && b.past ? b.past : b.color; ctx.fillText(t.w, cx, y + pad / 2 + lh * (i + 0.5)); cx += ctx.measureText(t.w).width + space; }
    ctx.textAlign = 'center';
  });
  ctx.shadowBlur = 0; ctx.shadowColor = 'transparent'; c2.letterSpacing = '0px';
  return { x, y, w, h };
}

/** Pastille de verre : ombre extérieure, fond translucide, contour ; en aperçu, le fond de l'image est flouté derrière (à l'export, ffmpeg le fait). */
function glass(ctx: CanvasRenderingContext2D, b: Block, gl: VerreSpec, r: Box, kx: number, backdrop: boolean): void {
  const rad = gl.radius * kx, path = (c: CanvasRenderingContext2D): void => { c.beginPath(); c.roundRect(r.x, r.y, r.w, r.h, rad); };
  const base = b.bg || gl.fill.slice(0, 7), fill = base + (gl.fill.length > 7 ? gl.fill.slice(7) : '');
  if (backdrop && gl.blur > 0 && 'filter' in ctx) {
    const cv = ctx.canvas, sx = Math.max(0, Math.floor(r.x)), sy = Math.max(0, Math.floor(r.y)), sw = Math.min(cv.width - sx, Math.ceil(r.w)), sh = Math.min(cv.height - sy, Math.ceil(r.h));
    if (sw > 1 && sh > 1) {
      const t = mkCanvas(sw, sh); t.getContext('2d')!.drawImage(cv, sx, sy, sw, sh, 0, 0, sw, sh);
      ctx.save(); path(ctx); ctx.clip(); (ctx as CanvasRenderingContext2D & { filter: string }).filter = `blur(${gl.blur * kx}px)`; ctx.drawImage(t, sx, sy); ctx.restore();
    }
  }
  // L'ombre ne traverse pas le fond translucide : calque à part, ombre portée puis intérieur effacé.
  const m = Math.ceil(gl.shadow.blur * kx * 2 + Math.abs(gl.shadow.y * kx) + 4), L = mkCanvas(r.w + m * 2, r.h + m * 2), lc = L.getContext('2d')!;
  lc.translate(m - r.x, m - r.y);
  lc.save(); lc.shadowColor = gl.shadow.color; lc.shadowBlur = gl.shadow.blur * kx; lc.shadowOffsetY = gl.shadow.y * kx; lc.fillStyle = '#000'; path(lc); lc.fill(); lc.restore();
  lc.save(); lc.globalCompositeOperation = 'destination-out'; lc.fillStyle = '#000'; path(lc); lc.fill(); lc.restore();
  ctx.drawImage(L, r.x - m, r.y - m);
  ctx.fillStyle = fill; path(ctx); ctx.fill();
  if (gl.border.width > 0) { ctx.save(); ctx.strokeStyle = gl.border.color; ctx.lineWidth = gl.border.width * kx; path(ctx); ctx.stroke(); ctx.restore(); }
}

/* ---------- mots animés ---------- */
const DONE: WordState = { alpha: 1, blur: 0, dy: 0 };
interface MarkBox extends Box { first: number }
/** Une mise en valeur par suite de mots marqués, ligne par ligne. */
function marksOf(placed: Placed[], look: Look): MarkBox[] {
  const out: MarkBox[] = [], px = look.px, block = look.mark!.kind === 'bloc';
  placed.forEach((p, i) => {
    if (!p.hl) return;
    const prev = placed[i - 1], cur = out.at(-1), end = p.x + p.wid;
    if (cur && prev?.hl && prev.line === p.line) { cur.w = end + (block ? px * 0.1 : 0) - cur.x; return; }
    out.push(block ? { first: i, x: p.x - px * 0.1, y: p.yc - px * 0.62, w: p.wid + px * 0.2, h: px * 1.24 } : { first: i, x: p.x, y: p.yc + px * 0.56, w: p.wid, h: Math.max(2, px * 0.065) });
  });
  return out;
}
const markAt = (en: Enter, mark: Mark, start: number, t: number): number => { const m = markTime(en, mark.kind); return ease(en.curve, Math.max(0, Math.min(1, (t - start - m.delay) / m.dur))); };
function paintMark(ctx: CanvasRenderingContext2D, m: Box, mark: Mark, p: number, ox: number, oy: number): void {
  if (p <= 0.002) return;
  ctx.save(); ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.fillStyle = mark.color; ctx.beginPath();
  ctx.roundRect(ox + m.x, oy + m.y, Math.max(1, m.w * p), m.h, Math.min(m.h / 2, mark.kind === 'bloc' ? m.h * 0.12 : m.h)); ctx.fill(); ctx.restore();
}
const cache = new Map<string, { cv: HTMLCanvasElement; m: number }>();
/** Un mot flou, mis en mémoire (flou arrondi au demi-pixel : peu de variantes). */
function blurredWord(p: Placed, look: Look, blur: number): { cv: HTMLCanvasElement; m: number } {
  const key = `${look.font}|${look.spacing}|${p.text}|${p.hl ? look.hlColor : look.color}|${look.shadow && !p.flat}|${blur}`;
  const had = cache.get(key); if (had) return had;
  const m = Math.ceil(blur * 3 + look.px * 0.5 + 2), cv = mkCanvas(p.wid + 2 * m, look.lh + 2 * m), c = cv.getContext('2d')! as Ctx;
  c.font = look.font; c.textAlign = 'left'; c.textBaseline = 'middle'; c.letterSpacing = look.spacing; c.fillStyle = p.hl ? look.hlColor : look.color;
  if (look.shadow && !p.flat) { c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = look.px * 0.18; }
  c.fillText(p.text, m, m + look.lh / 2);
  const img = c.getImageData(0, 0, cv.width, cv.height);
  c.putImageData(new ImageData(blurRGBA(img.data, cv.width, cv.height, blur) as unknown as Uint8ClampedArray<ArrayBuffer>, cv.width, cv.height), 0, 0);
  if (cache.size > 400) cache.delete(cache.keys().next().value as string);
  const r = { cv, m }; cache.set(key, r); return r;
}
/** Peint un mot dans l'état donné, décalé de (ox, oy) : net (texte direct) ou flou (image mise en mémoire). */
function paintWord(ctx: CanvasRenderingContext2D, p: Placed, st: WordState, look: Look, ox: number, oy: number): void {
  if (st.alpha <= 0.002) return;
  const c2 = ctx as Ctx;
  ctx.save(); ctx.globalAlpha *= Math.min(1, st.alpha);
  if (st.blur <= 0) {
    ctx.font = look.font; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; c2.letterSpacing = look.spacing; ctx.fillStyle = p.hl ? look.hlColor : look.color;
    if (look.shadow && !p.flat) { ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = look.px * 0.18; } else { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; }
    const h = look.px * 1.3; let x = ox + p.x, text = p.text;
    // Rideau : le mot monte depuis un bord net, juste sous sa ligne.
    if (st.hidden) { ctx.beginPath(); ctx.rect(x - look.px, oy + p.yc - h * 1.5, p.wid + look.px * 2, h * 2); ctx.clip(); }
    if (st.count !== undefined) { text = countText(p.text, st.count); x += (p.wid - ctx.measureText(text).width) / 2; }
    ctx.fillText(text, x, oy + p.yc + st.dy + (st.hidden ?? 0) * h);
  } else {
    const { cv, m } = blurredWord(p, look, st.blur);
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; // l'ombre est dans l'image du mot
    ctx.drawImage(cv, ox + p.x - m, oy + p.yc - look.lh / 2 - m + st.dy);
  }
  ctx.restore();
}

/** Texte d'un bloc comme le dessin ET l'export le prennent : PNG à la taille du film, rogné autour du texte. */
/** Scènes 3D déjà rendues image par image (dossier de la séquence), rangées par bloc : `drawBlock` les rend telles quelles à l'export. */
export interface SeqInfo { dir: string; frames: number; x: number; y: number; /** une seule image, tenue pendant tout le calque */ still?: boolean }
const seqs = new Map<string, SeqInfo>();
export const setSeq = (id: string, s: SeqInfo): void => { seqs.set(id, s); };
export const clearSeqs = (): void => { seqs.clear(); };
export function drawBlock(b: Block, W: number, H: number): Drawn {
  if (b.model) { const s = seqs.get(b.id); return { png: '', x: s?.x ?? 0, y: s?.y ?? 0, ...(s ? { seq: { dir: s.dir, frames: s.frames, ...(s.still ? { still: true } : {}) } } : {}) }; }
  const full = mkCanvas(W, H), box = drawText(full.getContext('2d')!, b, W, H);
  const m = Math.ceil(b.size * Math.min(W, H) * 0.3);
  const c = mkCanvas(box.w + m * 2, box.h + m * 2);
  const x = Math.floor(box.x - m), y = Math.floor(box.y - m);
  c.getContext('2d')!.drawImage(full, -x, -y);
  const el = b.el ? findElement(b.el) : undefined;
  const glassBox = el?.type === 'verre' ? (el.spec as VerreSpec) : undefined;
  const kx = Math.min(W, H) / 1080;
  return { png: c.toDataURL('image/png'), x, y, ...(glassBox && glassBox.blur > 0 ? { glass: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h), radius: Math.round(glassBox.radius * kx), blur: Math.round(glassBox.blur * kx * 10) / 10 } } : {}) };
}

/** Légendes d'un film pour l'export, en une seule piste : chaque état (un mot en valeur, une phrase) est une image de la même taille, la bande qui contient tous les textes.
 *  Le moteur n'a ainsi qu'UNE entrée et UN calque pour toutes les légendes, au lieu d'un calque par bloc : le coût ne grandit plus avec leur nombre. */
export interface CaptionBand { y: number; gap: string; lines: { png: string; start: number; end: number }[] }
export function drawCaptionBand(blocks: Block[], W: number, H: number): CaptionBand | null {
  if (!blocks.length) return null;
  const full = mkCanvas(W, H), fx = full.getContext('2d')!;
  let top = H, bottom = 0;
  const margin = (b: Block): number => Math.ceil(b.size * Math.min(W, H) * 0.3);
  for (const b of blocks) { // 1re passe : l'étendue de la bande
    fx.clearRect(0, 0, W, H);
    const box = drawText(fx, b, W, H), m = margin(b);
    top = Math.min(top, Math.floor(box.y - m)); bottom = Math.max(bottom, Math.ceil(box.y + box.h + m));
  }
  top = Math.max(0, top); bottom = Math.min(H, bottom);
  const bh = bottom - top;
  if (bh < 2) return null;
  const band = mkCanvas(W, bh), bx = band.getContext('2d')!;
  const lines = blocks.map((b) => { // 2e passe : un état par bloc
    fx.clearRect(0, 0, W, H); drawText(fx, b, W, H);
    bx.clearRect(0, 0, W, bh); bx.drawImage(full, 0, -top);
    return { png: band.toDataURL('image/png'), start: b.start, end: b.start + b.dur };
  });
  bx.clearRect(0, 0, W, bh);
  return { y: top, gap: band.toDataURL('image/png'), lines };
}

/** Les mots animés d'un bloc pour l'export : une bande d'images par mot (une image du film par image de la bande). */
export function drawWordSprites(b: Block, W: number, H: number): WordSprite[] {
  const en = wordAnimOf(b); if (!en) return [];
  const probe = mkCanvas(W, H), got: DrawOpts['collect'] = { placed: [], look: undefined as unknown as Look, box: { x: 0, y: 0, w: 0, h: 0 } };
  drawText(probe.getContext('2d')!, b, W, H, { collect: got });
  const { placed, look } = got, k = Math.min(W, H) / 1080, starts = wordStarts(b, placed.length, en, placed.map((p) => p.line)), stop = b.start + b.dur;
  const m = Math.ceil(en.blur * k * 3 + look.px * (en.kind === 'compteur' ? 0.2 : 0.5) + en.rise * k + 4), fh = Math.ceil(look.lh + 2 * m);
  const out: WordSprite[] = [];
  // Les mises en valeur d'abord : les mots se posent dessus.
  if (look.mark) for (const box of marksOf(placed, look)) {
    const { delay, dur } = markTime(en, look.mark.kind), from = starts[box.first]! + delay, n0 = Math.round(from * ANIM_FPS); if (n0 / ANIM_FPS >= stop) continue;
    const mh = Math.ceil(box.h) + 4, X0 = Math.floor(box.x) - 1, Y0 = Math.floor(box.y) - 1, frames = Math.min(Math.floor(16000 / mh), Math.ceil(dur * ANIM_FPS) + 2), step = Math.max(1, Math.ceil((dur * ANIM_FPS + 1) / (frames - 1)));
    const strip = mkCanvas(Math.ceil(box.w) + 4, mh * frames), sc = strip.getContext('2d')!;
    for (let f = 0; f < frames; f++) paintMark(sc, box, look.mark, f === frames - 1 ? 1 : markAt(en, look.mark, starts[box.first]!, (n0 + f * step) / ANIM_FPS), -X0, f * mh - Y0);
    out.push({ png: strip.toDataURL('image/png'), x: X0, y: Y0, start: n0 / ANIM_FPS, frames, fh: mh, step });
  }
  placed.forEach((p, i) => {
    if (starts[i] >= stop) return;
    const n0 = Math.round(starts[i] * ANIM_FPS);
    let frames = animFrames(en) + 1, step = 1;
    if (fh * frames > 16000) { step = Math.ceil((fh * frames) / 16000); frames = Math.ceil(frames / step); }
    const fw = Math.ceil(p.wid + 2 * m), X0 = Math.floor(p.x - m), Y0 = Math.floor(p.yc - fh / 2);
    const strip = mkCanvas(fw, fh * frames), sc = strip.getContext('2d')!;
    for (let f = 0; f < frames; f++) {
      const last = f === frames - 1, st: WordState = last ? DONE : wordState(en, starts[i], (n0 + f * step) / ANIM_FPS, k);
      sc.save(); sc.beginPath(); sc.rect(0, f * fh, fw, fh); sc.clip();
      paintWord(sc, p, st, look, -X0, f * fh - Y0);
      sc.restore();
    }
    out.push({ png: strip.toDataURL('image/png'), x: X0, y: Y0, start: n0 / ANIM_FPS, frames, fh, step });
  });
  return out;
}

/* ---------- polices du dossier du Studio ---------- */
interface FontFileData { name: string; data: string }
const WEIGHTS: [RegExp, number][] = [[/thin|hairline/, 100], [/extra-?light|ultra-?light/, 200], [/light/, 300], [/regular|normal|book/, 400], [/medium/, 500], [/semi-?bold|demi-?bold/, 600], [/extra-?bold|ultra-?bold|heavy/, 800], [/bold/, 700], [/black/, 900]];
/** Famille et graisse d'après le nom d'un fichier de police (« inter-latin-700-normal.woff2 », « DM-Mono-Medium.ttf »…). */
export function fontFromName(file: string): { family: string; weight: number; italic: boolean } | null {
  const base = file.replace(/^.*[\\/]/, '').replace(/\.(woff2?|ttf|otf)$/i, '');
  if (base === file.replace(/^.*[\\/]/, '')) return null;
  const parts = base.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[-_ ]+/).filter(Boolean);
  const stop = new Set(['latin', 'ext', 'normal', 'italic', 'oblique', 'variable', 'regular', 'book', 'thin', 'hairline', 'extralight', 'ultralight', 'light', 'medium', 'semibold', 'demibold', 'bold', 'extrabold', 'ultrabold', 'heavy', 'black', 'extra', 'semi', 'ultra', 'demi', 'vietnamese', 'cyrillic', 'greek']);
  const fam: string[] = []; let weight = 400, italic = false;
  for (const p of parts) {
    if (/^[1-9]00$/.test(p)) { weight = Number(p); continue; }
    if (p === 'italic' || p === 'oblique') italic = true;
    if (stop.has(p)) continue;
    fam.push(p);
  }
  const tail = parts.join('-'); if (!/^[1-9]00$/.test(parts.find((p) => /^[1-9]00$/.test(p)) ?? '')) for (const [re, w] of WEIGHTS) if (re.test(tail)) { weight = w; break; }
  if (!fam.length) return null;
  const family = fam.map((p) => (p.length <= 2 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join(' ');
  return { family, weight, italic };
}
/** Charge les polices du dossier <Studio>/polices (et de l'ancien marque/polices) (lues sur le disque par l'app, jamais téléchargées) et les déclare aux éléments. */
export async function loadStudioFonts(invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>, root: string): Promise<string[]> {
  let files: FontFileData[] = [];
  try { files = ((await invoke('studio_fonts', { root })) as FontFileData[] | null) ?? []; } catch { return []; }
  const families = new Set<string>();
  for (const f of files) {
    const info = fontFromName(f.name); if (!info) continue;
    try {
      const bin = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
      const face = new FontFace(info.family, bin.buffer, { weight: String(info.weight), style: info.italic ? 'italic' : 'normal' });
      await face.load(); (document.fonts as unknown as { add(f: FontFace): void }).add(face); families.add(info.family);
    } catch { /* police illisible : ignorée */ }
  }
  setLoadedFonts([...families]);
  return [...families];
}
