/**
 * Forme « Réseau » : disposition par forces en trois dimensions. Les notes liées se rapprochent,
 * chaque dossier garde son coin. La répulsion est approchée par un octree (Barnes-Hut).
 *
 * Déterministe : le départ ne dépend que des chemins des notes, et le découpage en tranches ne change
 * rien au calcul. Même vault, même dessin. Aucune dépendance à Obsidian ni au DOM.
 */
import { Graph } from '../core/graph';
import { random } from './shapes';

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Notes traitées entre deux contrôles de l'échéance. */
const BATCH = 200;
const LEAF = 8;
const MAX_DEPTH = 18;

export function hashText(text: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h >>> 0;
}

/** Empreinte de la structure : le dessin ne change que si les notes, les dossiers ou les liens changent. */
export function structureKey(graph: Graph): string {
  let h = 2166136261;
  for (const node of graph.nodes) h = hashText(`${node.path}\u0000${node.folder}\u0001`, h);
  let e = h;
  for (const [a, b] of graph.edges) e = Math.imul((e ^ a) >>> 0, 16777619) ^ Math.imul(b + 0x9e3779b9, 2654435761);
  return `${graph.nodes.length}:${graph.edges.length}:${h}:${e >>> 0}`;
}

/** Réglages du calcul selon la taille : au-delà, moins de passes et une approximation plus large. */
export function layoutPlan(count: number): { iterations: number; theta: number } {
  // Le départ est déjà proche du résultat : les passes l'affinent, et il en faut moins quand le vault grossit.
  if (count <= 1000) return { iterations: 220, theta: 0.85 };
  if (count <= 2500) return { iterations: 120, theta: 1.05 };
  if (count <= 6000) return { iterations: 70, theta: 1.2 };
  if (count <= 12000) return { iterations: 55, theta: 1.3 };
  return { iterations: 40, theta: 1.4 };
}

class Octree {
  private capacity = 0;
  private used = 0;
  private cx!: Float64Array;
  private cy!: Float64Array;
  private cz!: Float64Array;
  private half!: Float64Array;
  private mass!: Int32Array;
  private sx!: Float64Array;
  private sy!: Float64Array;
  private sz!: Float64Array;
  /** Premier des huit enfants, ou -1 pour une feuille. */
  private child!: Int32Array;
  /** Premier point d'une feuille ; la suite est chaînée par `next`. */
  private head!: Int32Array;
  private next: Int32Array;
  private stack = new Int32Array(512);
  private pos: Float64Array = new Float64Array(0);

  constructor(points: number) {
    this.next = new Int32Array(points);
    this.grow(Math.max(64, points * 2));
  }

  private grow(capacity: number): void {
    const copy = <T extends Float64Array | Int32Array>(old: T | undefined, made: T): T => {
      if (old) made.set(old as never);
      return made;
    };
    this.cx = copy(this.cx, new Float64Array(capacity));
    this.cy = copy(this.cy, new Float64Array(capacity));
    this.cz = copy(this.cz, new Float64Array(capacity));
    this.half = copy(this.half, new Float64Array(capacity));
    this.mass = copy(this.mass, new Int32Array(capacity));
    this.sx = copy(this.sx, new Float64Array(capacity));
    this.sy = copy(this.sy, new Float64Array(capacity));
    this.sz = copy(this.sz, new Float64Array(capacity));
    this.child = copy(this.child, new Int32Array(capacity));
    this.head = copy(this.head, new Int32Array(capacity));
    this.capacity = capacity;
  }

  private make(x: number, y: number, z: number, half: number): number {
    if (this.used >= this.capacity) this.grow(this.capacity * 2);
    const n = this.used++;
    this.cx[n] = x;
    this.cy[n] = y;
    this.cz[n] = z;
    this.half[n] = half;
    this.mass[n] = 0;
    this.sx[n] = this.sy[n] = this.sz[n] = 0;
    this.child[n] = -1;
    this.head[n] = -1;
    return n;
  }

  private octant(n: number, x: number, y: number, z: number): number {
    return (x > this.cx[n] ? 1 : 0) + (y > this.cy[n] ? 2 : 0) + (z > this.cz[n] ? 4 : 0);
  }

  private add(n: number, i: number): void {
    this.mass[n]++;
    this.sx[n] += this.pos[i * 3];
    this.sy[n] += this.pos[i * 3 + 1];
    this.sz[n] += this.pos[i * 3 + 2];
  }

