/**
 * Sept formes de plus pour la même donnée : Sphères, Coquilles, Mosaïque, Roue, Vagues, Cordes et Ruban.
 * Même contrat que les autres (voir layouts.ts) : positions des notes, poussière de taille fixe, une ancre par dossier.
 */
import type { Graph } from '../../core/graph';
import { random } from '../shapes';
import { DUST, WORLD, TAU, fib, folderInfo, gauss, scaleLayout, timeTicks, type Layout3D, type Tick } from './layouts';

export type FormMode = 'spheres' | 'coquilles' | 'mosaique' | 'roue' | 'vagues' | 'cordes' | 'ruban';

type Rnd = () => number;

/** Dossier tiré au sort, en proportion de son nombre de notes (-1 si le vault est vide). */
function picker(counts: number[], rnd: Rnd): () => number {
  const total = counts.reduce((a, b) => a + b, 0);
  return () => {
    if (!total) return -1;
    let p = rnd() * total, f = 0;
    while (f < counts.length - 1 && p >= counts[f]) { p -= counts[f]; f++; }
    return f;
  };
}

function onSphere(rnd: Rnd): [number, number, number] {
  const u = rnd() * 2 - 1, a = rnd() * TAU, s = Math.sqrt(1 - u * u);
  return [s * Math.cos(a), u, s * Math.sin(a)];
}

const set = (arr: Float32Array, i: number, x: number, y: number, z: number): void => { arr[i * 3] = x; arr[i * 3 + 1] = y; arr[i * 3 + 2] = z; };
const byDegree = (graph: Graph, list: number[]): number[] => list.slice().sort((a, b) => graph.nodes[b].degree - graph.nodes[a].degree || a - b);

interface Base { pos: Float32Array; dust: Float32Array; dustFolder: Int16Array; anchors: Float32Array }
const blank = (N: number, F: number): Base => ({ pos: new Float32Array(N * 3), dust: new Float32Array(DUST * 3), dustFolder: new Int16Array(DUST), anchors: new Float32Array(F * 3) });

type Look = Pick<Layout3D, 'bow' | 'lift' | 'edgeGain' | 'dustGain' | 'nodeGain'>;
function done(mode: FormMode, b: Base, look: Look, ticks: Tick[] = [], undated: [number, number, number] | null = null): Layout3D {
  return scaleLayout({ mode, ...b, ...look, ticks, undated }, WORLD);
}

/* Sphères : une bulle par dossier, posées côte à côte. */
function spheres(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members } = folderInfo(graph);
  const rnd = random(0x59e + N);
  const b = blank(N, F);
  const cols = Math.max(1, Math.ceil(Math.sqrt(F * 1.7)));
  const rows = Math.ceil(F / cols);
  const cell = Math.min(2.6 / cols, 1.75 / rows);
  const max = Math.max(1, ...counts);
  const radius = counts.map((c) => cell * (0.17 + 0.25 * Math.sqrt(c / max)));
  const centre = (f: number): [number, number] => {
    const row = Math.floor(f / cols), inRow = row === rows - 1 ? F - row * cols : cols;
    return [((f % cols) - (inRow - 1) / 2) * cell, ((rows - 1) / 2 - row) * cell];
  };
  for (let f = 0; f < F; f++) {
    const [cx, cy] = centre(f);
    byDegree(graph, members[f]).forEach((i, k) => { const [x, y, z] = fib(k, members[f].length); set(b.pos, i, cx + x * radius[f], cy + y * radius[f], z * radius[f]); });
    set(b.anchors, f, cx, cy + radius[f] + cell * 0.08, 0);
  }
  const pick = picker(counts, rnd);
  for (let s = 0; s < DUST; s++) {
    const f = pick();
    if (f < 0) { const [x, y, z] = onSphere(rnd); set(b.dust, s, x, y, z); b.dustFolder[s] = -1; continue; }
    const [cx, cy] = centre(f), r = radius[f];
    if (s % 5 === 0) { const a = rnd() * TAU; set(b.dust, s, cx + Math.cos(a) * r * 1.16, cy + Math.sin(a) * r * 0.3, Math.sin(a) * r * 1.1); } // anneau
    else { const [x, y, z] = onSphere(rnd); set(b.dust, s, cx + x * r, cy + y * r, z * r); }
    b.dustFolder[s] = f;
  }
  return done('spheres', b, { bow: 0.1, lift: 0.1, edgeGain: 0.7, dustGain: 1.2, nodeGain: 0.9 });
}

