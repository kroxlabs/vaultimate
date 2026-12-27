/** Plugin Schématisation : modèle d'un état actuel, d'un objectif et de flux opérationnels (nœuds et liens), quatre types de schéma, génération fusionnée, commentaires et point de référence pour l'agent. Pur, sans DOM. */
import { diff, diffCount, diffText } from './schemaDiff';
export type Layer = 'etat' | 'objectif' | 'flux';
export const LAYERS: Layer[] = ['etat', 'objectif', 'flux'];
export const LAYER_LABEL: Record<Layer, string> = { etat: 'État actuel', objectif: 'Objectif', flux: 'Flux opérationnels' };
export const KINDS = ['système', 'équipe', 'donnée', 'outil', 'étape'] as const;
/** Types de schéma : chacun a sa mise en page et ses sortes d'éléments. */
export type SType = 'flux' | 'archi' | 'carte' | 'sequence';
export const STYPES: SType[] = ['flux', 'archi', 'carte', 'sequence'];
export const STYPE_LABEL: Record<SType, string> = { flux: 'Flux / processus', archi: 'Architecture', carte: 'Carte de notes', sequence: 'Séquence / chronologie' };
export const KINDS_OF: Record<SType, string[]> = {
  flux: ['début', 'étape', 'décision', 'donnée', 'fin'],
  archi: ['module', 'service', 'dossier', 'fichier', 'donnée', 'externe'],
  carte: ['concept', 'note', 'groupe', 'source'],
  sequence: ['acteur', 'événement', 'étape', 'jalon'],
};
export const isSType = (v: unknown): v is SType => typeof v === 'string' && (STYPES as string[]).includes(v);
export interface SComment { by: string; text: string; at: number }
export interface SNode { id: string; label: string; kind: string; layers: Layer[]; by: string; note: string; key?: string; group?: string; order?: number; edited?: boolean; comments?: SComment[]; pos?: Record<string, [number, number]>; /** La case qui le contient : une case s'ouvre sur sa propre sous-carte. Absent = premier niveau, comme tous les anciens schémas. */ inside?: string }
export interface SEdge { /** Lien remonté d'un étage : combien il en résume. */ n?: number; id: string; from: string; to: string; label: string; layer: Layer; by: string; key?: string; edited?: boolean; comments?: SComment[] }
export interface GenSource { kind: 'note' | 'folder' | 'code'; path: string }
/** Ce que l'agent a vu en dernier (ou ce qui a été généré) : on compare l'état courant à ce point. */
export interface BNode { id: string; label: string; kind: string; layers: Layer[]; group?: string; nc: number }
export interface BEdge { id: string; from: string; to: string; label: string; layer: Layer; nc: number }
export interface Baseline { at: number; by: string; nodes: BNode[]; edges: BEdge[] }
export interface SchemaUi { clr?: boolean; mode: '2d' | '3d'; sel: string | null; gen: GenSource['kind']; genPath: string; genType: SType | 'auto'; busy: boolean; msg: string; /** La case ouverte dans chaque couche. */ at?: Partial<Record<Layer, string>> }
export interface SchemaState { nodes: SNode[]; edges: SEdge[]; loaded: boolean; error: string; layer: Layer; types: Record<Layer, SType>; baseline: Baseline | null; tomb: string[]; src: Partial<Record<Layer, GenSource>>; ui: SchemaUi }
export const AUTO = 'auto';
export const schemaBlank = (): SchemaState => ({ nodes: [], edges: [], loaded: false, error: '', layer: 'etat', types: { etat: 'flux', objectif: 'flux', flux: 'flux' }, baseline: null, tomb: [], src: {}, ui: { mode: '2d', sel: null, gen: 'note', genPath: '', genType: 'auto', busy: false, msg: '' } });
const HUMAN = 'Vous', MAX_N = 3000, MAX_E = 8000, MAX_C = 20;
const isLayer = (v: unknown): v is Layer => typeof v === 'string' && (LAYERS as string[]).includes(v);
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
let seq = 0;
const newId = (now: number, p: string): string => `${p}${now.toString(36)}${(seq++).toString(36)}`;
export const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const posKey = (layer: Layer, type: SType): string => `${layer}:${type}`;
export const typeOf = (s: SchemaState, l: Layer): SType => s.types[l] ?? 'flux';

function comments(v: unknown): SComment[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = (v as Record<string, unknown>[]).filter((c) => c && typeof c === 'object' && typeof c.text === 'string' && c.text.trim()).slice(-MAX_C).map((c) => ({ by: clip(c.by, 40) || HUMAN, text: clip(c.text, 500), at: typeof c.at === 'number' ? c.at : 0 }));
  return out.length ? out : undefined;
}
function bnode(v: unknown): BNode | null { const o = v as Record<string, unknown>; if (!o || typeof o.id !== 'string' || typeof o.label !== 'string') return null; return { id: o.id, label: o.label, kind: clip(o.kind, 30), layers: (Array.isArray(o.layers) ? o.layers : []).filter(isLayer), ...(typeof o.group === 'string' ? { group: o.group } : {}), nc: typeof o.nc === 'number' ? o.nc : 0 }; }
function bedge(v: unknown): BEdge | null { const o = v as Record<string, unknown>; if (!o || typeof o.id !== 'string' || typeof o.from !== 'string' || typeof o.to !== 'string' || !isLayer(o.layer)) return null; return { id: o.id, from: o.from, to: o.to, label: clip(o.label, 60), layer: o.layer, nc: typeof o.nc === 'number' ? o.nc : 0 }; }

