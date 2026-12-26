/** Le vault en graphe (une note = un point, un lien = un trait, un conflit = un point d'alerte), et la petite scène 3D du tableau de bord IA. */
import type { Graph, GraphNode } from '../../src/core/graph';
import { mount3 } from './scenes3d';
import type { Graph3, Handle3 } from './kit3d';
import { factsFor, slots, type Registry } from '../../src/core/facts/registry';
import { noteDate } from '../../src/visual/vault3d/layouts';

export function graphOf(reg: Registry, files: Map<string, string>): { graph: Graph; paths: string[]; conflicts: number } {
  const paths = [...files.keys()].sort((a, b) => a.localeCompare(b, 'fr'));
  const index = new Map(paths.map((p, i) => [p, i]));
  const top = (p: string): string => (p.includes('/') ? p.slice(0, p.indexOf('/')) : '(racine)');
  const counts = new Map<string, number>();
  for (const p of paths) counts.set(top(p), (counts.get(top(p)) ?? 0) + 1);
  const names = [...counts.keys()].sort((a, b) => (counts.get(b) as number) - (counts.get(a) as number) || a.localeCompare(b));
  const order = new Map(names.map((n, i) => [n, i]));
  const folders = names.map((name) => ({ name, count: counts.get(name) as number, flagged: 0 }));
  const nodes: GraphNode[] = paths.map((p) => {
    // Date de la note (propriété, nom ou texte) : elle place la note sur la chronologie de la vue 3D.
    const when = noteDate(p, files.get(p) ?? '');
    return { path: p, name: (p.split('/').pop() ?? p).replace(/\.md$/i, ''), folder: order.get(top(p)) as number, degree: 0, issues: [], ...(when !== null ? { mtime: when } : {}) };
  });
  let conflicts = 0;
  for (const e of reg.entities.values()) {
    if (!reg.bySubject.get(e.key)?.length) continue;
    for (const s of slots(factsFor(reg, e.key))) {
      if (!s.conflict.length) continue;
      conflicts++;
      for (const f of [s.current, ...s.conflict]) {
        const i = index.get(f.path);
        if (i !== undefined && !nodes[i].issues.length) { nodes[i].issues.push('conflit'); nodes[i].rules = ['conflit']; folders[nodes[i].folder].flagged++; }
      }
    }
  }
  const seen = new Set<string>(); const edges: [number, number][] = [];
  for (const [a, set] of reg.links) {
    const pa = reg.entities.get(a)?.path; const ia = pa ? index.get(pa) : undefined;
    if (ia === undefined) continue;
    for (const b of set) {
      const pb = reg.entities.get(b)?.path; const ib = pb ? index.get(pb) : undefined;
      if (ib === undefined || ib === ia) continue;
      const k = ia < ib ? `${ia}:${ib}` : `${ib}:${ia}`;
      if (seen.has(k)) continue;
      seen.add(k); edges.push([ia, ib]); nodes[ia].degree++; nodes[ib].degree++;
    }
  }
  return { graph: { nodes, edges, folders }, paths, conflicts };
}

/** Place le graphe en amas, un par famille (agents, missions, outils…) : étalé plutôt qu'empilé. */
export function clusters(graph: Graph, paths: string[], label: (id: string) => string): Graph3 {
  const used = graph.folders.map((_, f) => graph.nodes.map((n, i) => ({ n, i })).filter((x) => x.n.folder === f)).filter((m) => m.length);
  const spread = used.map((m) => 1.7 * Math.cbrt(m.length) + 0.8);
  const R = used.length > 1 ? Math.max(7, (spread.reduce((a, r) => a + r * 2.1, 0)) / (Math.PI * 2)) : 0;
  const gold = Math.PI * (3 - Math.sqrt(5)), points: Graph3['points'] = [];
  used.forEach((members, k) => {
    const a = (k / used.length) * Math.PI * 2, cx = Math.cos(a) * R, cz = Math.sin(a) * R, cy = used.length > 2 ? (k % 2 ? 1.8 : -1.8) : 0;
    members.forEach(({ n, i }, j) => {
      const y = members.length > 1 ? 1 - (2 * (j + 0.5)) / members.length : 0, ring = Math.sqrt(1 - y * y), t = gold * j, r = members.length > 1 ? spread[k] : 0;
      points.push({ id: paths[i], label: label(paths[i]), x: cx + Math.cos(t) * ring * r, y: cy + y * r * 0.75, z: cz + Math.sin(t) * ring * r, color: n.issues.length ? 0xff8a1f : [0xf2f2f2, 0xc9c9c9, 0xaab4c8, 0xdcdcdc, 0x9d9d9d][k % 5], size: Math.min(0.8, 0.3 + n.degree * 0.045) });
    });
  });
  const links = graph.edges.map(([x, y]) => ({ from: paths[x], to: paths[y] }));
  return { points, links };
}

/** Le graphe du tableau de bord IA : une seule scène pour toute la vie de l'application, remontée dans la page à chaque rendu. */
export class Galaxy {
  readonly element: HTMLDivElement;
  private scene: Handle3 | null = null;
  private broken = false;
  private key = '';
  onPick: (path: string | null) => void = () => undefined;

  constructor() {
    this.element = document.createElement('div');
    this.element.style.cssText = 'position:absolute;inset:0;overflow:hidden';
    this.element.setAttribute('role', 'application'); this.element.setAttribute('aria-label', 'Activité des agents en 3D : glisser pour tourner, molette pour zoomer, cliquer un élément');
  }
  show(host: Element, graph: Graph, paths: string[], label: (id: string) => string): boolean {
    if (this.broken) return false;
    host.appendChild(this.element);
    const key = `${paths.join('\n')}|${graph.edges.length}`;
    try {
      if (!this.scene) { this.scene = mount3(this.element, clusters(graph, paths, label), (id) => this.onPick(id || null)); this.key = key; }
      else if (key !== this.key) { this.key = key; this.scene.set(clusters(graph, paths, label)); this.scene.focus(null); }
    } catch (err) { console.error(err); this.broken = true; return false; }
    return true;
  }
  hide(): void { this.element.remove(); }
}

/** Univers : tous les espaces dans une seule scène. Un amas = un dossier d'un espace ; l'identifiant d'un point est « espace\u0001chemin ». */
export function universeOf(spaces: { id: string; label: string; reg: Registry; files: Map<string, string> }[]): { graph: Graph; paths: string[] } {
  const nodes: GraphNode[] = []; const edges: [number, number][] = []; const folders: Graph['folders'] = []; const paths: string[] = [];
  for (const sp of spaces) {
    const g = graphOf(sp.reg, sp.files);
    const base = nodes.length; const fbase = folders.length;
    for (const f of g.graph.folders) folders.push({ name: `${sp.label} › ${f.name}`, count: f.count, flagged: f.flagged });
    g.graph.nodes.forEach((n, i) => { nodes.push({ ...n, folder: n.folder + fbase }); paths.push(`${sp.id}\u0001${g.paths[i]}`); });
    for (const [a, b] of g.graph.edges) edges.push([a + base, b + base]);
  }
  // Les amas sont rangés du plus grand au plus petit, comme le moteur de rendu l'attend.
  const order = folders.map((f, i) => i).sort((x, y) => folders[y].count - folders[x].count || x - y);
  const rank = new Map(order.map((old, i) => [old, i]));
  const sorted = order.map((i) => folders[i]);
  for (const n of nodes) n.folder = rank.get(n.folder) as number;
  return { graph: { nodes, edges, folders: sorted }, paths };
}