  build(pos: Float64Array): void {
    this.pos = pos;
    this.used = 0;
    let reach = 1e-3;
    for (let i = 0; i < pos.length; i++) reach = Math.max(reach, Math.abs(pos[i]));
    this.make(0, 0, 0, reach * 1.01);
    const count = pos.length / 3;
    for (let i = 0; i < count; i++) {
      const x = pos[i * 3];
      const y = pos[i * 3 + 1];
      const z = pos[i * 3 + 2];
      let n = 0;
      let depth = 0;
      this.add(0, i);
      while (this.child[n] >= 0) {
        n = this.child[n] + this.octant(n, x, y, z);
        depth++;
        this.add(n, i);
      }
      this.next[i] = this.head[n];
      this.head[n] = i;
      if (this.mass[n] > LEAF && depth < MAX_DEPTH) this.split(n, depth);
    }
  }

  private split(n: number, depth: number): void {
    const h = this.half[n] / 2;
    let first = -1;
    for (let k = 0; k < 8; k++) {
      const made = this.make(this.cx[n] + (k & 1 ? h : -h), this.cy[n] + (k & 2 ? h : -h), this.cz[n] + (k & 4 ? h : -h), h);
      if (!k) first = made;
    }
    let point = this.head[n];
    this.head[n] = -1;
    this.child[n] = first;
    while (point >= 0) {
      const after = this.next[point];
      const target = first + this.octant(n, this.pos[point * 3], this.pos[point * 3 + 1], this.pos[point * 3 + 2]);
      this.add(target, point);
      this.next[point] = this.head[target];
      this.head[target] = point;
      point = after;
    }
    // Des points confondus finissent tous dans le même enfant : il sera redécoupé jusqu'à la profondeur limite.
    for (let k = 0; k < 8; k++) if (this.mass[first + k] > LEAF && depth + 1 < MAX_DEPTH) this.split(first + k, depth + 1);
  }

  /** Ajoute à `out` la répulsion subie par le point `i`. */
  repel(i: number, strength: number, floor: number, theta2: number, out: Float64Array): void {
    const pos = this.pos;
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    let fx = 0;
    let fy = 0;
    let fz = 0;
    let stack = this.stack;
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const n = stack[--top];
      const mass = this.mass[n];
      if (!mass) continue;
      const first = this.child[n];
      if (first < 0) {
        for (let p = this.head[n]; p >= 0; p = this.next[p]) {
          if (p === i) continue;
          let dx = x - pos[p * 3];
          let dy = y - pos[p * 3 + 1];
          const dz = z - pos[p * 3 + 2];
          // Deux notes confondues s'écartent dans une direction fixe, tirée de leurs rangs.
          if (!dx && !dy && !dz) {
            dx = ((i - p) % 7) * 1e-3 || 1e-3;
            dy = ((i - p) % 5) * 1e-3;
          }
          const k = strength / Math.max(floor, dx * dx + dy * dy + dz * dz);
          fx += dx * k;
          fy += dy * k;
          fz += dz * k;
        }
        continue;
      }
      const dx = x - this.sx[n] / mass;
      const dy = y - this.sy[n] / mass;
      const dz = z - this.sz[n] / mass;
      const d2 = dx * dx + dy * dy + dz * dz;
      const size = this.half[n] * 2;
      if (size * size < theta2 * d2) {
        const k = (strength * mass) / Math.max(floor, d2);
        fx += dx * k;
        fy += dy * k;
        fz += dz * k;
        continue;
      }
      if (top + 8 > stack.length) {
        const bigger = new Int32Array(stack.length * 2);
        bigger.set(stack);
        stack = this.stack = bigger;
      }
      for (let c = 0; c < 8; c++) stack[top++] = first + c;
    }
    out[i * 3] += fx;
    out[i * 3 + 1] += fy;
    out[i * 3 + 2] += fz;
  }
}

/** Calcul découpé : appeler `run` jusqu'à ce qu'il rende vrai. */
export class ForceLayout {
  readonly iterations: number;
  private theta2: number;
  private count: number;
  private pos: Float64Array;
  private force: Float64Array;
  private anchors: [number, number, number][];
  /** Rappel vers le dossier : fort pour une note sans lien, que rien d'autre ne retient. */
  private gravity: Float64Array;
  private tree: Octree;
  private step = 0;
  /** Prochaine note à traiter dans la passe courante ; -1 : l'arbre reste à construire. */
  private cursor = -1;
  private strength: number;
  private floor: number;
  /** Raideur de chaque lien : plus faible entre dossiers, et pour les notes très liées. */
  private springs: Float64Array;

