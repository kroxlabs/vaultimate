/** Mises en page des quatre types de schéma (2D) et leur équivalent 3D. Pures et déterministes : mêmes données, mêmes positions ; aucune boîte ne se chevauche. */
import type { SType } from './schema';
import { mainLinks, place } from './mapLayout';

export interface LNode { id: string; label: string; kind: string; group?: string; order?: number }
export interface LEdge { from: string; to: string; label?: string; n?: number }
export interface Box { id: string; x: number; y: number; w: number; h: number }
export interface Lay { type: SType; boxes: Map<string, Box>; w: number; h: number; lanes: { label: string; y: number; h: number }[]; clusters: { label: string; x: number; y: number; w: number; h: number }[]; ticks: { x: number; label: string }[]; lane0: number }

export const NODE_H = 46;
export const nodeW = (label: string): number => Math.round(Math.max(110, Math.min(210, label.length * 7.4 + 30)));
const PAD = 24;
const DATE_HEAD = /^(\d{4}-\d{2}(?:-\d{2})?|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?)\s+/;
/** En séquence, une date en tête du nom passe sur la ligne du dessous et sur l'axe du temps. */
const seqLabel = (l: string): string => { const m = DATE_HEAD.exec(l); return m ? l.slice(m[0].length).trim() || l : l; };

/** Rang de chaque nœud : plus long chemin depuis les sources, cycles coupés (arêtes retour ignorées, parcours en profondeur déterministe). */
export function ranks(nodes: LNode[], edges: LEdge[]): Map<string, number> {
  const ids = nodes.map((n) => n.id), idx = new Map(ids.map((id, i) => [id, i]));
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of edges) if (idx.has(e.from) && idx.has(e.to) && e.from !== e.to) out.get(e.from)?.push(e.to);
  const state = new Map<string, number>(), dag: [string, string][] = [];
  const visit = (start: string): void => { // itératif : pas de débordement de pile sur un long chemin
    const st: [string, number][] = [[start, 0]]; state.set(start, 1);
    while (st.length) {
      const top = st[st.length - 1], [u, i] = top, nx = out.get(u) as string[];
      if (i >= nx.length) { state.set(u, 2); st.pop(); continue; }
      top[1]++; const v = nx[i], sv = state.get(v) ?? 0;
      if (sv === 1) continue; // arête retour : coupe le cycle
      dag.push([u, v]); if (!sv) { state.set(v, 1); st.push([v, 0]); }
    }
  };
  const indeg = new Map(ids.map((id) => [id, 0])); for (const e of edges) if (idx.has(e.to) && idx.has(e.from)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  for (const id of ids) if (!indeg.get(id) && !state.get(id)) visit(id);
  for (const id of ids) if (!state.get(id)) visit(id);
  // plus long chemin sur le graphe sans cycle (ordre topologique de Kahn)
  const r = new Map(ids.map((id) => [id, 0])), inn = new Map(ids.map((id) => [id, 0])), succ = new Map<string, string[]>(ids.map((id) => [id, []]));
  const seen = new Set<string>(); for (const [a, b] of dag) { const k = `${a}>${b}`; if (seen.has(k)) continue; seen.add(k); succ.get(a)?.push(b); inn.set(b, (inn.get(b) ?? 0) + 1); }
  const q = ids.filter((id) => !inn.get(id)); let qi = 0;
  while (qi < q.length) { const u = q[qi++]; for (const v of succ.get(u) ?? []) { r.set(v, Math.max(r.get(v) ?? 0, (r.get(u) ?? 0) + 1)); inn.set(v, (inn.get(v) ?? 0) - 1); if (!inn.get(v)) q.push(v); } }
  return r;
}

