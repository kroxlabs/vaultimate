/** Photos réelles animées (lot 6) : à partir d'une photo, un mouvement de caméra qui va vers ce qui compte, au rythme du film.
 *  Pur : ne produit que des opérations `video_edit` (le film est versionné avant, l'humain peut annuler). Aucun pixel n'est inventé : la photo est recadrée et déplacée, pas générée.
 *  Pour animer le contenu lui-même (un visage qui cligne, de l'eau qui coule) il faut une vidéo générée par API : voir `render_job` (tâche image-anime) et sa garde. */
export const PHOTO_TOOLS = ['photo_animate', 'photo_parallax', 'photo_cutout', 'model_check', 'model_import'];
export interface Pt { x: number; y: number }
export interface KeyIn { t: number; zoom: number; x: number; y: number; rot: number }
export const PRESETS = ['focus-in', 'focus-out', 'travel', 'handheld', 'reveal', 'punch'] as const;
export type Preset = (typeof PRESETS)[number];
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const r2 = (n: number): number => Math.round(n * 1000) / 1000;
const isPt = (v: unknown): v is Pt => !!v && typeof v === 'object' && typeof (v as Pt).x === 'number' && typeof (v as Pt).y === 'number' && Number.isFinite((v as Pt).x) && Number.isFinite((v as Pt).y);

/** Valeur de `x` ou `y` (-1..1) pour que le centre de la vue tombe sur `f` (0..1 du cadre) à ce zoom. Hors d'atteinte : collé au bord. */
export function pan(f: number, zoom: number): number {
  const reach = (1 - 1 / Math.max(1, zoom)) / 2;
  return reach < 1e-6 ? 0 : r2(clamp((f - 0.5) / reach, -1, 1));
}
const at = (t: number, zoom: number, f: Pt, rot = 0): KeyIn => ({ t, zoom: r2(zoom), x: pan(f.x, zoom), y: pan(f.y, zoom), rot });
const CENTER: Pt = { x: 0.5, y: 0.5 };

/** Les mouvements. `focus` : ce qu'on veut regarder (0..1, 0,0 = coin haut gauche) ; `to` : deuxième point pour `travel` ; `zoom` : zoom final (1,1 à 3). */
export function photoMotion(preset: Preset, focus: Pt = CENTER, opts: { to?: Pt; zoom?: number } = {}): KeyIn[] {
  const z = clamp(opts.zoom ?? 1.5, 1.1, 3);
  switch (preset) {
    case 'focus-in': return [at(0, 1.02, CENTER), at(1, z, focus)];
    case 'focus-out': return [at(0, z, focus), at(1, 1.02, CENTER)];
    case 'reveal': return [at(0, z * 1.15, focus), at(0.45, z * 1.15, focus), at(1, 1.05, CENTER)];
    case 'travel': { const b = opts.to ?? { x: 1 - focus.x, y: focus.y }; return [at(0, z, focus), at(1, z, b)]; }
    case 'punch': return [at(0, 1.02, CENTER), at(0.15, z * 1.2, focus), at(0.3, z * 1.05, focus), at(1, z * 1.12, focus)];
    case 'handheld': { // caméra à la main : dérive lente et léger roulis, jamais immobile
      const c = clamp(opts.zoom ?? 1.12, 1.06, 1.4), f = focus;
      return [{ ...at(0, c, { x: f.x + 0.02, y: f.y }), rot: -0.4 }, { ...at(0.33, c * 1.02, { x: f.x - 0.02, y: f.y + 0.015 }), rot: 0.3 }, { ...at(0.66, c * 1.03, { x: f.x + 0.015, y: f.y - 0.015 }), rot: -0.2 }, { ...at(1, c * 1.04, { x: f.x - 0.01, y: f.y }), rot: 0.35 }];
    }
  }
}

export interface Photo { src: string; focus?: Pt; to?: Pt; preset?: Preset; dur?: number; zoom?: number; tag?: string }
export interface PhotoPlan { ops: Record<string, unknown>[]; lines: string[]; error?: string }
const AUTO: Preset[] = ['focus-in', 'travel', 'reveal', 'handheld', 'punch', 'focus-out'];
const TRANSITIONS = ['dissolve', 'smoothleft', 'fade', 'slideleft'];
const MAX_PHOTOS = 40;