/** Lecture tolérante : un ancien schema.json (nœuds et liens seuls) se lit tel quel ; les champs inconnus ou abîmés sont ignorés. */
export function parseSchema(text: string | null): { nodes: SNode[]; edges: SEdge[]; types: Record<Layer, SType>; baseline: Baseline | null; tomb: string[]; src: Partial<Record<Layer, GenSource>> } {
  const out = { nodes: [] as SNode[], edges: [] as SEdge[], types: schemaBlank().types, baseline: null as Baseline | null, tomb: [] as string[], src: {} as Partial<Record<Layer, GenSource>> };
  if (!text) return out;
  try {
    const r = JSON.parse(text) as Record<string, unknown>;
    for (const n of (Array.isArray(r.nodes) ? r.nodes : []) as Record<string, unknown>[]) {
      if (!n || typeof n !== 'object' || typeof n.id !== 'string') continue;
      const label = clip(n.label, 80); if (!label) continue;
      const layers = (Array.isArray(n.layers) ? n.layers : []).filter(isLayer);
      const node: SNode = { id: n.id.slice(0, 40), label, kind: clip(n.kind, 30) || 'système', layers: layers.length ? [...new Set(layers)] : ['etat'], by: clip(n.by, 40) || HUMAN, note: clip(n.note, 300) };
      if (typeof n.key === 'string' && n.key) node.key = n.key.slice(0, 300);
      if (typeof n.group === 'string' && n.group.trim()) node.group = clip(n.group, 80);
      if (typeof n.order === 'number' && Number.isFinite(n.order)) node.order = n.order;
      if (n.edited === true) node.edited = true;
      if (typeof n.inside === 'string' && n.inside) node.inside = n.inside.slice(0, 40);
      const c = comments(n.comments); if (c) node.comments = c;
      if (n.pos && typeof n.pos === 'object') { const p: Record<string, [number, number]> = {}; for (const [k, v] of Object.entries(n.pos as Record<string, unknown>)) if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) p[k.slice(0, 30)] = [v[0], v[1]]; if (Object.keys(p).length) node.pos = p; }
      out.nodes.push(node);
      if (out.nodes.length >= MAX_N) break;
    }
    const ids = new Set(out.nodes.map((n) => n.id)); mendInside(out.nodes);
    for (const e of (Array.isArray(r.edges) ? r.edges : []) as Record<string, unknown>[]) {
      if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !isLayer(e.layer)) continue;
      if (typeof e.from !== 'string' || typeof e.to !== 'string' || !ids.has(e.from) || !ids.has(e.to)) continue;
      const edge: SEdge = { id: e.id.slice(0, 40), from: e.from, to: e.to, label: clip(e.label, 60), layer: e.layer, by: clip(e.by, 40) || HUMAN };
      if (typeof e.key === 'string' && e.key) edge.key = e.key.slice(0, 640);
      if (e.edited === true) edge.edited = true;
      const c = comments(e.comments); if (c) edge.comments = c;
      out.edges.push(edge);
      if (out.edges.length >= MAX_E) break;
    }
    if (r.types && typeof r.types === 'object') for (const l of LAYERS) { const t = (r.types as Record<string, unknown>)[l]; if (isSType(t)) out.types[l] = t; }
    if (Array.isArray(r.tomb)) out.tomb = r.tomb.filter((x): x is string => typeof x === 'string').slice(-2000);
    if (r.src && typeof r.src === 'object') for (const l of LAYERS) { const g = (r.src as Record<string, Record<string, unknown>>)[l]; if (g && (g.kind === 'note' || g.kind === 'folder' || g.kind === 'code') && typeof g.path === 'string') out.src[l] = { kind: g.kind, path: g.path.slice(0, 300) }; }
    const b = r.baseline as Record<string, unknown> | undefined;
    if (b && typeof b === 'object' && Array.isArray(b.nodes) && Array.isArray(b.edges)) out.baseline = { at: typeof b.at === 'number' ? b.at : 0, by: clip(b.by, 40), nodes: b.nodes.map(bnode).filter((x): x is BNode => !!x), edges: b.edges.map(bedge).filter((x): x is BEdge => !!x) };
  } catch { /* fichier abîmé : schéma vide */ }
  return out;
}
export const serializeSchema = (s: SchemaState): string => JSON.stringify({ nodes: s.nodes, edges: s.edges, types: s.types, ...(s.tomb.length ? { tomb: s.tomb } : {}), ...(Object.keys(s.src).length ? { src: s.src } : {}), ...(s.baseline ? { baseline: s.baseline } : {}) }, null, 1);
/** Recharge l'état depuis le texte du fichier (garde l'interface). */
export function loadInto(s: SchemaState, text: string | null): void { const r = parseSchema(text); s.nodes = r.nodes; s.edges = r.edges; s.types = r.types; s.baseline = r.baseline; s.tomb = r.tomb; s.src = r.src; }

