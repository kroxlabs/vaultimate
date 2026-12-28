/** Plugin Rapports : un agent résume son long rapport (résumé court + schéma du flux + décisions à prendre + doutes + ce qui a été testé) ; l'humain lit en 5 secondes, décide, corrige le schéma et commente. Modèle pur + vues ; la scène 3D passe par kit3d. */
import { registerPlugin, pk, type PlugCtx, type ToolOut, type Scene3 } from '../kit';
import { HUMAN, agentName, safeClient } from '../project';
import { mount3 } from '../scenes3d';
import type { Graph3, P3, L3 } from '../kit3d';

/** `approval` : le travail s'arrête ici jusqu'à l'accord de l'humain. */
export type Kind = 'step' | 'decision' | 'risk' | 'data' | 'external' | 'done' | 'approval';
export const KINDS: Kind[] = ['step', 'decision', 'approval', 'risk', 'data', 'external', 'done'];
export const KIND_FR: Record<Kind, string> = { step: 'Étape', decision: 'Choix', risk: 'Risque', data: 'Donnée', external: 'Externe', done: 'Résultat', approval: 'Ton accord' };
export interface FNode { id: string; label: string; kind: Kind; note: string; by: string; /** Place choisie à la main dans le grand schéma. */ x?: number; y?: number }
export interface FEdge { from: string; to: string; label: string; by: string }
export interface NComment { id: string; node: string; text: string; by: string; t: number }
export interface Decision { id: string; question: string; options: string[]; context: string; decided: boolean; answer: string; by: string; t: number }
export type DoubtState = 'open' | 'ok' | 'check';
export interface Doubt { id: string; text: string; state: DoubtState; by: string; t: number }
export interface Report {
  id: string; title: string; summary: string; source: string; by: string; created: number; updated: number; seen: boolean;
  /** `ask` : une bannière demande à l'humain de valider le schéma ; `validated` : quand il l'a fait. */
  ask?: boolean; validated?: number;
  /** Renvoyé à l'IA avec un mot ; `heard` : ce que l'IA a déjà reçu. */
  returned?: number; heard?: number; remark?: string;
  nodes: FNode[]; edges: FEdge[]; base: { nodes: FNode[]; edges: FEdge[] };
  comments: NComment[]; decisions: Decision[]; doubts: Doubt[]; tested: string[];
}
export interface RState { reports: Report[]; open: string; ui: { sel: string; err: string; confirm: string } }

const MAX_REPORTS = 100, MAX_NODES = 60, MAX_EDGES = 150, MAX_DEC = 20, MAX_DOUBTS = 30, MAX_TESTED = 30, MAX_COMMENTS = 200, MAX_LINES = 10;
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : typeof v === 'number' ? String(v).slice(0, n) : '');
const one = (v: unknown, n: number): string => clip(v, n).replace(/\s+/g, ' ');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isKind = (v: unknown): v is Kind => typeof v === 'string' && (KINDS as string[]).includes(v);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
let seq = 0;
const newId = (p: string, now: number): string => `${p}${now.toString(36)}${(seq++).toString(36)}`;

/** Synonymes tolérés pour le type d'une étape (un agent écrit « risk », « Risque », « question »…). */
export function kindOf(v: unknown): Kind {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (isKind(s)) return s;
  if (/^(choix|choice|question|decision|décision|branch|gate)/.test(s)) return 'decision';
  if (/^(approv|accord|votre accord|ton accord|human|humain|sign.?off)/.test(s)) return 'approval';
  if (/^(risque|risk|danger|warn|alert)/.test(s)) return 'risk';
  if (/^(donn|data|db|base|store|file|fichier)/.test(s)) return 'data';
  if (/^(ext|tiers|third|api|service|client)/.test(s)) return 'external';
  if (/^(done|end|fin|result|résultat|output|sortie)/.test(s)) return 'done';
  return 'step';
}

/* ---------- lecture / écriture tolérantes ---------- */
const pNode = (r: unknown): FNode | null => { const o = obj(r); const id = one(o.id, 40), label = one(o.label, 120); if (!id || !label) return null; const at = typeof o.x === 'number' && typeof o.y === 'number' ? { x: num(o.x), y: num(o.y) } : {}; return { id, label, kind: kindOf(o.kind), note: clip(o.note, 600), by: one(o.by, 40) || 'agent', ...at }; };
const pEdge = (r: unknown): FEdge | null => { const o = obj(r); const from = one(o.from, 40), to = one(o.to, 40); return from && to ? { from, to, label: one(o.label, 60), by: one(o.by, 40) || 'agent' } : null; };
function pFlow(n: unknown, e: unknown): { nodes: FNode[]; edges: FEdge[] } {
  const nodes: FNode[] = []; const ids = new Set<string>();
  for (const r of arr(n)) { const x = pNode(r); if (x && !ids.has(x.id)) { ids.add(x.id); nodes.push(x); } if (nodes.length >= MAX_NODES) break; }
  const edges: FEdge[] = []; const seen = new Set<string>();
  for (const r of arr(e)) { const x = pEdge(r); const k = x ? `${x.from}>${x.to}` : ''; if (x && ids.has(x.from) && ids.has(x.to) && !seen.has(k)) { seen.add(k); edges.push(x); } if (edges.length >= MAX_EDGES) break; }
  return { nodes, edges };
}
function pReport(r: unknown): Report | null {
  const o = obj(r); const id = one(o.id, 40), title = one(o.title, 200); if (!id || !title) return null;
  const cur = pFlow(o.nodes, o.edges), b = obj(o.base), base = pFlow(b.nodes, b.edges);
  const decisions: Decision[] = arr(o.decisions).map((x) => { const d = obj(x); const q = one(d.question, 300); return q ? { id: one(d.id, 40) || `d${q.length}`, question: q, options: arr(d.options).map((y) => one(y, 120)).filter(Boolean).slice(0, 6), context: clip(d.context, 600), decided: d.decided === true, answer: clip(d.answer, 600), by: one(d.by, 40), t: num(d.t) } : null; }).filter((x): x is Decision => !!x).slice(0, MAX_DEC);
  const doubts: Doubt[] = arr(o.doubts).map((x) => { const d = obj(x); const t = one(d.text, 400); const st = d.state === 'ok' || d.state === 'check' ? d.state : 'open'; return t ? { id: one(d.id, 40) || `u${t.length}`, text: t, state: st as DoubtState, by: one(d.by, 40), t: num(d.t) } : null; }).filter((x): x is Doubt => !!x).slice(0, MAX_DOUBTS);
  const ids = new Set(cur.nodes.map((x) => x.id));
  const comments: NComment[] = arr(o.comments).map((x) => { const c = obj(x); const text = clip(c.text, 1000), node = one(c.node, 40); return text && ids.has(node) ? { id: one(c.id, 40) || `c${text.length}`, node, text, by: one(c.by, 40) || HUMAN, t: num(c.t) } : null; }).filter((x): x is NComment => !!x).slice(-MAX_COMMENTS);
  return { id, title, summary: clip(o.summary, 2000), source: one(o.source, 400), by: one(o.by, 40) || 'agent', created: num(o.created), updated: num(o.updated) || num(o.created), seen: o.seen === true, ask: o.ask === true, validated: num(o.validated), ...(num(o.returned) ? { returned: num(o.returned) } : {}), ...(num(o.heard) ? { heard: num(o.heard) } : {}), ...(o.remark ? { remark: clip(o.remark, 1000) } : {}),
    nodes: cur.nodes, edges: cur.edges, base: base.nodes.length ? base : { nodes: cur.nodes.map((x) => ({ ...x })), edges: cur.edges.map((x) => ({ ...x })) }, comments, decisions, doubts, tested: arr(o.tested).map((x) => one(x, 300)).filter(Boolean).slice(0, MAX_TESTED) };
}
export const blank = (): RState => ({ reports: [], open: '', ui: { sel: '', err: '', confirm: '' } });
export function parse(text: string | null): RState {
  const s = blank(); if (!text) return s;
  try {
    const j = obj(JSON.parse(text)); const seen = new Set<string>();
    for (const r of arr(j.reports)) { const x = pReport(r); if (x && !seen.has(x.id)) { seen.add(x.id); s.reports.push(x); } if (s.reports.length >= MAX_REPORTS) break; }
    const open = one(j.open, 40); s.open = seen.has(open) ? open : '';
  } catch { /* fichier illisible : on repart à vide */ }
  return s;
}
/** Le choix du rapport ouvert est enregistré (il survit au redémarrage) ; la sélection d'une étape ne l'est pas. */
export const serialize = (s: RState): string => JSON.stringify({ v: 1, open: s.open, reports: s.reports }, null, 1);