export function parsePhotos(v: unknown): Photo[] | string {
  if (!Array.isArray(v) || !v.length) return 'photos is required: a list of {src, focus?:{x,y}, to?:{x,y}, preset?, dur?, zoom?}';
  if (v.length > MAX_PHOTOS) return `at most ${MAX_PHOTOS} photos per call`;
  const out: Photo[] = [];
  for (const raw of v) {
    const o = (typeof raw === 'string' ? { src: raw } : raw) as Record<string, unknown>;
    if (!o || typeof o.src !== 'string' || !o.src) return 'each photo needs a src (a path from video_list)';
    if (o.preset !== undefined && !PRESETS.includes(o.preset as Preset)) return `preset must be one of ${PRESETS.join(', ')}`;
    if (o.focus !== undefined && !isPt(o.focus)) return `focus of ${o.src} must be {x, y} between 0 and 1`;
    if (o.to !== undefined && !isPt(o.to)) return `to of ${o.src} must be {x, y} between 0 and 1`;
    const pt = (p: unknown): Pt | undefined => (isPt(p) ? { x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) } : undefined);
    out.push({ src: o.src, focus: pt(o.focus), to: pt(o.to), preset: o.preset as Preset | undefined, dur: typeof o.dur === 'number' ? o.dur : undefined, zoom: typeof o.zoom === 'number' ? o.zoom : undefined, tag: typeof o.tag === 'string' ? o.tag : undefined });
  }
  return out;
}

/** Plan d'un enchaînement de photos. `beatSec` : durée d'un temps du film (s'il a un tempo) : les plans durent un nombre entier de temps. */
export function planPhotos(photos: Photo[], opts: { dur?: number; beatSec?: number; transition?: string | null; tagPrefix?: string } = {}): PhotoPlan {
  const base = clamp(opts.dur ?? 3, 0.8, 12), ops: Record<string, unknown>[] = [], lines: string[] = [];
  let prev: Preset | '' = '';
  photos.forEach((p, i) => {
    let preset = p.preset;
    if (!preset) { preset = AUTO[i % AUTO.length]!; if (preset === prev) preset = AUTO[(i + 1) % AUTO.length]!; }
    prev = preset;
    let dur = clamp(p.dur ?? base, 0.8, 12);
    if (opts.beatSec && opts.beatSec > 0.2) dur = Math.max(opts.beatSec, Math.round(dur / opts.beatSec) * opts.beatSec);
    dur = r2(dur);
    // Un parcours sans points donnés : de gauche à droite à mi-hauteur (ou d'un côté à l'autre du point donné).
    let focus = p.focus, to = p.to;
    if (preset === 'travel') { focus = focus ?? { x: 0.25, y: 0.5 }; if (!to) to = Math.abs(focus.x - 0.5) < 0.1 ? { x: Math.min(1, focus.x + 0.4), y: focus.y } : { x: 1 - focus.x, y: focus.y }; if (!p.focus && !p.to) focus = { x: 0.25, y: 0.5 }; }
    const keys = photoMotion(preset, focus, { to, zoom: p.zoom });
    const tr = i === 0 || opts.transition === null ? '' : opts.transition ?? TRANSITIONS[(i - 1) % TRANSITIONS.length]!;
    const tag = p.tag || `${opts.tagPrefix ?? 'photo'}-${i + 1}`;
    ops.push({ op: 'add', track: 'video', tag, src: p.src, dur, fit: 'cover', motion: keys, ...(tr ? { transition: tr } : {}) });
    lines.push(`#${tag} ${p.src}: ${preset}${focus ? ` on ${focus.x.toFixed(2)},${focus.y.toFixed(2)}` : ''}, ${dur}s${tr ? `, ${tr}` : ''}`);
  });
  return { ops, lines };
}

/* ---------- parallaxe : des couches qui glissent à des vitesses différentes ---------- */
export interface Layer { src: string; depth: number; x?: number; y?: number; scale?: number; tag?: string }
/** `layers` : du fond (depth 0) au premier plan (depth 1), chacune une image ; les détourages sont des PNG à fond transparent (un détourage par API : tâche `decoupe`).
 *  Plus une couche est proche, plus elle glisse. Le fond est agrandi juste assez pour que ses bords ne se découvrent jamais. */
