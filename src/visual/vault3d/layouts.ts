/**
 * Vue 3D du vault : les dispositions. Une même donnée (notes, liens, dossiers) prend douze formes, dont cinq ici (les autres dans forms.ts) :
 * Cerveau (dossiers = lobes), Réseau (forces), Galaxie (dossiers = bras), Constellation (un amas par dossier)
 * et Chronologie (le temps en abscisse, un couloir par dossier).
 *
 * Chaque disposition rend les positions des notes, une « poussière » décorative de taille fixe qui dessine la forme
 * (même nombre de grains d'une forme à l'autre, pour pouvoir fondre l'une dans l'autre) et l'ancre de chaque dossier.
 * Pur et déterministe : même vault, même dessin.
 */
import type { Graph } from '../../core/graph';
import { random } from '../shapes';
import { adjacency, type Adjacency } from './select';
import { formLayout, isForm, type FormMode } from './forms';

export type Mode3D = 'cerveau' | 'reseau' | 'galaxie' | 'constellation' | 'chronologie' | FormMode;
export const MODES: { id: Mode3D; label: string; hint: string }[] = [
  { id: 'cerveau', label: 'Cerveau', hint: 'Le vault en cerveau : un lobe par dossier, les liens en filaments' },
  { id: 'reseau', label: 'Réseau', hint: 'Disposition par forces : les notes liées se rapprochent' },
  { id: 'galaxie', label: 'Galaxie', hint: 'Un bras par dossier, les notes les plus liées au cœur' },
  { id: 'constellation', label: 'Constellation', hint: 'Un amas par dossier, les notes centrales au milieu' },
  { id: 'chronologie', label: 'Chronologie', hint: 'Le temps de gauche à droite, un couloir par dossier' },
  { id: 'spheres', label: 'Sphères', hint: 'Une bulle par dossier, d’autant plus grosse qu’il a de notes' },
  { id: 'coquilles', label: 'Coquilles', hint: 'Les notes les plus liées au centre, les isolées en surface' },
  { id: 'mosaique', label: 'Mosaïque', hint: 'À plat : la place de chaque dossier dans le vault' },
  { id: 'roue', label: 'Roue', hint: 'Le temps tourne comme sur un cadran, un anneau par dossier' },
  { id: 'vagues', label: 'Vagues', hint: 'Les périodes actives de chaque dossier, en reliefs' },
  { id: 'cordes', label: 'Cordes', hint: 'Les dossiers en cercle : on voit qui est lié à qui' },
  { id: 'ruban', label: 'Ruban', hint: 'Toutes les notes sur une spirale, dossier après dossier' },
];
export const isMode = (s: unknown): s is Mode3D => MODES.some((m) => m.id === s);

/** Rayon du monde : toutes les formes tiennent à peu près dans une sphère de ce rayon. */
export const WORLD = 100;
/** Grains de poussière par forme (constant, pour le fondu). */
export const DUST = 14000;

export interface Tick { x: number; y: number; label: string }
export interface Layout3D {
  mode: Mode3D;
  /** Positions des notes, x y z à la suite. */
  pos: Float32Array;
  dust: Float32Array;
  /** Dossier de chaque grain (-1 : neutre). */
  dustFolder: Int16Array;
  /** Point d'accroche de l'étiquette de chaque dossier. */
  anchors: Float32Array;
  /** Courbure des filaments : vers le centre (bow) et vers le haut (lift). */
  bow: number;
  lift: number;
  /** Intensité des liens et de la poussière propre à la forme. */
  edgeGain: number;
  dustGain: number;
  /** Taille des notes propre à la forme (le cerveau les veut plus fines, pour laisser voir les plis). */
  nodeGain: number;
  /** Graduations de la chronologie. */
  ticks: Tick[];
  /** Ancre de l'amas « sans date » de la chronologie, s'il existe. */
  undated: [number, number, number] | null;
}

export const TAU = Math.PI * 2;
export function gauss(r: () => number): number {
  const u = Math.max(1e-9, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * r());
}

/* ---------------- Forme du cerveau ---------------- */

