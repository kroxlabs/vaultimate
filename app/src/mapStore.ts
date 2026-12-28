/** Ce que l'utilisateur garde de la carte d'un projet : la place des cases, les noms et résumés acceptés, ceux qui attendent son avis. Pur. */
import { layerOf, sums, type CodeMap, type MNode } from './codeMap';

export interface Said { label: string; note: string; by: string }
export interface MapKeep { /** Par couche, la place de chaque case. */ pos: Record<string, Record<string, [number, number]>>; names: Record<string, Said>; /** Propositions en attente. */ asks: Record<string, Said> }
export const mapBlank = (): MapKeep => ({ pos: {}, names: {}, asks: {} });
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const LABEL = 60, NOTE = 240;

export function parseKeep(text: string | null): MapKeep {
  const out = mapBlank(); let r: Record<string, unknown>; try { r = obj(JSON.parse(text ?? '{}')); } catch { return out; }
  for (const [layer, boxes] of Object.entries(obj(r.pos))) { const p: Record<string, [number, number]> = {}; for (const [id, v] of Object.entries(obj(boxes))) if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) p[id] = [v[0], v[1]]; if (Object.keys(p).length) out.pos[layer] = p; }
  for (const k of ['names', 'asks'] as const) for (const [id, v] of Object.entries(obj(r[k])).slice(0, 5000)) { const s = said(obj(v), str(obj(v).by, 40)); if (s) out[k][id] = s; }
  return out;
}
/** Les places d'une couche se retiennent sous '.' quand c'est le projet entier. */
export const posKeyOf = (at: string): string => at || '.';
export const serializeKeep = (k: MapKeep): string => JSON.stringify(k);
function said(v: Record<string, unknown>, by: string): Said | null { const label = str(v.label, LABEL), note = str(v.note, NOTE); return label || note ? { label, note, by: by || 'IA' } : null; }

/** Une IA propose des noms et des résumés : rien ne change à l'écran avant l'accord de l'utilisateur. Rend ce qui a été retenu et ce qui ne correspond à aucune case. */
export function propose(k: MapKeep, map: CodeMap, items: unknown, by: string): { kept: string[]; unknown: string[] } {
  const kept: string[] = [], unknown: string[] = [];
  for (const x of Array.isArray(items) ? items.slice(0, 200) : []) {
    const o = obj(x), id = typeof o.label === 'string' ? o.label : ''; if (!map.nodes.has(id)) { unknown.push(id.slice(0, 80)); continue; }
    const s = said({ label: o.name, note: o.sentence }, by.slice(0, 40)); if (!s) continue;
    const now = k.names[id]; if (now && now.label === s.label && now.note === s.note) continue;
    k.asks[id] = s; kept.push(id);
  }
  return { kept, unknown };
}
/** Accepte ou refuse des propositions ; un champ vide laisse ce qui était écrit. */
export function answer(k: MapKeep, ids: string[], yes: boolean): number {
  let n = 0;
  for (const id of ids) { const a = k.asks[id]; if (!a) continue; delete k.asks[id]; n++; if (yes) k.names[id] = { label: a.label || k.names[id]?.label || '', note: a.note || k.names[id]?.note || '', by: a.by }; }
  return n;
}
export const nameOf = (k: MapKeep, n: MNode): string => k.names[n.id]?.label || n.label;
export const noteOf = (k: MapKeep, n: MNode): string => k.names[n.id]?.note || n.note;
/** Oublie la place de cases disparues depuis longtemps : le fichier reste petit. */
export function prune(k: MapKeep, map: CodeMap): void { for (const at of Object.keys(k.pos)) if (!map.nodes.has(at === '.' ? '' : at)) delete k.pos[at]; for (const id of Object.keys(k.asks)) if (!map.nodes.has(id)) delete k.asks[id]; }

/** Ce qu'une IA reçoit pour nommer et résumer une couche : les cases, leurs liens, et rien d'inventé. */
export interface LayerAsk { at: string; title: string; boxes: { id: string; label: string; what: string; note: string; files: string[] }[]; links: string[] }
/** Une IA qui sait détailler. `run` = elle répond ici même (IA locale) ; sans `run`, elle reçoit un travail et répond par l'outil. */
export interface Detailer { id: string; label: string; local?: boolean; /** Ce que l'utilisateur engage : son abonnement, sa clé. */ how?: string; run?: (ask: LayerAsk) => Promise<{ label: string; name?: string; sentence: string }[]> }
/** Les IA installées sur l'ordinateur s'inscrivent ici ; aucune n'est livrée pour l'instant. */
export const localDetailers: Detailer[] = [];
export function askOf(map: CodeMap, k: MapKeep, at: string): LayerAsk | null {
  const l = layerOf(map, at); if (!l) return null; const label = (id: string): string => nameOf(k, map.nodes.get(id)!);
  return { at, title: l.trail.map((n) => nameOf(k, n)).join(' > '), boxes: l.nodes.map((n) => ({ id: n.id, label: n.label, what: [n.kind, sums(n)].filter(Boolean).join(', '), note: noteOf(k, n), files: keyFiles(map, n.id, 3) })), links: l.links.map((x) => `${label(x.from)} -> ${label(x.to)} (${x.n})`) };
}
export const askText = (a: LayerAsk, space: string, langue = 'français'): string => [`Nomme et résume les parties de « ${a.title} » pour une personne qui ne code pas.`, 'Lis les fichiers indiqués avec tes outils avant d’écrire. N’invente rien : si tu ne sais pas, laisse la partie de côté.',
  `Réponds avec l’outil project_describe (space: "${space}"), un élément par partie : label = l’identifiant ci-dessous, name = un nom court en ${langue} (4 mots au plus), sentence = une phrase simple en ${langue} qui dit à quoi elle sert.`,
  ...a.boxes.map((b) => `- ${b.id} · « ${b.label} » (${b.what})${b.note ? ` · ${b.note}` : ''}${b.files.length ? ` · à lire : ${b.files.join(', ')}` : ''}`), ...(a.links.length ? ['Liens relevés dans le code :', ...a.links.slice(0, 30).map((x) => `- ${x}`)] : [])].join('\n');