/* ---------- entrée d'un agent ---------- */
function slug(s: string): string { return s.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); }
/** Normalise le flux envoyé par un agent : étapes en texte ou en objets, liens par id, par libellé ou « a -> b » ; sans lien, les étapes sont chaînées dans l'ordre. */
export function flowFromArgs(a: Record<string, unknown>, by: string): { nodes: FNode[]; edges: FEdge[]; warn: string[] } {
  const f = obj(a.flow); const rawN = arr(a.nodes).length ? arr(a.nodes) : arr(a.steps).length ? arr(a.steps) : arr(f.nodes); const rawE = arr(a.edges).length ? arr(a.edges) : arr(f.edges);
  const warn: string[] = []; const nodes: FNode[] = []; const ids = new Set<string>();
  rawN.forEach((r, i) => {
    if (nodes.length >= MAX_NODES) return;
    const o = typeof r === 'string' ? { label: r } : obj(r); const label = one(o.label ?? o.title ?? o.name, 120); if (!label) return;
    let id = slug(one(o.id, 40)) || `n${i + 1}`; while (ids.has(id)) id = `${id}_`; ids.add(id);
    nodes.push({ id, label, kind: kindOf(o.kind ?? o.type), note: clip(o.note ?? o.detail, 600), by });
  });
  if (rawN.length > MAX_NODES) warn.push(`only the first ${MAX_NODES} steps were kept`);
  const find = (v: unknown): string => {
    const s = typeof v === 'number' ? String(v) : one(v, 120); if (!s) return '';
    const byId = nodes.find((n) => n.id === s || n.id === slug(s)); if (byId) return byId.id;
    const byLabel = nodes.find((n) => n.label.toLowerCase() === s.toLowerCase()); if (byLabel) return byLabel.id;
    if (/^\d+$/.test(s) && nodes[Number(s) - 1]) return nodes[Number(s) - 1].id; return '';
  };
  const edges: FEdge[] = []; const seen = new Set<string>();
  const add = (from: string, to: string, label: string): void => { const k = `${from}>${to}`; if (from && to && from !== to && !seen.has(k) && edges.length < MAX_EDGES) { seen.add(k); edges.push({ from, to, label, by }); } };
  for (const r of rawE) {
    let from = '', to = '', label = '';
    if (typeof r === 'string') { const m = r.split(/\s*(?:->|→|=>)\s*/); if (m.length >= 2) { from = find(m[0]); to = find(m[1]); } }
    else if (Array.isArray(r)) { from = find(r[0]); to = find(r[1]); label = one(r[2], 60); }
    else { const o = obj(r); from = find(o.from ?? o.source); to = find(o.to ?? o.target); label = one(o.label, 60); }
    if (!from || !to) { warn.push(`link ignored (unknown step): ${JSON.stringify(r).slice(0, 80)}`); continue; }
    add(from, to, label);
  }
  if (!rawE.length) for (let i = 1; i < nodes.length; i++) add(nodes[i - 1].id, nodes[i].id, '');
  return { nodes, edges, warn };
}
function linesOf(summary: string): { text: string; cut: boolean } {
  const ls = summary.replace(/\r/g, '').split('\n').map((l) => l.trimEnd()).filter((l, i, a) => l.trim() || (i > 0 && a[i - 1].trim()));
  return { text: ls.slice(0, MAX_LINES).join('\n').trim().slice(0, 2000), cut: ls.length > MAX_LINES || summary.length > 2000 };
}

/* ---------- différences : ce que l'humain a changé dans le flux ---------- */
export interface FlowDiff { renamed: { id: string; from: string; to: string }[]; retyped: { id: string; label: string; from: Kind; to: Kind }[]; added: FNode[]; removed: FNode[]; linked: FEdge[]; unlinked: FEdge[] }
export function diffFlow(base: { nodes: FNode[]; edges: FEdge[] }, cur: { nodes: FNode[]; edges: FEdge[] }): FlowDiff {
  const bm = new Map(base.nodes.map((n) => [n.id, n])), cm = new Map(cur.nodes.map((n) => [n.id, n]));
  const be = new Set(base.edges.map((e) => `${e.from}>${e.to}`)), ce = new Set(cur.edges.map((e) => `${e.from}>${e.to}`));
  return {
    renamed: cur.nodes.filter((n) => bm.has(n.id) && (bm.get(n.id) as FNode).label !== n.label).map((n) => ({ id: n.id, from: (bm.get(n.id) as FNode).label, to: n.label })),
    retyped: cur.nodes.filter((n) => bm.has(n.id) && (bm.get(n.id) as FNode).kind !== n.kind).map((n) => ({ id: n.id, label: n.label, from: (bm.get(n.id) as FNode).kind, to: n.kind })),
    added: cur.nodes.filter((n) => !bm.has(n.id)), removed: base.nodes.filter((n) => !cm.has(n.id)),
    linked: cur.edges.filter((e) => !be.has(`${e.from}>${e.to}`)), unlinked: base.edges.filter((e) => !ce.has(`${e.from}>${e.to}`)),
  };
}
export const diffCount = (d: FlowDiff): number => d.renamed.length + d.retyped.length + d.added.length + d.removed.length + d.linked.length + d.unlinked.length;
/** Les changements en phrases courtes (français pour l'écran, anglais pour l'agent). */
export function diffLines(d: FlowDiff, base: FNode[], cur: FNode[], lang: 'fr' | 'en'): string[] {
  const name = (id: string): string => (cur.find((n) => n.id === id) ?? base.find((n) => n.id === id))?.label ?? id;
  const fr = lang === 'fr', q = (s: string): string => `« ${s} »`, Q = (s: string): string => `"${s}"`, w = fr ? q : Q;
  return [
    ...d.renamed.map((x) => (fr ? `Renommé ${q(x.from)} → ${q(x.to)}` : `renamed ${Q(x.from)} -> ${Q(x.to)}`)),
    ...d.retyped.map((x) => (fr ? `${q(x.label)} : ${KIND_FR[x.from]} → ${KIND_FR[x.to]}` : `${Q(x.label)} kind ${x.from} -> ${x.to}`)),
    ...d.added.map((x) => (fr ? `Ajouté ${q(x.label)}` : `added step ${Q(x.label)} (id ${x.id}, ${x.kind})`)),
    ...d.removed.map((x) => (fr ? `Retiré ${q(x.label)}` : `removed step ${Q(x.label)} (id ${x.id})`)),
    ...d.linked.map((x) => (fr ? `Relié ${w(name(x.from))} → ${w(name(x.to))}` : `added link ${Q(name(x.from))} -> ${Q(name(x.to))}`)),
    ...d.unlinked.map((x) => (fr ? `Lien retiré ${w(name(x.from))} → ${w(name(x.to))}` : `removed link ${Q(name(x.from))} -> ${Q(name(x.to))}`)),
  ];
}