  constructor(private graph: Graph, iterations?: number) {
    const n = graph.nodes.length;
    this.count = n;
    const plan = layoutPlan(n);
    this.iterations = n < 2 ? 0 : iterations ?? plan.iterations;
    this.theta2 = plan.theta * plan.theta;
    this.strength = 0.0029 * Math.min(1.6, 150 / Math.max(1, n));
    this.floor = Math.max(1e-5, 0.0016 * Math.min(1, (150 / Math.max(1, n)) ** (2 / 3)));
    const folders = graph.folders.length;
    const members: number[][] = graph.folders.map(() => []);
    graph.nodes.forEach((node, i) => members[node.folder]?.push(i));
    const biggest = Math.max(1, ...members.map((m) => m.length));
    this.anchors = graph.folders.map((_, f) => {
      if (folders < 2) return [0, 0, 0];
      const y = 1 - ((f + 0.5) / folders) * 2;
      const q = Math.sqrt(Math.max(0, 1 - y * y));
      const a = f * GOLDEN;
      // Un petit dossier reste près du centre : rejeté au loin, il forcerait à dézoomer pour trois notes.
      const reach = 0.42 + 0.4 * Math.sqrt((members[f]?.length ?? 0) / biggest);
      return [Math.cos(a) * q * reach, y * reach, Math.sin(a) * q * reach];
    });
    this.gravity = Float64Array.from(graph.nodes, (node) => (node.degree === 0 ? 1.5 : node.degree === 1 ? 0.5 : 0.34));
    // Première disposition approchée, montrée tout de suite : chaque dossier forme déjà son amas, les notes
    // les plus liées au centre, d'un rayon proche de celui qu'il aura à la fin.
    this.pos = new Float64Array(n * 3);
    members.forEach((list, f) => {
      const radius = Math.min(0.6, Math.sqrt((1.1 * list.length) / Math.max(1, n))) * Math.min(1, 0.45 + list.length / 40);
      const anchor = this.anchors[f];
      [...list].sort((a, b) => graph.nodes[b].degree - graph.nodes[a].degree || a - b).forEach((i, rank) => {
        const rnd = random(hashText(graph.nodes[i].path));
        const y = rnd() * 2 - 1;
        const a = rnd() * Math.PI * 2;
        const q = Math.sqrt(Math.max(0, 1 - y * y));
        const r = radius * Math.cbrt((rank + 0.5) / list.length) * (0.85 + rnd() * 0.3);
        this.pos[i * 3] = anchor[0] + Math.cos(a) * q * r;
        this.pos[i * 3 + 1] = anchor[1] + y * r;
        this.pos[i * 3 + 2] = anchor[2] + Math.sin(a) * q * r;
      });
    });
    this.force = new Float64Array(n * 3);
    this.tree = new Octree(n);
    this.springs = new Float64Array(graph.edges.length);
    graph.edges.forEach(([a, b], e) => {
      const same = graph.nodes[a].folder === graph.nodes[b].folder ? 0.9 : 0.2;
      this.springs[e] = same / Math.sqrt(Math.max(1, Math.min(graph.nodes[a].degree, graph.nodes[b].degree)));
    });
  }

  get done(): boolean {
    return this.step >= this.iterations;
  }

  get progress(): number {
    if (!this.iterations) return 1;
    return Math.min(1, (this.step + Math.max(0, this.cursor) / Math.max(1, this.count)) / this.iterations);
  }

