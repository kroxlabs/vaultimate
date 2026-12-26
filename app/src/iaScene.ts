/** Scène 3D du Dashboard IA : agents, missions, tâches, outils MCP, fichiers touchés, canaux et connexions, reliés entre eux. Pur : produit un graphe, l'écran le dessine. */
import { toolLabel } from './flux';
import type { Graph, GraphNode } from '../../src/core/graph';
import { agentName, type Msg, type Task } from './project';

export type IaFilter = 'tout' | 'flux' | 'agents' | 'missions' | 'activite' | 'connexions';
export const IA_FILTERS: { id: IaFilter; label: string }[] = [{ id: 'tout', label: 'Tout' }, { id: 'flux', label: 'Flux' }, { id: 'agents', label: 'Agents' }, { id: 'missions', label: 'Missions' }, { id: 'activite', label: 'Activité' }, { id: 'connexions', label: 'Connexions' }];
export type Kind = 'agent' | 'mission' | 'tache' | 'outil' | 'fichier' | 'canal' | 'hub' | 'espace' | 'serveur';
export const KIND_LABEL: Record<Kind, string> = { agent: 'Agent', mission: 'Mission', tache: 'Tâche', outil: 'Outil MCP', fichier: 'Fichier', canal: 'Canal', hub: 'Serveur MCP', espace: 'Espace', serveur: 'Serveur MCP externe' };
const KINDS_OF: Record<IaFilter, Kind[]> = {
  tout: ['agent', 'mission', 'tache', 'outil', 'fichier', 'canal'], flux: ['agent', 'outil', 'fichier', 'canal'], agents: ['agent', 'canal', 'tache', 'mission'],
  missions: ['agent', 'mission', 'tache'], activite: ['agent', 'outil', 'fichier'], connexions: ['hub', 'agent', 'outil', 'espace', 'serveur'],
};

export interface IaInput {
  calls: { t: number; tool: string; client: string; error: boolean; files?: string[] }[];
  summaries: { agent: string; goal?: string; tools: { top: { name: string; count: number }[] }; tasks: { open: string[]; done: string[] } }[];
  tasks: Task[]; messages: Msg[];
  catalog: string[]; spaces: string[]; servers?: string[];
}
export interface IaNode { id: string; kind: Kind; label: string; detail: string; alert: boolean }
export interface IaScene { graph: Graph; paths: string[]; nodes: Map<string, IaNode>; links: Map<string, string[]> }
const MAX_NODES = 220;