/* ---------- état d'un rapport ---------- */
export const pendingDecisions = (r: Report): number => r.decisions.filter((d) => !d.decided).length;
export const openDoubts = (r: Report): number => r.doubts.filter((d) => d.state === 'open').length;
export function badges(r: Report): { text: string; hot: boolean }[] {
  const out: { text: string; hot: boolean }[] = []; const p = pendingDecisions(r);
  if (!r.seen) out.push({ text: 'à relire', hot: false });
  if (p) out.push({ text: `${p} décision${p > 1 ? 's' : ''} en attente`, hot: true });
  if (!out.length && openDoubts(r)) out.push({ text: `${openDoubts(r)} doute${openDoubts(r) > 1 ? 's' : ''}`, hot: false });
  return out;
}
export const newest = (s: RState): Report[] => s.reports.slice().sort((a, b) => b.created - a.created || (a.id < b.id ? 1 : -1));

/* ---------- outils MCP ---------- */
const stamp = (t: number): string => (t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '?');
export function readText(r: Report): string {
  const d = diffFlow(r.base, r);
  const lines = diffLines(d, r.base.nodes, r.nodes, 'en'); const p = pendingDecisions(r);
  const label = (id: string): string => (r.nodes.find((n) => n.id === id) ?? r.base.nodes.find((n) => n.id === id))?.label ?? id;
  const out: string[] = [
    `REPORT ${r.id} "${r.title}" (submitted by ${r.by}, ${stamp(r.created)}; last change ${stamp(r.updated)})`,
    `Schema: ${r.validated ? 'VALIDATED by the user' : 'not validated by the user yet'}.`,
    ...(r.remark ? [`User's note: ${r.remark}`] : []),
    `Status: ${r.seen ? 'read by the user' : 'NOT YET READ by the user'}; ${p} decision(s) pending; ${r.doubts.filter((x) => x.state === 'check').length} doubt(s) flagged "to verify"; ${lines.length} correction(s) and ${r.comments.length} comment(s) by the user.`,
    '', '== YOUR SUMMARY (as submitted) ==', r.summary || '(none)',
    '', '== WHAT THE USER CHANGED IN YOUR FLOW (the user\'s version wins: adopt it) ==', ...(lines.length ? lines.map((l) => `- ${l}`) : ['(no change)']),
    '', '== USER COMMENTS ON STEPS ==', ...(r.comments.length ? r.comments.map((c) => `- on "${label(c.node)}" (${c.by}): ${c.text}`) : ['(none)']),
    '', '== DECISIONS (only the user decides) ==', ...(r.decisions.length ? r.decisions.map((x) => (x.decided ? `- DECIDED by ${x.by}: ${x.question} => ${x.answer}` : `- PENDING: ${x.question}${x.options.length ? ` (options: ${x.options.join(' | ')})` : ''} -- do not assume an answer.`)) : ['(none)']),
    '', '== YOUR DOUBTS, AS REVIEWED BY THE USER ==', ...(r.doubts.length ? r.doubts.map((x) => `- ${x.state === 'ok' ? `OK (${x.by})` : x.state === 'check' ? `TO VERIFY (${x.by}): please check this` : 'not reviewed yet'}: ${x.text}`) : ['(none)']),
    '', '== CURRENT FLOW (after the user\'s corrections) ==',
    ...r.nodes.map((n) => { const outE = r.edges.filter((e) => e.from === n.id).map((e) => label(e.to)); return `- [${n.id}] ${n.label} (${n.kind}${n.by === HUMAN ? ', added by the user' : ''})${outE.length ? ` -> ${outE.join(', ')}` : ''}`; }),
  ];
  return out.join('\n');
}
export function handle(s: RState, tool: string, a: Record<string, unknown>, client: string, now: number): ToolOut {
  const who = agentName(safeClient(client));
  const ok = (text: string, dirty = false): ToolOut => ({ text, isError: false, dirty }), bad = (text: string): ToolOut => ({ text, isError: true, dirty: false });
  switch (tool) {
    case 'report_submit': {
      const title = one(a.title, 200); if (!title) return bad('title is required.');
      const sum = linesOf(clip(a.summary, 6000)); if (!sum.text) return bad('summary is required (10 lines max: the user reads it in 5 seconds).');
      const f = flowFromArgs(a, who);
      const decisions: Decision[] = arr(a.decisions_needed ?? a.decisions).slice(0, MAX_DEC).map((x, i) => { const o = typeof x === 'string' ? { question: x } : obj(x); const question = one(o.question ?? o.text, 300); return question ? { id: `d${i + 1}`, question, options: arr(o.options).map((y) => one(y, 120)).filter(Boolean).slice(0, 6), context: clip(o.context ?? o.why, 600), decided: false, answer: '', by: '', t: 0 } : null; }).filter((x): x is Decision => !!x);
      const doubts: Doubt[] = arr(a.doubts).slice(0, MAX_DOUBTS).map((x, i) => { const t = typeof x === 'string' ? one(x, 400) : one(obj(x).text ?? obj(x).doubt, 400); return t ? { id: `u${i + 1}`, text: t, state: 'open' as DoubtState, by: '', t: 0 } : null; }).filter((x): x is Doubt => !!x);
      const tested = arr(a.tested).slice(0, MAX_TESTED).map((x) => { if (typeof x === 'string') return one(x, 300); const o = obj(x); const what = one(o.what ?? o.name ?? o.test, 240), res = one(o.result, 60); return what ? (res ? `${what} : ${res}` : what) : ''; }).filter(Boolean);
      const r: Report = { id: newId('r', now), title, summary: sum.text, source: one(a.source, 400), by: who, created: now, updated: now, seen: false, ask: f.nodes.length > 1, validated: 0, nodes: f.nodes, edges: f.edges, base: { nodes: f.nodes.map((n) => ({ ...n })), edges: f.edges.map((e) => ({ ...e })) }, comments: [], decisions, doubts, tested };
      s.reports.push(r); if (s.reports.length > MAX_REPORTS) s.reports.splice(0, s.reports.length - MAX_REPORTS);
      const warn = [...(sum.cut ? ['summary cut to 10 lines'] : []), ...f.warn];
      return ok(`Report ${r.id} saved: ${r.nodes.length} step(s), ${r.edges.length} link(s), ${decisions.length} decision(s) for the user, ${doubts.length} doubt(s). A banner asks the user to validate your schema; they may correct it first. Later call report_read {"id":"${r.id}"} and follow the user's corrections.${warn.length ? `\nWarnings: ${warn.join('; ')}.` : ''}`, true);
    }
    case 'report_list': {
      const rows = newest(s).slice(0, 50);
      return ok(rows.length ? rows.map((r) => `${r.id} ${stamp(r.created)} by ${r.by}: ${r.title} | ${r.seen ? 'read' : 'unread'}, ${pendingDecisions(r)} decision(s) pending, ${diffCount(diffFlow(r.base, r))} correction(s), ${r.comments.length} comment(s)`).join('\n') : 'No report. Submit one with report_submit.');
    }
    case 'report_read': {
      const id = one(a.id, 40); const r = id ? s.reports.find((x) => x.id === id) : newest(s)[0];
      return r ? ok(readText(r)) : bad(id ? `Unknown report id "${id}" (see report_list).` : 'No report yet.');
    }
    default: return bad(`unknown tool: ${tool}`);
  }
}