/** Ordonne les nœuds de chaque rang (barycentres, quelques passes) pour limiter les croisements. */
function orderLayers(layers: string[][], edges: LEdge[]): void {
  const nb = new Map<string, string[]>(); for (const e of edges) { nb.set(e.from, [...(nb.get(e.from) ?? []), e.to]); nb.set(e.to, [...(nb.get(e.to) ?? []), e.from]); }
  for (let pass = 0; pass < 6; pass++) {
    const down = pass % 2 === 0;
    for (let k = down ? 1 : layers.length - 2; down ? k < layers.length : k >= 0; k += down ? 1 : -1) {
      const ref = layers[down ? k - 1 : k + 1], pos = new Map(ref.map((id, i) => [id, i]));
      const cur = layers[k], old = new Map(cur.map((id, i) => [id, i]));
      const bary = new Map(cur.map((id) => { const ps = (nb.get(id) ?? []).map((x) => pos.get(x)).filter((x): x is number => x !== undefined); return [id, ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : (old.get(id) as number) * (ref.length / Math.max(1, cur.length))]; }));
      cur.sort((a, b) => (bary.get(a) as number) - (bary.get(b) as number) || (old.get(a) as number) - (old.get(b) as number));
    }
  }
}

function finish(type: SType, boxes: Map<string, Box>, extra: Partial<Lay> = {}): Lay {
  let w = 0, h = 0; for (const b of boxes.values()) { w = Math.max(w, b.x + b.w); h = Math.max(h, b.y + b.h); }
  for (const c of extra.clusters ?? []) { w = Math.max(w, c.x + c.w); h = Math.max(h, c.y + c.h); }
  for (const l of extra.lanes ?? []) h = Math.max(h, l.y + l.h);
  return { type, boxes, w: w + PAD, h: h + PAD, lanes: [], clusters: [], ticks: [], lane0: 0, ...extra };
}
/** Les nœuds sans aucun lien vont en grille sous le schéma (sinon ils empilent une colonne géante). */
function isolatedGrid(boxes: Map<string, Box>, iso: LNode[], top: number, maxW: number): void {
  let x = PAD, y = top, rowH = 0; const lim = Math.max(maxW, 900);
  for (const n of iso) { const w = nodeW(n.label); if (x + w > lim && x > PAD) { x = PAD; y += rowH + 18; rowH = 0; } boxes.set(n.id, { id: n.id, x, y, w, h: NODE_H }); x += w + 24; rowH = NODE_H; }
}

/** Flux : rangs de gauche à droite. Architecture : rangs de haut en bas (les points d'entrée en haut, les fondations en bas), rangs trop longs repliés. */
/** Au-delà, chercher le moins de croisements prendrait trop de temps. */
const NEAT = 60;
function layered(type: 'flux' | 'archi', nodes: LNode[], edges: LEdge[]): Lay {
  if (type === 'archi' && nodes.length <= NEAT) return finish(type, place(nodes.map((n) => ({ id: n.id, w: nodeW(n.label), h: NODE_H })), mainLinks(nodes.map((n) => n.id), edges)).boxes);
  const linked = new Set<string>(); for (const e of edges) { linked.add(e.from); linked.add(e.to); }
  const main = nodes.filter((n) => linked.has(n.id)), iso = nodes.filter((n) => !linked.has(n.id));
  const r = ranks(main, edges), byId = new Map(nodes.map((n) => [n.id, n]));
  const layers: string[][] = []; for (const n of main) { const k = r.get(n.id) ?? 0; (layers[k] ??= []).push(n.id); }
  for (let i = 0; i < layers.length; i++) layers[i] ??= [];
  if (type === 'archi') for (const l of layers) l.sort((a, b) => (byId.get(a)?.group ?? '').localeCompare(byId.get(b)?.group ?? '') || 0);
  orderLayers(layers, edges);
  const boxes = new Map<string, Box>();
  if (type === 'flux') {
    const GY = 22; let x = PAD;
    const colOf = new Map<string, number>(); layers.forEach((l, k) => l.forEach((id) => colOf.set(id, k)));
    const gx = layers.map((_, k) => Math.min(150, 56 + Math.max(0, ...edges.filter((e) => colOf.get(e.from) === k && e.label).map((e) => (e.label as string).length * 6.4 - 30)))); // place pour le nom des liens
    const colH = layers.map((l) => l.length * (NODE_H + GY) - GY), H = Math.max(0, ...colH);
    layers.forEach((l, k) => { const cw = Math.max(0, ...l.map((id) => nodeW(byId.get(id)?.label ?? ''))); let y = PAD + (H - colH[k]) / 2; for (const id of l) { const w = nodeW(byId.get(id)?.label ?? ''); boxes.set(id, { id, x: Math.round(x + (cw - w) / 2), y: Math.round(y), w, h: NODE_H }); y += NODE_H + GY; } x += cw + gx[k]; });
    isolatedGrid(boxes, iso, PAD + H + (main.length ? 50 : 0), x);
  } else {
    const PER = 7, GX = 26, GY = 64, rows: string[][] = [];
    for (const l of layers) for (let i = 0; i < l.length; i += PER) rows.push(l.slice(i, i + PER));
    const rowW = rows.map((row) => row.reduce((a, id) => a + nodeW(byId.get(id)?.label ?? '') + GX, -GX)), W = Math.max(0, ...rowW);
    rows.forEach((row, k) => { let x = PAD + (W - rowW[k]) / 2; for (const id of row) { const w = nodeW(byId.get(id)?.label ?? ''); boxes.set(id, { id, x: Math.round(x), y: PAD + k * (NODE_H + GY), w, h: NODE_H }); x += w + GX; } });
    isolatedGrid(boxes, iso, PAD + rows.length * (NODE_H + GY) + (main.length ? 10 : 0), W + PAD);
  }
  return finish(type, boxes);
}

