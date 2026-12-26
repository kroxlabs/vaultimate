/** Lire du code ou une note pour fabriquer un diagramme, et l'exporter en SQL, Mermaid ou PlantUML. Pur. */
import { addLink, arrange, freeName, newDiagram, node, type Diagram, type DNode, type Field, type Kind } from './diagram';

export interface Source { path: string; text: string }

function upsert(d: Diagram, name: string): DNode {
  let n = d.nodes.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!n) { n = node({ name }, d.kind); d.nodes.push(n); }
  return n;
}
const clean = (s: string): string => s.replace(/[`"[\]]/g, '').trim();

/* ---------- SQL ---------- */
/** Découpe au premier niveau de parenthèses. */
function splitTop(body: string): string[] {
  const out: string[] = []; let depth = 0, cur = '';
  for (const c of body) { if (c === '(') depth++; if (c === ')') depth--; if (c === ',' && !depth) { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}
export function fromSql(d: Diagram, sql: string): void {
  const src = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const refs: { child: string; parent: string; col: string }[] = [];
  const create = /create\s+table\s+(?:if\s+not\s+exists\s+)?([`"[\]\w.]+)\s*\(/gi;
  for (let m = create.exec(src); m; m = create.exec(src)) {
    let depth = 1, i = create.lastIndex;
    for (; i < src.length && depth; i++) { if (src[i] === '(') depth++; if (src[i] === ')') depth--; }
    const table = clean(m[1].split('.').pop()!);
    const n = upsert(d, table); n.fields = [];
    const mark = (cols: string, key: Field['key']): void => { for (const c of cols.split(',').map(clean)) { const f = n.fields.find((x) => x.name.toLowerCase() === c.toLowerCase()); if (f && f.key !== 'pk') f.key = key; } };
    for (const part of splitTop(src.slice(create.lastIndex, i - 1))) {
      const line = part.replace(/^constraint\s+\S+\s+/i, '');
      let k: RegExpExecArray | null;
      if ((k = /^primary\s+key\s*\(([^)]+)\)/i.exec(line))) mark(k[1], 'pk');
      else if ((k = /^foreign\s+key\s*\(([^)]+)\)\s*references\s+([`"[\]\w.]+)/i.exec(line))) { mark(k[1], 'fk'); refs.push({ child: table, parent: clean(k[2].split('.').pop()!), col: clean(k[1]) }); }
      else if ((k = /^unique(?:\s+key)?[^(]*\(([^)]+)\)/i.exec(line))) mark(k[1], 'uq');
      else if (/^(key|index|check|fulltext|exclude)\b/i.test(line)) continue;
      else if ((k = /^([`"[\]\w]+)\s+([a-z_]+(?:\s*\([^)]*\))?)/i.exec(line))) {
        const ref = /\breferences\s+([`"[\]\w.]+)/i.exec(line);
        n.fields.push({ name: clean(k[1]), type: k[2].replace(/\s+/g, ''), key: /primary\s+key/i.test(line) ? 'pk' : ref ? 'fk' : /\bunique\b/i.test(line) ? 'uq' : '' });
        if (ref) refs.push({ child: table, parent: clean(ref[1].split('.').pop()!), col: clean(k[1]) });
      }
    }
  }
  const alter = /alter\s+table\s+(?:only\s+)?([`"[\]\w.]+)[^;]*?foreign\s+key\s*\(([^)]+)\)\s*references\s+([`"[\]\w.]+)/gi;
  for (let m = alter.exec(src); m; m = alter.exec(src)) refs.push({ child: clean(m[1].split('.').pop()!), parent: clean(m[3].split('.').pop()!), col: clean(m[2]) });
  for (const r of refs) { const p = upsert(d, r.parent), c = upsert(d, r.child); const f = c.fields.find((x) => x.name === r.col); if (f && f.key !== 'pk') f.key = 'fk'; addLink(d, p.id, c.id, f?.key === 'uq' ? '1-1' : '1-n'); }
}

/* ---------- Prisma ---------- */
export function fromPrisma(d: Diagram, schema: string): void {
  const models = [...schema.matchAll(/^\s*model\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm)].map((m) => ({ name: m[1], lines: m[2].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//') && !l.startsWith('@@')) }));
  const names = new Set(models.map((m) => m.name));
  for (const m of models) upsert(d, m.name).fields = [];
  for (const m of models) {
    const n = upsert(d, m.name);
    const fks = new Set(m.lines.flatMap((l) => (/fields:\s*\[([^\]]+)\]/.exec(l)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)));
    for (const l of m.lines) {
      const p = /^(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/.exec(l); if (!p) continue;
      const [, name, type, list, optional, rest] = p;
      if (names.has(type)) {
        const other = models.find((x) => x.name === type)!;
        if (list) { if (other.lines.some((x) => new RegExp(`^\\w+\\s+${m.name}\\[\\]`).test(x)) && m.name < type) addLink(d, n.id, upsert(d, type).id, 'n-n'); }
        else if (/fields:/.test(rest)) {
          const col = /fields:\s*\[\s*(\w+)/.exec(rest)![1];
          const unique = m.lines.some((x) => x.startsWith(col + ' ') && /@unique|@id/.test(x));
          addLink(d, upsert(d, type).id, n.id, unique ? '1-1' : optional ? '01-n' : '1-n');
        }
        continue;
      }
      n.fields.push({ name, type: type + (list ?? '') + (optional ?? ''), key: /@id\b/.test(rest) ? 'pk' : fks.has(name) ? 'fk' : /@unique\b/.test(rest) ? 'uq' : '' });
    }
  }
}

/* ---------- classes : TypeScript, JavaScript, Java, C#, Python ---------- */
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'new', 'else', 'do', 'try', 'throw', 'await', 'super']);
export function fromClasses(d: Diagram, files: Source[]): void {
  const parents: { child: string; parent: string; kind: string }[] = [];
  for (const f of files) {
    if (/\.py$/i.test(f.path)) {
      const lines = f.text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const m = /^class\s+(\w+)(?:\(([^)]*)\))?\s*:/.exec(lines[i]); if (!m) continue;
        const n = upsert(d, m[1]);
        for (const base of (m[2] ?? '').split(',').map((s) => s.trim()).filter((s) => /^\w+$/.test(s) && s !== 'object')) parents.push({ child: m[1], parent: base, kind: 'heritage' });
        for (let j = i + 1; j < lines.length && (/^\s/.test(lines[j]) || !lines[j].trim()); j++) {
          const def = /^\s{2,4}def\s+(\w+)\s*\(/.exec(lines[j]); if (def && !def[1].startsWith('__') && n.methods.length < 20) n.methods.push(`${def[1]}()`);
          const att = /^\s+self\.(\w+)\s*(?::\s*([\w[\], .]+?))?\s*=/.exec(lines[j]) ?? /^\s{2,4}(\w+)\s*:\s*([\w[\], .]+?)\s*(?:=.*)?$/.exec(lines[j]);
          if (att && n.fields.length < 30 && !n.fields.some((x) => x.name === att[1])) n.fields.push({ name: att[1], type: (att[2] ?? '').trim(), key: '' });
        }
      }
      continue;
    }
    const src = f.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
    const decl = /^[ \t]*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|internal\s+)?(?:abstract\s+|final\s+|sealed\s+|partial\s+)?(class|interface)\s+(\w+)(?:\s*<[^>{]*>)?([^{;]*)\{/gm;
    for (let m = decl.exec(src); m; m = decl.exec(src)) {
      const n = upsert(d, m[2]);
      const tail = m[3];
      const ext = /\bextends\s+(\w+)/.exec(tail)?.[1] ?? /^\s*:\s*(\w+)/.exec(tail)?.[1];
      if (ext) parents.push({ child: m[2], parent: ext, kind: 'heritage' });
      for (const i of (/\bimplements\s+([\w\s,<>]+)/.exec(tail)?.[1] ?? '').split(',').map((s) => s.trim().split('<')[0]).filter(Boolean)) parents.push({ child: m[2], parent: i, kind: 'implemente' });
      // Corps de la classe : on ne lit que le premier niveau.
      let depth = 1, i = decl.lastIndex, top = '';
      for (; i < src.length && depth; i++) { const c = src[i]; if (c === '{') { if (depth === 1) top += '{\n'; depth++; } else if (c === '}') depth--; else if (depth === 1) top += c; }
      for (const raw of top.split(/[\n;]/)) {
        const line = raw.trim().replace(/^(?:@\w+(?:\([^)]*\))?\s*)+/, '');
        const method = /^(?:(?:public|private|protected|static|async|readonly|override|abstract|virtual|final|get|set)\s+)*(?:[\w<>[\],.?]+\s+)?(\w+)\s*(?:<[^>(]*>)?\(/.exec(line);
        if (method && !/^[^(]*=/.test(line)) { const name = method[1]; if (!KEYWORDS.has(name) && name !== 'constructor' && name !== m[2] && n.methods.length < 20 && !n.methods.includes(`${name}()`)) n.methods.push(`${name}()`); continue; }
        const ts = /^(?:(?:public|private|protected|static|readonly|declare|override)\s+)*(\w+)[?!]?\s*:\s*([^={]+?)\s*(?:=.*)?$/.exec(line);
        const java = /^(?:(?:public|private|protected|static|final|readonly)\s+)+([\w<>[\],.?]+)\s+(\w+)\s*(?:=.*|\{.*)?$/.exec(line);
        const att = java ? { name: java[2], type: java[1] } : ts ? { name: ts[1], type: ts[2] } : null;
        if (att && !KEYWORDS.has(att.name) && n.fields.length < 30 && !n.fields.some((x) => x.name === att.name)) n.fields.push({ name: att.name, type: att.type.slice(0, 30), key: '' });
      }
    }
  }
  const byName = (s: string): DNode | undefined => d.nodes.find((n) => n.name === s);
  for (const p of parents) { const c = byName(p.child), q = byName(p.parent); if (c && q) addLink(d, c.id, q.id, p.kind); }
  // Un attribut dont le type est une autre classe du projet : association.
  for (const n of d.nodes) for (const a of n.fields) { const t = byName(a.type.replace(/(\[\]|\?|\s.*)$/g, '').replace(/^(?:List|Array|Set)<(\w+)>$/, '$1')); if (t && t !== n && !d.links.some((l) => (l.from === n.id && l.to === t.id) || (l.from === t.id && l.to === n.id))) addLink(d, n.id, t.id, 'association'); }
}

/* ---------- Mermaid et notes ---------- */
export function fromMermaid(d: Diagram, code: string): void {
  const lines = code.split('\n').map((l) => l.trim());
  let open: DNode | null = null;
  for (const l of lines) {
    if (!l || l.startsWith('%%') || /^(erDiagram|classDiagram)/.test(l)) continue;
    if (open) {
      if (l === '}') { open = null; continue; }
      if (d.kind === 'bdd') { const m = /^(\S+)\s+(\S+)\s*(PK|FK|UK)?/.exec(l); if (m) open.fields.push({ name: m[2], type: m[1], key: m[3] === 'PK' ? 'pk' : m[3] === 'FK' ? 'fk' : m[3] === 'UK' ? 'uq' : '' }); }
      else { const t = l.replace(/^[+\-#~]/, ''); if (t.includes('(')) open.methods.push(t); else { const [a, b] = t.split(/\s*:\s*|\s+/); open.fields.push(b ? { name: b, type: a, key: '' } : { name: a, type: '', key: '' }); } }
      continue;
    }
    let m: RegExpExecArray | null;
    if ((m = /^(?:class\s+)?([\w-]+)\s*\{$/.exec(l))) { open = upsert(d, m[1]); continue; }
    if (d.kind === 'bdd' && (m = /^([\w-]+)\s+([|}o{]{2})(?:--|\.\.)([|}o{]{2})\s+([\w-]+)\s*(?::\s*"?([^"]*)"?)?/.exec(l))) {
      const [, a, left, right, b, label] = m;
      const many = (s: string): boolean => /[{}]/.test(s);
      const from = upsert(d, a), to = upsert(d, b);
      if (many(left) && many(right)) addLink(d, from.id, to.id, 'n-n', label);
      else if (many(left)) addLink(d, to.id, from.id, right.includes('o') ? '01-n' : '1-n', label);
      else addLink(d, from.id, to.id, many(right) ? (left.includes('o') ? '01-n' : '1-n') : '1-1', label);
      continue;
    }
    if (d.kind === 'classes' && (m = /^(\w+)\s*(<\|--|<\|\.\.|\*--|o--|-->|\.\.>|--)\s*(\w+)\s*(?::\s*(.*))?$/.exec(l))) {
      const [, a, arrow, b, label] = m; const x = upsert(d, a), y = upsert(d, b);
      if (arrow === '<|--' || arrow === '<|..') addLink(d, y.id, x.id, arrow === '<|--' ? 'heritage' : 'implemente', label);
      else addLink(d, x.id, y.id, arrow === '*--' ? 'composition' : arrow === 'o--' ? 'agregation' : arrow === '..>' ? 'dependance' : 'association', label);
    }
  }
}
/** Titres et listes d'une note : un arbre de fonctionnalités. Les cases cochées donnent l'état. */
export function fromOutline(d: Diagram, md: string, title: string): void {
  const root = upsert(d, title);
  const stack: { depth: number; id: string }[] = [{ depth: 0, id: root.id }];
  for (const line of md.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/```[\s\S]*?```/g, '').split('\n')) {
    const h = /^(#{1,4})\s+(.+)/.exec(line), li = /^(\s*)(?:[-*]|\d+\.)\s+(\[[ xX/]\]\s+)?(.+)/.exec(line);
    if ((!h && !li) || d.nodes.length >= 120) continue;
    const headDepth = [...stack].reverse().find((s) => s.depth < 10)?.depth ?? 0;
    const depth = h ? h[1].length : 10 + Math.floor(li![1].length / 2);
    const label = (h ? h[2] : li![3]).replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2').replace(/[*_`]/g, '').trim().slice(0, 50);
    if (!label || (h && label.toLowerCase() === title.toLowerCase())) continue;
    while (stack.length > 1 && stack[stack.length - 1].depth >= depth) stack.pop();
    const n = node({ name: freeName(d, label), status: li?.[2] ? (/x/i.test(li[2]) ? 'fait' : li[2].includes('/') ? 'en-cours' : 'a-faire') : '' }, d.kind);
    d.nodes.push(n); addLink(d, stack[stack.length - 1].id, n.id);
    stack.push({ depth: h ? depth : Math.max(depth, headDepth + 1), id: n.id });
  }
}

/** « En tant que X, je veux Y » : un acteur et une action. */
export function fromStories(d: Diagram, md: string): void {
  for (const m of md.matchAll(/en tant qu(?:e\s+|['’]\s*)([^,\n]{2,40}),\s*(?:je\s+(?:veux|peux|souhaite|dois|voudrais)|j['’]aimerais)\s+([^.,;\n]{2,70})/gi)) {
    if (d.nodes.length >= 100) return;
    const who = m[1].replace(/^(un|une|le|la|l['’])\s*/i, '').replace(/[*_`]/g, '').trim();
    const what = m[2].replace(/\s+(afin|pour que)\s.*$/i, '').replace(/[*_`]/g, '').trim();
    const actor = upsert(d, who.charAt(0).toUpperCase() + who.slice(1)), action = upsert(d, what.charAt(0).toUpperCase() + what.slice(1));
    actor.shape = 'actor';
    if (actor !== action) addLink(d, actor.id, action.id, 'utilise');
  }
}

/** Quels fichiers du dossier peuvent donner ce diagramme. */
export function candidates(kind: Kind, paths: string[]): string[] {
  const re = kind === 'bdd' ? /\.(sql|prisma)$/i : kind === 'classes' ? /\.(ts|tsx|js|java|cs|py)$/i : /\.md$/i;
  return paths.filter((p) => re.test(p) && !/(^|\/)(node_modules|dist|build|target|vendor|test|tests)\//.test(p) && !/\.(d|test|spec|min)\.\w+$/.test(p));
}
export function generate(kind: Kind, name: string, files: Source[]): Diagram {
  const d = newDiagram(kind, name);
  const notes = files.filter((f) => /\.md$/i.test(f.path));
  const code = files.filter((f) => !/\.md$/i.test(f.path));
  if (kind === 'bdd') for (const f of code) (/\.prisma$/i.test(f.path) ? fromPrisma : fromSql)(d, f.text);
  if (kind === 'classes' && code.length) fromClasses(d, code);
  for (const f of notes) {
    if (kind === 'features') { fromOutline(d, f.text, f.path.split('/').pop()!.replace(/\.md$/i, '')); continue; }
    if (kind === 'fonctionnel') { fromStories(d, f.text); continue; }
    for (const m of f.text.matchAll(/```(\w+)?\n([\s\S]*?)```/g)) {
      if (kind === 'bdd' && m[1] === 'sql') fromSql(d, m[2]);
      if (m[1] === 'mermaid' && ((kind === 'bdd' && /^\s*erDiagram/.test(m[2])) || (kind === 'classes' && /^\s*classDiagram/.test(m[2])))) fromMermaid(d, m[2]);
    }
  }
  d.nodes = d.nodes.slice(0, 120);
  d.links = d.links.filter((l) => d.nodes.some((n) => n.id === l.from) && d.nodes.some((n) => n.id === l.to));
  arrange(d);
  return d;
}

/* ---------- exports ---------- */
const id = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\W+/g, '_').replace(/^_+|_+$/g, '') || 'x';
const sqlType = (t: string): string => { const base = t.replace(/[?[\]]/g, ''); const map: Record<string, string> = { String: 'VARCHAR(255)', Int: 'INTEGER', BigInt: 'BIGINT', Float: 'REAL', Boolean: 'BOOLEAN', DateTime: 'TIMESTAMP', Json: 'JSON', string: 'VARCHAR(255)', number: 'INTEGER' }; return map[base] ?? (base || 'VARCHAR(255)'); };

export function toSql(d: Diagram): string {
  const cols = new Map<string, string[]>(), constraints = new Map<string, string[]>();
  const pkOf = (n: DNode): Field => n.fields.find((f) => f.key === 'pk') ?? { name: 'id', type: 'INTEGER', key: 'pk' };
  for (const n of d.nodes) {
    const fields = n.fields.some((f) => f.key === 'pk') ? n.fields : [pkOf(n), ...n.fields];
    cols.set(n.id, fields.map((f) => `  ${id(f.name)} ${sqlType(f.type)}${f.key === 'uq' ? ' UNIQUE' : ''}`));
    constraints.set(n.id, [`  PRIMARY KEY (${fields.filter((f) => f.key === 'pk').map((f) => id(f.name)).join(', ')})`]);
  }
  const junctions: string[] = [], foreign: string[] = [], used = new Set<string>();
  for (const l of d.links) {
    const a = d.nodes.find((n) => n.id === l.from)!, b = d.nodes.find((n) => n.id === l.to)!;
    const pa = pkOf(a), pb = pkOf(b);
    if (l.kind === 'n-n') {
      const x = `${id(a.name)}_id`, y = a === b ? `${id(b.name)}_id_2` : `${id(b.name)}_id`;
      junctions.push(`CREATE TABLE ${id(a.name)}_${id(b.name)} (\n  ${x} ${sqlType(pa.type)} NOT NULL REFERENCES ${id(a.name)}(${id(pa.name)}),\n  ${y} ${sqlType(pb.type)} NOT NULL REFERENCES ${id(b.name)}(${id(pb.name)}),\n  PRIMARY KEY (${x}, ${y})\n);`);
      continue;
    }
    // La clé étrangère est du côté « plusieurs » : on réutilise une colonne FK existante, sinon on l'ajoute.
    const wanted = b.fields.find((f) => f.key !== 'pk' && !used.has(b.id + f.name) && (f.key === 'fk' || f.key === 'uq') && f.name.toLowerCase().includes(a.name.toLowerCase().replace(/s$/, '')))
      ?? b.fields.find((f) => f.key === 'fk' && !used.has(b.id + f.name));
    const col = wanted?.name ?? `${id(a.name).toLowerCase()}_id`;
    used.add(b.id + col);
    if (!wanted && !b.fields.some((f) => f.name === col)) cols.get(b.id)!.push(`  ${id(col)} ${sqlType(pa.type)}${l.kind === '01-n' ? '' : ' NOT NULL'}${l.kind === '1-1' ? ' UNIQUE' : ''}`);
    foreign.push(`ALTER TABLE ${id(b.name)} ADD FOREIGN KEY (${id(col)}) REFERENCES ${id(a.name)}(${id(pa.name)});`);
  }
  return [...d.nodes.map((n) => `CREATE TABLE ${id(n.name)} (\n${[...cols.get(n.id)!, ...constraints.get(n.id)!].join(',\n')}\n);`), ...junctions, ...foreign].join('\n\n') + '\n';
}

const name = (d: Diagram, nodeId: string): string => id(d.nodes.find((n) => n.id === nodeId)!.name);
const quoted = (s: string): string => s.replace(/"/g, "'");
export function toMermaid(d: Diagram): string {
  if (d.kind === 'bdd') {
    const rel: Record<string, string> = { '1-n': '||--o{', '01-n': '|o--o{', '1-1': '||--||', 'n-n': '}o--o{' };
    return ['erDiagram', ...d.nodes.map((n) => `  ${id(n.name)} {\n${n.fields.map((f) => `    ${sqlType(f.type).replace(/[^\w()]/g, '_')} ${id(f.name)}${f.key === 'pk' ? ' PK' : f.key === 'fk' ? ' FK' : f.key === 'uq' ? ' UK' : ''}`).join('\n')}\n  }`), ...d.links.map((l) => `  ${name(d, l.from)} ${rel[l.kind]} ${name(d, l.to)} : "${quoted(l.label)}"`)].join('\n') + '\n';
  }
  if (d.kind === 'classes') {
    const out = ['classDiagram', ...d.nodes.map((n) => `  class ${id(n.name)} {\n${[...n.fields.map((f) => `    ${f.type ? f.type.replace(/\s/g, '') + ' ' : ''}${f.name}`), ...n.methods.map((m) => `    ${m}`)].join('\n')}\n  }`)];
    for (const l of d.links) {
      const a = name(d, l.from), b = name(d, l.to), tail = l.label ? ` : ${l.label}` : '';
      out.push(l.kind === 'heritage' ? `  ${b} <|-- ${a}${tail}` : l.kind === 'implemente' ? `  ${b} <|.. ${a}${tail}` : `  ${a} ${{ composition: '*--', agregation: 'o--', dependance: '..>' }[l.kind] ?? '--'} ${b}${tail}`);
    }
    return out.join('\n') + '\n';
  }
  const box = (n: DNode, i: number): string => (n.shape === 'actor' ? `  N${i}["👤 ${quoted(n.name)}"]` : n.shape === 'usecase' ? `  N${i}(["${quoted(n.name)}"])` : `  N${i}["${quoted(n.name)}"]`);
  const key = (x: string): string => `N${d.nodes.findIndex((n) => n.id === x)}`;
  return ['flowchart LR', ...d.nodes.map(box), ...d.links.map((l) => `  ${key(l.from)} ${l.kind === 'include' || l.kind === 'extend' ? `-. ${l.kind} .->` : '-->'} ${key(l.to)}`)].join('\n') + '\n';
}
export function toPlantUml(d: Diagram): string {
  const wrap = (body: string[]): string => ['@startuml', ...body, '@enduml'].join('\n') + '\n';
  if (d.kind === 'bdd') {
    const rel: Record<string, string> = { '1-n': '||--o{', '01-n': '|o--o{', '1-1': '||--||', 'n-n': '}o--o{' };
    return wrap([...d.nodes.map((n) => `entity ${id(n.name)} {\n${n.fields.map((f) => `  ${f.key === 'pk' ? '* ' : ''}${f.name} : ${f.type}${f.key ? ` <<${f.key.toUpperCase()}>>` : ''}`).join('\n')}\n}`), ...d.links.map((l) => `${name(d, l.from)} ${rel[l.kind]} ${name(d, l.to)}${l.label ? ` : ${l.label}` : ''}`)]);
  }
  if (d.kind === 'classes') {
    const rel: Record<string, string> = { association: '--', heritage: '--|>', implemente: '..|>', composition: '*--', agregation: 'o--', dependance: '..>' };
    return wrap([...d.nodes.map((n) => `class ${id(n.name)} {\n${[...n.fields.map((f) => `  ${f.name}${f.type ? ` : ${f.type}` : ''}`), ...n.methods.map((m) => `  ${m}`)].join('\n')}\n}`), ...d.links.map((l) => `${name(d, l.from)} ${rel[l.kind]} ${name(d, l.to)}${l.label ? ` : ${l.label}` : ''}`)]);
  }
  const key = (x: string): string => `N${d.nodes.findIndex((n) => n.id === x)}`;
  const decl = d.nodes.map((n, i) => (n.shape === 'actor' ? `actor "${quoted(n.name)}" as N${i}` : n.shape === 'usecase' ? `usecase "${quoted(n.name)}" as N${i}` : `rectangle "${quoted(n.name)}" as N${i}`));
  return wrap(['left to right direction', ...decl, ...d.links.map((l) => (l.kind === 'include' || l.kind === 'extend' ? `${key(l.from)} ..> ${key(l.to)} : <<${l.kind}>>` : `${key(l.from)} -- ${key(l.to)}`))]);
}