  /** Avance jusqu'à la fin ou jusqu'à ce que `expired` rende vrai. Vrai quand tout est calculé. */
  run(expired: () => boolean = () => false): boolean {
    const { pos, force, anchors, count } = this;
    const { nodes, edges } = this.graph;
    while (!this.done) {
      if (this.cursor < 0) {
        this.tree.build(pos);
        force.fill(0);
        this.cursor = 0;
        if (expired()) return false;
      }
      while (this.cursor < count) {
        const end = Math.min(count, this.cursor + BATCH);
        for (let i = this.cursor; i < end; i++) this.tree.repel(i, this.strength, this.floor, this.theta2, force);
        this.cursor = end;
        if (this.cursor < count && expired()) return false;
      }
      for (let i = 0; i < count; i++) {
        const anchor = anchors[nodes[i].folder] ?? [0, 0, 0];
        const pull = this.gravity[i];
        for (let k = 0; k < 3; k++) force[i * 3 + k] += (anchor[k] - pos[i * 3 + k]) * pull - pos[i * 3 + k] * 0.05;
      }
      for (let e = 0; e < edges.length; e++) {
        const [a, b] = edges[e];
        // Le total des ressorts d'un pivot reste borné : sinon il aspirerait tout son voisinage.
        const ka = this.springs[e] / Math.max(1, Math.sqrt(nodes[a].degree) / 2);
        const kb = this.springs[e] / Math.max(1, Math.sqrt(nodes[b].degree) / 2);
        for (let k = 0; k < 3; k++) {
          const delta = pos[b * 3 + k] - pos[a * 3 + k];
          force[a * 3 + k] += delta * ka;
          force[b * 3 + k] -= delta * kb;
        }
      }
      const heat = 0.045 * (1 - this.step / (this.iterations * 1.04));
      for (let i = 0; i < count; i++) {
        const fx = force[i * 3];
        const fy = force[i * 3 + 1];
        const fz = force[i * 3 + 2];
        const length = Math.sqrt(fx * fx + fy * fy + fz * fz);
        const k = length > 1 ? heat / length : heat;
        pos[i * 3] += fx * k;
        pos[i * 3 + 1] += fy * k;
        pos[i * 3 + 2] += fz * k;
      }
      this.step++;
      this.cursor = -1;
      if (!this.done && expired()) return false;
    }
    return true;
  }

  /** Positions recentrées et ramenées à la taille de la scène. */
  positions(): Float32Array {
    const { pos, count } = this;
    const out = new Float32Array(count * 3);
    if (!count) return out;
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count * 3; i++) {
      low[i % 3] = Math.min(low[i % 3], pos[i]);
      high[i % 3] = Math.max(high[i % 3], pos[i]);
    }
    const centre = low.map((v, k) => (v + high[k]) / 2);
    const radius = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      radius[i] = Math.hypot(pos[i * 3] - centre[0], pos[i * 3 + 1] - centre[1], pos[i * 3 + 2] - centre[2]);
    }
    // Quelques notes très écartées ne doivent pas écraser tout le dessin au centre.
    const sorted = Float64Array.from(radius).sort();
    const reference = sorted[Math.floor((count - 1) * 0.98)] || 1;
    const scale = 1.08 / reference;
    for (let i = 0; i < count; i++) {
      // Au-delà du bord, les distances sont resserrées sans à-coup, jusqu'à une limite : personne ne disparaît.
      const r = radius[i] * scale;
      const pull = r > 0.95 ? Math.min(1.16, 0.95 + (r - 0.95) * 0.35) / r : 1;
      for (let k = 0; k < 3; k++) out[i * 3 + k] = (pos[i * 3 + k] - centre[k]) * scale * pull;
    }
    return out;
  }
}

const cache = new Map<string, Float32Array>();
const CACHE_SIZE = 3;

export const cachedNetwork = (key: string): Float32Array | undefined => cache.get(key);

export function rememberNetwork(key: string, positions: Float32Array): void {
  cache.delete(key);
  cache.set(key, positions);
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
}

/** Calcul d'une traite (tests et petits usages). */
export function networkLayout(graph: Graph, iterations?: number): Float32Array {
  const layout = new ForceLayout(graph, iterations);
  layout.run();
  return layout.positions();
}

/** Le réseau calculé par tranches, pour ne pas figer l'écran ; null si le calcul est abandonné. */
export async function computeNetwork(
  graph: Graph, pause: () => Promise<void>, progress: (done: number) => void = () => undefined, stopped: () => boolean = () => false,
): Promise<Float32Array | null> {
  const key = structureKey(graph);
  const cached = cachedNetwork(key);
  if (cached) return cached;
  const layout = new ForceLayout(graph);
  for (;;) {
    const stop = Date.now() + 14;
    const done = layout.run(() => Date.now() >= stop);
    if (stopped()) return null;
    if (done) break;
    progress(layout.progress);
    await pause();
  }
  const positions = layout.positions();
  rememberNetwork(key, positions);
  return positions;
}