export function iaScene(inp: IaInput, filter: IaFilter): IaScene {
  const want = new Set(KINDS_OF[filter]);
  const nodes = new Map<string, IaNode>(); const edges = new Map<string, [string, string]>(); const used = new Set<string>();
  const node = (kind: Kind, key: string, label: string, detail = ''): string | null => {
    if (!want.has(kind)) return null;
    const id = `${kind}:${key}`; const n = nodes.get(id);
    if (n) { if (detail && !n.detail.includes(detail)) n.detail = n.detail ? `${n.detail} · ${detail}` : detail; return id; }
    if (nodes.size >= MAX_NODES) return null;
    nodes.set(id, { id, kind, label: label.slice(0, 60), detail, alert: false }); return id;
  };
  const link = (a: string | null, b: string | null): void => { if (a && b && a !== b) { const k = a < b ? `${a}|${b}` : `${b}|${a}`; if (!edges.has(k)) edges.set(k, [a, b]); } };
  const agentNode = (name: string): string | null => node('agent', name, name);
  const callsBy = new Map<string, number>();
  for (const c of inp.calls) { const who = agentName(c.client || 'client'); callsBy.set(who, (callsBy.get(who) ?? 0) + 1); }
  for (const [who, n] of callsBy) { const a = agentNode(who); if (a) nodes.get(a)!.detail = `${n} appel(s) MCP`; }

  // outils et fichiers touchés, par agent
  const toolCount = new Map<string, number>();
  for (const c of inp.calls) {
    const a = agentNode(agentName(c.client || 'client')); toolCount.set(c.tool, (toolCount.get(c.tool) ?? 0) + 1);
    const o = node('outil', c.tool, toolLabel(c.tool)); link(a, o);
    if (o && c.error) { nodes.get(o)!.alert = true; if (a) nodes.get(a)!.alert = true; }
    for (const f of (c.files ?? []).slice(0, 3)) link(a, node('fichier', f, f.split('/').pop() ?? f, f));
  }
  for (const [t, n] of toolCount) { const id = `outil:${t}`; const o = nodes.get(id); if (o) o.detail = `${n} appel(s)`; }
  // serveurs MCP externes : configurés, ou vus dans les noms d'outils des sessions (mcp__serveur__outil)
  const srvOf = (t: string): string | null => /^mcp__([^_].*?)__/.exec(t)?.[1] ?? null;
  for (const n of inp.servers ?? []) node('serveur', n, n, 'configuré');
  for (const s of inp.summaries) { const a = agentNode(agentName(s.agent || 'agent')); for (const t of s.tools.top) { const srv = srvOf(t.name); if (srv) link(a, node('serveur', srv, srv, `${t.count} appel(s)`)); } }
  // missions et tâches annoncées par les sessions
  for (const s of inp.summaries) {
    const a = agentNode(agentName(s.agent || 'agent'));
    const m = s.goal ? node('mission', s.goal, s.goal, 'mission de session') : null; link(a, m);
    for (const t of s.tools.top.slice(0, 5)) link(a, node('outil', t.name, t.name, `${t.count} appel(s)`));
    for (const t of s.tasks.open.slice(0, 6)) { const n = node('tache', `s:${t}`, t, 'ouverte'); link(m ?? a, n); }
    for (const t of s.tasks.done.slice(0, 3)) { const n = node('tache', `s:${t}`, t, 'faite'); link(m ?? a, n); }
  }
  // tâches du projet
  for (const t of inp.tasks.filter((x) => x.status !== 'done').slice(0, 40)) {
    const n = node('tache', t.id, t.title, `${t.status}${t.due ? ' · ' + t.due : ''}`); if (!n) continue;
    if (t.owner !== 'Vous') link(agentNode(t.owner), n); if (t.by !== 'Vous') link(agentNode(t.by), n);
    if (t.owner === 'Vous' && t.by === 'Vous') { const h = node('mission', 'humain', 'Vous', 'tâches humaines'); link(h, n); }
  }
  // messages : agent vers agent, ou vers un canal
  for (const m of inp.messages.slice(-200)) {
    if (m.from === 'Vous') continue;
    const a = agentNode(m.from);
    link(a, m.to !== 'all' ? agentNode(m.to) : node('canal', m.channel, `#${m.channel}`, 'canal'));
  }
  // connexions : serveur, outils exposés, espaces
  if (filter === 'connexions') {
    const hub = node('hub', 'mcp', 'Vaultimate MCP', '127.0.0.1');
    for (const a of [...nodes.values()].filter((n) => n.kind === 'agent')) link(hub, a.id);
    for (const t of inp.catalog) { const o = node('outil', t, t, 'exposé'); link(hub, o); if (o && toolCount.has(t)) nodes.get(o)!.detail = `${toolCount.get(t)} appel(s)`; }
    for (const sp of inp.spaces) link(hub, node('espace', sp, sp, 'espace exposé'));
  }
  // lien : on ne garde que les nœuds reliés (sauf les agents)
  for (const [, [a, b]] of edges) { used.add(a); used.add(b); }
  const ids = [...nodes.keys()].filter((id) => used.has(id) || ['agent', 'hub', 'serveur'].includes(nodes.get(id)!.kind));
  const kinds = [...new Set(ids.map((id) => nodes.get(id)!.kind))];
  const index = new Map(ids.map((id, i) => [id, i]));
  const gEdges: [number, number][] = [];
  const links = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [, [a, b]] of edges) { const i = index.get(a), j = index.get(b); if (i === undefined || j === undefined) continue; gEdges.push([i, j]); links.get(a)!.push(b); links.get(b)!.push(a); }
  const deg = ids.map((id) => links.get(id)!.length);
  const gNodes: GraphNode[] = ids.map((id, i) => { const n = nodes.get(id)!; return { path: id, name: n.label, folder: kinds.indexOf(n.kind), degree: deg[i], issues: n.alert ? ['erreur'] : [] }; });
  const folders = kinds.map((k, f) => ({ name: KIND_LABEL[k], count: gNodes.filter((n) => n.folder === f).length, flagged: gNodes.filter((n) => n.folder === f && n.issues.length).length }));
  return { graph: { nodes: gNodes, edges: gEdges, folders }, paths: ids, nodes, links };
}

/** Fiche d'un nœud : ce qu'il est et à quoi il est relié. */
export function describe(s: IaScene, id: string | null): { title: string; kind: string; detail: string; links: string[] } | null {
  const n = id ? s.nodes.get(id) : undefined; if (!n) return null;
  return { title: n.label, kind: KIND_LABEL[n.kind] + (n.alert ? ' · en erreur' : ''), detail: n.detail, links: (s.links.get(n.id) ?? []).map((x) => `${KIND_LABEL[s.nodes.get(x)?.kind ?? 'agent']} · ${s.nodes.get(x)?.label ?? x}`).slice(0, 14) };
}