/* Coquilles : les notes les plus liées au centre, les isolées dehors. */
function shells(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, folderOf } = folderInfo(graph);
  const rnd = random(0xc09 + N);
  const b = blank(N, F);
  const radii = [0.22, 0.45, 0.7, 1];
  const weight = radii.map((r) => r * r);
  const total = weight.reduce((a, c) => a + c, 0);
  const ranked = byDegree(graph, graph.nodes.map((_, i) => i));
  let from = 0, acc = 0;
  radii.forEach((r, s) => {
    acc += weight[s];
    const to = s === radii.length - 1 ? N : Math.round((acc / total) * N);
    // Rangées par dossier : chaque dossier dessine une bande sur la coquille.
    const layer = ranked.slice(from, to).sort((x, y) => folderOf[x] - folderOf[y] || x - y);
    layer.forEach((i, k) => { const [x, y, z] = fib(k, layer.length); set(b.pos, i, x * r, y * r, z * r); });
    from = to;
  });
  const cum = [0]; for (let f = 0; f < F; f++) cum.push(cum[f] + counts[f] / Math.max(1, N));
  const folderAt = (y: number): number => { const q = (1 - y) / 2; for (let f = 0; f < F; f++) if (counts[f] && q <= cum[f + 1]) return f; return -1; };
  for (let s = 0; s < DUST;) {
    const [x, y, z] = onSphere(rnd);
    const r = radii[s % radii.length];
    // Un quartier est ouvert pour voir l'intérieur.
    if (r > 0.3 && x < -0.1 && z > 0.1) continue;
    set(b.dust, s, x * r, y * r, z * r); b.dustFolder[s] = N ? folderAt(y) : -1; s++;
  }
  for (let f = 0; f < F; f++) {
    const y = 1 - (cum[f] + cum[f + 1]), side = Math.sqrt(Math.max(0, 1 - y * y));
    set(b.anchors, f, (f % 2 ? -1 : 1) * (side * 1.08 + 0.08), y, 0);
  }
  return done('coquilles', b, { bow: 0.25, lift: 0, edgeGain: 0.3, dustGain: 0.95, nodeGain: 0.85 });
}

/* Mosaïque : à plat, un rectangle par dossier, d'autant plus grand qu'il a de notes. */
interface Rect { x: number; y: number; w: number; h: number }
function treemap(items: { f: number; v: number }[], r: Rect, out: Rect[]): void {
  if (items.length === 1) { out[items[0].f] = r; return; }
  const total = items.reduce((a, c) => a + c.v, 0);
  let k = 1, head = items[0].v;
  while (k < items.length - 1 && head + items[k].v / 2 < total / 2) head += items[k++].v;
  const q = head / total;
  const a: Rect = r.w >= r.h ? { x: r.x, y: r.y, w: r.w * q, h: r.h } : { x: r.x, y: r.y + r.h * (1 - q), w: r.w, h: r.h * q };
  const c: Rect = r.w >= r.h ? { x: r.x + r.w * q, y: r.y, w: r.w * (1 - q), h: r.h } : { x: r.x, y: r.y, w: r.w, h: r.h * (1 - q) };
  treemap(items.slice(0, k), a, out);
  treemap(items.slice(k), c, out);
}