export function parallaxOps(layers: Layer[], opts: { start?: number; dur?: number; strength?: number; dir?: Pt; tagPrefix?: string } = {}): PhotoPlan {
  if (layers.length < 2) return { ops: [], lines: [], error: 'a parallax needs at least 2 layers (a background and one cut-out in front)' };
  if (layers.length > 12) return { ops: [], lines: [], error: 'at most 12 layers' };
  const dur = clamp(opts.dur ?? 4, 1, 30), strength = clamp(opts.strength ?? 0.06, 0.01, 0.2), dir = opts.dir ?? { x: -1, y: 0 };
  const n = Math.hypot(dir.x, dir.y) || 1, d = { x: dir.x / n, y: dir.y / n };
  const sorted = [...layers].sort((a, b) => clamp(a.depth, 0, 1) - clamp(b.depth, 0, 1));
  const ops: Record<string, unknown>[] = [], lines: string[] = [];
  sorted.forEach((l, i) => {
    const depth = clamp(l.depth, 0, 1), k = 0.15 + 0.85 * depth;           // même la couche du fond bouge un peu
    const dx = r2(d.x * strength * k), dy = r2(d.y * strength * k);
    const back = i === 0, tag = l.tag || `${opts.tagPrefix ?? 'couche'}-${i + 1}`;
    const scale = l.scale ?? (back ? r2(1 + 2 * Math.max(Math.abs(dx), Math.abs(dy)) + 0.03) : 0.9);
    ops.push({ op: 'add', track: 'texte', tag, img: l.src, x: l.x ?? 0.5, y: l.y ?? 0.5, scale, drift: { x: dx, y: dy }, start: opts.start ?? 0, dur, in: back ? 'none' : 'fade', out: 'none' });
    lines.push(`#${tag} ${l.src}: depth ${depth}, drifts ${dx},${dy} of the frame over ${dur}s, width ${scale}`);
  });
  return { ops, lines };
}
export function parseLayers(v: unknown): Layer[] | string {
  if (!Array.isArray(v) || v.length < 2) return 'layers is required: at least 2 of {src, depth 0..1 (0 = background, 1 = nearest)}';
  const out: Layer[] = [];
  for (const raw of v) {
    const o = raw as Record<string, unknown>;
    if (!o || typeof o.src !== 'string' || !o.src) return 'each layer needs a src (an image of the Studio folder)';
    const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
    out.push({ src: o.src, depth: clamp(num(o.depth) ?? 0, 0, 1), x: num(o.x), y: num(o.y), scale: num(o.scale), tag: typeof o.tag === 'string' ? o.tag : undefined });
  }
  return out;
}

