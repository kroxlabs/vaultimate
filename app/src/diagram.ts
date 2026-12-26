/** Diagrammes : base de données (patte d'oie), classes UML, fonctionnel (cas d'utilisation) et fonctionnalités.
 *  Pur : modèle, rangement automatique, dessin SVG et outils vus par l'IA. */

export type Kind = 'bdd' | 'classes' | 'fonctionnel' | 'features';
export type Shape = 'table' | 'class' | 'actor' | 'usecase' | 'feature';
export interface Field { name: string; type: string; key: '' | 'pk' | 'fk' | 'uq' }
export interface DNode { id: string; name: string; shape: Shape; x: number; y: number; fields: Field[]; methods: string[]; status: string }
export interface DLink { id: string; from: string; to: string; kind: string; label: string }
export interface Diagram { id: string; name: string; kind: Kind; nodes: DNode[]; links: DLink[] }

export const KINDS: { id: Kind; label: string; shapes: [Shape, string][]; links: [string, string][] }[] = [
  { id: 'bdd', label: 'Base de données', shapes: [['table', 'Table']], links: [['1-n', 'Un à plusieurs'], ['01-n', 'Zéro ou un à plusieurs'], ['1-1', 'Un à un'], ['n-n', 'Plusieurs à plusieurs']] },
  { id: 'classes', label: 'Classes UML', shapes: [['class', 'Classe']], links: [['association', 'Association'], ['heritage', 'Héritage'], ['implemente', 'Implémente'], ['composition', 'Composition'], ['agregation', 'Agrégation'], ['dependance', 'Dépendance']] },
  { id: 'fonctionnel', label: 'Fonctionnel', shapes: [['actor', 'Acteur'], ['usecase', 'Action']], links: [['utilise', 'Utilise'], ['include', 'Inclut'], ['extend', 'Étend']] },
  { id: 'features', label: 'Fonctionnalités', shapes: [['feature', 'Fonction']], links: [['contient', 'Contient']] },
];
export const kindOf = (k: Kind): (typeof KINDS)[number] => KINDS.find((x) => x.id === k) ?? KINDS[0];
export const STATUS: [string, string, string][] = [['', 'Sans état', '#ffffff'], ['fait', 'Fait', '#d3f9d8'], ['en-cours', 'En cours', '#ffe8cc'], ['a-faire', 'À faire', '#e7f5ff']];

let seq = 0;
export const uid = (p: string): string => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const str = (v: unknown, max: number, d = ''): string => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, max) : d);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-20000, Math.min(20000, v)) : d);

export function field(v: unknown): Field {
  if (typeof v === 'string') { const [n, ...t] = v.split(':'); return { name: str(n.trim(), 60), type: str(t.join(':').trim(), 60), key: '' }; }
  const r = (v ?? {}) as Record<string, unknown>;
  return { name: str(r.name, 60), type: str(r.type, 60), key: r.key === 'pk' || r.key === 'fk' || r.key === 'uq' ? r.key : '' };
}
export function node(r: Record<string, unknown>, kind: Kind): DNode {
  const shapes = kindOf(kind).shapes.map((s) => s[0]);
  return {
    id: str(r.id, 40) || uid('n'), name: str(r.name, 80).trim() || 'Sans nom', shape: shapes.includes(r.shape as Shape) ? (r.shape as Shape) : shapes[shapes.length - 1],
    x: num(r.x, NaN), y: num(r.y, NaN), fields: (Array.isArray(r.fields) ? r.fields : []).slice(0, 60).map(field).filter((f) => f.name),
    methods: (Array.isArray(r.methods) ? r.methods : []).slice(0, 40).map((m) => str(m, 80)).filter(Boolean), status: STATUS.some((s) => s[0] === r.status) ? String(r.status) : '',
  };
}
export const linkKind = (kind: Kind, v: unknown): string => (kindOf(kind).links.some((l) => l[0] === v) ? String(v) : kindOf(kind).links[0][0]);
export const freeName = (d: Diagram, base: string): string => { let n = base, i = 1; while (d.nodes.some((x) => x.name.toLowerCase() === n.toLowerCase())) n = `${base} ${++i}`; return n; };
export const newDiagram = (kind: Kind, name: string): Diagram => ({ id: uid('d'), name, kind, nodes: [], links: [] });
export function addLink(d: Diagram, from: string, to: string, kind?: unknown, label = ''): DLink | null {
  if (from === to && d.kind !== 'bdd' && d.kind !== 'classes') return null;
  if (!d.nodes.some((n) => n.id === from) || !d.nodes.some((n) => n.id === to) || d.links.length >= 600) return null;
  const had = d.links.find((l) => l.from === from && l.to === to);
  if (had) { had.kind = linkKind(d.kind, kind ?? had.kind); if (label) had.label = label; return had; }
  const l = { id: uid('l'), from, to, kind: linkKind(d.kind, kind), label: str(label, 60) };
  d.links.push(l); return l;
}
export function removeNode(d: Diagram, id: string): void { d.nodes = d.nodes.filter((n) => n.id !== id); d.links = d.links.filter((l) => l.from !== id && l.to !== id); }