function mosaic(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members } = folderInfo(graph);
  const rnd = random(0x305a + N);
  const b = blank(N, F);
  const rects: Rect[] = [];
  const floor = Math.max(1, N * 0.025);
  treemap(counts.map((c, f) => ({ f, v: Math.max(c, floor) })).sort((a, c) => c.v - a.v || a.f - c.f), { x: -1.3, y: -0.82, w: 2.6, h: 1.64 }, rects);
  const inner = (r: Rect): Rect => ({ x: r.x + 0.025, y: r.y + 0.025, w: Math.max(0.02, r.w - 0.05), h: Math.max(0.02, r.h - 0.09) });
  for (let f = 0; f < F; f++) {
    const m = byDegree(graph, members[f]), r = inner(rects[f]);
    const cols = Math.max(1, Math.round(Math.sqrt((m.length * r.w) / r.h)));
    const rows = Math.max(1, Math.ceil(m.length / cols));
    m.forEach((i, k) => set(b.pos, i, r.x + (((k % cols) + 0.5) / cols) * r.w, r.y + r.h - ((Math.floor(k / cols) + 0.5) / rows) * r.h, gauss(rnd) * 0.008));
    set(b.anchors, f, rects[f].x + rects[f].w / 2, rects[f].y + rects[f].h - 0.035, 0.02);
  }
  const pick = picker(counts, rnd);
  for (let s = 0; s < DUST; s++) {
    let f = s < DUST / 2 ? s % F : pick();
    const r = rects[Math.max(0, f)];
    let x = r.x + 0.008 + rnd() * Math.max(0, r.w - 0.016), y = r.y + 0.008 + rnd() * Math.max(0, r.h - 0.016);
    if (s < DUST / 2) { // contour
      const side = Math.floor(rnd() * 4);
      if (side === 0) y = r.y + 0.008; else if (side === 1) y = r.y + r.h - 0.008; else if (side === 2) x = r.x + 0.008; else x = r.x + r.w - 0.008;
    }
    if (f >= 0 && !counts[f]) f = -1;
    set(b.dust, s, x, y, -0.01); b.dustFolder[s] = f;
  }
  return done('mosaique', b, { bow: 0, lift: 0.18, edgeGain: 0.18, dustGain: 0.8, nodeGain: 0.75 });
}

/* Dates des notes, ramenées entre 0 et 1 (null : sans date). */
function times(graph: Graph): { u: (number | null)[]; t0: number; t1: number; dated: boolean } {
  const raw = graph.nodes.map((n) => { const d = n.mtime ?? n.ctime; return d !== undefined && Number.isFinite(d) ? d : null; });
  const known = raw.filter((d): d is number => d !== null);
  let t0 = known.length ? Math.min(...known) : 0, t1 = known.length ? Math.max(...known) : 1;
  if (t1 - t0 < 30 * 86400000) { const mid = (t0 + t1) / 2; t0 = mid - 15 * 86400000; t1 = mid + 15 * 86400000; }
  return { u: raw.map((d) => (d === null ? null : (d - t0) / (t1 - t0))), t0, t1, dated: known.length > 0 };
}

