/** Le dessin d'une couche : des rangs de haut en bas, le moins de croisements possible, des liens qui contournent les cases.
 *  Des places déjà connues sont gardées : une case de plus ne redessine pas la carte. Pur et déterministe. */
export interface MBox { id: string; x: number; y: number; w: number; h: number }
export interface MSize { id: string; w: number; h: number }
export interface MEdge { from: string; to: string; n?: number }
const PAD = 24, GX = 34, GY = 58, LANE = 26, PER_ROW = 5;
const by = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const key = (e: { from: string; to: string }): string => `${e.from}>${e.to}`;

/** Les liens dans le sens principal : les plus forts d'abord, un lien qui refermerait une boucle est mis de côté. */
export function forward(ids: string[], edges: MEdge[]): { dag: MEdge[]; back: MEdge[] } {
  const known = new Set(ids), next = new Map<string, Set<string>>(ids.map((i) => [i, new Set()])), dag: MEdge[] = [], back: MEdge[] = [], seen = new Set<string>();
  const reach = (a: string, b: string): boolean => { const todo = [a], done = new Set<string>(); while (todo.length) { const x = todo.pop()!; if (x === b) return true; if (done.has(x)) continue; done.add(x); todo.push(...next.get(x)!); } return false; };
  for (const e of [...edges].sort((a, b) => (b.n ?? 1) - (a.n ?? 1) || by(a.from, b.from) || by(a.to, b.to))) {
    if (e.from === e.to || !known.has(e.from) || !known.has(e.to) || seen.has(key(e))) continue; seen.add(key(e));
    if (reach(e.to, e.from)) back.push(e); else { next.get(e.from)!.add(e.to); dag.push(e); }
  }
  return { dag, back };
}
/** Les liens à montrer d'emblée : tous s'il y en a peu ; sinon, ceux qu'aucun autre chemin ne dit déjà. */
export function mainLinks<T extends MEdge>(ids: string[], edges: T[]): T[] {
  if (edges.length <= ids.length * 1.4) return edges;
  const { dag } = forward(ids, edges), next = new Map<string, string[]>(); for (const e of dag) (next.get(e.from) ?? next.set(e.from, []).get(e.from)!).push(e.to);
  const detour = (a: string, b: string): boolean => { const todo = (next.get(a) ?? []).filter((x) => x !== b), done = new Set<string>(); while (todo.length) { const x = todo.pop()!; if (x === b) return true; if (done.has(x)) continue; done.add(x); todo.push(...(next.get(x) ?? [])); } return false; };
  const keep = new Set(dag.filter((e) => !detour(e.from, e.to)).map(key)); return edges.filter((e) => keep.has(key(e)));
}

const crossed = (rows: string[][], segs: [string, string][][]): number => {
  let n = 0;
  segs.forEach((list, r) => { const a = new Map(rows[r]!.map((id, i) => [id, i])), b = new Map(rows[r + 1]!.map((id, i) => [id, i])); for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if ((a.get(list[i]![0])! - a.get(list[j]![0])!) * (b.get(list[i]![1])! - b.get(list[j]![1])!) < 0) n++; });
  return n;
};
export interface Placed { boxes: Map<string, MBox>; w: number; h: number; crossings: number }

