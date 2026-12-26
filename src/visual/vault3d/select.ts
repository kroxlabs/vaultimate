/**
 * Vue 3D du vault : sélection, filtres, recherche, tailles et couleurs. Pur : aucune dépendance au DOM ni à three.
 * Les états sont écrits dans des tableaux typés fournis par l'appelant, pour ne rien allouer à chaque image.
 */
import type { Graph } from '../../core/graph';

/** État d'un point ou d'un lien, tel que le shader le lit. */
export const NORMAL = 0, DIMMED = 1, NEAR = 2, SELECTED = 3, HIDDEN = 4;

/** Voisins de chaque note, au format compact (CSR) : list[offsets[i] .. offsets[i+1]). */
export interface Adjacency { offsets: Int32Array; list: Int32Array }

export function adjacency(count: number, edges: readonly (readonly [number, number])[]): Adjacency {
  const deg = new Int32Array(count + 1);
  for (const [a, b] of edges) { if (a >= 0 && b >= 0 && a < count && b < count && a !== b) { deg[a]++; deg[b]++; } }
  const offsets = new Int32Array(count + 1);
  for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + deg[i];
  const fill = offsets.slice(0, count);
  const list = new Int32Array(offsets[count]);
  for (const [a, b] of edges) {
    if (a < 0 || b < 0 || a >= count || b >= count || a === b) continue;
    list[fill[a]++] = b; list[fill[b]++] = a;
  }
  return { offsets, list };
}

export const degreeOf = (adj: Adjacency, i: number): number => adj.offsets[i + 1] - adj.offsets[i];

/**
 * États des notes : une note sélectionnée, ses voisins mis en avant, le reste estompé ;
 * les notes des dossiers masqués disparaissent. `out` est réutilisé d'un appel à l'autre.
 */
export function nodeStates(folderOf: ArrayLike<number>, adj: Adjacency, selected: number, hidden: ArrayLike<number>, out: Uint8Array): Uint8Array {
  const n = folderOf.length;
  const base = selected >= 0 ? DIMMED : NORMAL;
  for (let i = 0; i < n; i++) out[i] = hidden[folderOf[i]] ? HIDDEN : base;
  if (selected >= 0 && selected < n) {
    for (let k = adj.offsets[selected]; k < adj.offsets[selected + 1]; k++) { const j = adj.list[k]; if (out[j] !== HIDDEN) out[j] = NEAR; }
    out[selected] = SELECTED;
  }
  return out;
}

/** États des liens, déduits de ceux des notes. */
export function edgeStates(edges: readonly (readonly [number, number])[], nodes: Uint8Array, selected: number, out: Uint8Array): Uint8Array {
  for (let e = 0; e < edges.length; e++) {
    const a = edges[e][0], b = edges[e][1];
    const sa = nodes[a], sb = nodes[b];
    if (sa === HIDDEN || sb === HIDDEN) out[e] = HIDDEN;
    else if (selected < 0) out[e] = NORMAL;
    else out[e] = a === selected || b === selected ? NEAR : DIMMED;
  }
  return out;
}

/** Texte comparable : minuscules, sans accents, espaces simples. */
export const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Recherche d'une note par son nom, puis par son chemin, puis par lettres dans l'ordre.
 * Rend les indices des meilleures notes, la plus pertinente d'abord.
 */