/** Carte : un amas par groupe (le nœud le plus relié au centre, les autres en anneaux), amas rangés en étagères. */
function clustered(nodes: LNode[], edges: LEdge[]): Lay {
  const deg = new Map<string, number>(); for (const e of edges) { deg.set(e.from, (deg.get(e.from) ?? 0) + 1); deg.set(e.to, (deg.get(e.to) ?? 0) + 1); }
  const groups = new Map<string, LNode[]>(); for (const n of nodes) { const g = n.group ?? ''; groups.set(g, [...(groups.get(g) ?? []), n]); }
  const built: { label: string; w: number; h: number; items: { n: LNode; x: number; y: number; w: number }[] }[] = [];
  for (const [label, ms] of [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    const sorted = [...ms].sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    const items: { n: LNode; x: number; y: number; w: number }[] = [];
    let ring = 0, i = 0;
    while (i < sorted.length) {
      if (ring === 0) { items.push({ n: sorted[0], x: 0, y: 0, w: nodeW(sorted[0].label) }); i = 1; ring = 1; continue; }
      const rx = 150 + (ring - 1) * 135, ry = 72 + (ring - 1) * 64;
      const cap = Math.max(4, Math.floor((2 * Math.PI * Math.sqrt((rx * rx + ry * ry) / 2)) / 175));
      const take = sorted.slice(i, i + cap);
      take.forEach((n, j) => { const a = -Math.PI / 2 + (2 * Math.PI * j) / take.length + (ring % 2 ? 0 : Math.PI / take.length); items.push({ n, x: Math.cos(a) * rx, y: Math.sin(a) * ry, w: nodeW(n.label) }); });
      i += take.length; ring++;
    }
    // séparation des boîtes qui se touchent (déterministe)
    for (let it = 0; it < 80; it++) {
      let moved = false;
      for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
        const A = items[a], B = items[b], ox = (A.w + B.w) / 2 + 14 - Math.abs(A.x - B.x), oy = NODE_H + 14 - Math.abs(A.y - B.y);
        if (ox > 0 && oy > 0) { moved = true; if (ox * 0.6 < oy) { const s = (B.x >= A.x ? 1 : -1) * ox / 2; if (a) A.x -= s; B.x += a ? s : 2 * s; } else { const s = (B.y >= A.y ? 1 : -1) * oy / 2; if (a) A.y -= s; B.y += a ? s : 2 * s; } }
      }
      if (!moved) break;
    }
    const minX = Math.min(...items.map((q) => q.x - q.w / 2)), minY = Math.min(...items.map((q) => q.y - NODE_H / 2));
    const maxX = Math.max(...items.map((q) => q.x + q.w / 2)), maxY = Math.max(...items.map((q) => q.y + NODE_H / 2));
    built.push({ label, w: maxX - minX + 36, h: maxY - minY + 52, items: items.map((q) => ({ ...q, x: q.x - minX + 18, y: q.y - minY + 38 })) });
  }
  const total = built.reduce((a, c) => a + c.w * c.h, 0), lim = Math.max(980, Math.min(2400, Math.sqrt(total) * 1.5));
  const boxes = new Map<string, Box>(), clusters: Lay['clusters'] = [];
  let x = PAD, y = PAD, rowH = 0;
  for (const c of built) {
    if (x + c.w > lim && x > PAD) { x = PAD; y += rowH + 28; rowH = 0; }
    clusters.push({ label: c.label, x, y, w: Math.round(c.w), h: Math.round(c.h) });
    for (const q of c.items) boxes.set(q.n.id, { id: q.n.id, x: Math.round(x + q.x - q.w / 2), y: Math.round(y + q.y - NODE_H / 2), w: q.w, h: NODE_H });
    x += c.w + 28; rowH = Math.max(rowH, c.h);
  }
  return finish('carte', boxes, { clusters: groups.size > 1 || [...groups.keys()][0] ? clusters : [] });
}

