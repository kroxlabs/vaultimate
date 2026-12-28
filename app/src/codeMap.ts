/** La carte d'un projet, tirée de son code par programme : projet > partie > module > fichier > contenu, avec les vrais liens et leur preuve (fichier et ligne).
 *  Aucune IA, aucun hasard : mêmes fichiers, même carte. Pur, sans écran ni disque. */
import { scan, type Group } from './ideScan';
import { importGraph, isCodeFile } from './schemaGen';
import type { GenResult } from './schema';

/** Au-delà, une couche se regroupe : c'est ce qui la garde lisible. */
export const MAX_BOXES = 12;
export type MKind = 'projet' | 'partie' | 'module' | 'fichier' | 'page' | 'service' | 'donnée' | 'action' | 'automatisme' | 'fonction' | 'forme' | 'groupe';
export interface MNode { id: string; parent: string; kind: MKind; label: string; note: string; file: string; line: number; /** Fichiers contenus. */ files: number; counts: Partial<Record<Group, number>> }
export type How = 'import' | 'appel' | 'donnée';
export interface MLink { from: string; to: string; line: number; how: How; name: string }
export interface CodeMap { nodes: Map<string, MNode>; kids: Map<string, string[]>; links: MLink[]; /** Fichiers vus mais pas lus (trop gros, illisibles). */ unread: string[]; outside: { name: string; files: number }[]; files: number }
export interface Source { path: string; text: string | null }
export const ROOT = '';

const EXTRA = /\.(?:sql|prisma|vue|svelte|astro|java|html)$/i, SKIP = /(?:^|\/)(?:\.[^/]+|node_modules|dist|target|build|vendor|__pycache__|venv|coverage|out|gen|migrations\/meta)(?:\/|$)|\.d\.ts$|\.min\.\w+$/;
const TESTS = /(?:^|\/)(?:tests?|__tests__|spec|e2e)(?:\/|$)|\.(?:test|spec)\.\w+$/i, ENTRY = /^(?:main|index|app|server|lib|mod|__main__|worker|cli)\.\w+$/i;
export const isMapped = (p: string): boolean => !SKIP.test(p) && (isCodeFile(p) || EXTRA.test(p) || /(?:^|\/)(?:package\.json|go\.mod)$/.test(p));
/** Les fichiers à lire pour dessiner la carte. */
export const mapFiles = (entries: { p: string; d: boolean }[]): string[] => entries.filter((e) => !e.d && isMapped(e.p)).map((e) => e.p).sort();