export function parseDiagrams(raw: string | null): Diagram[] {
  if (!raw) return [];
  try {
    const a = JSON.parse(raw) as unknown; if (!Array.isArray(a)) return [];
    return (a as Record<string, unknown>[]).filter((r) => r && typeof r.id === 'string').slice(0, 100).map((r) => {
      const kind: Kind = KINDS.some((k) => k.id === r.kind) ? (r.kind as Kind) : 'bdd';
      const d: Diagram = { id: String(r.id).slice(0, 40), name: str(r.name, 80) || 'Diagramme', kind, nodes: (Array.isArray(r.nodes) ? r.nodes : []).slice(0, 300).map((n) => node(n as Record<string, unknown>, kind)), links: [] };
      for (const l of (Array.isArray(r.links) ? r.links : []) as Record<string, unknown>[]) addLink(d, String(l.from), String(l.to), l.kind, str(l.label, 60));
      arrange(d, false);
      return d;
    });
  } catch { return []; }
}

/* ---------- taille et rangement ---------- */
export const ROW = 19, HEAD = 30;
export function size(n: DNode): { w: number; h: number } {
  if (n.shape === 'actor') return { w: Math.max(70, n.name.length * 7.5), h: 92 };
  if (n.shape === 'usecase') return { w: Math.max(150, n.name.length * 7.6 + 40), h: 56 };
  if (n.shape === 'feature') return { w: Math.max(130, n.name.length * 7.8 + 30), h: 40 };
  const longest = Math.max(n.name.length * 1.15, ...n.fields.map((f) => f.name.length + f.type.length + 6), ...n.methods.map((m) => m.length + 1));
  const rows = n.fields.length + n.methods.length;
  return { w: Math.round(Math.max(150, longest * 7 + 20)), h: HEAD + Math.max(1, rows) * ROW + 10 + (n.shape === 'class' && n.methods.length ? 6 : 0) };
}
/** Range en colonnes selon les liens. `all` : tout replacer ; sinon seulement les nouveaux éléments (sans position). */
export function arrange(d: Diagram, all = true): void {
  const todo = d.nodes.filter((n) => all || !Number.isFinite(n.x) || !Number.isFinite(n.y));
  if (!todo.length) return;
  // Pour l'héritage, la classe mère passe à gauche.
  const edges = d.links.map((l) => (l.kind === 'heritage' || l.kind === 'implemente' ? [l.to, l.from] : [l.from, l.to]));
  const level = new Map<string, number>(d.nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < Math.min(d.nodes.length, 12); pass++) {
    let moved = false;
    for (const [a, b] of edges) { if (a === b) continue; const want = level.get(a)! + 1; if (want > level.get(b)! && want <= 8) { level.set(b, want); moved = true; } }
    if (!moved) break;
  }
  if (d.kind === 'fonctionnel') for (const n of d.nodes) level.set(n.id, n.shape === 'actor' ? 0 : Math.max(1, level.get(n.id)!));
  const placed = d.nodes.filter((n) => !todo.includes(n));
  const below = placed.length ? Math.max(...placed.map((n) => n.y + size(n).h)) + 40 : 20;
  const columns: DNode[][] = [];
  for (const n of todo) (columns[level.get(n.id)!] ??= []).push(n);
  let x = 20;
  for (const col of columns.filter(Boolean)) {
    // Une colonne trop longue se dédouble, pour rester lisible.
    for (let i = 0; i < col.length; i += 8) {
      const part = col.slice(i, i + 8); let y = below;
      for (const n of part) { n.x = x; n.y = y; y += size(n).h + (d.kind === 'features' ? 14 : 34); }
      x += Math.max(...part.map((n) => size(n).w)) + (d.kind === 'features' ? 60 : 90);
    }
  }
}
export function bounds(d: Diagram): { x: number; y: number; w: number; h: number } {
  if (!d.nodes.length) return { x: 0, y: 0, w: 600, h: 400 };
  const x = Math.min(...d.nodes.map((n) => n.x)) - 30, y = Math.min(...d.nodes.map((n) => n.y)) - 30;
  return { x, y, w: Math.max(...d.nodes.map((n) => n.x + size(n).w)) + 30 - x, h: Math.max(...d.nodes.map((n) => n.y + size(n).h)) + 30 - y };
}

