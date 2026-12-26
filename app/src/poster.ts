/** Affiches : modèle, formats, modèles de départ et outils vus par l'IA. Aucun accès à l'écran ni au disque.
 *  Une IA ne modifie jamais une affiche : elle dépose une proposition (`pending`) que l'utilisateur accepte ou refuse. */
import { cleanLayer, type Layer } from './studio';
import { diffPosters } from './posterDiff';

export type PLayer = Layer & { tag: string };
export interface Pending { by: string; note: string; bg: string; layers: PLayer[] }
/** Demande de retouche posée par l'humain sur une zone (« clic + phrase »).
 *  ouverte → l'IA a déposé une proposition (prise) → l'humain l'accepte (acceptee) → l'humain seul la clôt (resolue).
 *  `retouched` : l'humain a encore touché la zone après l'acceptation. Accepté sans retouche = `retouched === false` à la clôture. */
export interface Request { id: string; tag: string; note: string; t: number; status: 'ouverte' | 'prise' | 'acceptee' | 'resolue'; by?: string; retouched?: boolean }
export interface Poster { id: string; name: string; w: number; h: number; bg: string; layers: PLayer[]; pending?: Pending; requests?: Request[] }

export interface Format { id: string; label: string; w: number; h: number; mm?: [number, number] }
export const FORMATS: Format[] = [
  { id: 'carre', label: 'Carré', w: 1080, h: 1080 },
  { id: 'portrait', label: 'Portrait', w: 1080, h: 1350 },
  { id: 'story', label: 'Story', w: 1080, h: 1920 },
  { id: 'paysage', label: 'Paysage', w: 1920, h: 1080 },
  { id: 'a4', label: 'A4', w: 1240, h: 1754, mm: [210, 297] },
  { id: 'a3', label: 'A3', w: 1754, h: 2480, mm: [297, 420] },
  { id: 'a5', label: 'Flyer A5', w: 874, h: 1240, mm: [148, 210] },
];
export const formatOf = (p: { w: number; h: number }): Format | undefined => FORMATS.find((f) => f.w === p.w && f.h === p.h);

