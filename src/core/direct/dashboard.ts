/**
 * Le tableau de bord d'une session : ce que l'agent a utilisé (outils, skills, sous-agents), ce qui l'a
 * arrêté ou bridé (refus, erreurs, interruptions, compactions, appels restés sans résultat), son contexte
 * (jetons) et ce qu'il dit faire (objectif, étapes, tâches). Calculé à partir des événements de session
 * (`otel.ts`) et seulement d'eux : rien n'est deviné. Pur.
 */
import type { AttrValue, OtelEvent } from './otel';

export interface Counted { name: string; count: number }

export type BlockerCode =
  | 'permission-denied' | 'lock-would-deny' | 'tool-error' | 'interrupt' | 'compaction' | 'waiting-permission' | 'no-result';

export interface Blocker { code: BlockerCode; count: number; detail?: string }

export interface SessionSummary {
  session: string;
  agent: string;
  from: number;
  to: number;
  model?: string;
  ended?: string;
  tools: { calls: number; ok: number; errors: number; top: Counted[] };
  skills: Counted[];
  subagents: { type: string; started: number; stopped: number; running: number }[];
  permissions: { requests: number; denied: number; reasons: Counted[]; lockWrite: number; lockRead: number };
  tokens: { context?: number; input?: number; output: number; cacheRead?: number; compactions: number; subagentTotal: number };
  goal?: string;
  steps: string[];
  tasks: { open: string[]; done: string[] };
  vaultFiles: { read: number; distinct: number };
  /** Ce qui arrête ou bride l'agent, du plus fréquent au moins fréquent. */
  blockers: Blocker[];
}

const text = (v: AttrValue | undefined): string => (typeof v === 'string' ? v : '');
const num = (v: AttrValue | undefined): number | undefined => (typeof v === 'number' ? v : undefined);
const ms = (e: OtelEvent): number => Number(e.timeUnixNano.slice(0, -6) || '0');

function counted(map: Map<string, number>, max = 12): Counted[] {
  return [...map.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, max);
}
const bump = (map: Map<string, number>, key: string, by = 1) => map.set(key, (map.get(key) ?? 0) + by);

const READ_TOOLS = new Set(['Read', 'NotebookRead']);