/* ---------- cartes dans les cases ---------- */
/** Une case dont le contenant a disparu, ou qui se contiendrait elle-même, remonte au premier niveau. */
function mendInside(nodes: SNode[]): void {
  const by = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) { if (!n.inside) continue; const seen = new Set([n.id]); let p = by.get(n.inside); if (!p) { delete n.inside; continue; } while (p) { if (seen.has(p.id)) { delete n.inside; break; } seen.add(p.id); p = p.inside ? by.get(p.inside) : undefined; } }
}
/** Le contenant d'un élément dans cette couche ('' = premier niveau, aussi quand son contenant n'est pas dans la couche). */
const homes = (s: SchemaState, l: Layer): ((n: SNode) => string) => { const inL = new Set(s.nodes.filter((n) => n.layers.includes(l)).map((n) => n.id)); return (n) => (n.inside && inL.has(n.inside) ? n.inside : ''); };
/** La case ouverte dans la couche ; '' si aucune, ou si elle n'existe plus. */
export const openAt = (s: SchemaState, l: Layer): string => { const at = s.ui.at?.[l] ?? ''; return at && s.nodes.some((n) => n.id === at && n.layers.includes(l)) ? at : ''; };
export function openBox(s: SchemaState, l: Layer, id: string): void { s.ui.at = { ...(s.ui.at ?? {}), [l]: id }; s.ui.sel = null; }
/** De la carte entière à la case : le fil d'Ariane. */
export function pathOf(s: SchemaState, l: Layer, id: string): SNode[] { const home = homes(s, l), by = new Map(s.nodes.map((n) => [n.id, n])), out: SNode[] = []; let n = by.get(id); while (n && !out.includes(n)) { out.unshift(n); n = by.get(home(n)); } return out; }
/** Tout ce que contient une case, à tous les étages. */
export function contentOf(s: SchemaState, l: Layer, id: string): SNode[] { const home = homes(s, l), kids = new Map<string, SNode[]>(); for (const n of s.nodes) if (n.layers.includes(l)) { const h = home(n); (kids.get(h) ?? kids.set(h, []).get(h)!).push(n); } const out: SNode[] = [], todo = [id]; while (todo.length) for (const n of kids.get(todo.pop()!) ?? []) { out.push(n); todo.push(n.id); } return out; }
export interface SView { nodes: SNode[]; edges: SEdge[]; /** Éléments directement dans chaque case. */ inner: Map<string, number>; /** Liens qui sortent de la case ouverte. */ out: { mine: string; other: string; to: boolean }[] }
/** Une seule couche de cases à la fois : un lien entre deux contenus se voit entre leurs cases. */
export function viewOf(s: SchemaState, l: Layer, at: string = openAt(s, l)): SView {
  const home = homes(s, l), by = new Map(s.nodes.map((n) => [n.id, n])), inner = new Map<string, number>(), nodes: SNode[] = [];
  for (const n of s.nodes) { if (!n.layers.includes(l)) continue; const h = home(n); if (h === at) nodes.push(n); if (h) inner.set(h, (inner.get(h) ?? 0) + 1); }
  const shown = new Set(nodes.map((n) => n.id)), lifted = new Map<string, string>();
  const lift = (id: string): string => { const had = lifted.get(id); if (had !== undefined) return had; let x = id; const seen = new Set<string>(); while (x && !shown.has(x) && !seen.has(x)) { seen.add(x); const n = by.get(x); x = n ? home(n) : ''; } const r = shown.has(x) ? x : ''; lifted.set(id, r); return r; };
  const edges: SEdge[] = [], more = new Map<string, SEdge[]>(), out: SView['out'] = [];
  for (const e of s.edges) {
    if (e.layer !== l) continue; const a = lift(e.from), b = lift(e.to);
    if (a && b) { if (a === e.from && b === e.to) edges.push(e); else if (a !== b) (more.get(`${a}>${b}`) ?? more.set(`${a}>${b}`, []).get(`${a}>${b}`)!).push(e); }
    else if (at && a !== b) out.push(a ? { mine: a, other: e.to, to: true } : { mine: b, other: e.from, to: false });
  }
  const real = new Set(edges.map((e) => `${e.from}>${e.to}`));
  for (const [k, list] of more) if (!real.has(k)) { const [from, to] = k.split('>') as [string, string]; edges.push({ id: `~${k}`, from, to, label: list.length > 1 ? `${list.length}` : list[0]!.label, n: list.length, layer: l, by: AUTO }); }
  return { nodes, edges, inner, out };
}
/** Les vrais liens derrière un trait entre deux cases. */
export function behind(s: SchemaState, l: Layer, id: string): SEdge[] {
  if (!id.startsWith('~')) return []; const [a, b] = id.slice(1).split('>') as [string, string], A = new Set([a, ...contentOf(s, l, a).map((n) => n.id)]), B = new Set([b, ...contentOf(s, l, b).map((n) => n.id)]);
  return s.edges.filter((e) => e.layer === l && A.has(e.from) && B.has(e.to));
}