let seq = 0;
export const uid = (prefix: string, now = Date.now()): string => `${prefix}${now.toString(36)}${(seq++).toString(36)}`;
const hex = (v: unknown, d: string): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
const str = (v: unknown, max: number, d = ''): string => (typeof v === 'string' && v.trim() ? v.slice(0, max) : d);
export const cleanTag = (v: unknown): string => (typeof v === 'string' ? v.replace(/^#/, '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 30) : '');

export function layer(r: Record<string, unknown>, now = Date.now()): PLayer {
  return { ...cleanLayer({ t0: 0, t1: 3600, in: 'none', out: 'none', ...r } as Partial<Layer> & Record<string, unknown>, now), tag: cleanTag(r.tag) };
}
const layersOf = (v: unknown, now: number): PLayer[] => (Array.isArray(v) ? v : []).slice(0, 60).filter((l): l is Record<string, unknown> => !!l && typeof l === 'object').map((l) => layer(l, now));

/** Passe une affiche à un autre format. La taille des éléments suit le petit côté (aller-retour sans rétrécir),
 *  leur centre garde la même place relative, et un fond plein reste plein. */
export function resize(p: Poster, w: number, h: number): void {
  const k = Math.min(w, h) / Math.min(p.w, p.h);
  p.layers = p.layers.map((l) => {
    if (l.x <= 0 && l.y <= 0 && l.x + l.w >= p.w && l.y + l.h >= p.h) return { ...l, x: 0, y: 0, w, h };
    const nw = Math.round(l.w * k), nh = Math.round(l.h * k);
    const x = Math.round(((l.x + l.w / 2) / p.w) * w - nw / 2), y = Math.round(((l.y + l.h / 2) / p.h) * h - nh / 2);
    return { ...l, x, y, w: nw, h: nh, size: Math.round(l.size * k), radius: Math.round(l.radius * k) };
  });
  p.w = w; p.h = h;
}

export interface Template { id: string; label: string; bg: string; layers: (w: number, h: number) => Record<string, unknown>[] }
const text = (tag: string, t: string, w: number, h: number, x: number, y: number, bw: number, size: number, color: string, over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ type: 'text', name: tag, tag, text: t, x: Math.round(w * x), y: Math.round(h * y), w: Math.round(w * bw), h: Math.round(size * Math.min(w, h) * 1.3), size: Math.round(size * Math.min(w, h)), weight: 700, color, align: 'center', ...over });
const rect = (tag: string, w: number, h: number, x: number, y: number, bw: number, bh: number, fill: string, radius = 0): Record<string, unknown> =>
  ({ type: 'rect', name: tag, tag, x: Math.round(w * x), y: Math.round(h * y), w: Math.round(w * bw), h: Math.round(h * bh), fill, radius });

export const TEMPLATES: Template[] = [
  { id: 'vide', label: 'Vierge', bg: '#ffffff', layers: () => [] },
  { id: 'annonce', label: 'Annonce', bg: '#0a0a0a', layers: (w, h) => [
    text('surtitre', 'NOUVEAU', w, h, 0.1, 0.18, 0.8, 0.035, '#a3a3a3'),
    text('titre', 'Ta grande annonce', w, h, 0.08, 0.3, 0.84, 0.11, '#ffffff'),
    rect('trait', w, h, 0.42, 0.66, 0.16, 0.006, '#ff7a1a'),
    text('details', 'Samedi 14 h · 12 rue des Lilas', w, h, 0.1, 0.74, 0.8, 0.035, '#ffffff', { weight: 400 }),
  ] },
  { id: 'promo', label: 'Promo', bg: '#ff7a1a', layers: (w, h) => [
    text('titre', 'OFFRE DU MOIS', w, h, 0.08, 0.14, 0.84, 0.06, '#0a0a0a'),
    text('prix', '-30 %', w, h, 0.05, 0.3, 0.9, 0.26, '#ffffff', { weight: 900 }),
    rect('bouton', w, h, 0.22, 0.72, 0.56, 0.1, '#0a0a0a', 60),
    text('action', 'J’en profite', w, h, 0.22, 0.747, 0.56, 0.04, '#ffffff'),
  ] },
  { id: 'citation', label: 'Citation', bg: '#f4f1ea', layers: (w, h) => [
    text('guillemet', '“', w, h, 0.1, 0.1, 0.8, 0.22, '#ff7a1a', { font: 'Georgia' }),
    text('citation', 'La simplicité est la sophistication suprême.', w, h, 0.1, 0.34, 0.8, 0.07, '#171717', { font: 'Georgia', weight: 400 }),
    text('auteur', 'Léonard de Vinci', w, h, 0.1, 0.76, 0.8, 0.032, '#5c5c5c', { weight: 400 }),
  ] },
];
export function fromTemplate(t: Template, w: number, h: number, name: string, now = Date.now()): Poster {
  return { id: uid('p', now), name, w, h, bg: t.bg, layers: layersOf(t.layers(w, h), now) };
}

export function parsePosters(raw: string | null): Poster[] {
  if (!raw) return [];
  try {
    const a = JSON.parse(raw) as unknown; if (!Array.isArray(a)) return [];
    return (a as Record<string, unknown>[]).filter((r) => r && typeof r.id === 'string').slice(0, 100).map((r) => {
      const size = (v: unknown, d: number): number => (typeof v === 'number' && v >= 64 && v <= 4096 ? Math.round(v) : d);
      const p: Poster = { id: String(r.id).slice(0, 40), name: str(r.name, 80, 'Affiche'), w: size(r.w, 1080), h: size(r.h, 1080), bg: hex(r.bg, '#ffffff'), layers: layersOf(r.layers, 0) };
      const q = r.pending as Record<string, unknown> | undefined;
      if (q && typeof q === 'object') p.pending = { by: str(q.by, 40, 'agent'), note: str(q.note, 200), bg: hex(q.bg, p.bg), layers: layersOf(q.layers, 0) };
      const reqs = Array.isArray(r.requests) ? (r.requests as Record<string, unknown>[]).filter((x) => x && typeof x.id === 'string' && str(x.note, 300)).slice(0, 50) : [];
      if (reqs.length) p.requests = reqs.map((x) => ({ id: String(x.id).slice(0, 40), tag: cleanTag(x.tag), note: str(x.note, 300), t: typeof x.t === 'number' ? x.t : 0, status: (['ouverte', 'prise', 'acceptee', 'resolue'] as const).find((k) => k === x.status) ?? 'ouverte', ...(typeof x.by === 'string' ? { by: x.by.slice(0, 40) } : {}), ...(x.retouched === true ? { retouched: true } : {}) }));
      return p;
    });
  } catch { return []; }
}

export function accept(p: Poster): void { if (!p.pending) return; p.layers = p.pending.layers; p.bg = p.pending.bg; delete p.pending; for (const r of p.requests ?? []) if (r.status === 'prise') r.status = 'acceptee'; }
/** Refus : la proposition disparaît ; une affiche qui n'existait que par elle disparaît aussi. */
export function refuse(list: Poster[], p: Poster): void { delete p.pending; for (const r of p.requests ?? []) if (r.status === 'prise') r.status = 'ouverte'; if (!p.layers.length) list.splice(list.indexOf(p), 1); }

/** L'humain désigne une zone et dit ce qu'il veut. */
export function addRequest(p: Poster, tag: string, note: string, now = Date.now()): Request | null {
  const n = str(note, 300), t = cleanTag(tag); if (!n || !t || !p.layers.some((l) => l.tag === t)) return null;
  const r: Request = { id: uid('r', now), tag: t, note: n, t: now, status: 'ouverte', by: 'humain' };
  p.requests = [...(p.requests ?? []), r].slice(-50); return r;
}
/** L'humain clôt une demande. Rendu : vrai = accepté sans aucune retouche (la mesure du taux de one-shot). */
export function resolveRequest(p: Poster, id: string): boolean | null {
  const r = p.requests?.find((x) => x.id === id); if (!r || r.status === 'resolue') return null;
  r.status = 'resolue'; return !r.retouched;
}
/** Après un changement fait par l'humain : une demande acceptée dont la zone a bougé est « retouchée ». */
export function noteRetouch(p: Poster, before: PLayer[], eligible?: Set<string>): void {
  for (const r of p.requests ?? []) {
    if (r.status !== 'acceptee' || r.retouched || (eligible && !eligible.has(r.id))) continue;
    const a = before.find((l) => l.tag === r.tag), b = p.layers.find((l) => l.tag === r.tag);
    if (JSON.stringify(a) !== JSON.stringify(b)) r.retouched = true;
  }
}
const openRequests = (p: Poster): Request[] => (p.requests ?? []).filter((r) => r.status === 'ouverte');

const CHANGEABLE = ['text', 'color', 'fill', 'size', 'font', 'weight', 'align', 'x', 'y', 'w', 'h', 'opacity', 'radius', 'fit', 'src'];
export const describe = (l: PLayer): string => `${l.tag ? '#' + l.tag : '(no tag)'} ${l.type} x=${l.x} y=${l.y} w=${l.w} h=${l.h}${l.type === 'text' ? ` size=${l.size} color=${l.color} font=${l.font} text=${JSON.stringify(l.text)}` : l.type === 'rect' ? ` fill=${l.fill}` : ` src=${l.src}`}`;

export const POSTER_TOOLS = ['poster_list', 'poster_read', 'poster_propose', 'poster_view', 'poster_diff', 'poster_measures', 'poster_check'];
export function posterTool(list: Poster[], tool: string, a0: Record<string, unknown>, client: string, now = Date.now()): { text: string; isError: boolean; dirty: boolean; id?: string } {
  const ok = (t: string, dirty = false, id?: string) => ({ text: t, isError: false, dirty, id });
  const fail = (t: string) => ({ text: t, isError: true, dirty: false });
  let a = a0;
  const who = (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
  if (tool === 'poster_list') return ok(list.length ? list.map((p) => `${p.id} "${p.name}" ${p.w}x${p.h} tags: ${p.layers.map((l) => l.tag).filter(Boolean).map((t) => '#' + t).join(' ') || 'none'}${p.pending ? ' (proposal waiting for the user)' : ''}${openRequests(p).length ? ` (${openRequests(p).length} open request(s) from the user)` : ''}`).join('\n') : 'No poster.');
  const found = list.find((p) => p.id === String(a.id ?? ''));
  if (tool === 'poster_read') return found ? ok(`"${found.name}" ${found.w}x${found.h} background ${found.bg}\n${found.layers.map(describe).join('\n') || 'empty'}${openRequests(found).length ? `\nOPEN REQUESTS from the user (answer with poster_propose {id, tag, changes, resolves}):\n${openRequests(found).map((r) => `${r.id} #${r.tag}: ${JSON.stringify(r.note)}`).join('\n')}` : ''}`) : fail('unknown poster id');
  if (tool !== 'poster_propose') return fail(`unknown tool: ${tool}`);
  const note = str(a.note, 200);
  if (a.id !== undefined && !found) return fail('unknown poster id');
  let req: Request | undefined;
  if (a.resolves !== undefined) {
    req = found?.requests?.find((r) => r.id === String(a.resolves) && r.status === 'ouverte');
    if (!found || !req) return fail('resolves must be the id of an OPEN request of this poster (see poster_read)');
    if (found.pending) return fail('this poster already has a proposal waiting for the user');
    if (a.tag !== undefined && cleanTag(a.tag) !== req.tag) return fail(`this request is about #${req.tag}: change only that part (or answer another request)`);
    if (a.tag === undefined && a.touches === undefined) a = { ...a, touches: [req.tag] }; // une demande sur une zone = changement local par défaut
  }
  if (found && a.tag !== undefined) {
    const tag = cleanTag(a.tag), changes = (a.changes && typeof a.changes === 'object' ? a.changes : {}) as Record<string, unknown>;
    const keys = Object.keys(changes).filter((k) => CHANGEABLE.includes(k));
    if (!found.layers.some((l) => l.tag === tag)) return fail(`no part tagged #${tag} in this poster`);
    if (!keys.length) return fail(`changes must contain at least one of: ${CHANGEABLE.join(', ')}`);
    const layers = found.layers.map((l) => (l.tag === tag ? { ...layer({ ...l, ...Object.fromEntries(keys.map((k) => [k, changes[k]])) }, now), id: l.id } : { ...l }));
    found.pending = { by: who, note: note || `Modification de #${tag}`, bg: found.bg, layers };
    if (req) { req.status = 'prise'; }
    return ok(`Change to #${tag} proposed. The user accepts or refuses it.`, true, found.id);
  }
  const layers = layersOf(a.layers, now);
  if (!layers.length) return fail('give either {id, tag, changes} to edit one part, or {layers} for a whole design');
  if (found) {
    const next = { by: who, note: note || 'Nouvelle version', bg: hex(a.bg, found.bg), layers };
    // Garantie de localité : si l'IA déclare `touches`, rien d'autre ne doit changer (le plus petit changement possible).
    if (a.touches !== undefined) {
      if (!Array.isArray(a.touches)) return fail('touches must be a list of tags (and "bg" for the background)');
      const allowed = new Set(a.touches.map((t) => (t === 'bg' || t === 'fond' ? 'bg' : '#' + cleanTag(t))));
      const d = diffPosters({ ...found, pending: next })!;
      const bad = [...d.changes.filter((c) => !allowed.has(c.key)).map((c) => `${c.key} (${c.kind}${c.fields.length ? ': ' + c.fields.join(', ') : ''})`), ...(d.bg && !allowed.has('bg') ? ['background'] : [])];
      if (bad.length) return fail(`refused: you declared touches=[${[...allowed].join(', ')}] but this version also changes: ${bad.join('; ')}. Keep those parts exactly as they are, or declare them in touches.`);
    }
    found.pending = next; if (req) req.status = 'prise';
    return ok(`New version proposed (${diffPosters(found)!.changes.length} part(s) differ from the current poster; see poster_diff). The user accepts or refuses it.`, true, found.id);
  }
  if (list.length >= 100) return fail('too many posters');
  const f = FORMATS.find((x) => x.id === a.format) ?? FORMATS[0];
  const bg = hex(a.bg, '#ffffff');
  const p: Poster = { id: uid('p', now), name: str(a.name, 80, 'Affiche'), w: f.w, h: f.h, bg, layers: [], pending: { by: who, note: note || 'Nouvelle affiche', bg, layers } };
  list.push(p);
  return ok(`Poster ${p.id} proposed (${f.w}x${f.h}). The user accepts or refuses it.`, true, p.id);
}

/** PDF d'une page contenant l'image (JPEG). `mm` : taille imprimée ; sinon 1 px = 0,75 pt. */
export function pdfFromJpeg(jpeg: Uint8Array, pxW: number, pxH: number, mm?: [number, number]): Uint8Array {
  const pt = (v: number): string => v.toFixed(2);
  const W = mm ? (mm[0] / 25.4) * 72 : pxW * 0.75, H = mm ? (mm[1] / 25.4) * 72 : pxH * 0.75;
  const enc = new TextEncoder(), parts: Uint8Array[] = [], offsets: number[] = [];
  let len = 0;
  const push = (b: string | Uint8Array): void => { const u = typeof b === 'string' ? enc.encode(b) : b; parts.push(u); len += u.length; };
  const obj = (n: number, body: string, stream?: Uint8Array): void => { offsets[n] = len; push(`${n} 0 obj\n${body}\n`); if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); } push('endobj\n'); };
  push('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(W)} ${pt(H)}] /Resources << /XObject << /I 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  const draw = enc.encode(`q ${pt(W)} 0 0 ${pt(H)} 0 0 cm /I Do Q`);
  obj(5, `<< /Length ${draw.length} >>`, draw);
  const xref = len;
  push(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const slug = (name: string): string => name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'affiche';