export function summarize(events: OtelEvent[]): SessionSummary | null {
  if (!events.length) return null;
  const sorted = [...events].sort((a, b) => (a.timeUnixNano.length - b.timeUnixNano.length) || (a.timeUnixNano < b.timeUnixNano ? -1 : a.timeUnixNano > b.timeUnixNano ? 1 : 0));
  const first = sorted[0];
  const s: SessionSummary = {
    session: text(first.attributes['session.id']), agent: 'claude-code', from: ms(first), to: ms(sorted[sorted.length - 1]),
    tools: { calls: 0, ok: 0, errors: 0, top: [] }, skills: [], subagents: [],
    permissions: { requests: 0, denied: 0, reasons: [], lockWrite: 0, lockRead: 0 },
    tokens: { output: 0, compactions: 0, subagentTotal: 0 }, steps: [], tasks: { open: [], done: [] }, vaultFiles: { read: 0, distinct: 0 }, blockers: [],
  };
  const tools = new Map<string, number>();
  const skills = new Map<string, number>();
  const reasons = new Map<string, number>();
  const subs = new Map<string, { started: number; stopped: number }>();
  const tasks = new Map<string, { subject: string; done: boolean }>();
  const calls = new Map<string, string>();
  const vaultReads = new Set<string>();
  let errors = 0;
  let interrupts = 0;
  let waiting = 0;
  let lastResultAt = 0;

  for (const e of sorted) {
    const a = e.attributes;
    const agent = text(a['gen_ai.agent.name']);
    if (agent === 'claude-code') s.agent = agent;
    const tool = text(a['gen_ai.tool.name']);
    const call = text(a['gen_ai.tool.call.id']);
    switch (e.eventName) {
      case 'vaultimate.session.start':
        if (text(a['gen_ai.request.model'])) s.model = text(a['gen_ai.request.model']);
        if (num(a['vaultimate.context.tokens']) !== undefined) s.tokens.context = num(a['vaultimate.context.tokens']);
        break;
      case 'vaultimate.session.end':
        s.ended = text(a['vaultimate.session.end_reason']) || 'other';
        break;
      case 'vaultimate.tool.call':
        if (call) calls.set(call, tool);
        if (a['vaultimate.lock.would_deny'] === 'write') s.permissions.lockWrite++;
        if (a['vaultimate.lock.would_deny'] === 'read') s.permissions.lockRead++;
        break;
      case 'vaultimate.tool.result':
      case 'vaultimate.tool.error': {
        if (call) calls.delete(call);
        s.tools.calls++;
        lastResultAt = ms(e);
        if (tool) bump(tools, tool);
        if (e.eventName === 'vaultimate.tool.result') s.tools.ok++;
        else if (a['error.type'] === 'interrupt') interrupts++;
        else errors++;
        const skill = text(a['vaultimate.skill.name']);
        if (skill) bump(skills, skill);
        const subTokens = num(a['vaultimate.subagent.total_tokens']);
        if (subTokens) s.tokens.subagentTotal += subTokens;
        const files = a['vaultimate.files'];
        if (READ_TOOLS.has(tool) && Array.isArray(files)) {
          for (const f of files) {
            if (!f.startsWith('vault:')) continue;
            s.vaultFiles.read++;
            vaultReads.add(f.slice(6));
          }
        }
        break;
      }
      case 'vaultimate.permission.request':
        s.permissions.requests++;
        waiting = ms(e) > lastResultAt ? waiting + 1 : waiting;
        break;
      case 'vaultimate.permission.denied':
        s.permissions.denied++;
        bump(reasons, text(a['vaultimate.denied.reason']) || tool || '?');
        break;
      case 'vaultimate.subagent.start':
      case 'vaultimate.subagent.stop': {
        const type = text(a['vaultimate.subagent.type']) || 'subagent';
        const known = subs.get(type) ?? { started: 0, stopped: 0 };
        if (e.eventName === 'vaultimate.subagent.start') known.started++;
        else known.stopped++;
        subs.set(type, known);
        break;
      }
      case 'vaultimate.task.created':
      case 'vaultimate.task.completed': {
        const id = text(a['vaultimate.task.id']) || text(a['vaultimate.task.subject']);
        if (!id) break;
        const known = tasks.get(id) ?? { subject: text(a['vaultimate.task.subject']) || id, done: false };
        if (e.eventName === 'vaultimate.task.completed') known.done = true;
        tasks.set(id, known);
        break;
      }
      case 'vaultimate.context.compact':
        s.tokens.compactions++;
        break;
      case 'vaultimate.said': {
        const kind = a['vaultimate.said.kind'];
        const said = text(a['vaultimate.said.text']);
        if (kind === 'goal' && said) s.goal = said;
        if (kind === 'step' && said && s.steps[s.steps.length - 1] !== said) s.steps.push(said);
        break;
      }
      case 'vaultimate.usage':
        s.tokens.context = num(a['vaultimate.context.tokens']) ?? s.tokens.context;
        s.tokens.input = num(a['gen_ai.usage.input_tokens']) ?? s.tokens.input;
        s.tokens.cacheRead = num(a['gen_ai.usage.cache_read.input_tokens']) ?? s.tokens.cacheRead;
        s.tokens.output += num(a['gen_ai.usage.output_tokens']) ?? 0;
        if (text(a['gen_ai.response.model'])) s.model = text(a['gen_ai.response.model']);
        break;
      default:
        break;
    }
  }
  s.tools.errors = errors + interrupts;
  s.tools.top = counted(tools);
  s.skills = counted(skills);
  s.permissions.reasons = counted(reasons, 6);
  s.subagents = [...subs.entries()].map(([type, v]) => ({ type, ...v, running: Math.max(0, v.started - v.stopped) }))
    .sort((a, b) => b.started - a.started || (a.type < b.type ? -1 : 1));
  s.tasks.open = [...tasks.values()].filter((t) => !t.done).map((t) => t.subject).slice(0, 20);
  s.tasks.done = [...tasks.values()].filter((t) => t.done).map((t) => t.subject).slice(0, 20);
  s.steps = s.steps.slice(-8);
  s.vaultFiles.distinct = vaultReads.size;

  const blockers: Blocker[] = [
    { code: 'permission-denied', count: s.permissions.denied, detail: s.permissions.reasons[0]?.name },
    { code: 'lock-would-deny', count: s.permissions.lockWrite + s.permissions.lockRead },
    { code: 'tool-error', count: errors },
    { code: 'interrupt', count: interrupts },
    { code: 'compaction', count: s.tokens.compactions },
    { code: 'waiting-permission', count: waiting },
    // Un appel annoncé sans résultat : refusé par un hook ou une règle, ou interrompu (la cause n'est pas connue).
    { code: 'no-result', count: calls.size },
  ];
  s.blockers = blockers.filter((b) => b.count > 0).sort((a, b) => b.count - a.count);
  return s;
}