/** Ajoute (ou retrouve par son nom, au même endroit) un nœud, et l'inscrit dans la couche. */
export function addNode(s: SchemaState, v: { label: string; kind?: string; layer: Layer; by: string; note?: string; group?: string; order?: number; inside?: string }, now: number): SNode | string {
  const label = clip(v.label, 80); if (!label) return 'Le nom est obligatoire.';
  const ex = s.nodes.find((n) => (n.inside ?? '') === (v.inside ?? '') && norm(n.label) === norm(label));
  if (ex) { if (!ex.layers.includes(v.layer)) ex.layers.push(v.layer); return ex; }
  if (s.nodes.length >= MAX_N) return 'Trop de nœuds.';
  const n: SNode = { id: newId(now, 'n'), label, kind: clip(v.kind, 30) || 'système', layers: [v.layer], by: v.by, note: clip(v.note, 300) };
  if (v.inside && s.nodes.some((x) => x.id === v.inside)) n.inside = v.inside;
  if (v.group?.trim()) n.group = clip(v.group, 80); if (typeof v.order === 'number' && Number.isFinite(v.order)) n.order = v.order;
  s.nodes.push(n); return n;
}
export function addEdge(s: SchemaState, v: { from: string; to: string; label?: string; layer: Layer; by: string }, now: number): SEdge | string {
  if (norm(v.from) === norm(v.to)) return 'Un lien relie deux éléments différents.';
  if (s.edges.length >= MAX_E) return 'Trop de liens.';
  // Un nom déjà posé quelque part (même dans une case) est celui-là ; sinon il se crée au premier niveau.
  const end = (ref: string): SNode | string => { const had = findNode(s, ref); if (had) { if (!had.layers.includes(v.layer)) had.layers.push(v.layer); return had; } return addNode(s, { label: ref, layer: v.layer, by: v.by }, now); };
  const a = end(v.from), b = end(v.to);
  if (typeof a === 'string') return a; if (typeof b === 'string') return b; if (a.id === b.id) return 'Un lien relie deux éléments différents.';
  const ex = s.edges.find((e) => e.from === a.id && e.to === b.id && e.layer === v.layer);
  if (ex) return ex;
  const e: SEdge = { id: newId(now, 'e'), from: a.id, to: b.id, label: clip(v.label, 60), layer: v.layer, by: v.by };
  s.edges.push(e); return e;
}
/** Lien entre deux nœuds connus par leur id (tracé à la souris). */
export function linkIds(s: SchemaState, from: string, to: string, layer: Layer, by: string, now: number): SEdge | string {
  const a = s.nodes.find((n) => n.id === from), b = s.nodes.find((n) => n.id === to);
  if (!a || !b) return 'Élément introuvable.'; if (a.id === b.id) return 'Un lien relie deux éléments différents.';
  return addEdge(s, { from: a.id, to: b.id, layer, by }, now);
}
const tombOf = (layer: Layer, key: string): string => `${layer}|${key}`;
/** Retire une case de la couche, avec tout ce qu'elle contient. */
export function removeNode(s: SchemaState, id: string, layer: Layer): void {
  const n = s.nodes.find((x) => x.id === id); if (!n) return;
  for (const k of contentOf(s, layer, id).reverse()) dropNode(s, k, layer);
  dropNode(s, n, layer); mendInside(s.nodes);
}
function dropNode(s: SchemaState, n: SNode, layer: Layer): void {
  const id = n.id;
  if (n.key && !s.tomb.includes(tombOf(layer, n.key))) s.tomb.push(tombOf(layer, n.key));
  n.layers = n.layers.filter((l) => l !== layer);
  s.edges = s.edges.filter((e) => !(e.layer === layer && (e.from === id || e.to === id)));
  if (!n.layers.length) { s.nodes = s.nodes.filter((x) => x.id !== id); s.edges = s.edges.filter((e) => e.from !== id && e.to !== id); }
  if (s.ui.sel === `n:${id}`) s.ui.sel = null;
}
export const removeEdge = (s: SchemaState, id: string): void => {
  const e = s.edges.find((x) => x.id === id); if (e?.key && !s.tomb.includes(tombOf(e.layer, e.key))) s.tomb.push(tombOf(e.layer, e.key));
  s.edges = s.edges.filter((x) => x.id !== id); if (s.ui.sel === `e:${id}`) s.ui.sel = null;
};
/** Modifie un nœud. Une modification humaine d'un élément généré le protège des régénérations. */
export function updateNode(s: SchemaState, id: string, p: { label?: string; kind?: string; group?: string; note?: string; order?: number; /** '' = premier niveau. */ inside?: string }, by: string): SNode | string {
  const n = s.nodes.find((x) => x.id === id); if (!n) return 'Élément introuvable.';
  if (p.label !== undefined) {
    const label = clip(p.label, 80); if (!label) return 'Le nom est obligatoire.';
    if (s.nodes.some((x) => x !== n && (x.inside ?? '') === (n.inside ?? '') && norm(x.label) === norm(label))) return `« ${label} » existe déjà.`;
    n.label = label;
  }
  if (p.inside !== undefined && p.inside !== (n.inside ?? '')) {
    const to = s.nodes.find((x) => x.id === p.inside); if (p.inside && !to) return 'Élément introuvable.';
    for (let x = to; x; x = s.nodes.find((q) => q.id === x!.inside)) if (x === n) return 'Une case ne peut pas se ranger dans elle-même.';
    if (s.nodes.some((x) => x !== n && (x.inside ?? '') === p.inside && norm(x.label) === norm(n.label))) return `« ${n.label} » existe déjà à cet endroit.`;
    if (to) { n.inside = to.id; for (const l of n.layers) if (!to.layers.includes(l)) to.layers.push(l); } else delete n.inside; delete n.pos;
  }
  if (p.kind !== undefined && clip(p.kind, 30)) n.kind = clip(p.kind, 30);
  if (p.group !== undefined) { const g = clip(p.group, 80); if (g) n.group = g; else delete n.group; }
  if (p.note !== undefined) n.note = clip(p.note, 300);
  if (p.order !== undefined && Number.isFinite(p.order)) n.order = p.order;
  if (by === HUMAN && n.by !== HUMAN) n.edited = true;
  return n;
}
export function updateEdge(s: SchemaState, id: string, p: { label?: string; from?: string; to?: string }, by: string): SEdge | string {
  const e = s.edges.find((x) => x.id === id); if (!e) return 'Lien introuvable.';
  const from = p.from ?? e.from, to = p.to ?? e.to;
  if (!s.nodes.some((n) => n.id === from) || !s.nodes.some((n) => n.id === to)) return 'Élément introuvable.';
  if (from === to) return 'Un lien relie deux éléments différents.';
  if ((from !== e.from || to !== e.to) && s.edges.some((x) => x !== e && x.layer === e.layer && x.from === from && x.to === to)) return 'Ce lien existe déjà.';
  for (const nid of [from, to]) { const n = s.nodes.find((x) => x.id === nid) as SNode; if (!n.layers.includes(e.layer)) n.layers.push(e.layer); }
  e.from = from; e.to = to; if (p.label !== undefined) e.label = clip(p.label, 60);
  if (by === HUMAN && e.by !== HUMAN) e.edited = true;
  return e;
}
/** Commentaire attaché à un élément (« n:id ») ou à un lien (« e:id »). */
export function addComment(s: SchemaState, target: string, text: string, by: string, now: number): SComment | string {
  const t = clip(text, 500); if (!t) return 'Le commentaire est vide.';
  const [k, id] = [target.slice(0, 2), target.slice(2)];
  const it: SNode | SEdge | undefined = k === 'n:' ? s.nodes.find((n) => n.id === id) : k === 'e:' ? s.edges.find((e) => e.id === id) : undefined;
  if (!it) return 'Élément introuvable.';
  const c = { by, text: t, at: now }; it.comments = [...(it.comments ?? []), c].slice(-MAX_C); return c;
}
export function setPos(s: SchemaState, id: string, layer: Layer, x: number, y: number): void {
  const n = s.nodes.find((q) => q.id === id); if (!n || !Number.isFinite(x) || !Number.isFinite(y)) return;
  n.pos = { ...(n.pos ?? {}), [posKey(layer, typeOf(s, layer))]: [Math.round(x), Math.round(y)] };
}
/** Vide une couche : ses éléments et ses liens disparaissent (un élément présent dans une autre couche y reste), la source de génération et les retraits mémorisés sont oubliés pour qu'une génération reparte de zéro. */
export function clearLayer(s: SchemaState, layer: Layer): { nodes: number; edges: number } {
  const edges = s.edges.filter((e) => e.layer === layer).length; const before = s.nodes.filter((n) => n.layers.includes(layer)).length;
  s.edges = s.edges.filter((e) => e.layer !== layer);
  for (const n of s.nodes) if (n.layers.includes(layer)) { n.layers = n.layers.filter((l) => l !== layer); if (n.pos) { for (const k of Object.keys(n.pos)) if (k.startsWith(`${layer}:`)) delete n.pos[k]; if (!Object.keys(n.pos).length) delete n.pos; } }
  const gone = new Set(s.nodes.filter((n) => !n.layers.length).map((n) => n.id));
  s.nodes = s.nodes.filter((n) => n.layers.length); s.edges = s.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
  s.tomb = s.tomb.filter((t) => !t.startsWith(`${layer}|`)); delete s.src[layer];
  mendInside(s.nodes); if (s.ui.at) delete s.ui.at[layer];
  if (s.ui.sel) s.ui.sel = null; s.ui.clr = false;
  return { nodes: before, edges };
}
export function clearPos(s: SchemaState, layer: Layer): void { const k = posKey(layer, typeOf(s, layer)); for (const n of s.nodes) if (n.pos?.[k]) { delete n.pos[k]; if (!Object.keys(n.pos).length) delete n.pos; } }