/* ---------- détourage par script (ffmpeg) : fond uni ou fond connu ---------- */
export interface CutoutArgs { src: string; out: string | null; mode: 'key' | 'plate' | 'segment'; box: [number, number, number, number] | null; color: string; plate: string | null; similarity: number; blend: number; feather: number }
export interface CutoutDone { out: string; width: number; height: number; color: string | null; kept: number }
const cl = (n: unknown, lo: number, hi: number, d: number): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);
export function parseCutout(a: Record<string, unknown>): CutoutArgs | string {
  const src = typeof a.src === 'string' ? a.src.trim() : '';
  if (!src) return 'src is required: an image of the Studio folder (video_list shows the media)';
  const mode = a.mode === 'plate' ? 'plate' : a.mode === 'segment' ? 'segment' : a.mode === undefined || a.mode === 'key' || a.mode === 'auto' ? 'key' : null;
  if (!mode) return 'mode must be "key" (remove a plain background colour), "plate" (compare with a photo of the empty scene) or "segment" (any background, by colours)';
  const plate = typeof a.plate === 'string' && a.plate.trim() ? a.plate.trim() : null;
  if (mode === 'plate' && !plate) return 'mode "plate" needs plate: a photo of the same frame without the subject';
  const color = typeof a.color === 'string' && a.color.trim() ? a.color.trim() : 'auto';
  if (color !== 'auto' && !/^(#|0x)?[0-9a-f]{6}$/i.test(color)) return 'color must be #rrggbb or "auto" (read from the four corners)';
  const out = typeof a.out === 'string' && a.out.trim() ? a.out.trim() : null;
  if (out && !/\.png$/i.test(out)) return 'out must be a .png path of the Studio folder';
  let box: CutoutArgs['box'] = null;
  if (a.box !== undefined) {
    const b = a.box as Record<string, unknown> | null;
    if (!b || typeof b !== 'object' || ![b.x, b.y, b.w, b.h].every((n) => typeof n === 'number' && Number.isFinite(n))) return 'box must be {x, y, w, h} as shares of the picture (0..1): the frame where the subject is';
    box = [cl(b.x, 0, 1, 0), cl(b.y, 0, 1, 0), cl(b.w, 0.05, 1, 1), cl(b.h, 0.05, 1, 1)];
  }
  return { src, out, mode, box, color, plate, similarity: cl(a.similarity, 0.02, 0.6, 0.18), blend: cl(a.blend, 0, 0.5, 0.08), feather: cl(a.feather, 0, 8, 0.8) };
}
export function cutoutText(a: CutoutArgs, c: CutoutDone): string {
  const l = [`Cut out ${a.src} -> ${c.out} (${c.width}x${c.height}, transparent PNG), ${a.mode === 'key' ? `background ${c.color ?? a.color} removed` : a.mode === 'segment' ? 'background learned from the picture edges' : `compared with ${a.plate}`}; ${Math.round(c.kept * 100)}% of the picture kept.`];
  if (c.kept < 0.03) l.push('WARNING: almost nothing is kept. The background colour is probably too close to the subject, or similarity is too high. Look at it (reference_look) before using it.');
  else if (c.kept > 0.97) l.push('WARNING: almost nothing was removed. The background is not plain, or similarity is too low (raise it, or give color).');
  if (a.mode === 'segment') l.push('segment separates by COLOUR: a subject close to its background colour (dark hair on a dark wall) will be eaten or leave background. Give box (where the subject is) to help. If it fails, a model is needed: render_job with task decoupe (a real person needs consent).');
  else l.push('key and plate only work on a PLAIN background (green screen, wall, studio sky) or with a photo of the empty scene. For any other background try mode segment.');
  l.push('Check the edges with reference_look, then use it with photo_parallax.');
  return l.join('\n');
}

/** Un modèle 3D qui arrive d'ailleurs (une IA génératrice, un site, un autre logiciel) : où il est, comment le nommer, d'où il vient. */
export interface ModelImportArgs { from: string; name?: string; origin: 'generated' | 'own' | 'licensed' | 'third_party'; source: string; author?: string; license?: string }
/** Ce que la commande `studio_model_import` rend. */
export interface ModelImported { rel: string; files: string[]; missing: string[]; bytes: number; reused: boolean }
const ORIGINS = ['generated', 'own', 'licensed', 'third_party'] as const;
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
/** Lit les arguments de `model_import` ; une phrase d'erreur si quelque chose manque. La provenance est obligatoire : l'export la contrôle. */
export function parseModelImport(args: Record<string, unknown>): ModelImportArgs | string {
  const from = text(args.from, 600);
  if (!from) return 'model_import needs `from`: the full path of the model file on this computer (glb, gltf, obj, stl or fbx)';
  const origin = args.origin === undefined ? 'generated' : ORIGINS.find((o) => o === args.origin);
  if (!origin) return `origin must be one of ${ORIGINS.join(', ')}`;
  const source = text(args.source, 200);
  if (!source) return 'model_import needs `source`: the tool or model that made the file (for example "Astra / text-to-3D"), or where it comes from';
  return { from, name: text(args.name, 80), origin, source, author: text(args.author, 120), license: text(args.license, 200) };
}
const mo = (n: number): string => `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)} MB`;
/** La réponse de l'outil : ce qui est rangé, le contrôle du modèle, la provenance, puis la suite pour l'IA du montage. */
export function modelImportText(done: ModelImported, a: ModelImportArgs, report: string, provenance: string): string {
  const lines = [done.reused ? `The model is already in the Studio folder: ${done.rel} (nothing copied).` : `Model imported: ${done.rel} (${mo(done.bytes)}${done.files.length ? `, with ${done.files.length} file(s): ${done.files.join(', ')}` : ''}).`];
  if (done.missing.length) lines.push(`WARNING: the model names files that were not found or refused, it will show without them: ${done.missing.join(', ')}. Put them next to the original file and import again.`);
  lines.push(report.trim(), provenance.trim());
  lines.push(`READY. Next, for the montage: build the shots in one call with video_edit {op:'shots', model:'${done.rel}', common:{...}, shots:[...]} (look: mat, env, hdri, stage), check with video_sheet, then add the soundtrack.`);
  lines.push(`If a paid render made this model, close its job: render_job {action:'report', id, cost, out:'${done.rel}'}. To hand it to another agent: message_post {to, text:'3D model ready: ${done.rel}'}, or job_create with files:['${done.rel}'].`);
  return lines.filter(Boolean).join('\n');
}