interface Ell { cx: number; cy: number; cz: number; rx: number; ry: number; rz: number; ryLow?: number; kind: 'hemi' | 'temporal' | 'cerebellum' | 'stem' }
const PARTS: Ell[] = [];
for (const s of [-1, 1]) {
  PARTS.push({ kind: 'hemi', cx: s * 0.33, cy: 0.06, cz: 0, rx: 0.6, ry: 0.74, ryLow: 0.36, rz: 1 });
  PARTS.push({ kind: 'temporal', cx: s * 0.52, cy: -0.3, cz: 0.16, rx: 0.3, ry: 0.27, rz: 0.52 });
  PARTS.push({ kind: 'cerebellum', cx: s * 0.22, cy: -0.46, cz: -0.62, rx: 0.36, ry: 0.24, rz: 0.3 });
}
PARTS.push({ kind: 'stem', cx: 0, cy: -0.72, cz: -0.28, rx: 0.12, ry: 0.36, rz: 0.13 });

function ellDepth(e: Ell, x: number, y: number, z: number): number {
  let ry = y < e.cy && e.ryLow ? e.ryLow : e.ry;
  let rx = e.rx;
  if (e.kind === 'hemi') {
    // Le front est plus étroit, l'arrière (occipital) plus bas.
    rx *= 1 - 0.13 * Math.max(0, z);
    if (y > e.cy) ry *= 1 - 0.16 * Math.max(0, -z);
  }
  const dx = (x - e.cx) / rx, dy = (y - e.cy) / ry, dz = (z - e.cz) / e.rz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Profondeur dans le cerveau (coordonnées unité) : moins de 1 dedans, 1 sur la surface.
 * Trois sillons creusent la forme : la scissure entre les hémisphères, la scissure latérale au-dessus du lobe temporal,
 * et le pli entre le cerveau et le cervelet.
 */
export function brainDepth(x: number, y: number, z: number, cortexOnly = false): number {
  let d = Infinity, hemi = Infinity, temporal = Infinity, cereb = Infinity;
  for (const p of PARTS) {
    if (cortexOnly && p.kind === 'stem') continue;
    const v = ellDepth(p, x, y, z);
    d = Math.min(d, v);
    if (p.kind === 'hemi') hemi = Math.min(hemi, v); else if (p.kind === 'temporal') temporal = Math.min(temporal, v); else if (p.kind === 'cerebellum') cereb = Math.min(cereb, v);
  }
  if (y > -0.2 && Math.abs(x) < 0.028 + 0.05 * Math.max(0, y + 0.2) && z > -0.95) d = Math.max(d, 1.02);
  if (temporal < 1 && hemi > 0.9 && hemi < 1.06 && z > -0.25) d = Math.max(d, 1.02);
  if (cereb < 1 && hemi > 0.9 && hemi < 1.05) d = Math.max(d, 1.02);
  return d;
}

/** Surface plissée : une gyroïde coupée par la coquille, qui dessine des circonvolutions. */
const gyroid = (x: number, y: number, z: number, f: number): number =>
  Math.sin(f * x) * Math.cos(f * y) + Math.sin(f * y) * Math.cos(f * z) + Math.sin(f * z) * Math.cos(f * x);

/** Clé d'ordre des places : un tour autour de l'axe gauche-droite, en partant du bas de la nuque. */
function lobeKey(x: number, y: number, z: number, split: boolean): number {
  let a = Math.atan2(y, z) + 0.75 * Math.PI;
  a = ((a % TAU) + TAU) % TAU;
  return split ? (x < 0 ? 0 : 1) + a / TAU : a / TAU;
}

/** Ordre de parcours d'un dossier : en largeur depuis la note la plus liée, pour que les voisines prennent des places voisines. */
function bfsOrder(members: number[], adj: Adjacency, folderOf: ArrayLike<number>, f: number): number[] {
  const deg = (i: number): number => adj.offsets[i + 1] - adj.offsets[i];
  const sorted = members.slice().sort((a, b) => deg(b) - deg(a) || a - b);
  const seen = new Set<number>(); const out: number[] = [];
  for (const s of sorted) {
    if (seen.has(s)) continue;
    seen.add(s); const q = [s];
    for (let h = 0; h < q.length; h++) {
      const i = q[h]; out.push(i);
      for (let k = adj.offsets[i]; k < adj.offsets[i + 1]; k++) { const j = adj.list[k]; if (!seen.has(j) && folderOf[j] === f) { seen.add(j); q.push(j); } }
    }
  }
  return out;
}

export function folderInfo(graph: Graph): { F: number; counts: number[]; members: number[][]; folderOf: Int32Array } {
  const F = Math.max(1, graph.folders.length);
  const members: number[][] = Array.from({ length: F }, () => []);
  const folderOf = new Int32Array(graph.nodes.length);
  graph.nodes.forEach((n, i) => { const f = Math.min(F - 1, Math.max(0, n.folder)); folderOf[i] = f; members[f].push(i); });
  return { F, counts: members.map((m) => m.length), members, folderOf };
}

function brainLayout(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members, folderOf } = folderInfo(graph);
  const adj = adjacency(N, graph.edges);
  const rnd = random(0xb4a1 + N * 7 + graph.edges.length);
  const split = F > 7;
  // Places candidates dans l'épaisseur du cortex, rangées autour du cerveau.
  const S = Math.max(1600, N * 3);
  const cand = new Float32Array(S * 3); const key = new Float64Array(S);
  for (let s = 0; s < S;) {
    const x = rnd() * 2 - 1, y = rnd() * 1.7 - 0.85, z = rnd() * 2.1 - 1.05;
    const d = brainDepth(x, y, z, true);
    if (d < 0.35 || d > 0.88) continue;
    cand[s * 3] = x; cand[s * 3 + 1] = y; cand[s * 3 + 2] = z; key[s] = lobeKey(x, y, z, split); s++;
  }
  const order = new Int32Array(S).map((_, i) => i).sort((a, b) => key[a] - key[b]);
  const sortedKeys = new Float64Array(S); for (let i = 0; i < S; i++) sortedKeys[i] = key[order[i]];
  const cum = [0]; for (let f = 0; f < F; f++) cum.push(cum[f] + counts[f] / Math.max(1, N));
  const pos = new Float32Array(N * 3); const anchor = new Float32Array(N * 3);
  for (let f = 0; f < F; f++) {
    const m = counts[f]; if (!m) continue;
    const lo = Math.floor(cum[f] * S), hi = Math.max(lo + 1, Math.floor(cum[f + 1] * S));
    const seq = bfsOrder(members[f], adj, folderOf, f);
    // Les places du lobe, réparties à pas réguliers, puis rangées de la plus profonde à la plus superficielle par tranche.
    for (let k = 0; k < m; k++) {
      const c = order[Math.min(S - 1, lo + Math.floor(((k + rnd() * 0.9) * (hi - lo)) / m))];
      const i = seq[k];
      for (let a = 0; a < 3; a++) { pos[i * 3 + a] = cand[c * 3 + a]; anchor[i * 3 + a] = cand[c * 3 + a]; }
    }
  }
  // Les notes liées se rapprochent un peu, sans quitter leur lobe.
  const tmp = new Float32Array(N * 3);
  for (let it = 0; it < 4; it++) {
    for (let i = 0; i < N; i++) {
      const d = adj.offsets[i + 1] - adj.offsets[i];
      if (!d) { for (let a = 0; a < 3; a++) tmp[i * 3 + a] = anchor[i * 3 + a]; continue; }
      let mx = 0, my = 0, mz = 0;
      for (let k = adj.offsets[i]; k < adj.offsets[i + 1]; k++) { const j = adj.list[k]; mx += pos[j * 3]; my += pos[j * 3 + 1]; mz += pos[j * 3 + 2]; }
      const w = Math.min(0.35, 0.12 * Math.sqrt(d));
      tmp[i * 3] = anchor[i * 3] * (1 - w) + (mx / d) * w;
      tmp[i * 3 + 1] = anchor[i * 3 + 1] * (1 - w) + (my / d) * w;
      tmp[i * 3 + 2] = anchor[i * 3 + 2] * (1 - w) + (mz / d) * w;
    }
    for (let i = 0; i < N; i++) {
      let x = tmp[i * 3], y = tmp[i * 3 + 1], z = tmp[i * 3 + 2];
      // Rester dans le cortex et hors de la scissure.
      const cx = x < 0 ? -0.33 : 0.33;
      for (let g = 0; g < 8 && brainDepth(x, y, z, true) > 0.93; g++) { x = cx + (x - cx) * 0.94; y *= 0.94; z *= 0.94; }
      if (Math.abs(x) < 0.08) x = x < 0 ? -0.08 : 0.08;
      // Rien n'est parvenu à la ramener : la note reprend sa place d'origine, dans le cortex par construction.
      if (brainDepth(x, y, z, true) > 0.93) { x = anchor[i * 3]; y = anchor[i * 3 + 1]; z = anchor[i * 3 + 2]; }
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    }
  }
  // Poussière : la surface plissée, colorée comme le lobe qu'elle recouvre.
  const dust = new Float32Array(DUST * 3); const dustFolder = new Int16Array(DUST);
  const folderAt = (x: number, y: number, z: number): number => {
    const k = lobeKey(x, y, z, split);
    let lo = 0, hi = S;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedKeys[mid] < k) lo = mid + 1; else hi = mid; }
    const q = lo / S;
    for (let f = 0; f < F; f++) if (q < cum[f + 1] && counts[f]) return f;
    return F - 1;
  };
  for (let s = 0; s < DUST;) {
    const x = rnd() * 2 - 1, y = rnd() * 1.75 - 1.15, z = rnd() * 2.1 - 1.05;
    const d = brainDepth(x, y, z);
    const kind = s % 10;
    if (kind < 8) { if (d < 0.95 || d > 1.0 || Math.abs(gyroid(x, y, z, 12)) > 0.2) continue; } // plis
    else if (d < 0.55 || d > 1.0) continue; // épaisseur
    const cortex = brainDepth(x, y, z, true) <= 1.0;
    dust[s * 3] = x; dust[s * 3 + 1] = y; dust[s * 3 + 2] = z;
    dustFolder[s] = cortex && N ? folderAt(x, y, z) : -1; s++;
  }
  // Étiquettes : au-dessus du lobe, juste hors de la surface.
  const anchors = new Float32Array(F * 3);
  for (let f = 0; f < F; f++) {
    let x = 0, y = 0, z = 0; const m = members[f];
    for (const i of m) { x += pos[i * 3]; y += pos[i * 3 + 1]; z += pos[i * 3 + 2]; }
    if (m.length) { x /= m.length; y /= m.length; z /= m.length; }
    const len = Math.hypot(x, y * 1.2, z) || 1;
    let t = 0.2; const ux = x / len, uy = y / len, uz = z / len;
    while (t < 2.5 && brainDepth(ux * t, uy * t, uz * t) < 1.12) t += 0.03;
    anchors[f * 3] = ux * t; anchors[f * 3 + 1] = uy * t; anchors[f * 3 + 2] = uz * t;
  }
  return finish({ mode: 'cerveau', pos, dust, dustFolder, anchors, bow: 0.3, lift: 0, edgeGain: 0.8, dustGain: 2.1, nodeGain: 0.72, ticks: [], undated: null }, WORLD * 0.95);
}