/** Les sessions d'un ensemble d'événements, la plus récente en premier. */
export function summarizeAll(events: OtelEvent[]): SessionSummary[] {
  const bySession = new Map<string, OtelEvent[]>();
  for (const e of events) {
    const id = text(e.attributes['session.id']);
    bySession.set(id, [...(bySession.get(id) ?? []), e]);
  }
  return [...bySession.values()].map(summarize).filter((s): s is SessionSummary => !!s).sort((a, b) => b.to - a.to);
}

const BLOCKER_TEXT: Record<BlockerCode, string> = {
  'permission-denied': 'refus de permission (mode auto)',
  'lock-would-deny': 'appels que le verrou Vaultimate refuse (s’il est actif)',
  'tool-error': 'outils en erreur',
  interrupt: 'interruptions',
  compaction: 'compactions du contexte (contexte plein)',
  'waiting-permission': 'demandes de permission à l’utilisateur',
  'no-result': 'appels sans résultat (refusés ou interrompus)',
};

const k = (n: number | undefined): string => (n === undefined ? 'inconnu' : n >= 1000 ? `${Math.round(n / 100) / 10} k` : String(n));

/** Résumé Markdown lisible (français), pour un rapport ou une note. Les textes viennent déjà nettoyés. */
export function summaryMarkdown(s: SessionSummary): string {
  const rows = (list: Counted[]) => (list.length ? list.map((c) => `${c.name} (${c.count})`).join(', ') : 'aucun');
  const lines = [
    `## Session ${s.session}`,
    '',
    '| | |',
    '|---|---|',
    `| Agent | ${s.agent}${s.model ? ` · ${s.model}` : ''} |`,
    `| Durée | ${Math.max(0, Math.round((s.to - s.from) / 60_000))} min${s.ended ? ` · terminée (${s.ended})` : ''} |`,
    `| Objectif déclaré | ${s.goal ?? 'non déclaré (VA-GOAL)'} |`,
    `| Outils | ${s.tools.calls} appels, ${s.tools.errors} en erreur · ${rows(s.tools.top.slice(0, 6))} |`,
    `| Skills | ${rows(s.skills)} |`,
    `| Sous-agents | ${s.subagents.length ? s.subagents.map((a) => `${a.type} (${a.started}${a.running ? `, ${a.running} en cours` : ''})`).join(', ') : 'aucun'} |`,
    `| Permissions | ${s.permissions.requests} demandées, ${s.permissions.denied} refusées · verrou : ${s.permissions.lockWrite} écritures, ${s.permissions.lockRead} lectures |`,
    `| Contexte | ${k(s.tokens.context)} jetons envoyés à la dernière requête · ${k(s.tokens.output)} produits · ${s.tokens.compactions} compactions |`,
    `| Lectures du vault | ${s.vaultFiles.read} lectures, ${s.vaultFiles.distinct} notes distinctes |`,
    `| Tâches | ${s.tasks.open.length} en cours, ${s.tasks.done.length} terminées |`,
    '',
  ];
  if (s.tasks.open.length) lines.push('**En cours** : ' + s.tasks.open.slice(0, 8).join(' · '), '');
  if (s.steps.length) lines.push('**Dernières étapes déclarées** : ' + s.steps.join(' → '), '');
  lines.push('**Ce qui bloque ou bride** :', '');
  if (!s.blockers.length) lines.push('- rien d’observé');
  for (const b of s.blockers) lines.push(`- ${b.count} × ${BLOCKER_TEXT[b.code]}${b.detail ? ` (${b.detail})` : ''}`);
  lines.push('');
  return lines.join('\n');
}