/* Roue : le temps tourne comme sur un cadran, un anneau par dossier. Les notes sans date restent en haut. */
function wheel(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members } = folderInfo(graph);
  const rnd = random(0x20e + N);
  const b = blank(N, F);
  const { u, t0, t1, dated } = times(graph);
  const gap = TAU * 0.09;
  const angle = (q: number): number => Math.PI / 2 - gap / 2 - q * (TAU - gap);
  const step = F <= 1 ? 0 : Math.min(0.12, 0.74 / (F - 1));
  const ring = (f: number): number => 1.05 - f * step;
  let undated = 0;
  for (let f = 0; f < F; f++) {
    for (const i of members[f]) {
      const q = u[i];
      if (q === null) undated++;
      const a = q === null ? Math.PI / 2 + (rnd() - 0.5) * gap * 0.55 : angle(q) + gauss(rnd) * 0.008;
      const r = ring(f) + gauss(rnd) * step * 0.16;
      set(b.pos, i, Math.cos(a) * r, Math.sin(a) * r, gauss(rnd) * 0.015);
    }
    set(b.anchors, f, 0, ring(f), 0.03);
  }
  const ticks = dated ? timeTicks(t0, t1, 8).map((t) => ({ a: angle((t.t - t0) / (t1 - t0)), label: t.label })) : [];
  const pick = picker(counts, rnd);
  for (let s = 0; s < DUST; s++) {
    if (ticks.length && s % 8 === 0) { // rayons des graduations
      const a = ticks[Math.floor(rnd() * ticks.length)].a, r = ring(F - 1) + rnd() * (1.1 - ring(F - 1));
      set(b.dust, s, Math.cos(a) * r, Math.sin(a) * r, -0.01); b.dustFolder[s] = -1; continue;
    }
    const f = s % 2 ? pick() : s % F;
    const a = angle(rnd()), r = ring(Math.max(0, f)) + gauss(rnd) * 0.004;
    set(b.dust, s, Math.cos(a) * r, Math.sin(a) * r, -0.01); b.dustFolder[s] = f >= 0 && counts[f] ? f : -1;
  }
  return done('roue', b, { bow: 0.12, lift: 0, edgeGain: 0.07, dustGain: 1, nodeGain: 0.85 },
    ticks.map((t) => ({ x: Math.cos(t.a) * 1.19, y: Math.sin(t.a) * 1.19, label: t.label })),
    undated ? [0, 1.19, 0] : null);
}

/* Vagues : l'activité de chaque dossier au fil du temps, en reliefs l'un derrière l'autre. */
const BINS = 56;
function waves(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members } = folderInfo(graph);
  const rnd = random(0x7a9 + N);
  const b = blank(N, F);
  const { u } = times(graph);
  const at = u.map((q) => q ?? rnd());
  const hist = members.map((m) => {
    const h = new Float64Array(BINS);
    for (const i of m) h[Math.min(BINS - 1, Math.floor(at[i] * BINS))]++;
    for (let pass = 0; pass < 3; pass++) {
      const c = h.slice();
      for (let k = 0; k < BINS; k++) h[k] = (c[Math.max(0, k - 1)] + 2 * c[k] + c[Math.min(BINS - 1, k + 1)]) / 4;
    }
    return h;
  });
  const peak = Math.max(1e-9, ...hist.map((h) => Math.max(...h)));
  const height = (f: number, q: number): number => {
    const p = Math.min(BINS - 1, Math.max(0, q * BINS - 0.5)), k = Math.floor(p), t = p - k;
    const v = hist[f][k] * (1 - t) + hist[f][Math.min(BINS - 1, k + 1)] * t;
    return 0.015 + 0.72 * Math.sqrt(v / peak);
  };
  const gap = F <= 1 ? 0 : Math.min(0.3, 1.9 / (F - 1));
  const depth = (f: number): number => ((F - 1) / 2 - f) * gap;
  const xOf = (q: number): number => -1.25 + q * 2.5;
  const BASE = -0.35;
  for (let f = 0; f < F; f++) {
    for (const i of members[f]) set(b.pos, i, xOf(at[i]), BASE + height(f, at[i]) * (0.35 + 0.65 * Math.sqrt(rnd())), depth(f) + gauss(rnd) * 0.008);
    set(b.anchors, f, -1.36, BASE + 0.03, depth(f));
  }
  const pick = picker(counts, rnd);
  for (let s = 0; s < DUST; s++) {
    const f = s % 2 ? pick() : s % F;
    const g = Math.max(0, f), q = rnd(), h = height(g, q);
    // La crête dessine la courbe ; le reste remplit le relief, plus dense vers le haut.
    set(b.dust, s, xOf(q), BASE + (s % 10 < 6 ? h : h * Math.sqrt(rnd())), depth(g));
    b.dustFolder[s] = f >= 0 && counts[f] ? f : -1;
  }
  return done('vagues', b, { bow: 0, lift: 0.3, edgeGain: 0.025, dustGain: 1.05, nodeGain: 0.6 });
}