/* ---------------- Galaxie ---------------- */

function galaxyLayout(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members } = folderInfo(graph);
  const rnd = random(0x6a1a + N);
  const arms = Math.max(2, Math.min(F, 6));
  const twist = 4.2;
  const pos = new Float32Array(N * 3);
  const degs = graph.nodes.map((n) => n.degree);
  const hubCut = N > 30 ? [...degs].sort((a, b) => b - a)[Math.max(0, Math.ceil(N * 0.015) - 1)] : Infinity;
  const armAngle = (f: number): number => (f % arms) * (TAU / arms) + Math.floor(f / arms) * 0.3;
  for (let f = 0; f < F; f++) {
    const m = members[f].slice().sort((a, b) => degs[b] - degs[a] || a - b);
    m.forEach((i, k) => {
      if (degs[i] >= hubCut && degs[i] > 2) {
        const r = 0.1 * Math.cbrt(rnd()); const u = rnd() * 2 - 1, a = rnd() * TAU, s = Math.sqrt(1 - u * u);
        pos[i * 3] = r * s * Math.cos(a); pos[i * 3 + 1] = r * u * 0.7; pos[i * 3 + 2] = r * s * Math.sin(a); return;
      }
      const u = (k + 0.5) / m.length;
      const r = 0.12 + 0.88 * Math.pow(u, 0.75);
      const th = armAngle(f) + twist * r + gauss(rnd) * 0.07 * (0.6 + r);
      const rr = r * (1 + gauss(rnd) * 0.04);
      pos[i * 3] = rr * Math.cos(th); pos[i * 3 + 1] = gauss(rnd) * 0.035 * (1.3 - r); pos[i * 3 + 2] = rr * Math.sin(th);
    });
  }
  const dust = new Float32Array(DUST * 3); const dustFolder = new Int16Array(DUST);
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  for (let s = 0; s < DUST; s++) {
    const kind = rnd();
    let x: number, y: number, z: number, f = -1;
    if (kind < 0.82) {
      let pick = rnd() * total; f = 0;
      while (f < F - 1 && pick >= counts[f]) { pick -= counts[f]; f++; }
      if (!counts[f]) f = -1;
      const r = 0.06 + 0.98 * Math.pow(rnd(), 0.85);
      const th = armAngle(Math.max(0, f)) + twist * r + gauss(rnd) * 0.1 * (0.5 + r);
      x = r * Math.cos(th); z = r * Math.sin(th); y = gauss(rnd) * 0.02 * (1.4 - r);
    } else if (kind < 0.89) {
      const r = Math.abs(gauss(rnd)) * 0.13; const u = rnd() * 2 - 1, a = rnd() * TAU, sq = Math.sqrt(1 - u * u);
      x = r * sq * Math.cos(a); y = r * u * 0.6; z = r * sq * Math.sin(a);
    } else {
      const r = Math.sqrt(rnd()) * 1.25, a = rnd() * TAU;
      x = r * Math.cos(a); z = r * Math.sin(a); y = gauss(rnd) * 0.05;
    }
    dust[s * 3] = x; dust[s * 3 + 1] = y; dust[s * 3 + 2] = z; dustFolder[s] = f;
  }
  const anchors = new Float32Array(F * 3);
  for (let f = 0; f < F; f++) { const r = 0.98, th = armAngle(f) + twist * r; anchors[f * 3] = r * Math.cos(th) * 1.08; anchors[f * 3 + 1] = 0.06; anchors[f * 3 + 2] = r * Math.sin(th) * 1.08; }
  return finish({ mode: 'galaxie', pos, dust, dustFolder, anchors, bow: 0.2, lift: 0, edgeGain: 0.45, dustGain: 1.1, nodeGain: 1, ticks: [], undated: null }, WORLD * 1.25);
}