export const nodesOf = (s: SchemaState, l: Layer): SNode[] => s.nodes.filter((n) => n.layers.includes(l));
export const edgesOf = (s: SchemaState, l: Layer): SEdge[] => s.edges.filter((e) => e.layer === l);

/** Colonne de chaque nœud : plus long chemin depuis les sources (les cycles sont coupés). */
export function depths(nodes: { id: string }[], edges: { from: string; to: string }[]): Map<string, number> {
  const d = new Map(nodes.map((n) => [n.id, 0]));
  for (let i = 0; i < nodes.length; i++) {
    let moved = false;
    for (const e of edges) { const a = d.get(e.from), b = d.get(e.to); if (a === undefined || b === undefined) continue; if (b < a + 1 && a + 1 < nodes.length) { d.set(e.to, a + 1); moved = true; } }
    if (!moved) break;
  }
  return d;
}

/** Écart entre l'état actuel et l'objectif, comparés par nom. */
export function gap(s: SchemaState): { addNodes: string[]; dropNodes: string[]; addEdges: string[]; dropEdges: string[] } {
  const name = new Map(s.nodes.map((n) => [n.id, norm(n.label)])), lab = new Map(s.nodes.map((n) => [n.id, n.label]));
  const ns = (l: Layer): Map<string, string> => new Map(nodesOf(s, l).map((n) => [norm(n.label), n.label]));
  const es = (l: Layer): Map<string, string> => new Map(edgesOf(s, l).map((e) => [`${name.get(e.from)}>${name.get(e.to)}`, `${lab.get(e.from)} → ${lab.get(e.to)}`]));
  const diff = (a: Map<string, string>, b: Map<string, string>): string[] => [...a].filter(([k]) => !b.has(k)).map(([, v]) => v);
  const cur = ns('etat'), goal = ns('objectif'), ce = es('etat'), ge = es('objectif');
  return { addNodes: diff(goal, cur), dropNodes: diff(cur, goal), addEdges: diff(ge, ce), dropEdges: diff(ce, ge) };
}