const by = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const base = (p: string): string => p.split('/').pop() ?? p, dir = (p: string): string => p.split('/').slice(0, -1).join('/');
const stem = (p: string): string => base(p).replace(/(?:\.(?:test|spec))?\.\w+$/, '');
const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** Le premier mot du nom : `videoCaptions` et `video_store` vont ensemble. */
const family = (p: string): string => (/^[A-Za-z]+?(?=[A-Z_\-.\d]|$)/.exec(stem(p).replace(/^[_[(]+/, ''))?.[0] ?? stem(p)).toLowerCase();
/** La première phrase du commentaire d'en-tête : le résumé que l'auteur a déjà écrit. */
export function headline(text: string): string {
  const t = text.replace(/^\uFEFF?(?:#!.*\r?\n)?(?:\s*(?:'use \w+'|"use \w+");?)?\s*/, '');
  const m = /^\/\*\*?([\s\S]*?)\*\//.exec(t) ?? /^((?:(?:\/\/[!/]?|#(?!\[|!)|--).*(?:\r?\n|$))+)/.exec(t) ?? /^"""([\s\S]*?)"""/.exec(t); if (!m) return '';
  const flat = m[1]!.replace(/^[ \t]*(?:\*|\/\/[!/]?|#|--)[ \t]?/gm, '').replace(/\s+/g, ' ').trim();
  if (/^(?:-\*-|!|eslint|prettier|@ts-|copyright|licen[cs]e|generated|global )/i.test(flat)) return '';
  return clip(/^.{12,}?[.!?](?=\s|$)/.exec(flat)?.[0].replace(/\.$/, '') ?? flat, 160);
}

const JS_DEF = /^export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(function|class|const|let|interface|type|enum)\*?\s+(\w+)/gm;
const DEFS: [RegExp, RegExp][] = [
  [/\.(?:tsx?|jsx?|mjs|cjs|vue|svelte|astro)$/i, JS_DEF],
  [/\.py$/i, /^(?:async\s+)?(def|class)\s+(\w+)/gm],
  [/\.rs$/i, /^pub(?:\([^)]*\))?\s+(?:async\s+)?(fn|struct|enum|trait)\s+(\w+)/gm],
  [/\.go$/i, /^(func|type)\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm],
  [/\.java$/i, /^\s*public\s+(?:static\s+)?(?:final\s+)?(class|interface|enum|[\w<>[\], ]+?)\s+(\w+)\s*[({]/gm],
];
const SHAPE = /^(?:interface|type|enum|struct|trait)$/;
/** Ce que le fichier met à disposition : fonctions, objets et formes, avec leur ligne. */
export function symbols(path: string, text: string): { name: string; line: number; shape: boolean; note: string }[] {
  const re = DEFS.find(([r]) => r.test(path))?.[1]; if (!re) return [];
  const lines = text.split('\n'), out: { name: string; line: number; shape: boolean; note: string }[] = [], seen = new Set<string>(); let at = 0, n = 1;
  for (const m of text.matchAll(re)) {
    const name = m[2]!, i = m.index + m[0].search(/\S/); for (; at < i; at++) if (text.charCodeAt(at) === 10) n++;
    if (seen.has(name)) continue; seen.add(name);
    const above = /^\s*(?:\/\*\*?\s*(.*?)\s*\*\/|\/\/[/!]?\s?(.*)|#\s?(.*))\s*$/.exec(lines[n - 2] ?? '');
    out.push({ name, line: n, shape: SHAPE.test(m[1]!), note: clip((above?.[1] ?? above?.[2] ?? above?.[3] ?? '').trim(), 160) });
  }
  return out;
}

const params = (r: string): string => r.replace(/\$\{[^}]*\}|\[\.{0,3}\w+\]|:\w+|\{\w+\}/g, '*').replace(/\?.*$/, '').replace(/\/+$/, '') || '/';
/** Les liens qui ne passent pas par un import : une action de l'application appelée par son nom, une adresse de service, une table. */
function calls(files: { path: string; text: string }[], items: ReturnType<typeof scan>): MLink[] {
  const commands = new Map<string, string>(), routes = new Map<string, string>(), tables = new Map<string, string>(), out: MLink[] = [];
  for (const i of items) {
    if (i.group === 'commands') commands.set(i.label, i.path);
    else if (i.group === 'api') { const r = params(i.label); if (r.length > 4) routes.set(r, routes.get(r) ?? i.path); }
    else if (i.group === 'tables') tables.set(i.label.toLowerCase(), i.path);
  }
  for (const f of files) {
    if (/\.(?:sql|prisma|json|mod)$/.test(f.path)) continue;
    const seen = new Set<string>(); let at = 0, n = 1;
    const line = (i: number): number => { if (i < at) { at = 0; n = 1; } for (; at < i; at++) if (f.text.charCodeAt(at) === 10) n++; return n; };
    const add = (to: string | undefined, how: How, name: string, i: number): void => { if (!to || to === f.path || seen.has(`${to}|${name}`)) return; seen.add(`${to}|${name}`); out.push({ from: f.path, to, line: line(i), how, name }); };
    if (commands.size && !/\.rs$/.test(f.path)) for (const m of f.text.matchAll(/\binvoke\w*[^('"\n]{0,24}\(\s*['"](\w+)['"]/g)) add(commands.get(m[1]!), 'appel', m[1]!, m.index);
    if (routes.size) for (const m of f.text.matchAll(/(['"`])(?:https?:\/\/[^/'"`\s]+|\$\{\w+\})?(\/[\w\-./${}[\]:]{3,})(?:\?[^'"`]*)?\1/g)) add(routes.get(params(m[2]!)), 'appel', m[2]!, m.index);
    if (tables.size) {
      for (const m of f.text.matchAll(/\b(?:select\b[^;`]{0,400}?\bfrom|insert\s+into|update|delete\s+from|join)\s+["`]?(\w+)/gi)) add(tables.get(m[1]!.toLowerCase()), 'donnée', m[1]!, m.index);
      for (const m of f.text.matchAll(/\b(?:prisma|db|tx)\.(\w+)\.(?:find|create|update|delete|upsert|count|aggregate|groupBy)/g)) add(tables.get(m[1]!.toLowerCase()), 'donnée', m[1]!, m.index);
    }
  }
  return out;
}

interface Unit { id: string; label: string; weight: number; keep: boolean; paths: string[]; put: (parent: string) => void }
const KIND_OF: Record<Group, MKind> = { pages: 'page', api: 'service', tables: 'donnée', commands: 'action', components: 'forme', scripts: 'automatisme' };
const LETTERS: [string, RegExp][] = [['A à C', /^[a-c]/i], ['D à F', /^[d-f]/i], ['G à L', /^[g-l]/i], ['M à P', /^[m-p]/i], ['Q à S', /^[q-s]/i], ['T à Z', /^[t-z]/i], ['Autres noms', /./]];

export function buildMap(name: string, sources: Source[]): CodeMap {
  const all = [...sources].filter((s) => isMapped(s.path)).sort((a, b) => by(a.path, b.path)), read = all.filter((s): s is { path: string; text: string } => s.text !== null);
  const textOf = new Map(read.map((s) => [s.path, s.text])), items = scan(read.filter((s) => !TESTS.test(s.path))), graph = importGraph(read), known = new Set(all.map((s) => s.path));
  const goDir = new Map<string, string>(); for (const s of all) if (s.path.endsWith('.go') && !goDir.has(dir(s.path))) goDir.set(dir(s.path), s.path);
  const links: MLink[] = [], had = new Set<string>();
  for (const l of [...graph.deps.map((d): MLink => ({ from: d.from, to: d.to.endsWith('/') ? goDir.get(d.to.slice(0, -1)) ?? '' : d.to, line: d.line, how: 'import', name: '' })), ...calls(read, items)]) {
    const k = `${l.from}|${l.to}|${l.how}|${l.name}`; if (l.from === l.to || !known.has(l.to) || had.has(k)) continue; had.add(k); links.push(l);
  }
  links.sort((a, b) => by(a.from, b.from) || by(a.to, b.to) || a.line - b.line || by(a.name, b.name));
  const nodes = new Map<string, MNode>(), kids = new Map<string, string[]>();
  const add = (n: Omit<MNode, 'files' | 'counts'>): void => { nodes.set(n.id, { ...n, files: 0, counts: {} }); (kids.get(n.parent) ?? kids.set(n.parent, []).get(n.parent)!).push(n.id); };
  nodes.set(ROOT, { id: ROOT, parent: '', kind: 'projet', label: name, note: '', file: '', line: 1, files: 0, counts: {} });
  const note = (p: string): string => { const t = textOf.get(p); return t === undefined ? 'Trop gros ou illisible : son contenu n’est pas lu.' : headline(t); };

  // Qui s'en sert : un fichier utilisé par une seule famille la rejoint. Le chef d'orchestre et les tests ne comptent pas.
  const users = new Map<string, Set<string>>(), uses = new Map<string, Set<string>>();
  for (const l of links) { (users.get(l.to) ?? users.set(l.to, new Set()).get(l.to)!).add(l.from); (uses.get(l.from) ?? uses.set(l.from, new Set()).get(l.from)!).add(l.to); }
  const hub = (p: string): boolean => (uses.get(p)?.size ?? 0) > Math.max(24, all.length / 5);

  const itemsOf = new Map<string, typeof items>(); for (const i of items) (itemsOf.get(i.path) ?? itemsOf.set(i.path, []).get(i.path)!).push(i);
  function content(path: string, parent: string): void {
    const text = textOf.get(path); if (text === undefined) return;
    const found = (itemsOf.get(path) ?? []).filter((i) => i.group !== 'components'), taken = new Set(found.map((i) => i.label));
    const units: (Unit & { family: string; line: number })[] = [], one = (key: string, kind: MKind, label: string, line: number, why: string, fam: string): void => {
      const id = `c:${path}#${key}`; if (units.some((u) => u.id === id)) return;
      units.push({ id, label, weight: 1, keep: false, paths: [], family: fam, line, put: (p) => add({ id, parent: p, kind, label, note: why, file: path, line }) });
    };
    for (const i of found) one(`${i.method} ${i.label}`.trim(), KIND_OF[i.group], `${i.method && i.method !== 'ANY' ? `${i.method} ` : ''}${i.label}`, i.line, i.detail, { pages: 'Pages', api: 'Services', tables: 'Données', commands: 'Actions', scripts: 'Automatismes', components: '' }[i.group]);
    for (const s of symbols(path, text)) if (!taken.has(s.name)) one(s.name, s.shape ? 'forme' : 'fonction', s.name, s.line, s.note, s.shape ? 'Formes de données' : 'Fonctions');
    units.sort((a, b) => a.line - b.line || by(a.id, b.id));
    if (units.length <= MAX_BOXES) { for (const u of units) u.put(parent); return; }
    // Trop de choses pour une couche : par famille, puis par passage du fichier, dans l'ordre où elles sont écrites.
    const fams = [...new Set(units.map((u) => u.family))];
    for (const fam of fams) {
      const list = units.filter((u) => u.family === fam), gid = fams.length > 1 ? `g:${path}#${fam}` : parent;
      if (fams.length > 1) add({ id: gid, parent, kind: 'groupe', label: fam, note: '', file: path, line: list[0]!.line });
      spread(list, gid, path);
    }
  }
  /** Des passages d'au plus douze, dans l'ordre du fichier ; des passages de passages si le fichier est immense. */
  function spread(list: (Unit & { line: number })[], parent: string, path: string): void {
    if (list.length <= MAX_BOXES) { for (const u of list) u.put(parent); return; }
    let step = MAX_BOXES; while (list.length / step > MAX_BOXES) step *= MAX_BOXES;
    for (let i = 0; i < list.length; i += step) {
      const part = list.slice(i, i + step), id = `g:${path}#${parent.split('#')[1] ?? ''}~${part[0]!.id.split('#')[1]}`;
      add({ id, parent, kind: 'groupe', label: part.length > 1 ? `${part[0]!.label} … ${part.at(-1)!.label}` : part[0]!.label, note: `${part.length} éléments, à partir de la ligne ${part[0]!.line}`, file: path, line: part[0]!.line });
      spread(part, id, path);
    }
  }
  const fileUnit = (path: string): Unit => ({ id: `f:${path}`, label: base(path), weight: 1, keep: ENTRY.test(base(path)) || hub(path), paths: [path], put: (parent) => { add({ id: `f:${path}`, parent, kind: 'fichier', label: base(path), note: note(path), file: path, line: 1 }); content(path, `f:${path}`); } });

  function families(where: string, files: string[]): Unit[] {
    const groups = new Map<string, string[]>(); for (const p of files) { const f = family(p); (groups.get(f) ?? groups.set(f, []).get(f)!).push(p); }
    const home = new Map<string, string>(); for (const [f, l] of groups) if (l.length > 1) for (const p of l) if (!hub(p)) home.set(p, f);
    for (let turn = 0; turn < 6; turn++) {
      let moved = false;
      for (const p of files) {
        if (home.has(p) || ENTRY.test(base(p)) || hub(p)) continue;
        const own = [...(users.get(p) ?? [])].filter((u) => !hub(u) && !TESTS.test(u)); if (!own.length) continue;
        const fams = new Set(own.map((u) => home.get(u) ?? '')); if (fams.size === 1 && !fams.has('')) { home.set(p, [...fams][0]!); moved = true; }
      }
      if (!moved) break;
    }
    const out: Unit[] = [], done = new Set<string>();
    for (const [f] of [...groups].sort((a, b) => by(a[0], b[0]))) {
      const list = files.filter((p) => home.get(p) === f); if (list.length < 2) continue; list.forEach((p) => done.add(p));
      const id = `m:${where}#${f}`, chief = list.find((p) => stem(p).toLowerCase() === f) ?? [...list].sort((a, b) => (users.get(b)?.size ?? 0) - (users.get(a)?.size ?? 0) || by(a, b))[0]!;
      out.push({ id, label: cap(f), weight: list.length, keep: false, paths: list, put: (parent) => { add({ id, parent, kind: 'module', label: cap(f), note: note(chief), file: chief, line: 1 }); pack(where, list.map(fileUnit), id, false); } });
    }
    return [...out, ...files.filter((p) => !done.has(p)).map(fileUnit)];
  }
  /** Range ce qui travaille ensemble autour de la case la plus reliée ; rend ce qui n'est lié à rien. */
  function together(units: Unit[], parent: string): Unit[] {
    const owner = new Map<string, Unit>(); for (const u of units) if (!u.paths.some(hub)) for (const p of u.paths) owner.set(p, u);
    const near = new Map<Unit, Map<Unit, number>>(units.map((u) => [u, new Map()]));
    for (const l of links) { const a = owner.get(l.from), b = owner.get(l.to); if (a && b && a !== b) for (const [x, y] of [[a, b], [b, a]] as const) near.get(x)!.set(y, (near.get(x)!.get(y) ?? 0) + 1); }
    const free = new Set(units), sets: Unit[][] = [], open = (u: Unit): Unit[] => [...near.get(u)!.keys()].filter((x) => free.has(x));
    while (sets.length < MAX_BOXES - 2) {
      const chief = [...free].map((u) => ({ u, n: open(u).length })).sort((a, b) => b.n - a.n || by(a.u.id, b.u.id))[0]; if (!chief || !chief.n) break;
      // D'abord celles qui n'ont guère d'autre attache.
      const mates = open(chief.u).sort((a, b) => near.get(a)!.size - near.get(b)!.size || by(a.id, b.id)).slice(0, MAX_BOXES - 1), set = [chief.u, ...mates];
      for (const u of set) free.delete(u); sets.push(set);
    }
    for (const u of [...free].sort((a, b) => by(a.id, b.id))) {
      const best = sets.filter((s) => s.length < MAX_BOXES).map((s) => ({ s, n: s.reduce((t, x) => t + (near.get(u)!.get(x) ?? 0), 0) })).sort((a, b) => b.n - a.n)[0];
      if (best?.n) { best.s.push(u); free.delete(u); }
    }
    if (sets.length < 2) return units;
    for (const set of sets) {
      const chief = set[0]!, id = `t:${parent}~${chief.id}`, name = cap(chief.label.replace(/\.\w+$/, '')), file = chief.paths[0]!;
      add({ id, parent, kind: 'groupe', label: `Autour de ${name}`, note: chief.paths.length === 1 ? note(file) : '', file, line: 1 });
      for (const u of [...set].sort((a, b) => by(a.label.toLowerCase(), b.label.toLowerCase()) || by(a.id, b.id))) u.put(id);
    }
    if (free.size > MAX_BOXES - sets.length) { const id = `s:${parent}`; add({ id, parent, kind: 'groupe', label: 'Sans lien avec les autres', note: '', file: '', line: 1 }); pack('', [...free], id, true); return []; }
    return [...free];
  }
  /** Pose les cases d'une couche ; au-delà de douze, les plus petites passent dans « Autres », rangées par ce qu'elles font ensemble, et à défaut par lettre. */
  function pack(where: string, units: Unit[], parent: string, rest: boolean): void {
    const order = (l: Unit[]): Unit[] => [...l].sort((a, b) => by(a.label.toLowerCase(), b.label.toLowerCase()) || by(a.id, b.id));
    if (units.length <= MAX_BOXES) { for (const u of order(units)) u.put(parent); return; }
    if (!rest) {
      const top = [...units].sort((a, b) => Number(b.keep) - Number(a.keep) || b.weight - a.weight || by(a.id, b.id)), first = top.filter((u, i) => i < MAX_BOXES - 1 && (u.keep || u.weight > 1)), left = units.filter((u) => !first.includes(u));
      if (first.length) { for (const u of order(first)) u.put(parent); const id = `a:${parent || where}`; add({ id, parent, kind: 'groupe', label: 'Autres fichiers', note: '', file: '', line: 1 }); pack(where, left, id, true); return; }
    }
    const left = new Set(together(units, parent));
    if (left.size < units.length && left.size <= MAX_BOXES) { for (const u of order([...left])) u.put(parent); return; }
    for (const [label, re] of LETTERS) {
      const list = [...left].filter((u) => re.test(u.label)); if (!list.length) continue; list.forEach((u) => left.delete(u));
      const id = `l:${parent}~${label}`; add({ id, parent, kind: 'groupe', label, note: '', file: '', line: 1 });
      if (list.length <= MAX_BOXES) { for (const u of order(list)) u.put(id); continue; }
      const sorted = order(list); let step = MAX_BOXES; while (sorted.length / step > MAX_BOXES) step *= MAX_BOXES;
      const cut = (l: Unit[], up: string, size: number): void => { if (l.length <= MAX_BOXES) { for (const u of l) u.put(up); return; } for (let i = 0; i < l.length; i += size) { const part = l.slice(i, i + size), pid = `${up}~${part[0]!.id}`; add({ id: pid, parent: up, kind: 'groupe', label: `${part[0]!.label} … ${part.at(-1)!.label}`, note: '', file: '', line: 1 }); cut(part, pid, Math.max(MAX_BOXES, size / MAX_BOXES)); } };
      cut(sorted, id, step);
    }
  }
  /** Un dossier se présente par la description de son paquet, sinon par l'en-tête de sa porte d'entrée. */
  const about = (d: string): string => {
    const pack = /"description"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(textOf.get(`${d}/package.json`) ?? '')?.[1]; if (pack) return clip(pack.replace(/\\(.)/g, '$1'), 160);
    const door = all.find((s) => dir(s.path) === d && ENTRY.test(base(s.path)) && textOf.has(s.path)); return door ? note(door.path) : '';
  };
  function folder(path: string, parent: string, depth: number): void {
    const pre = path ? `${path}/` : '', inside = all.map((s) => s.path).filter((p) => p.startsWith(pre)), files = inside.filter((p) => !p.slice(pre.length).includes('/'));
    const dirs = [...new Set(inside.filter((p) => p.slice(pre.length).includes('/')).map((p) => p.slice(pre.length).split('/')[0]!))].map((d): Unit => {
      let full = pre + d, label = d;
      // Un dossier qui n'en contient qu'un autre ne mérite pas une couche.
      for (;;) { const l = all.map((s) => s.path).filter((p) => p.startsWith(`${full}/`)), next = new Set(l.map((p) => p.slice(full.length + 1)).map((r) => (r.includes('/') ? r.split('/')[0]! : ''))); if (next.size !== 1 || next.has('')) break; const n = [...next][0]!; full += `/${n}`; label += ` / ${n}`; }
      return { id: `d:${full}`, label, weight: 2 + inside.filter((p) => p.startsWith(`${full}/`)).length, keep: false, paths: inside.filter((p) => p.startsWith(`${full}/`)), put: (up) => { add({ id: `d:${full}`, parent: up, kind: depth ? 'module' : 'partie', label, note: about(full), file: full, line: 1 }); folder(full, `d:${full}`, depth + 1); } };
    });
    pack(path, dirs.length + files.length <= MAX_BOXES ? [...dirs, ...files.map(fileUnit)] : [...dirs, ...families(path, files)], parent, false);
  }
  folder('', ROOT, 0);

  // Une boîte raconte ce qu'elle contient.
  const tally = (id: string): MNode => {
    const n = nodes.get(id)!; if (n.kind === 'fichier') { n.files = 1; for (const i of itemsOf.get(n.file) ?? []) n.counts[i.group] = (n.counts[i.group] ?? 0) + 1; for (const k of kids.get(id) ?? []) tally(k); return n; }
    for (const k of kids.get(id) ?? []) { const c = tally(k); n.files += c.files; for (const [g, v] of Object.entries(c.counts)) n.counts[g as Group] = (n.counts[g as Group] ?? 0) + v; }
    return n;
  };
  tally(ROOT);
  const ext = new Map<string, Set<string>>(); for (const x of graph.ext) (ext.get(x.name) ?? ext.set(x.name, new Set()).get(x.name)!).add(x.from);
  return { nodes, kids, links, unread: all.filter((s) => s.text === null).map((s) => s.path), outside: [...ext].map(([n, f]) => ({ name: n, files: f.size })).sort((a, b) => b.files - a.files || by(a.name, b.name)), files: all.length };
}

/* ---------- une couche ---------- */
export interface LayerLink { from: string; to: string; n: number; proofs: MLink[] }
export interface MapLayer { at: MNode; trail: MNode[]; nodes: MNode[]; links: LayerLink[]; /** Ce dont la couche se sert ailleurs, et qui se sert d'elle. */ uses: LayerLink[]; usedBy: LayerLink[] }
export const trailOf = (m: CodeMap, id: string): MNode[] => { const out: MNode[] = []; let n = m.nodes.get(id); while (n) { out.unshift(n); if (n.id === ROOT) break; n = m.nodes.get(n.parent); } return out; };
/** Le chemin d'un fichier, de la racine à lui. */
const chain = (m: CodeMap, path: string): string[] => trailOf(m, `f:${path}`).map((n) => n.id);
export function layerOf(m: CodeMap, id: string = ROOT): MapLayer | null {
  const at = m.nodes.get(id); if (!at) return null;
  const nodes = (m.kids.get(id) ?? []).map((k) => m.nodes.get(k)!), links = new Map<string, LayerLink>(), uses = new Map<string, LayerLink>(), usedBy = new Map<string, LayerLink>(), ways = new Map<string, string[]>();
  const way = (p: string): string[] => ways.get(p) ?? ways.set(p, chain(m, p)).get(p)!;
  const note = (into: Map<string, LayerLink>, from: string, to: string, l: MLink): void => { const k = `${from}>${to}`, had = into.get(k) ?? into.set(k, { from, to, n: 0, proofs: [] }).get(k)!; had.n++; had.proofs.push(l); };
  for (const l of m.links) {
    const a = way(l.from), b = way(l.to), ia = a.indexOf(id), ib = b.indexOf(id); if (ia < 0 && ib < 0) continue;
    if (ia >= 0 && ib >= 0) { const x = a[ia + 1], y = b[ib + 1]; if (x && y && x !== y) note(links, x, y, l); continue; }
    // L'autre bout est ailleurs : on nomme la case la plus proche qui ne nous contient pas.
    const [mine, other] = ia >= 0 ? [a, b] : [b, a]; let k = 0; while (mine[k] === other[k]) k++;
    if (ia >= 0) note(uses, id, other[k]!, l); else note(usedBy, other[k]!, id, l);
  }
  const list = (x: Map<string, LayerLink>): LayerLink[] => [...x.values()].sort((p, q) => q.n - p.n || by(p.from, q.from) || by(p.to, q.to));
  return { at, trail: trailOf(m, id), nodes, links: list(links), uses: list(uses), usedBy: list(usedBy) };
}
/** La même carte en schéma retouchable, des parties aux fichiers : le contenu des fichiers reste sur la carte du code. */
export function mapSchema(m: CodeMap, source: GenResult['source']): GenResult {
  const nodes: GenResult['nodes'] = [], edges: GenResult['edges'] = [], seen = new Set<string>(), kind = (n: MNode): string => (n.kind === 'fichier' ? 'fichier' : n.kind === 'groupe' ? 'dossier' : 'module');
  const walk = (id: string): void => { for (const k of m.kids.get(id) ?? []) { const n = m.nodes.get(k)!; nodes.push({ key: k, label: n.label, kind: kind(n), note: n.note, ...(id === ROOT ? {} : { inside: id }) }); if (n.kind !== 'fichier') walk(k); } };
  walk(ROOT);
  for (const l of m.links) { const k = `${l.from}>${l.to}`; if (!seen.has(k)) { seen.add(k); edges.push({ from: `f:${l.from}`, to: `f:${l.to}` }); } }
  return { type: 'archi', source, nodes, edges, summary: `${m.files} files, ${edges.length} links, one level at a time: open a box to see inside.` };
}
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;
/** « 12 fichiers · 3 pages · 2 services » */
export function sums(n: MNode): string {
  const c = n.counts, out = [n.kind === 'fichier' || !n.files ? '' : plural(n.files, 'fichier'), c.pages ? plural(c.pages, 'page') : '', c.api ? plural(c.api, 'service') : '', c.tables ? plural(c.tables, 'liste de données', 'listes de données') : '', c.commands ? plural(c.commands, 'action') : ''].filter(Boolean);
  return out.join(' · ');
}
/** Retrouve une case par son identifiant, son chemin ou son nom. */
export function findBox(m: CodeMap, ref: string): MNode | undefined {
  const r = ref.trim().replace(/^\.?\/+|\/+$/g, ''); if (!r) return m.nodes.get(ROOT);
  return m.nodes.get(ref) ?? m.nodes.get(`f:${r}`) ?? m.nodes.get(`d:${r}`) ?? [...m.nodes.values()].find((n) => n.kind !== 'projet' && n.label.toLowerCase() === r.toLowerCase());
}
