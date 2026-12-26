/** Dessin de toutes les branches : une colonne par ligne de travail, un point par commit. Pur. */
export interface GNode { h: string; p: string[]; r: string; a: string; w: string; s: string }
export interface Placed extends GNode { lane: number }

export function lanes(log: GNode[]): Placed[] {
  const open: (string | null)[] = [];
  const free = (): number => { const i = open.indexOf(null); return i < 0 ? open.push(null) - 1 : i; };
  return log.map((c) => {
    let lane = open.indexOf(c.h);
    if (lane < 0) lane = free();
    open.forEach((h, i) => { if (h === c.h) open[i] = null; });
    open[lane] = c.p[0] ?? null;
    for (const parent of c.p.slice(1)) if (!open.includes(parent)) open[free()] = parent;
    return { ...c, lane };
  });
}

export const ROW_H = 28;
const COLORS = ['#ff7a1a', '#3b82f6', '#22c55e', '#a855f7', '#eab308', '#ec4899', '#14b8a6', '#94a3b8'];
export const color = (lane: number): string => COLORS[lane % COLORS.length];

export function graphSvg(nodes: Placed[]): { svg: string; width: number } {
  const max = Math.min(10, Math.max(0, ...nodes.map((n) => n.lane)) + 1);
  const x = (lane: number): number => 10 + Math.min(lane, max - 1) * 14;
  const y = (row: number): number => row * ROW_H + ROW_H / 2;
  const row = new Map(nodes.map((n, i) => [n.h, i]));
  let paths = '', dots = '';
  nodes.forEach((n, i) => {
    n.p.forEach((parent, k) => {
      const j = row.get(parent);
      const to = j === undefined ? { x: x(n.lane), y: nodes.length * ROW_H } : { x: x(nodes[j].lane), y: y(j) };
      const c = color(k === 0 || j === undefined ? n.lane : nodes[j].lane);
      // La courbe change de colonne près du commit qui fusionne ou qui part.
      const bend = k === 0 ? to.y - ROW_H : y(i) + ROW_H;
      const d = to.x === x(n.lane) ? `M${x(n.lane)} ${y(i)}V${to.y}` : k === 0 ? `M${x(n.lane)} ${y(i)}V${Math.max(y(i), bend)}Q${x(n.lane)} ${to.y} ${to.x} ${to.y}` : `M${x(n.lane)} ${y(i)}Q${to.x} ${y(i)} ${to.x} ${Math.min(bend, to.y)}V${to.y}`;
      paths += `<path d="${d}" fill="none" stroke="${c}" stroke-width="2"/>`;
    });
    dots += `<circle cx="${x(n.lane)}" cy="${y(i)}" r="${n.p.length > 1 ? 3 : 4.5}" fill="${color(n.lane)}"/>`;
  });
  const width = x(max - 1) + 10;
  return { svg: `<svg width="${width}" height="${nodes.length * ROW_H}" aria-hidden="true">${paths}${dots}</svg>`, width };
}