/* Cordes : les dossiers en arcs de cercle, chaque lien traverse le milieu. */
function chords(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members } = folderInfo(graph);
  const rnd = random(0xc02d + N);
  const b = blank(N, F);
  const floor = Math.max(1, N * 0.02);
  const weight = counts.map((c) => Math.max(c, floor));
  const total = weight.reduce((a, c) => a + c, 0);
  const gap = Math.min(0.07, (TAU * 0.2) / F);
  const arcs: [number, number][] = [];
  let a = Math.PI / 2;
  for (let f = 0; f < F; f++) { const span = ((TAU - gap * F) * weight[f]) / total; arcs.push([a, span]); a -= span + gap; }
  for (let f = 0; f < F; f++) {
    const m = members[f], [a0, span] = arcs[f];
    m.forEach((i, k) => {
      const t = a0 - ((k + 0.5) / m.length) * span, r = 1 + (k % 3) * 0.028;
      set(b.pos, i, Math.cos(t) * r, Math.sin(t) * r, gauss(rnd) * 0.01);
    });
    const mid = a0 - span / 2;
    set(b.anchors, f, Math.cos(mid) * 1.24, Math.sin(mid) * 1.16, 0);
  }
  const pick = picker(counts, rnd);
  for (let s = 0; s < DUST; s++) {
    const f = s % 2 ? pick() : s % F;
    const [a0, span] = arcs[Math.max(0, f)];
    const t = a0 - rnd() * span, r = s % 7 === 0 ? 1.11 + gauss(rnd) * 0.004 : 0.975 + rnd() * 0.09;
    set(b.dust, s, Math.cos(t) * r, Math.sin(t) * r, gauss(rnd) * 0.008);
    b.dustFolder[s] = f >= 0 && counts[f] ? f : -1;
  }
  return done('cordes', b, { bow: 0.92, lift: 0, edgeGain: 1.15, dustGain: 1.2, nodeGain: 0.8 });
}

/* Ruban : toutes les notes à la suite sur une spirale, dossier après dossier. */
function ribbon(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members } = folderInfo(graph);
  const rnd = random(0x21b + N);
  const b = blank(N, F);
  const TURNS = 3.5;
  const point = (q: number, across: number): [number, number, number] => {
    const a = q * TAU * TURNS, r = 0.5 + 0.22 * Math.sin(q * Math.PI);
    return [Math.cos(a) * r, 0.95 - q * 1.9 + across, Math.sin(a) * r];
  };
  const owner: number[] = [];
  let k = 0;
  for (let f = 0; f < F; f++) {
    const from = k;
    for (const i of byDegree(graph, members[f])) { const [x, y, z] = point((k + 0.5) / N, ((k % 5) - 2) * 0.035); set(b.pos, i, x, y, z); owner.push(f); k++; }
    const [x, y, z] = point((from + k) / 2 / Math.max(1, N), 0.1);
    set(b.anchors, f, x * 1.3, y, z * 1.3);
  }
  for (let s = 0; s < DUST; s++) {
    const q = rnd();
    const edge = s % 3 === 0;
    const [x, y, z] = point(q, edge ? (rnd() < 0.5 ? -0.1 : 0.1) : (rnd() - 0.5) * 0.19);
    set(b.dust, s, x, y, z);
    const f = N ? owner[Math.min(N - 1, Math.floor(q * N))] : -1;
    b.dustFolder[s] = f >= 0 && counts[f] ? f : -1;
  }
  return done('ruban', b, { bow: 0.35, lift: 0, edgeGain: 0.35, dustGain: 1, nodeGain: 0.85 });
}

const FORMS: Record<FormMode, (graph: Graph) => Layout3D> = { spheres, coquilles: shells, mosaique: mosaic, roue: wheel, vagues: waves, cordes: chords, ruban: ribbon };
export const isForm = (mode: string): mode is FormMode => Object.prototype.hasOwnProperty.call(FORMS, mode);
export const formLayout = (mode: FormMode, graph: Graph): Layout3D => FORMS[mode](graph);