/* ---------- actions de l'humain (clics et saisies) ---------- */
const input = (raw: string): Record<string, string> => { try { const o = JSON.parse(raw) as unknown; return o && typeof o === 'object' ? (o as Record<string, string>) : {}; } catch { return {}; } };
const split2 = (arg: string): [string, string] => { const i = arg.indexOf('~'); return i < 0 ? [arg, ''] : [arg.slice(0, i), arg.slice(i + 1)]; };
export function act(s: RState, action: string, arg: string, now: number, raw: string): boolean {
  if (action === 'validate' || action === 'later') {
    const r = s.reports.find((x) => x.id === arg); if (!r || (action === 'later' && !r.ask) || (action === 'validate' && r.validated)) return false;
    r.ask = false; if (action === 'validate') { r.validated = now; r.updated = now; }
    return true;
  }
  if (action === 'sendback') {
    const r = s.reports.find((x) => x.id === arg); if (!r) return false;
    r.remark = clip(input(raw).remark, 1000); r.ask = false; r.validated = 0; r.returned = r.updated = now;
    return true;
  }
  if (action === 'place' || action === 'newnode') {
    const r = s.reports.find((x) => x.id === s.open); if (!r) return false;
    let p: Record<string, unknown>; try { p = obj(JSON.parse(raw)); } catch { return false; }
    const at = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [Math.round(v[0] as number), Math.round(v[1] as number)] : null);
    // Les places de tous les blocs sont gardées ensemble : les autres ne sautent pas quand on en bouge un.
    for (const n of r.nodes) { const xy = at(obj(p.all)[n.id]); if (xy) [n.x, n.y] = xy; }
    if (action === 'newnode') {
      const xy = at(p.at); if (!xy || r.nodes.length >= MAX_NODES) return false;
      let id = `h${r.nodes.length + 1}`; while (r.nodes.some((n) => n.id === id) || r.base.nodes.some((n) => n.id === id)) id += '_';
      r.nodes.push({ id, label: 'Nouveau bloc', kind: 'step', note: '', by: HUMAN, x: xy[0], y: xy[1] }); s.ui.sel = id; r.updated = now;
    }
    return true;
  }
  s.ui.err = ''; const confirming = s.ui.confirm; s.ui.confirm = '';
  if (action === 'open') { s.ui.sel = ''; const r = s.reports.find((x) => x.id === arg); if (!r) return false; const ch = s.open !== r.id || !r.seen; s.open = r.id; r.seen = true; return ch; }
  if (action === 'close') { s.ui.sel = ''; const ch = s.open !== ''; s.open = ''; return ch; }
  const r = s.reports.find((x) => x.id === s.open); if (!r) return false;
  const v = input(raw); const touch = (): true => { r.updated = now; return true; };
  const nodeOf = (id: string): FNode | undefined => r.nodes.find((n) => n.id === id);
  switch (action) {
    case 'sel': s.ui.sel = s.ui.sel === arg ? '' : nodeOf(arg) ? arg : ''; return false;
    case 'decide': { const [id, i] = split2(arg); const d = r.decisions.find((x) => x.id === id); const opt = d?.options[Number(i)]; if (!d || opt === undefined) return false; Object.assign(d, { decided: true, answer: opt, by: HUMAN, t: now }); return touch(); }
    case 'answer': { const d = r.decisions.find((x) => x.id === arg); const ans = clip(v.answer, 600); if (!d) return false; if (!ans) { s.ui.err = 'Écris ta réponse avant de valider.'; return false; } Object.assign(d, { decided: true, answer: ans, by: HUMAN, t: now }); return touch(); }
    case 'undecide': { const d = r.decisions.find((x) => x.id === arg); if (!d || !d.decided) return false; Object.assign(d, { decided: false, answer: '', by: '', t: 0 }); return touch(); }
    case 'doubt': { const [id, st] = split2(arg); const d = r.doubts.find((x) => x.id === id); if (!d || !['open', 'ok', 'check'].includes(st)) return false; d.state = d.state === st ? 'open' : (st as DoubtState); d.by = d.state === 'open' ? '' : HUMAN; d.t = now; return touch(); }
    case 'edit': { const n = nodeOf(arg); const label = one(v.label, 120); if (!n) return false; if (!label) { s.ui.err = 'Le nom de l\'étape ne peut pas être vide.'; return false; } const kind = isKind(v.kind) ? v.kind : n.kind; if (n.label === label && n.kind === kind) return false; n.label = label; n.kind = kind; return touch(); }
    case 'comment': { const n = nodeOf(arg); const text = clip(v.comment, 1000); if (!n) return false; if (!text) { s.ui.err = 'Le commentaire est vide.'; return false; } r.comments.push({ id: newId('c', now), node: n.id, text, by: HUMAN, t: now }); if (r.comments.length > MAX_COMMENTS) r.comments.shift(); return touch(); }
    case 'uncomment': { const i = r.comments.findIndex((c) => c.id === arg); if (i < 0) return false; r.comments.splice(i, 1); return touch(); }
    case 'add': {
      const label = one(v.newlabel, 120); if (!label) { s.ui.err = 'Donne un nom à la nouvelle étape.'; return false; } if (r.nodes.length >= MAX_NODES) { s.ui.err = `${MAX_NODES} étapes au plus.`; return false; }
      let id = `h${r.nodes.length + 1}`; while (nodeOf(id) || r.base.nodes.some((n) => n.id === id)) id += '_';
      r.nodes.push({ id, label, kind: 'step', note: '', by: HUMAN });
      const after = nodeOf(arg);
      if (after) { // insérée après l'étape choisie : elle prend sa place dans la chaîne
        const outs = r.edges.filter((e) => e.from === after.id); r.edges = r.edges.filter((e) => e.from !== after.id);
        r.edges.push({ from: after.id, to: id, label: '', by: HUMAN }, ...outs.map((e) => ({ from: id, to: e.to, label: e.label, by: HUMAN })));
      }
      s.ui.sel = id; return touch();
    }
    case 'del': {
      const n = nodeOf(arg); if (!n) return false;
      const ins = r.edges.filter((e) => e.to === n.id && e.from !== n.id).map((e) => e.from), outs = r.edges.filter((e) => e.from === n.id && e.to !== n.id).map((e) => e.to);
      r.nodes = r.nodes.filter((x) => x.id !== n.id); r.edges = r.edges.filter((e) => e.from !== n.id && e.to !== n.id); r.comments = r.comments.filter((c) => c.node !== n.id);
      for (const a of ins) for (const b of outs) if (a !== b && !r.edges.some((e) => e.from === a && e.to === b)) r.edges.push({ from: a, to: b, label: '', by: HUMAN }); // la chaîne reste continue
      if (s.ui.sel === n.id) s.ui.sel = ''; return touch();
    }
    case 'link': { const to = one(v.to, 40); if (!nodeOf(arg) || !nodeOf(to) || arg === to) { s.ui.err = 'Choisis l\'étape à relier.'; return false; } if (r.edges.some((e) => e.from === arg && e.to === to)) return false; if (r.edges.length >= MAX_EDGES) return false; r.edges.push({ from: arg, to, label: '', by: HUMAN }); return touch(); }
    case 'unlink': { const [a, b] = split2(arg); const n = r.edges.length; r.edges = r.edges.filter((e) => !(e.from === a && e.to === b)); return n !== r.edges.length ? touch() : false; }
    case 'reset': { if (!diffCount(diffFlow(r.base, r))) return false; r.nodes = r.base.nodes.map((n) => ({ ...n })); r.edges = r.base.edges.map((e) => ({ ...e })); const ids = new Set(r.nodes.map((n) => n.id)); r.comments = r.comments.filter((c) => ids.has(c.node)); s.ui.sel = ''; return touch(); }
    case 'remove': { if (confirming !== r.id) { s.ui.confirm = r.id; return false; } s.reports = s.reports.filter((x) => x.id !== r.id); s.open = ''; s.ui.sel = ''; return true; }
    default: return false;
  }
}