/** Séquence : un couloir par acteur / groupe, le temps de gauche à droite (ordre donné, sinon rang dans les liens). */
function sequence(nodes: LNode[], edges: LEdge[]): Lay {
  const r = ranks(nodes, edges);
  const slotOf = new Map<string, number>(); const withOrder = nodes.filter((n) => typeof n.order === 'number');
  const orders = [...new Set(withOrder.map((n) => n.order as number))].sort((a, b) => a - b);
  for (const n of nodes) slotOf.set(n.id, typeof n.order === 'number' ? orders.indexOf(n.order) : (r.get(n.id) ?? 0));
  const laneNames: string[] = []; for (const n of [...nodes].sort((a, b) => (slotOf.get(a.id) as number) - (slotOf.get(b.id) as number))) { const g = n.group ?? ''; if (!laneNames.includes(g)) laneNames.push(g); }
  const LW = 150, SW = Math.min(230, Math.max(150, ...nodes.map((n) => nodeW(seqLabel(n.label)) + 26))), GY = 14;
  const boxes = new Map<string, Box>(), lanes: Lay['lanes'] = []; let y = PAD; const maxSlot = Math.max(0, ...slotOf.values());
  for (const g of laneNames) {
    const ms = nodes.filter((n) => (n.group ?? '') === g), stack = new Map<number, number>();
    let depth = 1; for (const n of ms) { const s = slotOf.get(n.id) as number; const k = stack.get(s) ?? 0; stack.set(s, k + 1); depth = Math.max(depth, k + 1); }
    const h = depth * (NODE_H + GY) + GY + 6; stack.clear();
    for (const n of ms) { const s = slotOf.get(n.id) as number, k = stack.get(s) ?? 0; stack.set(s, k + 1); const w = Math.min(SW - 26, nodeW(seqLabel(n.label))); boxes.set(n.id, { id: n.id, x: PAD + LW + s * SW + (SW - w) / 2, y: y + GY + 3 + k * (NODE_H + GY), w, h: NODE_H }); }
    lanes.push({ label: g || '(sans couloir)', y, h }); y += h;
  }
  const ticks = Array.from({ length: maxSlot + 1 }, (_, i) => { const d = nodes.map((n) => (slotOf.get(n.id) === i ? DATE_HEAD.exec(n.label)?.[1] : undefined)).find(Boolean); return { x: PAD + LW + i * SW + SW / 2, label: d ?? `${i + 1}` }; });
  return finish('sequence', boxes, { lanes, ticks, lane0: PAD + LW });
}