export function place(sizes: MSize[], edges: MEdge[]): Placed {
  const nodes = [...sizes].sort((a, b) => by(a.id, b.id)), size = new Map(nodes.map((n) => [n.id, n])), ids = nodes.map((n) => n.id), { dag } = forward(ids, edges);
  const linked = new Set(dag.flatMap((e) => [e.from, e.to])), main = ids.filter((i) => linked.has(i)), alone = sizes.filter((n) => !linked.has(n.id));
  // Rangs : le plus long chemin ; un rang trop long se plie en deux sans casser le sens.
  const rank = new Map(main.map((i) => [i, 0])); for (let turn = 0, moved = true; moved && turn <= main.length; turn++) { moved = false; for (const e of dag) if (rank.get(e.to)! <= rank.get(e.from)!) { rank.set(e.to, rank.get(e.from)! + 1); moved = true; } }
  // Une case dont les suivantes sont loin descend au plus près d'elles : moins de longs traits.
  for (const i of [...main].sort((a, b) => rank.get(b)! - rank.get(a)! || by(a, b))) { const outs = dag.filter((e) => e.from === i).map((e) => rank.get(e.to)!), ins = dag.some((e) => e.to === i); if (outs.length && !ins) rank.set(i, Math.max(rank.get(i)!, Math.min(...outs) - 1)); }
  for (let r = 0; r <= Math.max(-1, ...rank.values()); r++) {
    const row = main.filter((i) => rank.get(i) === r); if (row.length <= PER_ROW) continue;
    const late = [...row].sort((a, b) => dag.filter((e) => e.from === a).length - dag.filter((e) => e.from === b).length || by(a, b)).slice(0, row.length - Math.max(Math.ceil(row.length / 2), row.length - PER_ROW));
    for (const i of main) if (rank.get(i)! > r) rank.set(i, rank.get(i)! + 1); for (const i of late) rank.set(i, r + 1);
  }
  const depth = Math.max(-1, ...rank.values()) + 1; let rows: string[][] = Array.from({ length: depth }, (_, r) => main.filter((i) => rank.get(i) === r)); const segs: [string, string][][] = Array.from({ length: Math.max(0, depth - 1) }, () => []);
  // Un lien qui saute des rangs y réserve un passage.
  for (const e of dag) { let from = e.from; for (let r = rank.get(e.from)! + 1; r <= rank.get(e.to)!; r++) { const to = r === rank.get(e.to) ? e.to : `~${key(e)}~${r}`; if (to !== e.to) rows[r]!.push(to); segs[r - 1]!.push([from, to]); from = to; } }
  const up = new Map<string, string[]>(), down = new Map<string, string[]>(); for (const [a, b] of segs.flat()) { (down.get(a) ?? down.set(a, []).get(a)!).push(b); (up.get(b) ?? up.set(b, []).get(b)!).push(a); }
  let best = rows.map((r) => [...r]), least = crossed(best, segs);
  for (let pass = 0; pass < 16 && least; pass++) {
    const goDown = pass % 2 === 0;
    for (let k = goDown ? 1 : depth - 2; goDown ? k < depth : k >= 0; k += goDown ? 1 : -1) {
      const pos = new Map(rows[goDown ? k - 1 : k + 1]!.map((id, i) => [id, i])), near = goDown ? up : down, old = new Map(rows[k]!.map((id, i) => [id, i]));
      const mid = (id: string): number => { const p = (near.get(id) ?? []).map((x) => pos.get(x)!).sort((a, b) => a - b); return p.length ? (p[(p.length - 1) >> 1]! + p[p.length >> 1]!) / 2 : old.get(id)!; }, want = new Map(rows[k]!.map((id) => [id, mid(id)]));
      rows[k]!.sort((a, b) => want.get(a)! - want.get(b)! || old.get(a)! - old.get(b)!);
    }
    // Échanges de voisins tant que ça démêle.
    for (let go = true; go;) { go = false; let now = crossed(rows, segs); for (const row of rows) for (let i = 0; i + 1 < row.length; i++) { [row[i], row[i + 1]] = [row[i + 1]!, row[i]!]; const n = crossed(rows, segs); if (n < now) { now = n; go = true; } else [row[i], row[i + 1]] = [row[i + 1]!, row[i]!]; } }
    const n = crossed(rows, segs); if (n < least) { least = n; best = rows.map((r) => [...r]); }
  }
  rows = best;
  // Abscisses : chaque case vers le milieu de ses voisines, sans jamais se toucher.
  const wide = (id: string): number => size.get(id)?.w ?? LANE, cx = new Map<string, number>();
  for (const row of rows) { const total = row.reduce((t, id) => t + wide(id) + GX, -GX); let x = -total / 2; for (const id of row) { cx.set(id, x + wide(id) / 2); x += wide(id) + GX; } }
  for (let turn = 0; turn < 12; turn++) for (const row of turn % 2 ? [...rows].reverse() : rows) {
    const goal = row.map((id) => { const n = [...(up.get(id) ?? []), ...(down.get(id) ?? [])].map((x) => cx.get(x)!); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : cx.get(id)!; });
    // Au plus près des places voulues, dans l'ordre et sans se toucher (moyennes par paquets).
    const off: number[] = [0]; for (let i = 1; i < row.length; i++) off[i] = off[i - 1]! + (wide(row[i - 1]!) + wide(row[i]!)) / 2 + GX;
    const packs: { v: number; n: number }[] = []; goal.forEach((g, i) => { packs.push({ v: g - off[i]!, n: 1 }); while (packs.length > 1 && packs.at(-2)!.v >= packs.at(-1)!.v) { const q = packs.pop()!, p = packs.at(-1)!; p.v = (p.v * p.n + q.v * q.n) / (p.n + q.n); p.n += q.n; } });
    let i = 0; for (const p of packs) for (let k = 0; k < p.n; k++, i++) cx.set(row[i]!, p.v + off[i]!);
  }
  const boxes = new Map<string, MBox>(), minX = Math.min(0, ...rows.flat().map((id) => cx.get(id)! - wide(id) / 2)); let y = PAD;
  if (!rows.length) y = PAD;
  for (const row of rows) { const real = row.filter((id) => size.has(id)), h = Math.max(0, ...real.map((id) => size.get(id)!.h)); for (const id of real) { const s = size.get(id)!; boxes.set(id, { id, x: Math.round(PAD + cx.get(id)! - s.w / 2 - minX), y: Math.round(y + (h - s.h) / 2), w: s.w, h: s.h }); } y += h + GY; }
  // Sans aucun lien : une grille, dessous, dans l'ordre reçu.
  const total = Math.max(0, ...[...boxes.values()].map((b) => b.x + b.w)), cols = Math.min(PER_ROW - 1, Math.max(1, alone.length)), cell = Math.max(0, ...alone.map((n) => n.w)), tall = Math.max(0, ...alone.map((n) => n.h)), start = PAD + Math.max(0, (total - PAD - cols * (cell + GX) + GX) / 2);
  alone.forEach((n, i) => boxes.set(n.id, { id: n.id, x: Math.round(start + (i % cols) * (cell + GX)), y: Math.round(y + Math.floor(i / cols) * (tall + GX)), w: n.w, h: n.h }));
  return { boxes, ...extent(boxes), crossings: least };
}
export const extent = (boxes: Map<string, MBox>): { w: number; h: number } => ({ w: Math.max(0, ...[...boxes.values()].map((b) => b.x + b.w)) + PAD, h: Math.max(0, ...[...boxes.values()].map((b) => b.y + b.h)) + PAD });
const touch = (a: MBox, b: MBox, gap: number): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Garde les places connues ; pose les nouvelles près de leurs voisines. On ne redessine tout que si la couche a vraiment changé. */
export function settle(sizes: MSize[], edges: MEdge[], known: Record<string, [number, number]> | undefined): Placed {
  const old = sizes.filter((s) => known?.[s.id]), gone = Object.keys(known ?? {}).length - old.length;
  if (!old.length || old.length < sizes.length * 0.6 || gone > old.length * 0.7) return place(sizes, edges);
  const boxes = new Map<string, MBox>(old.map((s) => [s.id, { id: s.id, x: known![s.id]![0], y: known![s.id]![1], w: s.w, h: s.h }]));
  for (const s of sizes.filter((x) => !boxes.has(x.id)).sort((a, b) => by(a.id, b.id))) {
    const all = [...boxes.values()], from = edges.filter((e) => e.to === s.id).map((e) => boxes.get(e.from)).filter((b): b is MBox => !!b), to = edges.filter((e) => e.from === s.id).map((e) => boxes.get(e.to)).filter((b): b is MBox => !!b), near = [...from, ...to];
    const low = Math.max(...all.map((b) => b.y + b.h)), mid = (l: MBox[], f: (b: MBox) => number): number => l.reduce((t, b) => t + f(b), 0) / l.length;
    const wx = near.length ? mid(near, (b) => b.x + b.w / 2) - s.w / 2 : PAD, wy = from.length ? Math.max(...from.map((b) => b.y + b.h)) + GY : to.length ? Math.min(...to.map((b) => b.y)) - GY - s.h : low + GX;
    const rows = [...new Set([...all.map((b) => b.y), low + GY])].filter((y) => y >= 0), right = Math.max(...all.map((b) => b.x + b.w)) + GX;
    let pick: MBox | null = null, cost = Infinity;
    for (const y of rows.sort((a, b) => a - b)) for (let x = PAD; x <= right; x += 20) { const b = { id: s.id, x, y, w: s.w, h: s.h }; if (all.some((o) => touch(b, o, GX / 2))) continue; const c = Math.abs(x - wx) + 1.5 * Math.abs(y - wy); if (c < cost) { cost = c; pick = b; } }
    boxes.set(s.id, pick!);
  }
  return { boxes, ...extent(boxes), crossings: -1 };
}