/* ---------- la réponse que l'IA attend ---------- */
/** Ce que l'humain a répondu et que l'IA n'a pas encore reçu ; null s'il n'y a rien de neuf. */
export function answerFor(r: Report, now: number): { validated: boolean } | null {
  const last = Math.max(r.validated ?? 0, r.returned ?? 0);
  if (!last || last <= (r.heard ?? 0)) return null;
  r.heard = now;
  return { validated: (r.validated ?? 0) >= (r.returned ?? 0) };
}

/* ---------- mise en page du schéma : couches de gauche à droite ---------- */
export const NW = 172, NH = 62, GX = 42, GY = 22, PAD = 24;
export interface Placed { id: string; layer: number; row: number; x: number; y: number; w: number; h: number }
export interface Layout { placed: Placed[]; width: number; height: number; back: Set<string>; layers: number }
/** Déterministe : couche = plus long chemin depuis une source (les liens qui reviennent en arrière sont mis à part), ordre dans la couche = barycentre des prédécesseurs. */
export function layoutFlow(nodes: FNode[], edges: FEdge[], down = false): Layout {
  const ids = nodes.map((n) => n.id), idx = new Map(ids.map((id, i) => [id, i]));
  const E = edges.filter((e) => idx.has(e.from) && idx.has(e.to) && e.from !== e.to);
  const outs = new Map<string, string[]>(ids.map((id) => [id, []])); for (const e of E) (outs.get(e.from) as string[]).push(e.to);
  const back = new Set<string>(); const state = new Map<string, number>(); // 1 = en cours, 2 = fini
  const visit = (id: string): void => { state.set(id, 1); for (const t of outs.get(id) as string[]) { const st = state.get(t); if (st === 1) back.add(`${id}>${t}`); else if (!st) visit(t); } state.set(id, 2); };
  for (const id of ids) if (!state.get(id)) visit(id);
  const fwd = E.filter((e) => !back.has(`${e.from}>${e.to}`));
  const layer = new Map<string, number>(ids.map((id) => [id, 0])); const indeg = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const e of fwd) indeg.set(e.to, (indeg.get(e.to) as number) + 1);
  const queue = ids.filter((id) => !indeg.get(id));
  while (queue.length) { const id = queue.shift() as string; for (const e of fwd) if (e.from === id) { layer.set(e.to, Math.max(layer.get(e.to) as number, (layer.get(id) as number) + 1)); indeg.set(e.to, (indeg.get(e.to) as number) - 1); if (!indeg.get(e.to)) queue.push(e.to); } }
  const L = ids.length ? Math.max(...layer.values()) + 1 : 0;
  const cols: string[][] = Array.from({ length: L }, () => []); for (const id of ids) cols[layer.get(id) as number].push(id);
  const pos = new Map<string, number>(); const setPos = (): void => { for (const c of cols) c.forEach((id, i) => pos.set(id, c.length > 1 ? i / (c.length - 1) : 0.5)); };
  setPos();
  for (let pass = 0; pass < 2; pass++) for (let l = 1; l < L; l++) {
    const bc = (id: string): number => { const ps = fwd.filter((e) => e.to === id).map((e) => pos.get(e.from) as number); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : (pos.get(id) as number); };
    cols[l] = cols[l].map((id) => [id, bc(id)] as const).sort((a, b) => a[1] - b[1] || (idx.get(a[0]) as number) - (idx.get(b[0]) as number)).map((x) => x[0]); setPos();
  }
  if (down) {
    const widest = Math.max(1, ...cols.map((c) => c.length)); const rowW = (n: number): number => n * NW + (n - 1) * GY; const W = rowW(widest);
    const boxes: Placed[] = [];
    cols.forEach((c, l) => c.forEach((id, row) => boxes.push({ id, layer: l, row, x: PAD + (W - rowW(c.length)) / 2 + row * (NW + GY), y: PAD + l * (NH + GX), w: NW, h: NH })));
    boxes.sort((a, b) => (idx.get(a.id) as number) - (idx.get(b.id) as number));
    return { placed: boxes, width: W + PAD * 2 + ([...back].length ? 46 : 0), height: Math.max(1, L) * (NH + GX) - GX + PAD * 2, back, layers: L };
  }
  const maxRows = Math.max(1, ...cols.map((c) => c.length)); const colH = (n: number): number => n * NH + (n - 1) * GY; const H = colH(maxRows);
  const placed: Placed[] = [];
  cols.forEach((c, l) => c.forEach((id, row) => placed.push({ id, layer: l, row, x: PAD + l * (NW + GX), y: PAD + (H - colH(c.length)) / 2 + row * (NH + GY), w: NW, h: NH })));
  placed.sort((a, b) => (idx.get(a.id) as number) - (idx.get(b.id) as number));
  const loop = [...back].length ? 46 : 0;
  return { placed, width: Math.max(1, L) * (NW + GX) - GX + PAD * 2, height: H + PAD * 2 + loop, back, layers: L };
}
/** Coupe un libellé en lignes courtes (2 au plus, avec « … »). */
export function wrap(s: string, max = 24, lines = 2): string[] {
  const out: string[] = []; let cur = '';
  for (const w of s.split(/\s+/).filter(Boolean)) {
    const word = w.length > max ? w.slice(0, max - 1) + '…' : w;
    if (!cur) cur = word; else if ((cur + ' ' + word).length <= max) cur += ' ' + word; else { out.push(cur); cur = word; }
  }
  if (cur) out.push(cur);
  if (out.length > lines) { const keep = out.slice(0, lines); keep[lines - 1] = (keep[lines - 1].length > max - 1 ? keep[lines - 1].slice(0, max - 1) : keep[lines - 1]) + '…'; return keep; }
  return out;
}