/* ---------- génération fusionnée ---------- */
export interface GenNode { key: string; label: string; kind: string; group?: string; order?: number; note?: string; /** Clé de la case qui le contient (déjà donnée avant lui). */ inside?: string }
export interface GenEdge { from: string; to: string; label?: string }
export interface GenResult { type: SType; source: GenSource; nodes: GenNode[]; edges: GenEdge[]; summary: string }
export interface MergeStats { added: number; updated: number; kept: number; removed: number; edgesAdded: number; edgesRemoved: number; skipped: number }
export const srcId = (g: GenSource): string => `${g.kind}:${g.path}`;

/**
 * Fusionne un premier jet généré dans une couche sans écraser le travail humain :
 * - un élément déjà généré (même clé) est mis à jour seulement s'il n'a pas été modifié à la main ;
 * - un élément du même nom fait à la main est réutilisé ;
 * - ce que tu as supprimé ne revient pas ;
 * - un élément généré qui a disparu de la source est retiré, sauf s'il a été modifié ou commenté.
 */
export function mergeGenerated(s: SchemaState, layer: Layer, g: GenResult, now: number, keepType = false): MergeStats {
  const st: MergeStats = { added: 0, updated: 0, kept: 0, removed: 0, edgesAdded: 0, edgesRemoved: 0, skipped: 0 };
  const pre = srcId(g.source) + '|', tomb = new Set(s.tomb), idOf = new Map<string, string>(), touchedN: string[] = [], touchedE: string[] = [];
  const spot = (inside: string | undefined, label: string): string => `${inside ?? ''}|${norm(label)}`, byKey = new Map(s.nodes.filter((x) => x.key).map((x) => [x.key!, x])), byName = new Map<string, SNode>(); for (const x of s.nodes) if (!byName.has(spot(x.inside, x.label))) byName.set(spot(x.inside, x.label), x);
  for (const gn of g.nodes) {
    const inside = gn.inside ? idOf.get(gn.inside) : undefined; if (gn.inside && !inside) { st.skipped++; continue; }
    const key = pre + gn.key; if (tomb.has(tombOf(layer, key))) { st.skipped++; continue; }
    let n = byKey.get(key) ?? byName.get(spot(inside, gn.label));
    if (n) {
      if (!n.layers.includes(layer)) n.layers.push(layer);
      if (!n.key && n.by === AUTO) n.key = key;
      if (n.by === AUTO && !n.edited && n.key === key) {
        const twin = byName.get(spot(inside, gn.label)); if (!twin || twin === n) n.label = clip(gn.label, 80);
        if (n.inside !== inside) { if (inside) n.inside = inside; else delete n.inside; delete n.pos; }
        n.kind = gn.kind; if (gn.group) n.group = gn.group; else delete n.group; if (gn.order !== undefined) n.order = gn.order; n.note = clip(gn.note, 300); st.updated++;
      } else st.kept++;
    } else {
      if (s.nodes.length >= MAX_N) { st.skipped++; continue; }
      n = { id: newId(now, 'n'), label: clip(gn.label, 80) || '?', kind: gn.kind, layers: [layer], by: AUTO, note: clip(gn.note, 300), key, ...(inside ? { inside } : {}) };
      if (gn.group) n.group = gn.group; if (gn.order !== undefined) n.order = gn.order;
      s.nodes.push(n); byKey.set(key, n); byName.set(spot(inside, n.label), n); st.added++;
    }
    idOf.set(gn.key, n.id); touchedN.push(n.id);
  }
  const want = new Set<string>(), exKey = new Map<string, SEdge>(); for (const e of s.edges) if (e.layer === layer) { if (e.key) exKey.set(e.key, e); if (!exKey.has(`${e.from}>${e.to}`)) exKey.set(`${e.from}>${e.to}`, e); }
  for (const ge of g.edges) {
    const a = idOf.get(ge.from), b = idOf.get(ge.to); if (!a || !b || a === b) continue;
    const key = `e|${pre}${ge.from}>${ge.to}`; want.add(key);
    if (tomb.has(tombOf(layer, key))) continue;
    const ex = exKey.get(key) ?? exKey.get(`${a}>${b}`);
    if (ex) { if (ex.by === AUTO && !ex.edited && ex.key === key) ex.label = clip(ge.label, 60); touchedE.push(ex.id); continue; }
    if (s.edges.length >= MAX_E) break;
    const e: SEdge = { id: newId(now, 'e'), from: a, to: b, label: clip(ge.label, 60), layer, by: AUTO, key }; s.edges.push(e); exKey.set(key, e); exKey.set(`${a}>${b}`, e); st.edgesAdded++; touchedE.push(e.id);
  }
  const live = new Set(g.nodes.map((x) => pre + x.key));
  for (const n of [...s.nodes]) {
    if (!n.key?.startsWith(pre) || live.has(n.key) || !n.layers.includes(layer)) continue;
    if (n.by !== AUTO || n.edited || n.comments?.length) { st.kept++; continue; }
    n.layers = n.layers.filter((l) => l !== layer); s.edges = s.edges.filter((e) => !(e.layer === layer && (e.from === n.id || e.to === n.id)));
    // Ce qu'on y avait rangé à la main remonte d'un étage au lieu de disparaître.
    if (!n.layers.length) { for (const x of s.nodes) if (x.inside === n.id) { if (n.inside) x.inside = n.inside; else delete x.inside; } s.nodes = s.nodes.filter((x) => x !== n); }
    st.removed++;
  }
  mendInside(s.nodes);
  const before = s.edges.length;
  s.edges = s.edges.filter((e) => !(e.layer === layer && e.by === AUTO && e.key?.startsWith(`e|${pre}`) && !want.has(e.key) && !e.edited && !e.comments?.length));
  st.edgesRemoved = before - s.edges.length;
  if (!keepType) s.types[layer] = g.type;
  s.src[layer] = g.source;
  if (!s.baseline) s.baseline = snapshot(s, now, AUTO); else touchBaseline(s, touchedN, touchedE);
  return st;
}
export const statsText = (m: MergeStats): string => `${m.added} élément${m.added > 1 ? 's' : ''} ajouté${m.added > 1 ? 's' : ''}, ${m.edgesAdded} lien${m.edgesAdded > 1 ? 's' : ''}` + (m.updated ? `, ${m.updated} mis à jour` : '') + (m.kept ? `, ${m.kept} gardé${m.kept > 1 ? 's' : ''} tel${m.kept > 1 ? 's' : ''} quel${m.kept > 1 ? 's' : ''} (modifiés à la main)` : '') + (m.removed + m.edgesRemoved ? `, ${m.removed + m.edgesRemoved} retiré${m.removed + m.edgesRemoved > 1 ? 's' : ''} (disparus de la source)` : '') + (m.skipped ? `, ${m.skipped} ignoré${m.skipped > 1 ? 's' : ''} (supprimés par toi ou limite atteinte)` : '');

