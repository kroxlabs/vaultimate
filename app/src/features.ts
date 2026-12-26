/** Fonctionnalités du produit en arbre (domaine → fonctionnalité → point → sous-point), avec état et avancement calculé. Pur : modèle, lecture/écriture, outils MCP, placement 3D. */
export type FStatus = 'fait' | 'partiel' | 'en-cours' | 'a-faire' | 'bloque';
export const FSTATUS: FStatus[] = ['fait', 'partiel', 'en-cours', 'a-faire', 'bloque'];
export const FLABEL: Record<FStatus, string> = { fait: 'Fait', partiel: 'Partiel', 'en-cours': 'En cours', 'a-faire': 'À faire', bloque: 'Bloqué' };
export interface FNode { id: string; title: string; status?: FStatus; note: string; tested?: boolean; children: FNode[] }
export const FEATURE_TOOLS = ['feature_list', 'feature_update', 'feature_add'];

const WEIGHT: Record<FStatus, number> = { fait: 1, partiel: 0.5, 'en-cours': 0.25, 'a-faire': 0, bloque: 0 };
/** Avancement 0..1 : feuille = poids de son état ; parent = moyenne de ses enfants (un état posé à la main sur un parent est ignoré s'il a des enfants). */
export function progress(n: FNode): number {
  if (!n.children.length) return WEIGHT[n.status ?? 'a-faire'];
  return n.children.reduce((a, c) => a + progress(c), 0) / n.children.length;
}
/** État affiché : celui de la feuille ; pour un parent, déduit des enfants. */
export function statusOf(n: FNode): FStatus {
  if (!n.children.length) return n.status ?? 'a-faire';
  const s = n.children.map(statusOf);
  if (s.every((x) => x === 'fait')) return 'fait';
  if (s.some((x) => x === 'bloque')) return 'bloque';
  if (s.every((x) => x === 'a-faire')) return 'a-faire';
  return s.some((x) => x === 'en-cours') ? 'en-cours' : 'partiel';
}
export const countLeaves = (n: FNode): number => (n.children.length ? n.children.reduce((a, c) => a + countLeaves(c), 0) : 1);

const slug = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'x';
function uid(parent: FNode, title: string): string {
  const base = slug(title); let id = base, i = 2; const taken = new Set(parent.children.map((c) => c.id));
  while (taken.has(id)) id = `${base}-${i++}`;
  return id;
}
const isStatus = (v: unknown): v is FStatus => typeof v === 'string' && (FSTATUS as string[]).includes(v);
function clean(v: unknown, depth: number): FNode | null {
  if (!v || typeof v !== 'object' || depth > 8) return null; const o = v as Record<string, unknown>;
  if (typeof o.title !== 'string' || !o.title.trim()) return null;
  const kids: FNode[] = []; const seen = new Set<string>();
  if (Array.isArray(o.children)) for (const k of o.children) { const c = clean(k, depth + 1); if (c) { let id = c.id, i = 2; while (seen.has(id)) id = `${c.id}-${i++}`; c.id = id; seen.add(id); kids.push(c); } }
  const id = typeof o.id === 'string' && /^[a-z0-9-]{1,40}$/.test(o.id) ? o.id : slug(o.title);
  const n: FNode = { id, title: o.title.trim().slice(0, 120), note: typeof o.note === 'string' ? o.note.slice(0, 2000) : '', children: kids };
  if (isStatus(o.status)) n.status = o.status; if (o.tested === true) n.tested = true;
  return n;
}
export const rootBlank = (title = ''): FNode => ({ id: 'produit', title: title || 'Projet', note: '', children: [] });
export function parseFeatures(text: string | null): FNode | null {
  if (!text) return null;
  try { return clean(JSON.parse(text), 0); } catch { return null; }
}
export const serializeFeatures = (r: FNode): string => JSON.stringify(r, null, 1);

/** Chemin « a/b/c » (ids) → nœud. Le chemin vide est la racine. */
export function find(root: FNode, path: string): FNode | null {
  let cur = root; for (const id of path.split('/').filter(Boolean)) { const n = cur.children.find((c) => c.id === id); if (!n) return null; cur = n; } return cur;
}
export function walk(root: FNode, fn: (n: FNode, path: string, depth: number) => void, path = '', depth = 0): void {
  fn(root, path, depth); for (const c of root.children) walk(c, fn, path ? `${path}/${c.id}` : c.id, depth + 1);
}
export function addNode(root: FNode, parentPath: string, title: string, status?: FStatus, note = ''): FNode | null {
  const p = find(root, parentPath); if (!p || !title.trim()) return null;
  const n: FNode = { id: uid(p, title), title: title.trim().slice(0, 120), note: note.slice(0, 2000), children: [] }; if (status) n.status = status;
  p.children.push(n); return n;
}
export function updateNode(root: FNode, path: string, patch: { status?: FStatus; note?: string; title?: string; tested?: boolean }): boolean {
  const n = find(root, path); if (!n) return false;
  if (patch.status) n.status = patch.status; if (patch.note !== undefined) n.note = patch.note.slice(0, 2000);
  if (patch.title?.trim()) n.title = patch.title.trim().slice(0, 120); if (patch.tested !== undefined) n.tested = patch.tested;
  return true;
}
export function removeNode(root: FNode, path: string): boolean {
  const parts = path.split('/').filter(Boolean); const id = parts.pop(); if (!id) return false;
  const p = find(root, parts.join('/')); if (!p) return false; const i = p.children.findIndex((c) => c.id === id); if (i < 0) return false; p.children.splice(i, 1); return true;
}