/* ---------------- Constellation par dossier ---------------- */

export function fib(i: number, n: number): [number, number, number] {
  const y = n <= 1 ? 0 : 1 - (2 * (i + 0.5)) / n;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const a = i * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(a), y, r * Math.sin(a)];
}

function constellationLayout(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, counts, members } = folderInfo(graph);
  const rnd = random(0xc0517 + N);
  const maxCount = Math.max(1, ...counts);
  const rmax = F <= 1 ? 0.9 : Math.min(0.42, 1.15 / Math.sqrt(F));
  const centres: [number, number, number][] = [];
  for (let f = 0; f < F; f++) {
    if (F === 1) { centres.push([0, 0, 0]); continue; }
    // Les gros dossiers au milieu d'une bande inclinée, les petits autour.
    const [x, y, z] = fib(f, F);
    centres.push([x, y * 0.55, z]);
  }
  const radius = counts.map((c) => Math.max(0.07, rmax * Math.cbrt(c / maxCount)));
  const pos = new Float32Array(N * 3);
  const degs = graph.nodes.map((n) => n.degree);
  for (let f = 0; f < F; f++) {
    const m = members[f].slice().sort((a, b) => degs[b] - degs[a] || a - b);
    m.forEach((i, k) => {
      const [dx, dy, dz] = fib(k, m.length);
      const r = radius[f] * Math.cbrt((k + 0.5) / m.length) * (0.92 + rnd() * 0.16);
      pos[i * 3] = centres[f][0] + dx * r; pos[i * 3 + 1] = centres[f][1] + dy * r; pos[i * 3 + 2] = centres[f][2] + dz * r;
    });
  }
  const dust = new Float32Array(DUST * 3); const dustFolder = new Int16Array(DUST);
  const share = counts.map((c) => Math.pow(c, 0.6)); const tot = share.reduce((a, b) => a + b, 0) || 1;
  for (let s = 0; s < DUST; s++) {
    if (s % 9 === 0 || !N) { // champ d'étoiles entre les amas
      const [x, y, z] = fib(s, DUST); const r = 0.3 + rnd() * 1.1;
      dust[s * 3] = x * r; dust[s * 3 + 1] = y * r * 0.6; dust[s * 3 + 2] = z * r; dustFolder[s] = -1; continue;
    }
    let pick = rnd() * tot, f = 0;
    while (f < F - 1 && pick >= share[f]) { pick -= share[f]; f++; }
    const u = rnd() * 2 - 1, a = rnd() * TAU, sq = Math.sqrt(1 - u * u);
    const shell = rnd() < 0.62;
    const r = radius[f] * (shell ? 1.22 + gauss(rnd) * 0.03 : Math.abs(gauss(rnd)) * 0.7);
    dust[s * 3] = centres[f][0] + sq * Math.cos(a) * r; dust[s * 3 + 1] = centres[f][1] + u * r; dust[s * 3 + 2] = centres[f][2] + sq * Math.sin(a) * r;
    dustFolder[s] = counts[f] ? f : -1;
  }
  const anchors = new Float32Array(F * 3);
  for (let f = 0; f < F; f++) { anchors[f * 3] = centres[f][0]; anchors[f * 3 + 1] = centres[f][1] + radius[f] * 1.3 + 0.04; anchors[f * 3 + 2] = centres[f][2]; }
  return finish({ mode: 'constellation', pos, dust, dustFolder, anchors, bow: 0.18, lift: 0, edgeGain: 1, dustGain: 1, nodeGain: 1, ticks: [], undated: null }, WORLD * 1.05);
}