const ENTRY = /^(?:main|index|app|server|lib|mod|__main__|worker|cli)\.\w+$/i;
/** Les fichiers à lire d'abord : les portes d'entrée, puis ceux dont les autres se servent le plus. */
export function keyFiles(map: CodeMap, at: string, max = 5): string[] {
  const inside: string[] = [], todo = [at]; while (todo.length) { const id = todo.pop()!, n = map.nodes.get(id); if (n?.kind === 'fichier') inside.push(n.file); else if (n?.id.startsWith('c:')) inside.push(n.file); else todo.push(...(map.kids.get(id) ?? [])); }
  const set = new Set(inside), users = new Map<string, Set<string>>(); for (const l of map.links) if (set.has(l.to)) (users.get(l.to) ?? users.set(l.to, new Set()).get(l.to)!).add(l.from);
  const depth = (p: string): number => p.split('/').length, score = (p: string): number => (users.get(p)?.size ?? 0) + (ENTRY.test(p.split('/').pop()!) ? 12 - depth(p) : 0);
  return [...set].map((p) => ({ p, s: score(p) })).sort((a, b) => b.s - a.s || (a.p < b.p ? -1 : 1)).slice(0, max).map((x) => x.p);
}

/** La carte pour une IA : une couche à la fois, courte, avec la suite et les fichiers à lire. */
export function mapText(map: CodeMap, k: MapKeep, at = ''): string {
  const l = layerOf(map, at)!, id = (x: string): string => map.nodes.get(x)!.id || '.', label = (x: string): string => nameOf(k, map.nodes.get(x)!), short = (s: string): string => (s.length > 90 ? `${s.slice(0, 89)}…` : s);
  const out = [`# ${l.trail.map((n) => nameOf(k, n)).join(' > ')}${at ? '' : ` · ${map.files} files, ${map.links.length} links read from the code`}`]; const why = noteOf(k, l.at); if (why) out.push(why); if (l.at.file) out.push(`${l.at.kind === 'fichier' || at.startsWith('c:') ? 'File' : 'Where'}: ${l.at.file}${l.at.line > 1 ? `:${l.at.line}` : ''}`);
  const to = new Map<string, string[]>(); for (const x of l.links) (to.get(x.from) ?? to.set(x.from, []).get(x.from)!).push(`${label(x.to)}${x.n > 1 ? ` ×${x.n}` : ''}`);
  for (const n of l.nodes) { const u = to.get(n.id) ?? [], bits = [sums(n), n.id.startsWith('c:') || n.id.startsWith('g:') ? `line ${n.line}` : ''].filter(Boolean).join(' · '); out.push(`- ${label(n.id)} [${id(n.id)}]${bits ? ` ${bits}` : ''}${noteOf(k, n) ? ` — ${short(noteOf(k, n))}` : ''}${u.length ? ` → ${u.slice(0, 6).join(', ')}${u.length > 6 ? ` +${u.length - 6}` : ''}` : ''}`); }
  if (!l.nodes.length) out.push('(nothing inside: read the file)');
  const side = (t: string, list: typeof l.uses, end: 'from' | 'to'): void => { if (list.length) out.push(`${t}: ${list.slice(0, 8).map((x) => `${label(x[end])} (${x.proofs[0]!.from}:${x.proofs[0]!.line})`).join('; ')}${list.length > 8 ? `; +${list.length - 8}` : ''}`); };
  side('Uses elsewhere', l.uses, 'to'); side('Used by', l.usedBy, 'from');
  const read = keyFiles(map, at); if (read.length) out.push(`Read first: ${read.join(', ')}`);
  if (!at && map.outside.length) out.push(`Libraries: ${map.outside.slice(0, 10).map((x) => x.name).join(', ')}`);
  if (map.unread.length && !at) out.push(`Not read (too big or unreadable): ${map.unread.slice(0, 5).join(', ')}${map.unread.length > 5 ? ` +${map.unread.length - 5}` : ''}`);
  if (l.nodes.some((n) => map.kids.has(n.id))) out.push('Go down: project_structure {at: "<id in brackets, or a path>"}.');
  return out.join('\n');
}