/* ---------- vues ---------- */
const P = 'rapports';
const ago = (t: number, now: number): string => { const m = Math.max(0, Math.round((now - t) / 60000)); return !t ? '' : m < 1 ? 'à l\'instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };
export function flowSvg(r: Report, sel: string, plugin = P, marks: Record<string, string> = {}, down = false): string {
  if (!r.nodes.length) return '<div class="empty">Pas de schéma dans ce rapport. Ajoute une première étape ci-dessous.</div>';
  const lay = layoutFlow(r.nodes, r.edges, down);
  const free = down && r.nodes.some((n) => n.x !== undefined);
  if (down) for (const p of lay.placed) { const n = r.nodes.find((x) => x.id === p.id); if (n?.x !== undefined && n.y !== undefined) { p.x = n.x; p.y = n.y; } }
  const at = new Map(lay.placed.map((p) => [p.id, p]));
  const cc = new Map<string, number>(); for (const c of r.comments) cc.set(c.node, (cc.get(c.node) ?? 0) + 1);
  const baseIds = new Set(r.base.nodes.map((n) => n.id)); const bm = new Map(r.base.nodes.map((n) => [n.id, n]));
  const yLoop = lay.height - 18;
  const edges = r.edges.map((e) => {
    const a = at.get(e.from), b = at.get(e.to); if (!a || !b) return '';
    const isBack = lay.back.has(`${e.from}>${e.to}`) || b.layer <= a.layer; const hum = e.by === HUMAN;
    const cls = `pk-rapports-e${hum ? ' hum' : ''}${isBack ? ' back' : ''}${sel && (e.from === sel || e.to === sel) ? ' on' : ''}`;
    let d: string;
    if (down) {
      const right = lay.width - 18, loop = !free && isBack;
      const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
      if (loop) d = `M${a.x + a.w},${ay} C${right},${ay} ${right},${by} ${b.x + b.w + 6},${by}`;
      else if (b.y >= a.y + a.h) { const mid = (a.y + a.h + b.y) / 2; d = `M${ax},${a.y + a.h} C${ax},${mid} ${bx},${mid} ${bx},${b.y - 6}`; }
      else if (a.y >= b.y + b.h) { const mid = (b.y + b.h + a.y) / 2; d = `M${ax},${a.y} C${ax},${mid} ${bx},${mid} ${bx},${b.y + b.h + 6}`; }
      else { const x1 = bx > ax ? a.x + a.w : a.x, x2 = bx > ax ? b.x - 6 : b.x + b.w + 6, mx = (x1 + x2) / 2; d = `M${x1},${ay} C${mx},${ay} ${mx},${by} ${x2},${by}`; }
      const text = e.label ? `<text class="pk-rapports-el" x="${loop ? right - 8 : (ax + bx) / 2 + 8}" y="${(ay + by) / 2 + 4}" text-anchor="${loop ? 'end' : 'start'}">${esc(e.label.slice(0, 24))}</text>` : '';
      return `<path class="${cls}" d="${d}" marker-end="url(#pkr-arr${hum ? 'h' : ''})"/><path class="askhit" data-edge="${esc(`${e.from}~${e.to}`)}" d="${d}"/>${text}`;
    }
    if (isBack) { const x1 = a.x + a.w / 2, x2 = b.x + b.w / 2; d = `M${x1},${a.y + a.h} C${x1},${yLoop} ${x2},${yLoop} ${x2},${b.y + b.h + 6}`; }
    else { const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x - 6, y2 = b.y + b.h / 2, mx = (x1 + x2) / 2; d = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`; }
    const lab = e.label ? `<text class="pk-rapports-el" x="${isBack ? (a.x + b.x + a.w) / 2 : (a.x + a.w + b.x) / 2}" y="${isBack ? yLoop - 2 : (a.y + b.y + a.h) / 2 - 6}" text-anchor="middle">${esc(e.label.slice(0, 24))}</text>` : '';
    return `<path class="${cls}" d="${d}" marker-end="url(#pkr-arr${hum ? 'h' : ''})"/>${lab}`;
  }).join('');
  const nodes = r.nodes.map((n) => {
    const p = at.get(n.id) as Placed; const lines = wrap(n.label); const c = cc.get(n.id) ?? 0;
    const changed = !baseIds.has(n.id) || (bm.get(n.id) as FNode).label !== n.label || (bm.get(n.id) as FNode).kind !== n.kind;
    const ty = p.y + p.h / 2 + 5 - (lines.length - 1) * 8 + 6;
    const mark = marks[n.id] ?? '';
    return `<g class="pk-rapports-n k-${n.kind}${n.id === sel ? ' on' : ''}${changed ? ' hum' : ''}${mark ? ` run-${mark}` : ''}" ${pk(plugin, 'sel', n.id)}${down ? ` data-id="${esc(n.id)}" data-x="${p.x}" data-y="${p.y}"` : ''} tabindex="0" role="button" aria-label="${esc(n.label)}">
      <rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${n.kind === 'data' ? 14 : 0}"/>
      <text class="pk-rapports-k" x="${p.x + 10}" y="${p.y + 15}">${mark === 'done' ? '✓ ' : mark === 'doing' ? '● ' : mark === 'skip' ? '– ' : ''}${esc(KIND_FR[n.kind])}${changed ? ' · toi' : ''}</text>
      ${lines.map((l, i) => `<text class="pk-rapports-t" x="${p.x + 10}" y="${ty + i * 17}">${esc(l)}</text>`).join('')}
      ${c ? `<g class="pk-rapports-c"><circle cx="${p.x + p.w}" cy="${p.y}" r="10"/><text x="${p.x + p.w}" y="${p.y + 4}" text-anchor="middle">${c}</text></g>` : ''}</g>`;
  }).join('');
  const defs = `<defs><marker id="pkr-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="pk-rapports-ah"/></marker><marker id="pkr-arrh" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="pk-rapports-ah hum"/></marker></defs>`;
  // Le cadre suit les blocs, où qu'on les ait posés.
  const xs = lay.placed.map((p) => p.x), ys = lay.placed.map((p) => p.y);
  const box = free ? { x: Math.min(...xs) - PAD, y: Math.min(...ys) - PAD, w: Math.max(...xs) - Math.min(...xs) + NW + PAD * 2, h: Math.max(...ys) - Math.min(...ys) + NH + PAD * 2 + 30 } : { x: 0, y: 0, w: lay.width, h: lay.height + (down ? 30 : 0) };
  const sp = down ? at.get(sel) : undefined;
  const handle = sp ? `<circle class="askhandle" data-from="${esc(sel)}" cx="${sp.x + sp.w / 2}" cy="${sp.y + sp.h}" r="11"><title>Tire vers un autre bloc pour le relier</title></circle>` : '';
  const size = down ? `width:100%;height:100%;max-width:${Math.round(box.w * 1.4)}px;max-height:${Math.round(box.h * 1.4)}px` : `width:100%;max-width:${lay.width}px;min-width:${Math.round(lay.width * 0.9)}px;height:auto`;
  return `<div class="pk-rapports-svgw"><svg class="pk-rapports-svg" style="${size}" viewBox="${box.x} ${box.y} ${box.w} ${box.h}" xmlns="http://www.w3.org/2000/svg">${defs}${edges}${nodes}${handle}</svg></div>`;
}
function listHtml(s: RState, now: number, compact = false): string {
  const rows = newest(s);
  if (!rows.length) return '';
  return `<div class="pk-rapports-list">${rows.map((r) => `<button class="pk-rapports-li${r.id === s.open ? ' on' : ''}" ${pk(P, 'open', r.id)}>
    <span class="pk-rapports-lt" translate="no">${esc(r.title)}</span>
    <span class="cap" style="text-transform:none;letter-spacing:.04em">${esc(r.by)} · ${esc(ago(r.created, now))}</span>
    ${compact ? '' : `<span class="pk-rapports-bs">${badges(r).map((b) => `<span class="pk-rapports-b${b.hot ? ' hot' : ''}">${esc(b.text)}</span>`).join('')}</span>`}</button>`).join('')}</div>`;
}
export function decisionsHtml(r: Report, plugin = P): string {
  if (!r.decisions.length) return '';
  const p = pendingDecisions(r);
  return `<section class="pk-rapports-sec"><div class="pk-rapports-h">Décisions à prendre <span class="${p ? 'pk-rapports-hot' : 'cap'}">${p ? `${p} en attente` : 'tout est décidé'}</span></div>
  ${r.decisions.map((d) => d.decided
    ? `<div class="pk-rapports-dec done"><div class="pk-rapports-q">${esc(d.question)}</div><div class="pk-rapports-ans">✓ ${esc(d.answer)} <span class="cap" style="text-transform:none">décidé par ${esc(d.by || HUMAN)}</span> <button class="pk-rapports-lnk" ${pk(plugin, 'undecide', d.id)}>changer</button></div></div>`
    : `<div class="pk-rapports-dec" data-pk-form><div class="pk-rapports-q">${esc(d.question)}</div>${d.context ? `<div class="pk-rapports-ctx">${esc(d.context)}</div>` : ''}
      <div class="pk-rapports-opts">${d.options.map((o, i) => `<button class="pk-rapports-opt" ${pk(plugin, 'decide', `${d.id}~${i}`)}>${esc(o)}</button>`).join('')}<span class="pk-rapports-free"><input class="inp" name="answer" placeholder="${d.options.length ? 'ou ta réponse…' : 'Ta réponse…'}" maxlength="600" aria-label="Ta réponse"><button class="pk-rapports-opt" ${pk(plugin, 'answer', d.id)}>Valider</button></span></div></div>`).join('')}</section>`;
}
export function doubtsHtml(r: Report, plugin = P): string {
  if (!r.doubts.length) return '';
  return `<section class="pk-rapports-sec"><div class="pk-rapports-h">Ce que l'agent a supposé <span class="cap">${openDoubts(r)} à regarder</span></div>
  ${r.doubts.map((d) => `<div class="pk-rapports-doubt s-${d.state}"><span class="pk-rapports-dm">${d.state === 'ok' ? '✓' : d.state === 'check' ? '▲' : '?'}</span><span class="pk-rapports-dt">${esc(d.text)}</span>
    <span class="pk-rapports-dbs"><button class="pk-rapports-chip${d.state === 'ok' ? ' on' : ''}" ${pk(plugin, 'doubt', `${d.id}~ok`)}>ok</button><button class="pk-rapports-chip warn${d.state === 'check' ? ' on' : ''}" ${pk(plugin, 'doubt', `${d.id}~check`)}>à vérifier</button></span></div>`).join('')}</section>`;
}
function testedHtml(r: Report): string {
  if (!r.tested.length) return '';
  return `<section class="pk-rapports-sec"><div class="pk-rapports-h">Ce qui a été vérifié <span class="cap">${r.tested.length}</span></div><ul class="pk-rapports-tested">${r.tested.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>`;
}
/** Éditeur de l'étape sélectionnée : renommer, changer le type, commenter, ajouter après, relier, retirer. */
export function nodeEditor(r: Report, sel: string, plugin = P): string {
  const n = r.nodes.find((x) => x.id === sel);
  if (!n) return `<div class="pk-rapports-ed" data-pk-form><div class="cap">Clique une étape du schéma pour la corriger ou la commenter.</div>
    <div class="pk-rapports-row"><input class="inp" name="newlabel" placeholder="Nouvelle étape…" maxlength="120"><button class="btn" ${pk(plugin, 'add', '')}>+ Ajouter</button></div></div>`;
  const outs = r.edges.filter((e) => e.from === n.id), ins = r.edges.filter((e) => e.to === n.id);
  const lab = (id: string): string => r.nodes.find((x) => x.id === id)?.label ?? id;
  const others = r.nodes.filter((x) => x.id !== n.id && !outs.some((e) => e.to === x.id));
  const comments = r.comments.filter((c) => c.node === n.id);
  const base = r.base.nodes.find((x) => x.id === n.id);
  return `<div class="pk-rapports-ed">
    <div class="pk-rapports-edh"><span class="cap">Étape sélectionnée${n.by === HUMAN ? ' · ajoutée par toi' : ` · proposée par ${esc(n.by)}`}</span><button class="pk-rapports-lnk" ${pk(plugin, 'sel', n.id)}>fermer ✕</button></div>
    ${base && base.label !== n.label ? `<div class="cap" style="text-transform:none">Version de l'agent : « ${esc(base.label)} »</div>` : ''}
    ${n.note ? `<div class="pk-rapports-ctx">${esc(n.note)}</div>` : ''}
    <div class="pk-rapports-row" data-pk-form><input class="inp" name="label" value="${esc(n.label)}" maxlength="120" aria-label="Nom de l'étape">
      <select class="inp pk-rapports-sel" name="kind" aria-label="Type">${KINDS.map((k) => `<option value="${k}"${k === n.kind ? ' selected' : ''}>${KIND_FR[k]}</option>`).join('')}</select>
      <button class="btn" ${pk(plugin, 'edit', n.id)}>Renommer</button></div>
    <div class="pk-rapports-row" data-pk-form><input class="inp" name="comment" placeholder="J'imagine plutôt ça…" maxlength="1000"><button class="btn fill" ${pk(plugin, 'comment', n.id)}>Commenter</button></div>
    ${comments.length ? `<div class="pk-rapports-cms">${comments.map((c) => `<div class="pk-rapports-cm"><span>« ${esc(c.text)} »</span> <span class="cap" style="text-transform:none">${esc(c.by)}</span> <button class="pk-rapports-lnk" ${pk(plugin, 'uncomment', c.id)} aria-label="Retirer le commentaire">retirer</button></div>`).join('')}</div>` : ''}
    <div class="pk-rapports-links"><span class="cap">Vient de</span> ${ins.length ? ins.map((e) => `<span class="pk-rapports-tag">${esc(lab(e.from))} <button ${pk(plugin, 'unlink', `${e.from}~${e.to}`)} aria-label="Retirer ce lien">✕</button></span>`).join('') : '<span class="cap" style="text-transform:none">—</span>'}</div>
    <div class="pk-rapports-links"><span class="cap">Mène à</span> ${outs.length ? outs.map((e) => `<span class="pk-rapports-tag">${esc(lab(e.to))} <button ${pk(plugin, 'unlink', `${e.from}~${e.to}`)} aria-label="Retirer ce lien">✕</button></span>`).join('') : '<span class="cap" style="text-transform:none">—</span>'}</div>
    ${others.length ? `<div class="pk-rapports-row" data-pk-form><select class="inp" name="to" aria-label="Relier à">${others.map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('')}</select><button class="btn" ${pk(plugin, 'link', n.id)}>Relier →</button></div>` : ''}
    <div class="pk-rapports-row" data-pk-form><input class="inp" name="newlabel" placeholder="Étape à insérer après celle-ci…" maxlength="120"><button class="btn" ${pk(plugin, 'add', n.id)}>+ Insérer</button></div>
    <div><button class="pk-rapports-lnk bad" ${pk(plugin, 'del', n.id)}>Retirer cette étape</button></div></div>`;
}
function changesHtml(r: Report): string {
  const d = diffFlow(r.base, r); const ls = diffLines(d, r.base.nodes, r.nodes, 'fr');
  if (!ls.length && !r.comments.length) return '';
  const n = ls.length + r.comments.length;
  return `<details class="pk-rapports-chg"><summary class="cap">Tes corrections · ${n} · l'agent les lit avec report_read</summary>${ls.map((l) => `<div>— ${esc(l)}</div>`).join('')}${r.comments.length ? `<div>— ${r.comments.length} commentaire${r.comments.length > 1 ? 's' : ''} sur des étapes</div>` : ''}${ls.length ? `<div><button class="pk-rapports-lnk" ${pk(P, 'reset', r.id)}>Revenir à la version de l'agent</button></div>` : ''}</details>`;
}
const EMPTY = `<div class="pk-rapports-empty"><div style="font-size:20px;font-weight:600">Aucun rapport pour l'instant.</div>
  <div>Quand un agent termine un long travail, il envoie ici un <b>résumé de 10 lignes</b>, le <b>schéma</b> de ce qu'il a fait ou propose, les <b>décisions</b> qu'il attend de toi et ses <b>doutes</b>. Tu décides et corriges ; il relit tes corrections.</div>
  <div class="cap" style="text-transform:none">Demande à l'agent : « résume ton rapport avec report_submit ».</div></div>`;
export function view2d(s: RState, ctx: PlugCtx): string {
  if (!s.reports.length) return EMPTY;
  const r = s.reports.find((x) => x.id === s.open);
  const left = `<div class="pk-rapports-left"><div class="cap">Rapports · ${s.reports.length}</div>${listHtml(s, ctx.now)}</div>`;
  if (!r) return `<div class="pk-rapports-grid">${left}<div class="pk-rapports-main"><div class="pk-rapports-pick">← Ouvre un rapport. Les plus récents sont en haut ; « décisions en attente » signale ce qui t’attend.</div></div></div>`;
  const others = s.reports.filter((x) => x.id !== r.id && (!x.seen || pendingDecisions(x))).length;
  return `<div class="pk-rapports-main pk-rapports-one">
    <div class="pk-rapports-back"><button class="pk-rapports-lnk" ${pk(P, 'close', '')}>← Tous les rapports · ${s.reports.length}</button>${others ? `<span class="pk-rapports-b hot">${others} autre${others > 1 ? 's' : ''} à voir</span>` : ''}</div>
    <div class="pk-rapports-title"><div><div style="font-size:26px;font-weight:600;line-height:1.2" translate="no">${esc(r.title)}</div><div class="cap" style="text-transform:none;letter-spacing:.04em">par ${esc(r.by)} · ${esc(ago(r.created, ctx.now))}${r.source ? ` · source : <span class="mono">${esc(r.source)}</span>` : ''}</div></div>
      <div class="btns"><button class="pk-rapports-lnk bad" ${pk(P, 'remove', r.id)}>${s.ui.confirm === r.id ? 'confirmer la suppression ?' : 'supprimer'}</button></div></div>
    ${s.ui.err ? `<div class="err"><i class="adot"></i>${esc(s.ui.err)}</div>` : ''}
    <div class="pk-rapports-sum">${esc(r.summary)}</div>
    ${decisionsHtml(r)}
    <section class="pk-rapports-sec"><div class="pk-rapports-h">Le schéma <span class="cap">${r.nodes.length} étape${r.nodes.length > 1 ? 's' : ''} · clique une étape pour la corriger</span></div>
      ${flowSvg(r, s.ui.sel)}${changesHtml(r)}${nodeEditor(r, s.ui.sel)}</section>
    ${doubtsHtml(r)}${testedHtml(r)}</div>`;
}
export function view3d(s: RState, ctx: PlugCtx): string {
  if (!s.reports.length) return EMPTY;
  const r = s.reports.find((x) => x.id === s.open) ?? newest(s)[0];
  const p = pendingDecisions(r);
  return `<div class="pk-rapports-g3">
    <div class="panel" style="padding:0;min-width:0"><div id="pk3d" class="pk3d" style="position:relative;height:min(70vh,660px);background:#000"></div>
      <div class="cap" style="padding:8px 12px;text-transform:none">Glisser = tourner · molette = zoom · clic sur une étape = zoom + détail · double-clic = tout voir. <span style="color:#ff8a1f"><i class="sdot"></i></span> commentée · <span style="color:#ff3b30"><i class="sdot"></i></span> risque · gros point blanc = choix</div></div>
    <div class="pk-rapports-side">${s.open ? '' : '<div class="cap">Dernier rapport (ouvres-en un autre ci-dessous)</div>'}
      <div style="font-size:20px;font-weight:600;line-height:1.2" translate="no">${esc(r.title)}</div><div class="cap" style="text-transform:none">par ${esc(r.by)} · ${esc(ago(r.created, ctx.now))}</div>
      ${s.ui.err ? `<div class="err"><i class="adot"></i>${esc(s.ui.err)}</div>` : ''}
      ${p ? `<div class="pk-rapports-hot">${p} décision${p > 1 ? 's' : ''} en attente · à prendre en vue 2D</div>` : ''}
      ${s.open ? nodeEditor(r, s.ui.sel) : ''}${changesHtml(r)}
      <div class="cap" style="margin-top:6px">Autres rapports</div>${listHtml(s, ctx.now, true)}</div></div>`;
}

/* ---------- 3D : le flux en relief, couches de gauche à droite ---------- */
const COL: Record<Kind, number> = { step: 0xd6d6d6, decision: 0xffffff, risk: 0xff3b30, data: 0x8f8f8f, external: 0x6a6a6a, done: 0xffffff, approval: 0xffa53d };
export function graph3(r: Report | undefined): Graph3 {
  if (!r) return { points: [], links: [] };
  const lay = layoutFlow(r.nodes, r.edges); const counts = new Map<number, number>(); for (const p of lay.placed) counts.set(p.layer, (counts.get(p.layer) ?? 0) + 1);
  const cc = new Map<string, number>(); for (const c of r.comments) cc.set(c.node, (cc.get(c.node) ?? 0) + 1);
  const points: P3[] = []; const links: L3[] = r.edges.map((e) => ({ from: e.from, to: e.to }));
  // un escalier en relief : chaque couche descend d'une marche vers la droite (vue de départ de kit3d : on lit en diagonale, une étiquette par marche) ; les branches d'une couche s'écartent en profondeur, et une légère ondulation donne le relief quand on tourne
  const mid = (Math.max(1, lay.layers) - 1) / 2, right = [Math.cos(0.6), -Math.sin(0.6)], depth = [Math.sin(0.6), Math.cos(0.6)];
  for (const p of lay.placed) {
    const n = r.nodes.find((x) => x.id === p.id) as FNode; const k = counts.get(p.layer) as number;
    const off = p.row - (k - 1) / 2, t = (p.layer - mid) * 3.4 + off * 2.2, d = Math.sin(p.layer * 0.9) * 2.5 + off * 3.5, c = cc.get(n.id) ?? 0;
    points.push({ id: n.id, label: wrap(n.label, 22, 1)[0], sub: c ? `· ${c} commentaire${c > 1 ? 's' : ''}` : n.kind === 'step' ? '' : KIND_FR[n.kind].toLowerCase(), x: t * right[0] + d * depth[0], y: (mid - p.layer) * 2.3 - off * 1.1, z: t * right[1] + d * depth[1], color: c ? 0xff8a1f : COL[n.kind], size: n.kind === 'decision' ? 0.75 : n.kind === 'done' ? 0.65 : 0.5 });
  }
  return { points, links };
}
function mount(host: HTMLElement, s0: RState, actFn: (action: string, arg: string) => void): Scene3 {
  let s = s0; const pick = (st: RState): Report | undefined => st.reports.find((x) => x.id === st.open) ?? newest(st)[0];
  let rid = pick(s)?.id ?? '';
  const h = mount3(host, graph3(pick(s)), (id) => { if (!s.open && rid) actFn('open', rid); if (id) s.ui.sel = ''; actFn('sel', id); });
  return {
    update(next) { s = next as RState; const r = pick(s); h.set(graph3(r)); if ((r?.id ?? '') !== rid) { rid = r?.id ?? ''; h.focus(null); } },
    dispose() { h.dispose(); },
  };
}

registerPlugin<RState>({
  id: P, label: 'Rapports', env: 'ia-rapports', store: 'rapports.json',
  about: 'Rapport → résumé + schéma : l\'agent résume, tu décides et corriges',
  blank, parse, serialize, tools: ['report_submit', 'report_read', 'report_list'], handle,
  view2d, view3d, mount3d: mount, action: act,
});
