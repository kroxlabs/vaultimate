/** Génération d'un premier jet de schéma, sans IA, à partir d'une note, d'un dossier de notes ou du code d'un projet. Pur : texte en entrée, nœuds et liens (clés stables) en sortie. */
import { srcId, type GenEdge, type GenNode, type GenResult, type GenSource, type SType } from './schema';

const MAX_NODES = 160, MAX_NOTES = 250, MAX_CODE = 400;
const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const noExt = (p: string): string => p.replace(/\.[^./]+$/, '');
const lc = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Retire la mise en forme markdown courante d'un libellé. */
export const plain = (s: string): string => s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, a: string, b?: string) => b ?? a).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`~]+/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const short = (s: string, n = 60): string => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
/** Cibles [[liens]] d'un texte (sans alias ni ancre). */
export function wikilinks(text: string): string[] {
  const out: string[] = []; const re = /\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) { const t = m[1].trim(); if (t && !out.includes(t)) out.push(t); }
  return out;
}
/** Retire le frontmatter et les blocs de code. */
function body(text: string): string[] {
  let lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines[0]?.trim() === '---') { const end = lines.indexOf('---', 1); if (end > 0) lines = lines.slice(end + 1); }
  const out: string[] = []; let fence = false;
  for (const l of lines) { if (/^\s*(```|~~~)/.test(l)) { fence = !fence; continue; } if (!fence) out.push(l); }
  return out;
}
export const titleOf = (path: string, text: string): string => { const h = body(text).find((l) => /^#\s+\S/.test(l)); return short(plain(h ? h.replace(/^#\s+/, '') : noExt(base(path))), 70) || noExt(base(path)); };

/* ---------- une note ---------- */
type Role = 'root' | 'heading' | 'item' | 'step' | 'link' | 'event' | 'arrow';
interface Raw { key: string; label: string; role: Role; group?: string; order?: number; note?: string }
const ARROW = /\s*(?:-{1,2}>|=>|→|⟶|➜)\s*/;
const DATE = /^(?:\d{4}-\d{2}(?:-\d{2})?|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?|\d{1,2}[:h]\d{2}|[JTD][+-]?\d+\b|(?:jour|semaine|mois|day|week|phase|sprint|q)\s*\d+|\d{4}\b)/i;
/** Clé de tri d'une date ou d'un repère de temps en tête de texte (2025-03-01, 01/03/2025, 08:30, J+2, semaine 3…), sinon null. */
export function dateKey(t: string): string | null {
  let m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(t); if (m) return `${m[1]}-${m[2]}-${m[3] ?? '00'}`;
  m = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?/.exec(t); if (m) { const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : '0000'; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = /^(\d{1,2})[:h](\d{2})/.exec(t); if (m) return `T${m[1].padStart(2, '0')}:${m[2]}`;
  m = /^(?:[JTD]\s*([+-]?\d+)|(?:jour|semaine|mois|day|week|phase|sprint|q)\s*(\d+))/i.exec(t); if (m) return `N${String(Number(m[1] ?? m[2]) + 10000).padStart(6, '0')}`;
  m = /^(\d{4})\b/.exec(t); return m ? `${m[1]}-00-00` : null;
}
const slug = (s: string): string => lc(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'x';

/** Devine le type qui convient au contenu d'une note. */
export function guessNoteType(text: string): SType {
  const ls = body(text); let arrows = 0, numbered = 0, dated = 0, links = 0, bullets = 0;
  for (const l of ls) {
    const t = l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim();
    if (ARROW.test(l) && !/^\s*#/.test(l) && !/^\s*[|>]/.test(l)) arrows++;
    if (/^\s*\d+[.)]\s+/.test(l)) numbered++;
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(l)) { bullets++; if (DATE.test(t)) dated++; }
    else if (/^#{2,6}\s+/.test(l) && DATE.test(l.replace(/^#+\s+/, ''))) dated++;
    links += wikilinks(l).length;
  }
  if (dated >= 3 && dated * 2 >= bullets) return 'sequence';
  if (arrows >= 2 || numbered >= 3) return 'flux';
  if (links >= 3 || bullets >= 3) return 'carte';
  return arrows ? 'flux' : 'carte';
}

function kindFor(type: SType, role: Role, ins: number, outs: number, label: string): string {
  if (type === 'flux') { if (role === 'link') return 'donnée'; if (/\?\s*$/.test(label)) return 'décision'; if (!ins && outs) return 'début'; if (ins && !outs) return 'fin'; return 'étape'; }
  if (type === 'carte') return role === 'root' || role === 'heading' ? 'groupe' : role === 'link' ? 'note' : 'concept';
  if (type === 'sequence') return role === 'root' || role === 'heading' ? 'jalon' : role === 'link' ? 'acteur' : 'événement';
  return role === 'root' ? 'service' : role === 'heading' ? 'module' : role === 'link' ? 'externe' : 'module';
}

/** Note → schéma : titres (hiérarchie), listes, étapes numérotées (enchaînées), flèches « A -> B », [[liens]]. */
export function fromNote(path: string, text: string, force?: SType): GenResult {
  const type = force ?? guessNoteType(text), seqMode = type === 'sequence';
  const nodes = new Map<string, Raw>(), edges: GenEdge[] = [], ekeys = new Set<string>();
  const byLabel = new Map<string, string>();
  const node = (label: string, role: Role, extra: Partial<Raw> = {}): string => {
    const lab = short(plain(label)); if (!lab) return '';
    const k0 = byLabel.get(lc(lab)); if (k0) { const n = nodes.get(k0) as Raw; if (n.role === 'link' && role !== 'link') n.role = role; return k0; }
    if (nodes.size >= MAX_NODES) return '';
    const key = `${role === 'link' ? 'l' : role === 'heading' || role === 'root' ? 'h' : 'i'}:${slug(lab)}`;
    let k = key, i = 2; while (nodes.has(k)) k = `${key}-${i++}`;
    nodes.set(k, { key: k, label: lab, role, ...extra }); byLabel.set(lc(lab), k); return k;
  };
  const edge = (a: string, b: string, label = ''): void => { if (!a || !b || a === b) return; const k = `${a}>${b}`; if (ekeys.has(k)) return; ekeys.add(k); edges.push({ from: a, to: b, label: short(label, 40) }); };
  const lines = body(text);
  const h1 = lines.find((l) => /^#\s+\S/.test(l));
  const root = node(h1 ? h1.replace(/^#\s+/, '') : noExt(base(path)), 'root');
  const stack: { level: number; key: string; label: string }[] = [{ level: 1, key: root, label: (nodes.get(root) as Raw).label }];
  let lastStep = '', listParents: { indent: number; key: string }[] = [], order = 0;
  const events: { key: string; lane: string; date: string | null }[] = [];
  const linksFrom = (from: string, l: string): void => { for (const t of wikilinks(l)) edge(from, node(t, 'link')); };
  for (const raw of lines) {
    const hm = /^(#{1,6})\s+(.+)$/.exec(raw);
    if (hm) {
      const level = hm[1].length; if (level === 1 && hm[2].trim() === (h1 ?? '').replace(/^#\s+/, '').trim()) continue;
      while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
      const parent = stack[stack.length - 1];
      const label = plain(hm[2]);
      if (seqMode) { stack.push({ level, key: parent.key, label }); lastStep = ''; listParents = []; continue; }
      const k = node(label, 'heading'); edge(parent.key, k); linksFrom(k, hm[2]);
      stack.push({ level, key: k, label }); lastStep = ''; listParents = []; continue;
    }
    if (!raw.trim()) { continue; }
    const cur = stack[stack.length - 1];
    const lm = /^(\s*)([-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(raw);
    const content = lm ? lm[3] : raw.trim();
    if (/^\s*[|>]/.test(raw) && !lm) continue;
    // flèches : A -> B -> C (avec « : libellé » final facultatif)
    if (ARROW.test(content) && !/^https?:/.test(content)) {
      const [chain, lab] = content.split(/\s+:\s+(?=[^:]*$)/);
      const parts = chain.split(ARROW).map((x) => x.trim()).filter(Boolean);
      if (parts.length >= 2) { const ks = parts.map((p) => node(p, 'arrow', { group: seqMode ? cur.label : undefined })); for (let i = 1; i < ks.length; i++) edge(ks[i - 1], ks[i], i === ks.length - 1 ? lab ?? '' : ''); continue; }
    }
    if (!lm) { if (cur.key) linksFrom(cur.key, raw); continue; }
    const indent = lm[1].replace(/\t/g, '  ').length, numbered = /\d/.test(lm[2]);
    while (listParents.length && listParents[listParents.length - 1].indent >= indent) listParents.pop();
    const parent = listParents[listParents.length - 1]?.key ?? cur.key;
    if (seqMode) {
      const am = /^([^:]{1,30}?)\s*:\s+(.+)$/.exec(plain(content)), dated = DATE.test(plain(content));
      const lane = am && !dated ? am[1] : cur.label;
      const k = node(am && !dated ? am[2] : content, 'event', { group: short(lane, 40), order: order++ });
      if (k) events.push({ key: k, lane, date: dateKey(plain(content)) }); linksFrom(k, content); continue;
    }
    const k = node(content, numbered ? 'step' : 'item');
    if (!k) continue;
    if (numbered && !listParents.length) { edge(lastStep || parent, k); lastStep = k; }
    else edge(parent, k);
    linksFrom(k, content);
    listParents.push({ indent, key: k });
  }
  if (events.length) { // datés : ordre chronologique, une ligne de vie par couloir ; sinon ordre du texte, passage de relais d'un acteur à l'autre
    const dated = events.filter((e) => e.date).length * 2 >= events.length;
    const seqd = dated ? events.map((e, i) => ({ ...e, i })).sort((a, b) => (a.date ?? '~').localeCompare(b.date ?? '~') || a.i - b.i) : events;
    const slots = dated ? [...new Set(seqd.map((e) => e.date ?? '~'))] : [];
    seqd.forEach((e, i) => { (nodes.get(e.key) as Raw).order = dated ? slots.indexOf(e.date ?? '~') : i; });
    const lastIn = new Map<string, string>(); let prev = '';
    for (const e of seqd) { if (dated) { const p = lastIn.get(e.lane); if (p) edge(p, e.key); lastIn.set(e.lane, e.key); } else { if (prev) edge(prev, e.key); prev = e.key; } }
  }
  const ins = new Map<string, number>(), outs = new Map<string, number>();
  for (const e of edges) { outs.set(e.from, (outs.get(e.from) ?? 0) + 1); ins.set(e.to, (ins.get(e.to) ?? 0) + 1); }
  const out: GenNode[] = [...nodes.values()].map((n) => ({ key: n.key, label: n.label, kind: kindFor(type, n.role, ins.get(n.key) ?? 0, outs.get(n.key) ?? 0, n.label), ...(n.group ? { group: n.group } : {}), ...(n.order !== undefined ? { order: n.order } : {}) }));
  if (seqMode) { // la note elle-même n'est pas un événement : on l'enlève si elle n'a pas de lien
    const r = out.findIndex((n) => n.key === root); if (r >= 0 && !(ins.get(root) || outs.get(root))) out.splice(r, 1);
  }
  return { type, source: { kind: 'note', path }, nodes: out, edges, summary: `${out.length} elements and ${edges.length} links from note ${path} (${type}).` };
}

/* ---------- un dossier de notes ---------- */
/** Dossier → carte : une note = un nœud, regroupées par sous-dossier ; [[liens]] et liens markdown vers des .md = liens. */
export function fromFolder(files: Map<string, string>, folder: string, force?: SType): GenResult {
  const pre = folder.replace(/^\/+|\/+$/g, '');
  let paths = [...files.keys()].filter((p) => /\.md$/i.test(p) && (!pre || p.startsWith(pre + '/'))).sort();
  const byBase = new Map<string, string[]>(); for (const p of paths) { const b = lc(noExt(base(p))); byBase.set(b, [...(byBase.get(b) ?? []), p]); }
  const resolve = (from: string, t: string): string | undefined => {
    const x = t.trim().replace(/\\/g, '/'); const withMd = /\.md$/i.test(x) ? x : `${x}.md`;
    if (files.has(withMd)) return withMd;
    const rel = [...dirOf(from).split('/').filter(Boolean), ...withMd.split('/')].reduce<string[]>((a, s) => (s === '..' ? a.slice(0, -1) : s === '.' ? a : [...a, s]), []).join('/');
    if (files.has(rel)) return rel;
    const c = byBase.get(lc(noExt(base(x)))); return c?.length === 1 ? c[0] : c?.find((p) => p.toLowerCase().endsWith(withMd.toLowerCase()));
  };
  const linksOf = (p: string): string[] => { const t = files.get(p) ?? ''; const out = new Set<string>(); for (const w of wikilinks(t)) { const r = resolve(p, w); if (r) out.add(r); } const re = /\]\(([^)\s]+\.md)(?:#[^)]*)?\)/gi; let m: RegExpExecArray | null; while ((m = re.exec(t))) { if (/^[a-z]+:/i.test(m[1])) continue; const r = resolve(p, decodeURI(m[1])); if (r) out.add(r); } out.delete(p); return [...out]; };
  if (paths.length > MAX_NOTES) { const deg = new Map(paths.map((p) => [p, linksOf(p).length])); paths = [...paths].sort((a, b) => (deg.get(b) ?? 0) - (deg.get(a) ?? 0) || a.localeCompare(b)).slice(0, MAX_NOTES).sort(); }
  const keep = new Set(paths), titles = new Map(paths.map((p) => [p, titleOf(p, files.get(p) ?? '')])), seen = new Map<string, number>();
  for (const t of titles.values()) seen.set(lc(t), (seen.get(lc(t)) ?? 0) + 1);
  const type = force ?? 'carte';
  const groupOf = (p: string): string => { const r = pre ? p.slice(pre.length + 1) : p; return r.includes('/') ? r.slice(0, r.indexOf('/')) : '(racine)'; };
  const edges: GenEdge[] = [];
  for (const p of paths) for (const t of linksOf(p)) if (keep.has(t)) edges.push({ from: p, to: t });
  const ins = new Map<string, number>(), outs = new Map<string, number>(); for (const e of edges) { outs.set(e.from, (outs.get(e.from) ?? 0) + 1); ins.set(e.to, (ins.get(e.to) ?? 0) + 1); }
  const nodes: GenNode[] = paths.map((p, i) => { const t = titles.get(p) as string; const lab = (seen.get(lc(t)) ?? 0) > 1 ? short(`${t} (${dirOf(p) || 'racine'})`, 80) : t; return { key: p, label: lab, kind: type === 'carte' ? 'note' : kindFor(type, 'item', ins.get(p) ?? 0, outs.get(p) ?? 0, lab), group: groupOf(p), ...(type === 'sequence' ? { order: i } : {}) }; });
  return { type, source: { kind: 'folder', path: pre }, nodes, edges, summary: `${nodes.length} notes and ${edges.length} links from folder ${pre || '(whole space)'}.` };
}

/* ---------- le code d'un projet ---------- */
const CODE_EXT = /\.(?:tsx?|jsx?|mjs|cjs|py|rs|go)$/i;
const IGNORE = /(?:^|\/)(?:node_modules|dist|target|\.git|\.vaultimate|build|\.next|vendor|__pycache__|\.venv|venv|coverage|out)(?:\/|$)/;
export const isCodeFile = (p: string): boolean => CODE_EXT.test(p) && !/\.d\.ts$/i.test(p) && !IGNORE.test(p);
/** Fichiers à lire pour analyser un projet (au plus 400, les plus petits d'abord à égalité de profondeur). */
export function codeCandidates(entries: { p: string; d: boolean; s: number }[], prefix = ''): string[] {
  const pre = prefix.replace(/^\/+|\/+$/g, '');
  const ok = entries.filter((e) => !e.d && e.s <= 200 * 1024 && (!pre || e.p.startsWith(pre + '/')) && (isCodeFile(e.p) || (base(e.p) === 'go.mod' && !IGNORE.test(e.p))));
  return ok.sort((a, b) => a.p.split('/').length - b.p.split('/').length || a.p.localeCompare(b.p)).slice(0, MAX_CODE).map((e) => e.p).sort();
}
const PY_STD = new Set('os sys re json typing time datetime math random collections itertools functools pathlib subprocess logging abc dataclasses enum io unittest argparse asyncio shutil tempfile copy uuid hashlib base64 csv sqlite3 threading queue socket http urllib string textwrap contextlib inspect traceback pickle glob platform signal struct types warnings weakref decimal fractions statistics heapq bisect operator pprint zipfile gzip tarfile secrets hmac __future__'.split(' '));
const NODE_STD = new Set('fs path os url util crypto child_process http https net events stream zlib assert buffer process readline worker_threads module tty dns timers perf_hooks querystring string_decoder vm'.split(' '));
const RS_STD = new Set(['std', 'core', 'alloc', 'crate', 'self', 'super']);
export interface Import { spec: string; lang: 'js' | 'py' | 'rs' | 'go'; level?: number; names?: string[]; mod?: boolean; /** Ligne du fichier où il est écrit. */ line?: number }
/** Un commentaire retiré laisse ses lignes vides : les numéros de ligne restent justes. */
const hollow = (c: string): string => c.replace(/[^\n]/g, '');
const lineCount = (t: string): ((i: number) => number) => { let at = 0, n = 1; return (i) => { if (i < at) { at = 0; n = 1; } for (; at < i; at++) if (t.charCodeAt(at) === 10) n++; return n; }; };
/** Imports d'un fichier source (sans exécuter quoi que ce soit : expressions régulières sur le texte sans commentaires). */
export function parseImports(path: string, text: string): Import[] {
  const out: Import[] = [];
  if (/\.(?:tsx?|jsx?|mjs|cjs)$/i.test(path)) {
    const t = text.replace(/\/\*[\s\S]*?\*\//g, hollow).replace(/(^|[^:'"`])\/\/.*$/gm, '$1'), at = lineCount(t);
    const re = /(?:^|[;\s])(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"\n]+)['"]|(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g; let m: RegExpExecArray | null;
    while ((m = re.exec(t))) out.push({ spec: m[1] ?? m[2], lang: 'js', line: at(m.index + m[0].length) });
  } else if (/\.py$/i.test(path)) {
    const t = text.replace(/("""|''')[\s\S]*?\1/g, hollow);
    for (const [i, l] of t.split('\n').entries()) {
      const s = l.replace(/#.*$/, '').trim();
      let m = /^from\s+(\.*)([\w.]*)\s+import\s+\(?([\w\s,*]+)\)?/.exec(s);
      if (m) { out.push({ spec: m[2], lang: 'py', level: m[1].length, names: m[3].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter((x) => x && x !== '*'), line: i + 1 }); continue; }
      m = /^import\s+([\w.\s,]+)$/.exec(s);
      if (m) for (const x of m[1].split(',')) { const n = x.trim().split(/\s+as\s+/)[0]; if (n) out.push({ spec: n, lang: 'py', level: 0, line: i + 1 }); }
    }
  } else if (/\.rs$/i.test(path)) {
    const t = text.replace(/\/\*[\s\S]*?\*\//g, hollow).replace(/\/\/.*$/gm, ''), at = lineCount(t);
    const re = /(?:^|\n)\s*(?:pub(?:\([^)]*\))?\s+)?(?:(mod)\s+(\w+)\s*;|use\s+([^;]+);|extern\s+crate\s+(\w+))/g; let m: RegExpExecArray | null;
    while ((m = re.exec(t))) {
      const n0 = out.length, line = at(m.index + m[0].length);
      if (m[1]) out.push({ spec: m[2], lang: 'rs', mod: true });
      else if (m[4]) out.push({ spec: m[4], lang: 'rs' });
      else { const u = m[3].replace(/\s+/g, ''); const b = u.indexOf('{'); if (b < 0) out.push({ spec: u.replace(/::\*$/, ''), lang: 'rs' }); else { const head = u.slice(0, b).replace(/::$/, ''); const inner = u.slice(b + 1, u.lastIndexOf('}')); let depth = 0, cur = ''; const items: string[] = []; for (const ch of inner) { if (ch === '{') depth++; if (ch === '}') depth--; if (ch === ',' && !depth) { items.push(cur); cur = ''; } else cur += ch; } items.push(cur); for (const it of items) { const x = it.split('{')[0].replace(/::$/, '').replace(/\bas\b.*$/, ''); out.push({ spec: x && x !== 'self' ? `${head}::${x}` : head, lang: 'rs' }); } } }
      for (const x of out.slice(n0)) x.line = line;
    }
    // `crate::module::fonction(…)` écrit en plein code, sans `use`.
    const rest = t.replace(re, hollow), here = lineCount(rest); for (const x of rest.matchAll(/\bcrate::\w+(?:::\w+)*/g)) out.push({ spec: x[0], lang: 'rs', line: here(x.index) });
  } else if (/\.go$/i.test(path)) {
    const t = text.replace(/\/\*[\s\S]*?\*\//g, hollow).replace(/\/\/.*$/gm, ''), at = lineCount(t);
    const re = /\bimport\s*(?:\(([^)]*)\)|(?:[\w.]+\s+)?"([^"]+)")/g; let m: RegExpExecArray | null;
    while ((m = re.exec(t))) { const line = at(m.index); if (m[2]) out.push({ spec: m[2], lang: 'go', line }); else for (const q of m[1].matchAll(/"([^"]+)"/g)) out.push({ spec: q[1], lang: 'go', line }); }
  }
  return out;
}
const joinPath = (...parts: string[]): string => parts.join('/').split('/').reduce<string[]>((a, s) => (s === '..' ? a.slice(0, -1) : s === '.' || !s ? a : [...a, s]), []).join('/');

/** Les dépendances écrites dans le code : quel fichier en appelle un autre (`to` finit par « / » pour un dossier Go), et à quelle ligne. */
export interface CodeDeps { deps: { from: string; to: string; line: number }[]; ext: { from: string; name: string; line: number }[] }
export function importGraph(files: { path: string; text: string }[]): CodeDeps {
  const code = files.filter((f) => isCodeFile(f.path)), set = new Set(code.map((f) => f.path));
  const gomods = files.filter((f) => base(f.path) === 'go.mod').map((f) => ({ dir: dirOf(f.path), mod: /^module\s+(\S+)/m.exec(f.text)?.[1] ?? '' })).filter((g) => g.mod);
  const dirsWithGo = new Set(code.filter((f) => /\.go$/i.test(f.path)).map((f) => dirOf(f.path)));
  const lower = new Map([...set].map((p) => [p.toLowerCase(), p]));
  const tryFiles = (cands: string[]): string | undefined => { for (const c of cands) { if (set.has(c)) return c; const l = lower.get(c.toLowerCase()); if (l) return l; } return undefined; };
  const bySuffix = (suffix: string): string | undefined => { const hits = [...set].filter((p) => p === suffix || p.endsWith('/' + suffix)); return hits.length === 1 ? hits[0] : hits.sort((a, b) => a.length - b.length)[0]; };
  const crateRoot = (p: string): string => { let d = dirOf(p); for (;;) { if (set.has(joinPath(d, 'lib.rs')) || set.has(joinPath(d, 'main.rs'))) return d; if (!d) return dirOf(p); d = dirOf(d); } };
  const rsModDir = (p: string): string => { const b = base(p); return /^(?:mod|lib|main)\.rs$/.test(b) ? dirOf(p) : joinPath(dirOf(p), noExt(b)); };
  const rsResolve = (dirParts: string, segs: string[]): string | undefined => { for (let n = segs.length; n >= 1; n--) { const p = joinPath(dirParts, ...segs.slice(0, n)); const r = tryFiles([`${p}.rs`, `${p}/mod.rs`]); if (r) return r; } return undefined; };
  const deps: CodeDeps['deps'] = [], ext: CodeDeps['ext'] = [];
  // Un projet en plusieurs paquets : « @moi/commun » est un dossier d'ici, pas une bibliothèque.
  const packs = new Map<string, string>(); for (const f of files) if (base(f.path) === 'package.json') { const n = /"name"\s*:\s*"([^"]+)"/.exec(f.text)?.[1]; if (n && !packs.has(n)) packs.set(n, dirOf(f.path)); }
  const resolve = (from: string, im: Import): { file?: string; dir?: string; ext?: string } => {
    if (im.lang === 'js') {
      const s = im.spec;
      if (s.startsWith('.') || s.startsWith('/') || s.startsWith('@/') || s.startsWith('~/')) {
        const exts = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
        const forms = (p: string): string[] => { const stem = p.replace(/\.(?:js|jsx|mjs|cjs)$/i, ''); return [p, ...exts.map((e) => stem + e), ...exts.map((e) => `${p}/index${e}`)]; };
        // « @/x » part de la racine de l'application la plus proche, ou de son dossier src.
        const roots: string[] = []; for (let d = dirOf(from); ; d = dirOf(d)) { roots.push(joinPath(d, 'src', s.slice(2)), joinPath(d, s.slice(2))); if (!d) break; }
        return { file: tryFiles((s.startsWith('.') ? [joinPath(dirOf(from), s)] : s.startsWith('/') ? [joinPath(s)] : roots).flatMap(forms)) ?? (s.startsWith('@/') || s.startsWith('~/') ? bySuffix(s.slice(2) + '.ts') : undefined) };
      }
      const name = s.replace(/^node:/, '').split('/').slice(0, s.startsWith('@') ? 2 : 1).join('/');
      if (packs.has(name)) {
        const home = packs.get(name)!, rest = s.slice(name.length + 1), at = (rest ? [joinPath(home, rest), joinPath(home, 'src', rest)] : ['src/index', 'index', 'src/main', 'main', 'lib/index'].map((x) => joinPath(home, x)));
        const hit = tryFiles(at.flatMap((p) => { const q = p.replace(/\.(?:js|jsx|mjs|cjs)$/i, ''); return [p, ...['.ts', '.tsx', '.js', '.jsx', '.mjs'].flatMap((e) => [q + e, `${p}/index${e}`])]; }));
        return { file: hit }; // un style ou une image d'un paquet d'ici n'en fait pas une bibliothèque
      }
      return s.startsWith('node:') || NODE_STD.has(name) ? {} : { ext: name };
    }
    if (im.lang === 'py') {
      const segs = im.spec.split('.').filter(Boolean);
      if (im.level) {
        let d = dirOf(from); for (let i = 1; i < im.level; i++) d = dirOf(d);
        const p = joinPath(d, ...segs); const hit = segs.length ? tryFiles([`${p}.py`, `${p}/__init__.py`]) : undefined;
        if (hit && !hit.endsWith('__init__.py')) return { file: hit };
        for (const n of im.names ?? []) { const q = tryFiles([`${joinPath(p, n)}.py`, `${joinPath(p, n)}/__init__.py`]); if (q) return { file: q }; }
        return { file: hit };
      }
      for (let n = segs.length; n >= 1; n--) { const p = segs.slice(0, n).join('/'); const r = tryFiles([`${p}.py`, `${p}/__init__.py`, `src/${p}.py`, `src/${p}/__init__.py`]) ?? bySuffix(`${p}.py`) ?? bySuffix(`${p}/__init__.py`); if (r) { if (n === segs.length) for (const nm of im.names ?? []) { const q = tryFiles([`${dirOf(r)}/${nm}.py`]); if (q && r.endsWith('__init__.py')) return { file: q }; } return { file: r }; } }
      return PY_STD.has(segs[0]) ? {} : { ext: segs[0] };
    }
    if (im.lang === 'rs') {
      if (im.mod) return { file: tryFiles([joinPath(rsModDir(from), `${im.spec}.rs`), joinPath(rsModDir(from), im.spec, 'mod.rs')]) };
      const segs = im.spec.split('::').filter(Boolean); if (!segs.length) return {};
      if (segs[0] === 'crate') return { file: rsResolve(crateRoot(from), segs.slice(1)) };
      if (segs[0] === 'self') return { file: rsResolve(rsModDir(from), segs.slice(1)) };
      if (segs[0] === 'super') { let d = rsModDir(from), i = 0; while (segs[i] === 'super') { d = dirOf(d); i++; } return { file: rsResolve(d, segs.slice(i)) ?? tryFiles([`${d}.rs`, `${d}/mod.rs`]) }; }
      const local = rsResolve(rsModDir(from), segs); if (local) return { file: local }; // `use module::x` après un `mod module;`
      return RS_STD.has(segs[0]) ? {} : { ext: segs[0] };
    }
    for (const g of gomods) if (im.spec === g.mod || im.spec.startsWith(g.mod + '/')) { const d = joinPath(g.dir, im.spec.slice(g.mod.length)); return dirsWithGo.has(d) ? { dir: d } : {}; }
    return im.spec.includes('.') ? { ext: im.spec.split('/').slice(0, 3).join('/') } : {};
  };
  for (const f of code) for (const im of parseImports(f.path, f.text)) {
    const r = resolve(f.path, im);
    if (r.file && r.file !== f.path) deps.push({ from: f.path, to: r.file, line: im.line ?? 1 }); else if (r.dir && r.dir !== dirOf(f.path)) deps.push({ from: f.path, to: `${r.dir}/`, line: im.line ?? 1 });
    else if (r.ext) ext.push({ from: f.path, name: r.ext, line: im.line ?? 1 });
  }
  return { deps, ext };
}

/** Projet → architecture : fichiers ou dossiers = nœuds, imports internes = liens, principales dépendances externes. */
export function fromCode(files: { path: string; text: string }[], prefix = '', force?: SType): GenResult {
  const code = files.filter((f) => isCodeFile(f.path)).slice(0, MAX_CODE), kept = new Set(code.map((f) => f.path));
  const g = importGraph(files.filter((f) => kept.has(f.path) || base(f.path) === 'go.mod'));
  const deps = g.deps.map((x): [string, string] => [x.from, x.to]), extUse = g.ext.map((x): [string, string] => [x.from, x.name]);
  const ext = new Map<string, number>(); for (const x of g.ext) ext.set(x.name, (ext.get(x.name) ?? 0) + 1);
  // granularité : un nœud par fichier pour un petit projet, sinon par dossier (profondeur réduite tant qu'il y en a trop)
  const pre = prefix.replace(/^\/+|\/+$/g, '');
  const rel = (p: string): string => (pre && p.startsWith(pre + '/') ? p.slice(pre.length + 1) : p);
  const perFile = code.length <= 40;
  let depth = 6; const dirKey = (p: string, d: number): string => { const r = rel(p.endsWith('/') ? p.slice(0, -1) : dirOf(p)); return r.split('/').filter(Boolean).slice(0, d).join('/'); };
  if (!perFile) while (depth > 1 && new Set(code.map((f) => dirKey(f.path, depth))).size > 45) depth--;
  const keyOf = (p: string): string => (perFile && !p.endsWith('/') && !/\.go$/i.test(p) ? `f:${p}` : `d:${dirKey(p.endsWith('/') ? p : p, depth) || '.'}`);
  const nodes = new Map<string, GenNode>(), counts = new Map<string, number>(), files0 = new Map<string, number>();
  const ENTRY = /^(?:main|index|app|server|lib|__main__|mod)\.\w+$/i;
  const addNode = (k: string, path: string): void => {
    files0.set(k, (files0.get(k) ?? 0) + 1); if (nodes.has(k)) return;
    const isDir = k.startsWith('d:'), r = rel(path), label = isDir ? (k.slice(2) === '.' ? '(racine)' : k.slice(2)) : base(r);
    const grp = isDir ? (k.slice(2).split('/')[0] || '(racine)') : (dirOf(r) || '(racine)');
    nodes.set(k, { key: k, label, kind: isDir ? 'dossier' : ENTRY.test(base(r)) ? 'service' : 'module', group: grp });
  };
  for (const f of code) addNode(keyOf(f.path), f.path);
  for (const [a, b] of deps) { const ka = keyOf(a), kb = keyOf(b); if (ka === kb) continue; if (!nodes.has(kb)) addNode(kb, b.endsWith('/') ? b + 'x' : b); const k = `${ka}>${kb}`; counts.set(k, (counts.get(k) ?? 0) + 1); }
  const topExt = [...ext].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([n]) => n);
  for (const n of topExt) nodes.set(`x:${n}`, { key: `x:${n}`, label: n, kind: 'externe', group: 'externe' });
  for (const [a, n] of extUse) { if (!topExt.includes(n)) continue; const k = `${keyOf(a)}>x:${n}`; counts.set(k, (counts.get(k) ?? 0) + 1); }
  // libellés uniques
  const seen = new Map<string, number>(); for (const n of nodes.values()) seen.set(lc(n.label), (seen.get(lc(n.label)) ?? 0) + 1);
  for (const n of nodes.values()) if ((seen.get(lc(n.label)) ?? 0) > 1 && n.key.startsWith('f:')) n.label = short(rel(n.key.slice(2)), 80);
  if (!perFile) for (const n of nodes.values()) if (n.key.startsWith('d:')) { const c = files0.get(n.key) ?? 0; n.label = short(`${n.label}`, 70); if (c) n.note = `${c} fichier${c > 1 ? 's' : ''}`; }
  const type = force ?? 'archi';
  const edges: GenEdge[] = [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([k, c]) => { const [from, to] = k.split('>'); return { from, to, label: c > 1 ? `×${c}` : '' }; });
  let list = [...nodes.values()].sort((a, b) => a.key.localeCompare(b.key));
  if (list.length > MAX_NODES) { const deg = new Map<string, number>(); for (const e of edges) { deg.set(e.from, (deg.get(e.from) ?? 0) + 1); deg.set(e.to, (deg.get(e.to) ?? 0) + 1); } list = list.sort((a, b) => (deg.get(b.key) ?? 0) - (deg.get(a.key) ?? 0) || a.key.localeCompare(b.key)).slice(0, MAX_NODES); }
  if (type !== 'archi') for (const n of list) n.kind = type === 'carte' ? (n.kind === 'externe' ? 'source' : 'concept') : type === 'flux' ? 'étape' : 'événement';
  const keep = new Set(list.map((n) => n.key));
  const es = edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  return { type, source: { kind: 'code', path: pre }, nodes: list, edges: es, summary: `${list.length} ${perFile ? 'files' : 'folders'} and ${es.length} import links from ${code.length} source files${pre ? ` under ${pre}` : ''}${topExt.length ? `; main external dependencies: ${topExt.join(', ')}` : ''}.` };
}

/** Choix de la source et génération. `files` : notes de l'espace ; `code` : fichiers lus sur le disque. */
export function generate(src: GenSource, input: { files?: Map<string, string>; code?: { path: string; text: string }[] }, force?: SType): GenResult | string {
  if (src.kind === 'note') {
    const f = input.files; if (!f) return 'No notes in this workspace.';
    const p = src.path.trim(); const hit = f.has(p) ? p : [...f.keys()].find((k) => k.toLowerCase() === p.toLowerCase() || k.toLowerCase() === `${p.toLowerCase()}.md` || noExt(base(k)).toLowerCase() === p.toLowerCase());
    if (!hit) return `Unknown note "${p}".`;
    return fromNote(hit, f.get(hit) ?? '', force);
  }
  if (src.kind === 'folder') { const f = input.files; if (!f) return 'No notes in this workspace.'; const r = fromFolder(f, src.path, force); return r.nodes.length ? r : `No note under "${src.path}".`; }
  const c = input.code ?? []; const r = fromCode(c, src.path, force);
  return r.nodes.length ? r : `No source file (ts, js, py, rs, go) found${src.path ? ` under "${src.path}"` : ''}.`;
}
export { srcId };
