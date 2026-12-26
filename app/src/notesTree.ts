/** Arborescence des notes par dossier, avec filtre. Pur. */
export interface Row { kind: 'dir' | 'file'; path: string; name: string; depth: number; count: number; open: boolean }
interface Node { name: string; path: string; dirs: Map<string, Node>; files: string[] }
const mk = (name: string, path: string): Node => ({ name, path, dirs: new Map(), files: [] });
const total = (n: Node): number => n.files.length + [...n.dirs.values()].reduce((a, d) => a + total(d), 0);

/** Lignes visibles. Avec un filtre, seuls les fichiers qui correspondent (et leurs dossiers) restent, tous dépliés. */
export function rows(paths: string[], filter: string, closed: Set<string>, max = 1500): Row[] {
  const q = filter.trim().toLowerCase();
  const root = mk('', '');
  for (const p of paths) {
    if (q && !p.toLowerCase().includes(q)) continue;
    const parts = p.split('/'); let n = root;
    for (let i = 0; i < parts.length - 1; i++) { const path = parts.slice(0, i + 1).join('/'); let d = n.dirs.get(parts[i]); if (!d) { d = mk(parts[i], path); n.dirs.set(parts[i], d); } n = d; }
    n.files.push(p);
  }
  const out: Row[] = [];
  const walk = (n: Node, depth: number): void => {
    for (const d of [...n.dirs.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'))) {
      const open = !!q || !closed.has(d.path);
      out.push({ kind: 'dir', path: d.path, name: d.name, depth, count: total(d), open });
      if (open) walk(d, depth + 1);
      if (out.length > max) return;
    }
    for (const f of n.files.sort((a, b) => a.localeCompare(b, 'fr'))) { out.push({ kind: 'file', path: f, name: f.split('/').pop() ?? f, depth, count: 0, open: false }); if (out.length > max) return; }
  };
  walk(root, 0);
  return out.slice(0, max);
}
