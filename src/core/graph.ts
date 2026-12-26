/** Transforme le diagnostic en graphe : un nœud par note, une arête par lien, un amas par dossier. */
import { Diagnosis, topFolder } from './analyze';
import { FR } from './strings';

export interface GraphNode {
  path: string;
  name: string;
  /** Rang du dossier de premier niveau. */
  folder: number;
  degree: number;
  issues: string[];
  /** Identifiants des règles en défaut sur cette note. */
  rules?: string[];
  tags?: string[];
  mtime?: number;
  /** Date de création du fichier, telle que le système la donne. */
  ctime?: number;
}

export interface GraphFolder {
  name: string;
  count: number;
  /** Notes avec au moins un point à corriger. */
  flagged: number;
}

export interface Graph {
  nodes: GraphNode[];
  edges: [number, number][];
  /** Triés du plus grand au plus petit. */
  folders: GraphFolder[];
}

export function buildGraph(diagnosis: Diagnosis, rootLabel: string = FR.rootFolderLabel): Graph {
  const counts = new Map<string, number>();
  for (const note of diagnosis.notes) {
    const name = topFolder(note.path) || rootLabel;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const names = [...counts.keys()].sort((a, b) => (counts.get(b) as number) - (counts.get(a) as number) || a.localeCompare(b));
  const folders: GraphFolder[] = names.map((name) => ({ name, count: counts.get(name) as number, flagged: 0 }));

  const index = new Map(diagnosis.notes.map((note, i) => [note.path, i]));
  const broken = new Map<string, Set<string>>();
  for (const rule of diagnosis.rules) {
    for (const finding of rule.findings) {
      if (!finding.path) continue;
      let ids = broken.get(finding.path);
      if (!ids) broken.set(finding.path, (ids = new Set()));
      ids.add(rule.id);
    }
  }
  const order = new Map(names.map((name, i) => [name, i]));
  const nodes: GraphNode[] = diagnosis.notes.map((note) => {
    const folder = order.get(topFolder(note.path) || rootLabel) as number;
    const issues = diagnosis.byNote.get(note.path) ?? [];
    if (issues.length) folders[folder].flagged++;
    const rules = broken.get(note.path);
    return { path: note.path, name: note.name, folder, degree: 0, issues, mtime: note.mtime, ctime: note.ctime, ...(rules ? { rules: [...rules] } : {}), ...(note.tags?.length ? { tags: note.tags } : {}) };
  });

  const seen = new Set<string>();
  const edges: [number, number][] = [];
  diagnosis.notes.forEach((note, from) => {
    for (const target of note.links) {
      const to = index.get(target);
      if (to === undefined || to === from) continue;
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([from, to]);
      nodes[from].degree++;
      nodes[to].degree++;
    }
  });
  return { nodes, edges, folders };
}