export function layout(type: SType, nodes: LNode[], edges: LEdge[], fixed?: Map<string, [number, number]>): Lay {
  const ids = new Set(nodes.map((n) => n.id)), es = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const lay = !nodes.length ? finish(type, new Map()) : type === 'carte' ? clustered(nodes, es) : type === 'sequence' ? sequence(nodes, es) : layered(type, nodes, es);
  if (fixed?.size) { for (const [id, [x, y]] of fixed) { const b = lay.boxes.get(id); if (b) { b.x = x; b.y = y; } } let w = lay.w, h = lay.h; for (const b of lay.boxes.values()) { w = Math.max(w, b.x + b.w + PAD); h = Math.max(h, b.y + b.h + PAD); } lay.w = w; lay.h = h; }
  return lay;
}

/** Tracé d'un lien entre deux boîtes (chemin SVG + point du libellé). */
export function edgePath(type: SType, a: Box, b: Box): { d: string; lx: number; ly: number } {
  const acx = a.x + a.w / 2, acy = a.y + a.h / 2, bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
  if (type === 'flux' && b.x > a.x + a.w) { const x1 = a.x + a.w, y1 = acy, x2 = b.x, y2 = bcy, m = (x1 + x2) / 2; return { d: `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`, lx: m, ly: (y1 + y2) / 2 - 6 }; }
  if (type === 'archi' && b.y > a.y + a.h) { const x1 = acx, y1 = a.y + a.h, x2 = bcx, y2 = b.y, m = (y1 + y2) / 2; return { d: `M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`, lx: (x1 + x2) / 2 + 4, ly: m }; }
  if (type === 'flux' && b.x + b.w <= a.x + 1) { const y1 = a.y + a.h, y2 = b.y + b.h, low = Math.max(y1, y2) + 34; return { d: `M${acx} ${y1}C${acx} ${low} ${bcx} ${low} ${bcx} ${y2}`, lx: (acx + bcx) / 2, ly: low - 4 }; }
  // ligne droite coupée au bord des boîtes
  const clipR = (bx: Box, cx: number, cy: number, dx: number, dy: number): [number, number] => { const tx = dx ? (bx.w / 2) / Math.abs(dx) : Infinity, ty = dy ? (bx.h / 2) / Math.abs(dy) : Infinity, t = Math.min(tx, ty); return [cx + dx * t, cy + dy * t]; };
  const dx = bcx - acx, dy = bcy - acy; if (!dx && !dy) return { d: `M${acx} ${acy}`, lx: acx, ly: acy };
  const [x1, y1] = clipR(a, acx, acy, dx, dy), [x2, y2] = clipR(b, bcx, bcy, -dx, -dy);
  return { d: `M${Math.round(x1)} ${Math.round(y1)}L${Math.round(x2)} ${Math.round(y2)}`, lx: (x1 + x2) / 2, ly: (y1 + y2) / 2 - 6 };
}