/* ---------- les traits ---------- */
export interface Route { d: string; lx: number; ly: number }
/** Le trait de chaque lien, calculé sur les places du moment : il part du bord, contourne les cases et arrive au bord. */
export function routes(boxes: Map<string, MBox>, edges: { from: string; to: string }[]): Map<string, Route> {
  const out = new Map<string, Route>(), all = [...boxes.values()], ends = new Map<string, { k: string; toward: number }[]>();
  const live = edges.filter((e) => boxes.has(e.from) && boxes.has(e.to) && e.from !== e.to), over = (a: MBox, b: MBox): boolean => b.y >= a.y + a.h;
  const port = (side: string, k: string, toward: number): void => { (ends.get(side) ?? ends.set(side, []).get(side)!).push({ k, toward }); };
  for (const e of live) { const a = boxes.get(e.from)!, b = boxes.get(e.to)!; const s = over(a, b) ? ['b', 't'] : over(b, a) ? ['t', 'b'] : null; if (!s) continue; port(`${a.id}|${s[0]}`, `${key(e)}|s`, b.x + b.w / 2); port(`${b.id}|${s[1]}`, `${key(e)}|e`, a.x + a.w / 2); }
  const shift = new Map<string, number>();
  for (const list of ends.values()) { list.sort((p, q) => p.toward - q.toward || by(p.k, q.k)); list.forEach((p, i) => shift.set(p.k, (i + 1) / (list.length + 1) - 0.5)); }
  for (const e of live) {
    const a = boxes.get(e.from)!, b = boxes.get(e.to)!, at = (x: MBox, k: string): number => Math.round(x.x + x.w / 2 + (shift.get(k) ?? 0) * x.w * 0.7);
    if (!over(a, b) && !over(b, a)) { // même rang : par le côté si rien ne gêne, sinon par-dessous
      const right = b.x > a.x, x1 = right ? a.x + a.w : a.x, x2 = right ? b.x : b.x + b.w, y1 = a.y + a.h / 2, y2 = b.y + b.h / 2, [lo, hi] = [Math.min(x1, x2), Math.max(x1, x2)];
      if (!all.some((o) => o !== a && o !== b && o.x < hi && o.x + o.w > lo && o.y < Math.max(y1, y2) + 6 && o.y + o.h > Math.min(y1, y2) - 6)) { const m = (x1 + x2) / 2; out.set(key(e), { d: `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`, lx: m, ly: (y1 + y2) / 2 - 6 }); continue; }
      const ax = a.x + a.w * (right ? 0.7 : 0.3), bx = b.x + b.w * (right ? 0.3 : 0.7), low = Math.max(a.y + a.h, b.y + b.h) + 34; out.set(key(e), { d: `M${ax} ${a.y + a.h}C${ax} ${low} ${bx} ${low} ${bx} ${b.y + b.h}`, lx: (ax + bx) / 2, ly: low - 10 }); continue;
    }
    const down = over(a, b), x1 = at(a, `${key(e)}|s`), x2 = at(b, `${key(e)}|e`), y1 = down ? a.y + a.h : a.y, y2 = down ? b.y : b.y + b.h, top = Math.min(y1, y2), bottom = Math.max(y1, y2);
    // Les cases à traverser, rang par rang : on passe par le trou le plus proche du chemin direct.
    const between = all.filter((o) => o !== a && o !== b && o.y + o.h > top && o.y < bottom).sort((p, q) => p.y - q.y || p.x - q.x), bands: { y0: number; y1: number; list: MBox[] }[] = [];
    for (const o of between) { const last = bands.at(-1); if (last && o.y < last.y1) { last.y1 = Math.max(last.y1, o.y + o.h); last.list.push(o); } else bands.push({ y0: o.y, y1: o.y + o.h, list: [o] }); }
    if (!down) bands.reverse();
    const points: [number, number][] = [[x1, y1]]; let x = x1;
    for (const g of bands) {
      const mid = (g.y0 + g.y1) / 2, straight = x + (x2 - x) * Math.min(1, Math.max(0, (mid - points.at(-1)![1]) / (y2 - points.at(-1)![1] || 1))), busy = g.list.map((o) => [o.x - 14, o.x + o.w + 14] as [number, number]).sort((p, q) => p[0] - q[0]);
      const free = (v: number): boolean => busy.every(([p, q]) => v <= p || v >= q); let best = straight;
      if (!free(straight)) best = busy.flat().filter(free).sort((p, q) => Math.abs(p - straight) - Math.abs(q - straight) || p - q)[0] ?? straight;
      const [enter, leave] = down ? [g.y0 - 6, g.y1 + 6] : [g.y1 + 6, g.y0 - 6]; if (Math.abs(enter - points.at(-1)![1]) > 2) points.push([best, enter]); else points.at(-1)![0] = best; points.push([best, leave]); x = best;
    }
    points.push([x2, y2]);
    let d = `M${Math.round(points[0]![0])} ${Math.round(points[0]![1])}`; for (let i = 1; i < points.length; i++) { const [px, py] = points[i - 1]!, [qx, qy] = points[i]!, m = (py + qy) / 2; d += Math.abs(px - qx) < 1 ? `L${Math.round(qx)} ${Math.round(qy)}` : `C${Math.round(px)} ${Math.round(m)} ${Math.round(qx)} ${Math.round(m)} ${Math.round(qx)} ${Math.round(qy)}`; }
    const h = points.length >> 1, [px, py] = points[h - 1]!, [qx, qy] = points[h]!; out.set(key(e), { d, lx: Math.round((px + qx) / 2 + 4), ly: Math.round((py + qy) / 2) });
  }
  return out;
}