/* ---------------- Chronologie ---------------- */

const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

/** Graduations mensuelles lisibles entre deux dates (au plus `max`), en français. */
export function timeTicks(t0: number, t1: number, max = 8): { t: number; label: string }[] {
  if (!(t1 >= t0)) return [];
  const a = new Date(t0), b = new Date(t1);
  const m0 = a.getUTCFullYear() * 12 + a.getUTCMonth(), m1 = b.getUTCFullYear() * 12 + b.getUTCMonth();
  const span = m1 - m0 + 1;
  const step = [1, 2, 3, 6, 12, 24, 60, 120].find((s) => Math.ceil(span / s) <= max) ?? 120;
  const out: { t: number; label: string }[] = [];
  for (let m = Math.ceil(m0 / step) * step; m <= m1 + 1; m += step) {
    const t = Date.UTC(Math.floor(m / 12), m % 12, 1);
    if (t < t0 - 1 || t > t1 + 1) continue;
    out.push({ t, label: step >= 12 ? String(Math.floor(m / 12)) : `${MOIS[m % 12]} ${Math.floor(m / 12)}` });
  }
  return out;
}

/** Date d'une note : propriété `date:`, sinon une date AAAA-MM-JJ dans le chemin, sinon une date JJ/MM/AAAA dans le texte. */
export function noteDate(path: string, text = ''): number | null {
  // Seuls l'en-tête et le début du texte sont lus : le calcul reste léger sur un grand vault.
  const end = text.startsWith('---\n') ? text.indexOf('\n---', 4) : -1;
  const fm = end > 0 ? /^date:\s*["']?(\d{4})-(\d{2})-(\d{2})/m.exec(text.slice(4, end)) : null;
  const p = /(\d{4})-(\d{2})-(\d{2})/.exec(path);
  const t = /\b(\d{2})\/(\d{2})\/(\d{4})\b/.exec(text.slice(0, 3000));
  const ok = (y: number, m: number, d: number): number | null => (y > 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? Date.UTC(y, m - 1, d) : null);
  if (fm) return ok(+fm[1], +fm[2], +fm[3]);
  if (p) return ok(+p[1], +p[2], +p[3]);
  if (t) return ok(+t[3], +t[2], +t[1]);
  return null;
}

function timelineLayout(graph: Graph): Layout3D {
  const N = graph.nodes.length;
  const { F, members } = folderInfo(graph);
  const rnd = random(0x7135 + N);
  const dates = graph.nodes.map((n) => n.mtime ?? n.ctime ?? null);
  const dated = dates.filter((d): d is number => d !== null && Number.isFinite(d));
  let t0 = dated.length ? Math.min(...dated) : 0, t1 = dated.length ? Math.max(...dated) : 1;
  if (t1 - t0 < 30 * 86400000) { const mid = (t0 + t1) / 2; t0 = mid - 15 * 86400000; t1 = mid + 15 * 86400000; }
  const X0 = -1.25, X1 = 1.25;
  const xOf = (t: number): number => X0 + ((t - t0) / (t1 - t0)) * (X1 - X0);
  // Un couloir par dossier, empilés comme les lignes d'un planning, légèrement décalés en profondeur.
  const gap = F <= 1 ? 0 : Math.min(0.16, 0.9 / (F - 1));
  const lane = (f: number): [number, number] => [((F - 1) / 2 - f) * gap, (f % 2 ? -1 : 1) * gap * 0.35];
  const L = ((F - 1) / 2) * gap;
  const pos = new Float32Array(N * 3);
  let undatedCount = 0;
  for (let f = 0; f < F; f++) {
    const [ly, lz] = lane(f);
    for (const i of members[f]) {
      const d = dates[i];
      if (d === null || !Number.isFinite(d)) {
        undatedCount++;
        const u = rnd() * 2 - 1, a = rnd() * TAU, sq = Math.sqrt(1 - u * u), r = 0.2 * Math.cbrt(rnd());
        pos[i * 3] = -1.62 + sq * Math.cos(a) * r; pos[i * 3 + 1] = ly * 0.6 + u * r * 0.6; pos[i * 3 + 2] = lz + sq * Math.sin(a) * r;
        continue;
      }
      pos[i * 3] = xOf(d) + gauss(rnd) * 0.008;
      pos[i * 3 + 1] = ly + gauss(rnd) * gap * 0.16; pos[i * 3 + 2] = lz + gauss(rnd) * 0.05;
    }
  }
  const ticks = dated.length ? timeTicks(t0, t1, 8) : [];
  const dust = new Float32Array(DUST * 3); const dustFolder = new Int16Array(DUST);
  for (let s = 0; s < DUST; s++) {
    const kind = rnd();
    let x: number, y: number, z: number, f = -1;
    if (kind < 0.12) { x = X0 - 0.04 + rnd() * (X1 - X0 + 0.08); y = -L - 0.16 + gauss(rnd) * 0.004; z = gauss(rnd) * 0.004; } // axe du temps
    else if (kind < 0.8) { f = Math.floor(rnd() * F); const [ly, lz] = lane(f); x = X0 + rnd() * (X1 - X0); y = ly + gauss(rnd) * gap * 0.12; z = lz + gauss(rnd) * 0.025; if (!members[f].length) f = -1; }
    else if (ticks.length) { const tk = ticks[Math.floor(rnd() * ticks.length)]; x = xOf(tk.t) + gauss(rnd) * 0.002; y = -L - 0.16 + rnd() * (2 * L + 0.3); z = gauss(rnd) * 0.004; } // graduations verticales
    else { x = X0 + rnd() * (X1 - X0); y = -L - 0.16; z = 0; }
    dust[s * 3] = x; dust[s * 3 + 1] = y; dust[s * 3 + 2] = z; dustFolder[s] = f;
  }
  const anchors = new Float32Array(F * 3);
  for (let f = 0; f < F; f++) { const [ly, lz] = lane(f); anchors[f * 3] = X1 + 0.14; anchors[f * 3 + 1] = ly; anchors[f * 3 + 2] = lz; }
  const out: Layout3D = { mode: 'chronologie', pos, dust, dustFolder, anchors, bow: 0, lift: 0.12, edgeGain: 0.55, dustGain: 0.9, nodeGain: 1, ticks: ticks.map((t) => ({ x: xOf(t.t), label: t.label, y: -L - 0.22 })), undated: undatedCount ? [-1.62, -L - 0.22, 0] : null };
  return scaleLayout(out, WORLD);
}

/* ---------------- Réseau (forces) ---------------- */

/** Réseau : les positions viennent du calcul par forces (src/visual/force) ; on les cadre et on habille. */
export function networkFrom(graph: Graph, raw: Float32Array): Layout3D {
  const N = graph.nodes.length;
  const { F, members } = folderInfo(graph);
  const pos = raw.slice(0, N * 3);
  normalise(pos, 1);
  const rnd = random(0x2e5 + N);
  const dust = new Float32Array(DUST * 3); const dustFolder = new Int16Array(DUST);
  for (let s = 0; s < DUST; s++) {
    if (!N || s % 5 === 0) { const [x, y, z] = fib(s, DUST); const r = 0.35 + rnd() * 1.0; dust[s * 3] = x * r; dust[s * 3 + 1] = y * r; dust[s * 3 + 2] = z * r; dustFolder[s] = -1; continue; }
    const i = Math.floor(rnd() * N);
    dust[s * 3] = pos[i * 3] + gauss(rnd) * 0.05; dust[s * 3 + 1] = pos[i * 3 + 1] + gauss(rnd) * 0.05; dust[s * 3 + 2] = pos[i * 3 + 2] + gauss(rnd) * 0.05;
    dustFolder[s] = graph.nodes[i].folder;
  }
  const anchors = new Float32Array(F * 3);
  for (let f = 0; f < F; f++) {
    let x = 0, y = 0, z = 0, top = -Infinity; const m = members[f];
    for (const i of m) { x += pos[i * 3]; y += pos[i * 3 + 1]; z += pos[i * 3 + 2]; top = Math.max(top, pos[i * 3 + 1]); }
    if (m.length) { x /= m.length; z /= m.length; y = Math.min(top, y / m.length + 0.2) + 0.05; }
    anchors[f * 3] = x; anchors[f * 3 + 1] = y; anchors[f * 3 + 2] = z;
  }
  return scaleLayout({ mode: 'reseau', pos, dust, dustFolder, anchors, bow: 0.12, lift: 0, edgeGain: 1, dustGain: 1, nodeGain: 1, ticks: [], undated: null }, WORLD);
}

/** Recentre et met à l'échelle : 96 % des points dans la sphère de rayon `radius`. */
export function normalise(pos: Float32Array, radius: number): void {
  const n = pos.length / 3; if (!n) return;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += pos[i * 3]; cy += pos[i * 3 + 1]; cz += pos[i * 3 + 2]; }
  cx /= n; cy /= n; cz /= n;
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) { pos[i * 3] -= cx; pos[i * 3 + 1] -= cy; pos[i * 3 + 2] -= cz; d[i] = Math.hypot(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
  d.sort();
  const r = d[Math.min(n - 1, Math.floor(n * 0.96))] || 1;
  for (let i = 0; i < pos.length; i++) pos[i] *= radius / r;
}

export function scaleLayout(l: Layout3D, k: number): Layout3D {
  for (const arr of [l.pos, l.dust, l.anchors]) for (let i = 0; i < arr.length; i++) arr[i] *= k;
  l.ticks = l.ticks.map((t) => ({ x: t.x * k, y: t.y * k, label: t.label }));
  if (l.undated) l.undated = [l.undated[0] * k, l.undated[1] * k, l.undated[2] * k];
  return l;
}
const finish = scaleLayout;

/** Disposition synchrone d'une forme. Le réseau, plus coûteux, passe par `networkFrom` après le calcul par forces. */
export function layout3D(mode: Exclude<Mode3D, 'reseau'>, graph: Graph): Layout3D {
  if (mode === 'galaxie') return galaxyLayout(graph);
  if (mode === 'constellation') return constellationLayout(graph);
  if (mode === 'chronologie') return timelineLayout(graph);
  if (isForm(mode)) return formLayout(mode, graph);
  return brainLayout(graph);
}