/** Deux boîtes se chevauchent-elles ? (pour les tests et le contrôle des positions manuelles) */
export const overlaps = (a: Box, b: Box, gap = 0): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Positions 3D : flux = plan incliné en profondeur, architecture = étages empilés, carte = amas sur une sphère, séquence = couloirs côte à côte le long de l'axe du temps. */
/** Un élément déplacé à la main en 2D garde sa place en 3D (en x et z ; sa hauteur reste celle de son étage). Le calendrier reste maître de l'axe du temps. */
export const PX_PER_UNIT = 32;
export function layout3d(type: SType, nodes: LNode[], edges: LEdge[], lay: Lay, fixed?: ReadonlySet<string>): Map<string, [number, number, number]> {
  const out = layout3dAuto(type, nodes, edges, lay);
  if (fixed?.size && type !== 'sequence') for (const id of fixed) { const b = lay.boxes.get(id), p = out.get(id); if (b && p) out.set(id, [round2((b.x + b.w / 2 - lay.w / 2) / PX_PER_UNIT), p[1], round2((b.y + b.h / 2 - lay.h / 2) / PX_PER_UNIT)]); }
  return out;
}
const round2 = (n: number): number => Math.round(n * 100) / 100;
function layout3dAuto(type: SType, nodes: LNode[], edges: LEdge[], lay: Lay): Map<string, [number, number, number]> {
  const out = new Map<string, [number, number, number]>();
  if (type === 'archi') {
    const r = ranks(nodes, edges), rows = new Map<number, string[]>(); for (const n of nodes) { const k = r.get(n.id) ?? 0; rows.set(k, [...(rows.get(k) ?? []), n.id]); }
    const order = new Map<string, number>(); for (const b of [...lay.boxes.values()].sort((p, q) => p.y - q.y || p.x - q.x)) order.set(b.id, order.size);
    const nr = rows.size;
    for (const [k, ids] of rows) { ids.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)); const c = Math.ceil(Math.sqrt(ids.length)), gap = 6; ids.forEach((id, i) => { const gx = i % c, gz = Math.floor(i / c), rowsZ = Math.ceil(ids.length / c); out.set(id, [(gx - (c - 1) / 2) * gap, ((nr - 1) / 2 - k) * 6, (gz - (rowsZ - 1) / 2) * gap]); }); }
    return out;
  }
  if (type === 'carte') {
    const groups = [...new Set(nodes.map((n) => n.group ?? ''))].sort(); const G = groups.length, GOLD = Math.PI * (3 - Math.sqrt(5));
    const R = G > 1 ? 9 + G * 2.2 : 0;
    groups.forEach((g, gi) => {
      const y = G > 1 ? 1 - (2 * (gi + 0.5)) / G : 0, rr = Math.sqrt(1 - y * y), th = GOLD * gi; const c = [Math.cos(th) * rr * R, y * R, Math.sin(th) * rr * R];
      const ms = nodes.filter((n) => (n.group ?? '') === g); const m = ms.length, rad = 2.4 + Math.sqrt(m) * 1.7;
      ms.forEach((n, i) => { if (i === 0) { out.set(n.id, [c[0], c[1], c[2]]); return; } const yy = 1 - (2 * (i - 0.5)) / Math.max(1, m - 1), r2 = Math.sqrt(Math.max(0, 1 - yy * yy)), t = GOLD * i; out.set(n.id, [c[0] + Math.cos(t) * r2 * rad, c[1] + yy * rad, c[2] + Math.sin(t) * r2 * rad]); });
    });
    return out;
  }
  if (type === 'sequence') { // le temps sur x (un cran par date), un couloir par profondeur, les événements simultanés empilés
    const laneIdx = new Map(lay.lanes.map((l, i) => [l.label, i])), L = lay.lanes.length, T = lay.ticks.length;
    for (const n of nodes) {
      const b = lay.boxes.get(n.id); if (!b) continue; const li = laneIdx.get(n.group || '(sans couloir)') ?? 0, lane = lay.lanes[li], mx = b.x + b.w / 2;
      const slot = lay.ticks.reduce((best, t, i) => (Math.abs(t.x - mx) < Math.abs(lay.ticks[best].x - mx) ? i : best), 0);
      out.set(n.id, [(slot - (T - 1) / 2) * 6.5, Math.round((b.y - (lane?.y ?? 0)) / (NODE_H + 14)) * 1.5, (li - (L - 1) / 2) * 4.6]);
    }
    return out;
  }
  // flux : une colonne par rang sur x, les branches s'écartent en profondeur (z)
  const r = ranks(nodes, edges), cols = new Map<number, string[]>();
  for (const n of [...nodes].sort((a, b) => (lay.boxes.get(a.id)?.y ?? 0) - (lay.boxes.get(b.id)?.y ?? 0) || a.id.localeCompare(b.id))) { const k = r.get(n.id) ?? 0; cols.set(k, [...(cols.get(k) ?? []), n.id]); }
  const C = Math.max(0, ...cols.keys()) + 1;
  for (const [k, ids] of cols) ids.forEach((id, i) => out.set(id, [(k - (C - 1) / 2) * 6.5, 0, (i - (ids.length - 1) / 2) * 4]));
  return out;
}