/** Texte pour un agent : l'arbre avec chemins, états et avancement, jusqu'à une profondeur donnée. */
export function listText(root: FNode, path = '', depth = 3): string {
  const base = find(root, path); if (!base) return `Unknown path "${path}".`;
  const out: string[] = [];
  walk(base, (n, p, d) => { if (d > depth) return; const full = [path, p].filter(Boolean).join('/'); out.push(`${'  '.repeat(d)}${n.title} [${full || '(root)'}] ${FLABEL[statusOf(n)]} ${Math.round(progress(n) * 100)}%${n.tested ? ' tested' : ''}${n.note && d >= 1 ? ' — ' + n.note.split('\n')[0].slice(0, 100) : ''}`); });
  return out.join('\n');
}
export function featureTool(root: FNode, tool: string, a: Record<string, unknown>): { text: string; isError: boolean; dirty: boolean } {
  const err = (text: string): { text: string; isError: boolean; dirty: boolean } => ({ text, isError: true, dirty: false });
  const path = typeof a.path === 'string' ? a.path.replace(/^\/+|\/+$/g, '') : '';
  if (tool === 'feature_list') { const d = typeof a.depth === 'number' ? Math.max(0, Math.min(8, Math.floor(a.depth))) : 3; return { text: listText(root, path, d), isError: !find(root, path), dirty: false }; }
  if (a.status !== undefined && !isStatus(a.status)) return err(`status must be one of: ${FSTATUS.join(', ')}.`);
  if (tool === 'feature_add') {
    if (typeof a.title !== 'string' || !a.title.trim()) return err('title is required.');
    const n = addNode(root, path, a.title, a.status as FStatus | undefined, typeof a.note === 'string' ? a.note : ''); if (!n) return err(`Unknown parent path "${path}".`);
    return { text: `Added "${n.title}" at ${[path, n.id].filter(Boolean).join('/')}.`, isError: false, dirty: true };
  }
  if (tool === 'feature_update') {
    if (!path) return err('path is required (see feature_list).');
    if (!updateNode(root, path, { status: a.status as FStatus | undefined, note: typeof a.note === 'string' ? a.note : undefined, tested: typeof a.tested === 'boolean' ? a.tested : undefined })) return err(`Unknown path "${path}".`);
    return { text: `Updated ${path}. Progress of the whole product: ${Math.round(progress(root) * 100)}%.`, isError: false, dirty: true };
  }
  return err(`Unknown tool ${tool}.`);
}

/** Placement 3D : la racine au centre, chaque niveau sur une sphère plus grande, les enfants répartis en spirale de Fibonacci autour de la direction de leur parent. Déterministe. */
export interface Placed { path: string; id: string; depth: number; x: number; y: number; z: number; r: number }
export function layout3d(root: FNode): Placed[] {
  const out: Placed[] = [];
  const GOLD = Math.PI * (3 - Math.sqrt(5));
  const place = (n: FNode, path: string, depth: number, c: [number, number, number], dir: [number, number, number], spread: number): void => {
    out.push({ path, id: n.id, depth, x: c[0], y: c[1], z: c[2], r: Math.max(0.18, 0.9 - depth * 0.2) });
    const k = n.children.length; if (!k) return;
    const len = 7 / (1 + depth * 0.85);
    // base orthonormée autour de dir
    const up: [number, number, number] = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = norm(cross(dir, up)), v = cross(dir, u);
    n.children.forEach((ch, i) => {
      const t = k === 1 ? 0 : i / (k - 1); const cone = depth === 0 ? Math.PI : spread; // la racine rayonne dans toutes les directions
      const phi = depth === 0 ? Math.acos(1 - 2 * (i + 0.5) / k) : cone * Math.sqrt(t) * (k === 1 ? 0 : 1);
      const th = GOLD * i;
      const d: [number, number, number] = [0, 1, 2].map((a) => dir[a] * Math.cos(phi) + (u[a] * Math.cos(th) + v[a] * Math.sin(th)) * Math.sin(phi)) as [number, number, number];
      const nd = norm(d);
      place(ch, path ? `${path}/${ch.id}` : ch.id, depth + 1, [c[0] + nd[0] * len, c[1] + nd[1] * len, c[2] + nd[2] * len], nd, Math.min(1.2, spread * 1.05 + 0.1));
    });
  };
  place(root, '', 0, [0, 0, 0], [0, 1, 0], 0.7);
  return out;
}
const cross = (a: number[], b: number[]): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]): [number, number, number] => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