export function searchNotes(names: readonly string[], paths: readonly string[], query: string, limit = 8): number[] {
  const q = fold(query);
  if (!q) return [];
  const scored: [number, number, number][] = [];
  for (let i = 0; i < names.length; i++) {
    const name = fold(names[i]);
    let score = -1;
    if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (name.includes(` ${q}`) || name.includes(`-${q}`)) score = 2;
    else if (name.includes(q)) score = 3;
    else if (fold(paths[i] ?? '').includes(q)) score = 4;
    else if (subsequence(name, q)) score = 5;
    if (score >= 0) scored.push([score, name.length, i]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return scored.slice(0, limit).map((s) => s[2]);
}

function subsequence(text: string, q: string): boolean {
  if (q.length < 3) return false;
  let j = 0;
  for (let i = 0; i < text.length && j < q.length; i++) if (text[i] === q[j]) j++;
  return j === q.length;
}

/** Dossiers masqués : bascule d'un dossier, ou « seulement celui-ci » quand tous les autres sont visibles. */
export function toggleFolder(hidden: Uint8Array, folder: number): Uint8Array {
  const out = hidden.slice();
  out[folder] = out[folder] ? 0 : 1;
  return out;
}
export function soloFolder(hidden: Uint8Array, folder: number): Uint8Array {
  const out = new Uint8Array(hidden.length);
  const alreadySolo = hidden.every((h, i) => (i === folder ? h === 0 : h === 1));
  if (!alreadySolo) for (let i = 0; i < out.length; i++) out[i] = i === folder ? 0 : 1;
  return out;
}
export const visibleCount = (folderOf: ArrayLike<number>, hidden: ArrayLike<number>): number => {
  let c = 0;
  for (let i = 0; i < folderOf.length; i++) if (!hidden[folderOf[i]]) c++;
  return c;
};

/** Couleurs des dossiers : froides et franches, jamais orange ni rouge (réservés aux alertes). */
export const FOLDER_COLORS = ['#59d0ff', '#a48cff', '#3de6c3', '#6f9cff', '#e48cff', '#8ef0a0', '#4fc1d9', '#c7a9ff', '#7cf2e8', '#9fb5ff', '#f29cd6', '#b9f28e'];
export const NEUTRAL = '#cdd5e8';
export const ALERT = '#ff6a1f';
export const ALERT_HOT = '#ff2a24';
export const folderColor = (i: number): string => (i < 0 ? NEUTRAL : FOLDER_COLORS[i % FOLDER_COLORS.length]);

export function hexRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/** Diamètre d'une note, en unités du monde : plus le vault est grand, plus les points sont fins ; les notes très liées grossissent. */
export function nodeSize(degree: number, count: number): number {
  const base = 2.7 * Math.min(1.5, Math.max(0.42, Math.sqrt(400 / Math.max(1, count))));
  return base * (1 + 0.38 * Math.sqrt(Math.min(degree, 400)));
}

/** Opacité de base des liens : on en voit moins quand il y en a beaucoup. */
export const edgeAlpha = (edgeCount: number): number => Math.min(0.4, Math.max(0.035, 0.3 / Math.sqrt(Math.max(1, edgeCount) / 150)));

/** Liens rangés du plus important au moins important (somme des degrés), pour couper la queue quand le budget est dépassé. */
export function edgeOrder(edges: readonly (readonly [number, number])[], degree: ArrayLike<number>): Int32Array {
  const idx = new Int32Array(edges.length);
  const w = new Float64Array(edges.length);
  for (let e = 0; e < edges.length; e++) { idx[e] = e; w[e] = Math.min(degree[edges[e][0]], degree[edges[e][1]]) * 1e6 + degree[edges[e][0]] + degree[edges[e][1]]; }
  return idx.sort((a, b) => w[b] - w[a] || a - b);
}

/** Nombre de segments d'un filament et nombre de liens dessinés, selon le budget de sommets. */
export function edgeBudget(edgeCount: number, maxVertices = 240000): { segments: number; drawn: number } {
  if (edgeCount === 0) return { segments: 1, drawn: 0 };
  const segments = Math.max(1, Math.min(10, Math.floor(maxVertices / (edgeCount * 2))));
  return { segments, drawn: Math.min(edgeCount, Math.floor(maxVertices / (segments * 2))) };
}

/** Centre et rayon d'un groupe de notes : pour cadrer la caméra sur une note et ses voisins. */
export function framing(pos: Float32Array, indices: readonly number[]): { center: [number, number, number]; radius: number } {
  if (!indices.length) return { center: [0, 0, 0], radius: 1 };
  let x = 0, y = 0, z = 0;
  for (const i of indices) { x += pos[i * 3]; y += pos[i * 3 + 1]; z += pos[i * 3 + 2]; }
  x /= indices.length; y /= indices.length; z /= indices.length;
  let r = 0;
  for (const i of indices) r = Math.max(r, Math.hypot(pos[i * 3] - x, pos[i * 3 + 1] - y, pos[i * 3 + 2] - z));
  return { center: [x, y, z], radius: r };
}

/** Voisins d'une note, les plus liés d'abord. */
export function neighboursOf(adj: Adjacency, i: number, degree: ArrayLike<number>, limit = 12): number[] {
  const out: number[] = [];
  for (let k = adj.offsets[i]; k < adj.offsets[i + 1]; k++) out.push(adj.list[k]);
  return out.sort((a, b) => degree[b] - degree[a] || a - b).slice(0, limit);
}

/** Note en alerte : un conflit de faits ou un point à corriger. */
export const alertOf = (graph: Graph, i: number): boolean => graph.nodes[i].issues.length > 0;