/* ---------- dessin ---------- */
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const INK = '#171717', LINE = '#495057', ACCENT = '#e8590c';
const FONT = 'font-family="Segoe UI, system-ui, sans-serif"';
// Un attribut en double rend le SVG illisible une fois exporté : la taille par défaut ne s'ajoute que si besoin.
const text = (x: number, y: number, t: string, extra = ''): string => `<text x="${x}" y="${y}" ${FONT}${extra.includes('font-size') ? '' : ' font-size="12.5"'} fill="${INK}" ${extra}>${esc(t)}</text>`;

/** Point où le segment vers (tx, ty) sort de la boîte. */
function exit(n: DNode, tx: number, ty: number): [number, number] {
  const { w, h } = size(n), cx = n.x + w / 2, cy = n.y + h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  if (n.shape === 'usecase') { const k = 1 / Math.hypot(dx / (w / 2), dy / (h / 2)); return [cx + dx * k, cy + dy * k]; }
  const k = Math.min(w / 2 / Math.abs(dx || 1e-9), h / 2 / Math.abs(dy || 1e-9));
  return [cx + dx * k, cy + dy * k];
}
/** Extrémité d'un lien, dans un repère où le trait arrive vers la droite en (0,0). */
function end(type: string): string {
  const s = `stroke="${LINE}" stroke-width="1.4"`;
  if (type === 'one') return `<path d="M-9 -6V6M-14 -6V6" ${s} fill="none"/>`;
  if (type === 'zero-one') return `<path d="M-8 -6V6" ${s} fill="none"/><circle cx="-16" cy="0" r="4" ${s} fill="#fff"/>`;
  if (type === 'many') return `<path d="M-12 0L0 -7M-12 0L0 7M-12 0H0M-15 -6V6" ${s} fill="none"/>`;
  if (type === 'triangle') return `<path d="M0 0L-13 -8V8Z" ${s} fill="#fff"/>`;
  if (type === 'diamond') return `<path d="M0 0L-9 -6L-18 0L-9 6Z" ${s} fill="${LINE}"/>`;
  if (type === 'diamond-open') return `<path d="M0 0L-9 -6L-18 0L-9 6Z" ${s} fill="#fff"/>`;
  if (type === 'arrow') return `<path d="M-10 -6L0 0L-10 6" ${s} fill="none"/>`;
  return '';
}
const ENDS: Record<string, [string, string, boolean]> = {
  '1-n': ['one', 'many', false], '01-n': ['zero-one', 'many', false], '1-1': ['one', 'one', false], 'n-n': ['many', 'many', false],
  association: ['', '', false], heritage: ['', 'triangle', false], implemente: ['', 'triangle', true], composition: ['diamond', '', false], agregation: ['diamond-open', '', false], dependance: ['', 'arrow', true],
  utilise: ['', '', false], include: ['', 'arrow', true], extend: ['', 'arrow', true], contient: ['', '', false],
};
function drawLink(d: Diagram, l: DLink, selected: boolean): string {
  const a = d.nodes.find((n) => n.id === l.from)!, b = d.nodes.find((n) => n.id === l.to)!;
  const sa = size(a), sb = size(b);
  let p: [number, number], q: [number, number], path: string, mid: [number, number];
  if (a === b) {
    p = [a.x + sa.w, a.y + 14]; q = [a.x + sa.w, a.y + sa.h - 14];
    path = `M${p[0]} ${p[1]}h36V${q[1]}h-36`; mid = [p[0] + 40, (p[1] + q[1]) / 2];
  } else {
    p = exit(a, b.x + sb.w / 2, b.y + sb.h / 2); q = exit(b, a.x + sa.w / 2, a.y + sa.h / 2);
    path = `M${p[0]} ${p[1]}L${q[0]} ${q[1]}`; mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  }
  const [startEnd, finish, dashed] = ENDS[l.kind] ?? ['', '', false];
  const angle = (from: [number, number], to: [number, number]): number => (a === b ? 180 : (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI);
  const label = l.label || (l.kind === 'include' ? '«include»' : l.kind === 'extend' ? '«extend»' : '');
  return `<g data-link="${l.id}"><path d="${path}" fill="none" stroke="transparent" stroke-width="12"/><path d="${path}" fill="none" stroke="${selected ? ACCENT : LINE}" stroke-width="${selected ? 2.5 : 1.4}"${dashed ? ' stroke-dasharray="6 4"' : ''}/>
    ${startEnd ? `<g transform="translate(${p[0]} ${p[1]}) rotate(${angle(q, p)})">${end(startEnd)}</g>` : ''}${finish ? `<g transform="translate(${q[0]} ${q[1]}) rotate(${angle(p, q)})">${end(finish)}</g>` : ''}
    ${label ? `<rect x="${mid[0] - label.length * 3.4 - 4}" y="${mid[1] - 9}" width="${label.length * 6.8 + 8}" height="17" fill="#fff"/>${text(mid[0], mid[1] + 4, label, 'text-anchor="middle" font-size="11"')}` : ''}</g>`;
}
function drawNode(n: DNode, selected: boolean): string {
  const { w, h } = size(n), stroke = `stroke="${selected ? ACCENT : INK}" stroke-width="${selected ? 2.5 : 1.3}"`, cx = n.x + w / 2;
  let body: string;
  if (n.shape === 'actor') body = `<rect x="${n.x}" y="${n.y}" width="${w}" height="${h}" fill="transparent"/><g ${stroke} fill="none"><circle cx="${cx}" cy="${n.y + 12}" r="10"/><path d="M${cx} ${n.y + 22}v28M${cx - 18} ${n.y + 32}h36M${cx} ${n.y + 50}l-15 20M${cx} ${n.y + 50}l15 20"/></g>${text(cx, n.y + h - 6, n.name, 'text-anchor="middle" font-weight="600"')}`;
  else if (n.shape === 'usecase') body = `<ellipse cx="${cx}" cy="${n.y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="#fff" ${stroke}/>${text(cx, n.y + h / 2 + 4, n.name, 'text-anchor="middle"')}`;
  else if (n.shape === 'feature') body = `<rect x="${n.x}" y="${n.y}" width="${w}" height="${h}" rx="8" fill="${STATUS.find((s) => s[0] === n.status)?.[2] ?? '#fff'}" ${stroke}/>${text(cx, n.y + h / 2 + 4, `${n.status === 'fait' ? '✓ ' : n.status === 'en-cours' ? '◐ ' : ''}${n.name}`, 'text-anchor="middle" font-weight="600"')}`;
  else {
    let y = n.y + HEAD + 16;
    const rows = n.fields.map((f) => { const r = `${text(n.x + 8, y, f.key ? f.key.toUpperCase() : '', `font-size="9.5" font-weight="700" fill-opacity=".75"`)}${text(n.x + (n.shape === 'table' ? 30 : 8), y, f.name, f.key === 'pk' ? 'font-weight="700"' : '')}${text(n.x + w - 8, y, f.type, 'text-anchor="end" fill-opacity=".6"')}`; y += ROW; return r; }).join('');
    const split = n.shape === 'class' && n.methods.length ? `<path d="M${n.x} ${y - 11}h${w}" ${stroke}/>` : '';
    if (split) y += 6;
    const methods = n.methods.map((m) => { const r = text(n.x + 8, y, m.includes('(') ? m : `${m}()`); y += ROW; return r; }).join('');
    body = `<rect x="${n.x}" y="${n.y}" width="${w}" height="${h}" fill="#fff" ${stroke}/><rect x="${n.x}" y="${n.y}" width="${w}" height="${HEAD}" fill="${n.shape === 'table' ? '#e7f5ff' : '#fff3bf'}" ${stroke}/>${text(cx, n.y + 20, n.name, 'text-anchor="middle" font-weight="700" font-size="13.5"')}${rows}${split}${methods}`;
  }
  return `<g data-node="${n.id}" style="cursor:move">${body}</g>`;
}
export const drawing = (d: Diagram, selected = ''): string => d.links.map((l) => drawLink(d, l, l.id === selected)).join('') + d.nodes.map((n) => drawNode(n, n.id === selected)).join('');
/** Un fichier SVG autonome, sur fond blanc, pour l'export. */
export function svgFile(d: Diagram): { svg: string; w: number; h: number } {
  const b = bounds(d);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${b.w}" height="${b.h}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#fff"/>${drawing(d)}</svg>`, w: b.w, h: b.h };
}

/* ---------- ce que voit et fait l'IA ---------- */
export function describe(d: Diagram): string {
  const name = (id: string): string => d.nodes.find((n) => n.id === id)?.name ?? '?';
  return `${d.id} "${d.name}" kind=${d.kind}\n${d.nodes.map((n) => `- ${n.shape} "${n.name}"${n.status ? ` status=${n.status}` : ''}${n.fields.length ? ` fields: ${n.fields.map((f) => `${f.name}:${f.type}${f.key ? `(${f.key})` : ''}`).join(', ')}` : ''}${n.methods.length ? ` methods: ${n.methods.join(', ')}` : ''}`).join('\n') || '(empty)'}\n${d.links.map((l) => `- "${name(l.from)}" ${l.kind} "${name(l.to)}"${l.label ? ` : ${l.label}` : ''}`).join('\n')}`;
}
export const DIAGRAM_TOOLS = ['diagram_list', 'diagram_read', 'diagram_edit'];
export interface ToolResult { text: string; isError: boolean; dirty: boolean; id?: string }

function apply(d: Diagram, op: Record<string, unknown>): string | null {
  const find = (v: unknown): DNode | undefined => d.nodes.find((n) => n.name.toLowerCase() === String(v ?? '').trim().toLowerCase());
  const kind = String(op.op ?? '');
  if (kind === 'add_node') {
    if (d.nodes.length >= 300) return 'too many nodes';
    const n = node({ ...op, id: '', x: undefined, y: undefined }, d.kind);
    if (find(n.name)) return `"${n.name}" already exists, use update_node`;
    d.nodes.push(n);
    if (op.parent !== undefined) { const p = find(op.parent); if (!p) return `no element named "${String(op.parent)}"`; addLink(d, p.id, n.id); }
    return null;
  }
  if (kind === 'update_node') {
    const n = find(op.node); if (!n) return `no element named "${String(op.node)}"`;
    const set = (op.set && typeof op.set === 'object' ? op.set : {}) as Record<string, unknown>;
    const next = node({ ...n, ...Object.fromEntries(['name', 'fields', 'methods', 'status', 'shape'].filter((k) => k in set).map((k) => [k, set[k]])) }, d.kind);
    const other = find(next.name); if (other && other !== n) return `"${next.name}" already exists`;
    Object.assign(n, next); return null;
  }
  if (kind === 'delete_node') { const n = find(op.node); if (!n) return `no element named "${String(op.node)}"`; removeNode(d, n.id); return null; }
  if (kind === 'add_link' || kind === 'delete_link') {
    const a = find(op.from), b = find(op.to);
    if (!a || !b) return `no element named "${String(!a ? op.from : op.to)}"`;
    if (kind === 'delete_link') { d.links = d.links.filter((l) => !(l.from === a.id && l.to === b.id)); return null; }
    if (op.kind !== undefined && !kindOf(d.kind).links.some((l) => l[0] === op.kind)) return `link kind must be one of: ${kindOf(d.kind).links.map((l) => l[0]).join(', ')}`;
    return addLink(d, a.id, b.id, op.kind, str(op.label, 60)) ? null : 'link refused';
  }
  return 'op must be add_node, update_node, delete_node, add_link or delete_link';
}

export function diagramTool(list: Diagram[], tool: string, a: Record<string, unknown>): ToolResult {
  const ok = (t: string): ToolResult => ({ text: t, isError: false, dirty: false });
  const fail = (t: string): ToolResult => ({ text: t, isError: true, dirty: false });
  if (tool === 'diagram_list') return ok(list.map((d) => `${d.id} "${d.name}" kind=${d.kind} (${d.nodes.length} elements)`).join('\n') || 'No diagram.');
  const found = list.find((d) => d.id === String(a.id ?? ''));
  if (tool === 'diagram_read') return found ? ok(describe(found)) : fail('unknown diagram id');
  if (tool !== 'diagram_edit') return fail(`unknown tool: ${tool}`);
  if (a.id !== undefined && !found) return fail('unknown diagram id');
  if (!found && !KINDS.some((k) => k.id === a.kind)) return fail(`to create a diagram give kind: ${KINDS.map((k) => k.id).join(', ')}`);
  if (!found && list.length >= 100) return fail('too many diagrams');
  const ops = (Array.isArray(a.operations) ? a.operations : []).slice(0, 400).filter((o): o is Record<string, unknown> => !!o && typeof o === 'object');
  if (!ops.length) return fail('operations must be a non-empty list');
  const d: Diagram = found ? (JSON.parse(JSON.stringify(found)) as Diagram) : newDiagram(a.kind as Kind, str(a.name, 80) || kindOf(a.kind as Kind).label);
  for (let i = 0; i < ops.length; i++) { const err = apply(d, ops[i]); if (err) return fail(`operation ${i + 1}: ${err}. Nothing was changed.`); }
  arrange(d, !found);
  if (found) Object.assign(found, d); else list.unshift(d);
  return { text: `Done. The user sees the diagram and can undo.\n${describe(d)}`, isError: false, dirty: true, id: d.id };
}