/* ---------- point de référence (ce que l'agent a vu) ---------- */
const bOf = (n: SNode): BNode => ({ id: n.id, label: n.label, kind: n.kind, layers: [...n.layers], ...(n.group ? { group: n.group } : {}), nc: n.comments?.length ?? 0 });
const beOf = (e: SEdge): BEdge => ({ id: e.id, from: e.from, to: e.to, label: e.label, layer: e.layer, nc: e.comments?.length ?? 0 });
export const snapshot = (s: SchemaState, now: number, by: string): Baseline => ({ at: now, by, nodes: s.nodes.map(bOf), edges: s.edges.map(beOf) });
/** Après une action d'agent, ses propres changements ne comptent pas comme des changements humains. */
export function touchBaseline(s: SchemaState, nodeIds: string[], edgeIds: string[]): void {
  const b = s.baseline; if (!b) return;
  for (const id of nodeIds) { const n = s.nodes.find((x) => x.id === id); if (!n) continue; const i = b.nodes.findIndex((x) => x.id === id); if (i >= 0) b.nodes[i] = bOf(n); else b.nodes.push(bOf(n)); }
  for (const id of edgeIds) { const e = s.edges.find((x) => x.id === id); if (!e) continue; const i = b.edges.findIndex((x) => x.id === id); if (i >= 0) b.edges[i] = beOf(e); else b.edges.push(beOf(e)); }
}

/* ---------- outils MCP ---------- */
export const SCHEMA_TOOLS = ['schema_read', 'schema_add_node', 'schema_add_edge', 'schema_update_node', 'schema_comment', 'schema_set_type', 'schema_diff'];
/** Par identifiant, par nom (le premier niveau d'abord), ou par chemin « Case > Élément ». */
function findNode(s: SchemaState, ref: string): SNode | undefined {
  const named = s.nodes.find((n) => n.id === ref) ?? s.nodes.find((n) => !n.inside && norm(n.label) === norm(ref)) ?? s.nodes.find((n) => norm(n.label) === norm(ref)); if (named || !ref.includes('>')) return named;
  let at: SNode | undefined; for (const part of ref.split('>')) { const up = at?.id ?? ''; at = s.nodes.find((n) => (n.inside ?? '') === up && norm(n.label) === norm(part)); if (!at) return undefined; } return at;
}
const cmt = (c: SComment[] | undefined): string => (c?.length ? c.map((x) => `\n      » ${x.by}: ${x.text}`).join('') : '');
/** Au-delà, une couche se lit case par case. */
const READ_ALL = 80;
export function readText(s: SchemaState, layer?: Layer, at = ''): string {
  const ls = layer ? [layer] : LAYERS, lab = (id: string): string => s.nodes.find((n) => n.id === id)?.label ?? '?';
  const who = (by: string): string => (by === HUMAN ? '' : by === AUTO ? ' {generated}' : ` {${by}}`);
  const whole = (l: Layer): boolean => !at && nodesOf(s, l).length <= READ_ALL;
  const rows = (l: Layer): [SNode, number, number][] => { const one = (at2: string, d: number): [SNode, number, number][] => { const v = viewOf(s, l, at2); return v.nodes.flatMap((n): [SNode, number, number][] => { const kids = v.inner.get(n.id) ?? 0; return whole(l) ? [[n, d, 0], ...(kids ? one(n.id, d + 1) : [])] : [[n, d, kids]]; }); }; return one(at, 0); };
  return ls.map((l) => `## ${LAYER_LABEL[l]} (layer ${l}) · type ${typeOf(s, l)} = ${STYPE_LABEL[typeOf(s, l)]}${s.src[l] ? ` · generated from ${s.src[l]?.kind} ${s.src[l]?.path || '(whole space)'}` : ''}\n`
    + (at ? `Inside "${pathOf(s, l, at).map((n) => n.label).join(' > ')}"\n` : '') + (rows(l).map(([n, d, kids]) => `${'  '.repeat(d)}- [${n.kind}] ${n.label}${n.group ? ` (group: ${n.group})` : ''}${typeof n.order === 'number' ? ` #${n.order}` : ''}${who(n.by)}${n.note ? ` — ${n.note}` : ''}${kids ? ` · contains ${kids}: schema_read inside="${n.id}"` : ''}${cmt(n.comments)}`).join('\n') || '(empty)') + '\n'
    + (whole(l) ? edgesOf(s, l) : viewOf(s, l, at).edges).map((e) => `  ${lab(e.from)} -> ${lab(e.to)}${e.label ? ` (${e.label})` : ''}${who(e.by)}${cmt(e.comments)}`).join('\n')).join('\n\n');
}
export function schemaTool(s: SchemaState, tool: string, a: Record<string, unknown>, client: string, now: number): { text: string; isError: boolean; dirty: boolean } {
  const who = (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
  const bad = (text: string) => ({ text, isError: true, dirty: false });
  const ok = (text: string, n: string[] = [], e: string[] = []) => { touchBaseline(s, n, e); return { text, isError: false, dirty: true }; };
  const layer = isLayer(a.layer) ? a.layer : undefined;
  const str = (k: string): string | undefined => (typeof a[k] === 'string' ? (a[k] as string) : undefined);
  if (tool === 'schema_read') {
    const g = gap(s), pend = diffCount(diff(s, layer));
    const box = str('inside') ? findNode(s, str('inside')!) : undefined; if (str('inside') && !box) return bad(`Unknown element "${str('inside')}".`);
    if (box) return { text: readText(s, layer ?? box.layers[0], box.id), isError: false, dirty: false };
    return { text: readText(s, layer) + (layer ? '' : `\n\n## Gap (goal vs current)\nTo add: ${[...g.addNodes, ...g.addEdges].join('; ') || 'none'}\nTo remove: ${[...g.dropNodes, ...g.dropEdges].join('; ') || 'none'}`) + (pend ? `\n\n${pend} change(s) by the user since you last looked: call schema_diff to see them with their comments.` : ''), isError: false, dirty: false };
  }
  if (tool === 'schema_diff') {
    const d = diff(s, layer), text = diffText(d);
    if (a.peek === true) return { text, isError: false, dirty: false };
    s.baseline = snapshot(s, now, who); return { text: text + '\n\n(Marked as seen: the next schema_diff starts from here.)', isError: false, dirty: true };
  }
  if (a.layer !== undefined && !layer) return bad('layer must be etat, objectif or flux.');
  if (tool === 'schema_set_type') {
    if (!layer) return bad('layer is required (etat, objectif or flux).');
    if (!isSType(a.type)) return bad(`type must be one of: ${STYPES.join(', ')}.`);
    s.types[layer] = a.type; return { text: `${LAYER_LABEL[layer]} is now shown as ${STYPE_LABEL[a.type]}. Useful kinds: ${KINDS_OF[a.type].join(', ')}.`, isError: false, dirty: true };
  }
  if (tool === 'schema_update_node') {
    const n = findNode(s, String(a.node ?? '')); if (!n) return bad(`Unknown element "${String(a.node ?? '')}" (see schema_read).`);
    if (n.by === HUMAN || n.edited) return bad(`"${n.label}" was made or edited by the user: their version is the truth. Suggest your change with schema_comment instead.`);
    const r = updateNode(s, n.id, { label: str('label'), kind: str('kind'), group: str('group'), note: str('note'), order: typeof a.order === 'number' ? a.order : undefined, inside: str('inside') === undefined ? undefined : str('inside') === '' ? '' : findNode(s, str('inside')!)?.id ?? '?' }, who);
    if (typeof r === 'string') return bad(r);
    r.by = r.by === AUTO ? who : r.by; return ok(`Updated "${r.label}". The user sees the change.`, [r.id]);
  }
  if (tool === 'schema_comment') {
    const text = str('text') ?? ''; let target = '';
    if (typeof a.node === 'string' && a.node) { const n = findNode(s, a.node); if (!n) return bad(`Unknown element "${a.node}".`); target = `n:${n.id}`; }
    else {
      const f = findNode(s, str('from') ?? ''), t = findNode(s, str('to') ?? '');
      const e = f && t ? s.edges.find((x) => x.from === f.id && x.to === t.id && (!layer || x.layer === layer)) : undefined;
      if (!e) return bad('Give node, or from and to of an existing link.'); target = `e:${e.id}`;
    }
    const r = addComment(s, target, text, who, now); if (typeof r === 'string') return bad(r);
    return ok('Comment added. The user sees it next to the element.', target.startsWith('n:') ? [target.slice(2)] : [], target.startsWith('e:') ? [target.slice(2)] : []);
  }
  if (!layer) return bad('layer must be etat, objectif or flux.');
  if (tool === 'schema_add_node') { const box = str('inside') ? findNode(s, str('inside')!) : undefined; if (str('inside') && !box) return bad(`Unknown element "${str('inside')}": add the containing box first.`); if (box && !box.layers.includes(layer)) box.layers.push(layer); const r = addNode(s, { inside: box?.id, label: String(a.label ?? ''), kind: str('kind'), layer, by: who, note: str('note'), group: str('group'), order: typeof a.order === 'number' ? a.order : undefined }, now); return typeof r === 'string' ? bad(r) : ok(`Node "${r.label}" is in ${LAYER_LABEL[layer]}. The user sees it and can edit it.`, [r.id]); }
  if (tool === 'schema_add_edge') { const r = addEdge(s, { from: String(a.from ?? ''), to: String(a.to ?? ''), label: str('label'), layer, by: who }, now); return typeof r === 'string' ? bad(r) : ok(`Link added in ${LAYER_LABEL[layer]}.`, [r.from, r.to], [r.id]); }
  return bad(`unknown tool: ${tool}`);
}
