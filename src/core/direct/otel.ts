/**
 * Événements de session au format commun de Vaultimate, **aligné sur OpenTelemetry** :
 * - forme d'un enregistrement de journal OTel (Logs Data Model) : `timeUnixNano`, `eventName`,
 *   `severityNumber`, `severityText`, `attributes` ;
 * - noms d'attributs des conventions GenAI quand ils existent (`gen_ai.agent.name`, `gen_ai.tool.name`,
 *   `gen_ai.tool.call.id`, `gen_ai.usage.input_tokens`…, conventions « development », déplacées dans le
 *   dépôt semantic-conventions-genai, lu le 03/12/2026) ; `session.id` comme Claude Code ; le reste sous
 *   `vaultimate.*`.
 * `toOtlp` produit le JSON OTLP (`resourceLogs`) qu'un collecteur accepte.
 *
 * Source : les hooks de Claude Code (https://code.claude.com/docs/en/hooks, lu le 03/12/2026) :
 * SessionStart, SessionEnd, PreToolUse, PostToolUse, PostToolUseFailure, PermissionRequest,
 * PermissionDenied, SubagentStart, SubagentStop, TaskCreated, TaskCompleted, PreCompact, Stop,
 * MessageDisplay.
 *
 * Même liste blanche que le journal live : jamais de contenu de fichier, de sortie d'outil, de demande de
 * l'utilisateur, d'URL complète ni d'argument de commande. Les textes gardés (sujet d'une tâche, déclaration
 * de l'IA, raison d'un refus, recherche internet, description d'une commande) passent par `cleanText` ;
 * d'une page lue, seul le nom du site reste. S'y ajoutent, pour « En direct » : la première phrase de chaque
 * message que l'IA affiche, la question qu'elle vous pose et la description qu'elle donne à ce qu'elle lance.
 * Pur.
 */
import { agentName, cleanText, commandName, declarations, FileRef, fileRef, MAIN_AGENT, RecordContext } from './record';

export const OTEL_VERSION = 1;
export const SESSIONS_DIR = '.vaultimate/sessions';
/** Événements de hooks que le connecteur transforme en événements de session. */
export const SESSION_HOOKS = [
  'SessionStart', 'SessionEnd', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied',
  'SubagentStart', 'SubagentStop', 'TaskCreated', 'TaskCompleted', 'PreCompact', 'Stop', 'MessageDisplay',
] as const;

export const EVENT_NAMES = [
  'vaultimate.session.start', 'vaultimate.session.end', 'vaultimate.tool.call', 'vaultimate.tool.result', 'vaultimate.tool.error',
  'vaultimate.permission.request', 'vaultimate.permission.denied', 'vaultimate.subagent.start', 'vaultimate.subagent.stop',
  'vaultimate.task.created', 'vaultimate.task.completed', 'vaultimate.context.compact', 'vaultimate.turn.end', 'vaultimate.said',
  'vaultimate.usage',
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export type AttrValue = string | number | boolean | string[];
export type Attributes = Record<string, AttrValue>;

/** Un enregistrement de journal OTel, en JSON simple (une ligne par événement dans le fichier de session). */
export interface OtelEvent {
  timeUnixNano: string;
  eventName: EventName;
  /** 9 = INFO, 13 = WARN (refus, erreur, compaction). */
  severityNumber: 9 | 13;
  severityText: 'INFO' | 'WARN';
  attributes: Attributes;
}

export const MAX_ATTR_TEXT = 160;
const SAID = /^ {0,3}(?:[-*+] +|> +)?(?:\*\*)?VA-GOAL(?:\*\*)? ?[:：](?:\*\*)? *(\S.*)$/;

const ns = (ms: number): string => `${Math.max(0, Math.floor(ms))}000000`;
const sessionOf = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/[^A-Za-z0-9]/g, '').slice(0, 16) : '') || 'unknown';
const idOf = (raw: unknown, max = 64): string | null => (typeof raw === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(raw) ? raw.slice(0, max) : null);
const toolOf = (raw: unknown): string | null => (typeof raw === 'string' ? raw.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) || null : null);
const count = (raw: unknown): number | null => (Number.isInteger(raw) && (raw as number) >= 0 && (raw as number) < 1e10 ? (raw as number) : null);
const word = (raw: unknown, allowed: readonly string[]): string | null => (typeof raw === 'string' && allowed.includes(raw) ? raw : null);

/** La session : son identifiant sûr (nom du fichier) et l'agent. */
export function sessionKey(input: unknown): string {
  return sessionOf((input as Record<string, unknown> | null)?.session_id);
}

const PATH_FIELDS = ['file_path', 'notebook_path', 'path'];
const WEB_SEARCH = /(?:^|__)(?:WebSearch|firecrawl_search)$/;
const WEB_PAGE = /(?:^|__)(?:WebFetch|firecrawl_scrape)$/;
/** Le seul nom du site : jamais le chemin ni les paramètres d'une adresse. */
const hostOf = (raw: unknown): string | null => (typeof raw === 'string' ? /^https?:\/\/(?:[^/@?#\s]*@)?([A-Za-z0-9.-]{1,100})/i.exec(raw)?.[1].toLowerCase() ?? null : null);

/**
 * Les événements à ajouter pour une entrée de hook (souvent un seul, plusieurs pour une fin de tour avec
 * déclarations). `wouldDeny` : ce que le verrou de Vaultimate répondrait à cet appel (PreToolUse seulement).
 */
export function buildEvents(input: unknown, ctx: RecordContext, wouldDeny: 'write' | 'read' | null = null): OtelEvent[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return [];
  const data = input as Record<string, unknown>;
  const hook = data.hook_event_name;
  const sub = typeof data.agent_id === 'string';
  const attributes: Attributes = {
    'session.id': sessionKey(data),
    'gen_ai.agent.name': (sub ? agentName(data.agent_type) ?? 'subagent' : ctx.agent ?? MAIN_AGENT),
  };
  const agentId = sub ? idOf(data.agent_id) : null;
  if (agentId) attributes['gen_ai.agent.id'] = agentId;
  const event = (eventName: EventName, more: Attributes = {}, warn = false): OtelEvent => ({
    timeUnixNano: ns(ctx.now), eventName, severityNumber: warn ? 13 : 9, severityText: warn ? 'WARN' : 'INFO', attributes: { ...attributes, ...more },
  });
  const tool = toolOf(data.tool_name);
  const args = (data.tool_input && typeof data.tool_input === 'object' ? data.tool_input : {}) as Record<string, unknown>;
  const toolAttrs = (): Attributes => {
    const out: Attributes = { 'gen_ai.operation.name': 'execute_tool' };
    if (tool) out['gen_ai.tool.name'] = tool;
    const call = idOf(data.tool_use_id);
    if (call) out['gen_ai.tool.call.id'] = call;
    if (tool === 'Skill') {
      const skill = agentName(args.skill) ?? agentName(args.command);
      if (skill) out['vaultimate.skill.name'] = skill;
    }
    if (tool === 'Agent' || tool === 'Task') {
      const type = agentName(args.subagent_type);
      if (type) out['vaultimate.subagent.type'] = type;
    }
    if (tool === 'Bash' || tool === 'PowerShell') {
      out['vaultimate.command'] = commandName(args.command);
    }
    // La phrase que l'IA écrit pour dire ce qu'elle fait : jamais la commande, la consigne ni le contenu.
    const first = tool === 'AskUserQuestion' && Array.isArray(args.questions) ? (args.questions[0] as Record<string, unknown> | undefined)?.question : null;
    const said = first ?? (tool && /^(Bash|PowerShell|Agent|Task)$/.test(tool) ? args.description : null);
    const label = cleanText(said, ctx.home, 100);
    if (label) out['vaultimate.label'] = label;
    const query = tool && WEB_SEARCH.test(tool) ? cleanText(args.query, ctx.home, 80) : '';
    if (query) out['vaultimate.query'] = query;
    const host = tool && WEB_PAGE.test(tool) ? hostOf(args.url) : null;
    if (host) out['vaultimate.host'] = host;
    const cwd = typeof data.cwd === 'string' ? data.cwd : '';
    const files = PATH_FIELDS.map((f) => fileRef(args[f], cwd, ctx)).filter((f): f is FileRef => !!f).slice(0, 4);
    if (files.length) out['vaultimate.files'] = files.map((f) => `${f.w}:${f.p}`);
    const duration = count(data.duration_ms);
    if (duration !== null) out['vaultimate.duration_ms'] = duration;
    return out;
  };

  switch (hook) {
    case 'SessionStart': {
      const more: Attributes = {};
      const source = word(data.source, ['startup', 'resume', 'clear', 'compact', 'fork']);
      if (source) more['vaultimate.session.source'] = source;
      const model = agentName(data.model);
      if (model) more['gen_ai.request.model'] = model;
      const context = count(data.context_tokens);
      if (context !== null) more['vaultimate.context.tokens'] = context;
      return [event('vaultimate.session.start', more)];
    }
    case 'SessionEnd': {
      const reason = word(data.reason, ['clear', 'resume', 'logout', 'prompt_input_exit', 'other', 'bypass_permissions_disabled']);
      return [event('vaultimate.session.end', reason ? { 'vaultimate.session.end_reason': reason } : {})];
    }
    case 'PreToolUse':
      if (!tool) return [];
      return [event('vaultimate.tool.call', { ...toolAttrs(), ...(wouldDeny ? { 'vaultimate.lock.would_deny': wouldDeny } : {}) }, !!wouldDeny)];
    case 'PostToolUse': {
      if (!tool) return [];
      const more: Attributes = { ...toolAttrs(), 'vaultimate.ok': true };
      // Seul cas où la documentation donne des jetons : la dernière requête d'un sous-agent (outil Agent).
      if (tool === 'Agent' || tool === 'Task') {
        const response = (data.tool_response && typeof data.tool_response === 'object' ? data.tool_response : {}) as Record<string, unknown>;
        const usage = (response.usage && typeof response.usage === 'object' ? response.usage : {}) as Record<string, unknown>;
        const total = count(response.totalTokens);
        if (total !== null) more['vaultimate.subagent.total_tokens'] = total;
        const input = count(usage.input_tokens);
        const output = count(usage.output_tokens);
        if (input !== null) more['gen_ai.usage.input_tokens'] = input;
        if (output !== null) more['gen_ai.usage.output_tokens'] = output;
      }
      return [event('vaultimate.tool.result', more)];
    }
    case 'PostToolUseFailure':
      if (!tool) return [];
      return [event('vaultimate.tool.error', { ...toolAttrs(), 'vaultimate.ok': false, 'error.type': data.is_interrupt === true ? 'interrupt' : 'tool_error' }, true)];
    case 'PermissionRequest':
      return tool ? [event('vaultimate.permission.request', toolAttrs())] : [];
    case 'PermissionDenied': {
      if (!tool) return [];
      const reason = cleanText(data.reason, ctx.home, 80);
      return [event('vaultimate.permission.denied', { ...toolAttrs(), ...(reason ? { 'vaultimate.denied.reason': reason } : {}) }, true)];
    }
    case 'SubagentStart':
    case 'SubagentStop': {
      const id = idOf(data.agent_id);
      const type = agentName(data.agent_type) ?? 'subagent';
      const more: Attributes = { 'gen_ai.operation.name': 'invoke_agent', 'vaultimate.subagent.type': type };
      if (id) more['gen_ai.agent.id'] = id;
      return [event(hook === 'SubagentStart' ? 'vaultimate.subagent.start' : 'vaultimate.subagent.stop', more)];
    }
    case 'TaskCreated':
    case 'TaskCompleted': {
      const more: Attributes = {};
      const id = idOf(data.task_id);
      if (id) more['vaultimate.task.id'] = id;
      const subject = cleanText(data.task_subject, ctx.home, MAX_ATTR_TEXT);
      if (subject) more['vaultimate.task.subject'] = subject;
      return [event(hook === 'TaskCreated' ? 'vaultimate.task.created' : 'vaultimate.task.completed', more)];
    }
    case 'PreCompact': {
      const trigger = word(data.trigger, ['manual', 'auto']);
      return [event('vaultimate.context.compact', trigger ? { 'vaultimate.compact.trigger': trigger } : {}, true)];
    }
    case 'Stop':
    case 'MessageDisplay': {
      const text = hook === 'Stop' ? data.last_assistant_message : data.delta;
      // Codex ne signale pas les messages au fil de l'eau : sa réponse finale en tient lieu.
      const last = hook === 'Stop' && ctx.agent ? firstSentence(text, ctx.home) : '';
      const said = saidEvents(text, ctx.home).map((s) => event('vaultimate.said', { 'vaultimate.said.kind': s.k, 'vaultimate.said.text': s.x }));
      // Le message s'affiche par morceaux : seul le premier donne la phrase d'introduction.
      const note = hook === 'MessageDisplay' && !data.index ? firstSentence(text, ctx.home) : '';
      if (last) said.unshift(event('vaultimate.said', { 'vaultimate.said.kind': 'note', 'vaultimate.said.text': last }));
      if (note) said.unshift(event('vaultimate.said', { 'vaultimate.said.kind': 'note', 'vaultimate.said.text': note }));
      return hook === 'Stop' ? [...said, event('vaultimate.turn.end')] : said;
    }
    default:
      return [];
  }
}

/** Le début d'un message de l'IA, sans code, tableau ni titre : ce qu'elle dit avant d'agir. */
export function firstSentence(text: unknown, home = ''): string {
  if (typeof text !== 'string') return '';
  const kept: string[] = [];
  for (const raw of text.slice(0, 4000).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('```')) break;
    const skip = !line || /^(#|\||<|>|---)/.test(line) || /^(\*\*)?VA-/.test(line);
    if (skip) { if (kept.length) break; continue; }
    kept.push(line.replace(/^(?:[-*+]|\d+\.) +/, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`_]{1,3}/g, ''));
    if (kept.join(' ').length >= 220) break;
  }
  const out = cleanText(kept.join(' '), home, 220);
  return out.length >= 8 ? out : '';
}

/** Déclarations de l'IA : VA-STEP, VA-WHY, VA-DONE (comme le journal live) et VA-GOAL (objectif). */
export function saidEvents(text: unknown, home = ''): { k: 'goal' | 'step' | 'why' | 'done'; x: string }[] {
  if (typeof text !== 'string' || !text.includes('VA-')) return [];
  const goals: { k: 'goal'; x: string }[] = [];
  for (const line of text.slice(0, 200_000).split(/\r?\n/)) {
    const found = SAID.exec(line);
    const x = found ? cleanText(found[1], home) : '';
    if (x) goals.push({ k: 'goal', x });
    if (goals.length >= 3) break;
  }
  return [...goals, ...declarations(text, home)];
}

/**
 * Jetons de la dernière réponse, lus à la fin du transcript de Claude Code (`transcript_path`). **Format non
 * documenté** : lecture au mieux, rien si la forme change. Seuls des nombres et le nom du modèle sortent.
 */
export function usageFromTranscript(tail: string): Attributes | null {
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 400; i--) {
    const line = lines[i].trim();
    if (!line.startsWith('{') || !line.includes('"usage"')) continue;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const message = (data.message && typeof data.message === 'object' ? data.message : null) as Record<string, unknown> | null;
    const usage = (message?.usage && typeof message.usage === 'object' ? message.usage : null) as Record<string, unknown> | null;
    if (!usage) continue;
    const input = count(usage.input_tokens);
    const output = count(usage.output_tokens);
    if (input === null && output === null) continue;
    const read = count(usage.cache_read_input_tokens) ?? 0;
    const created = count(usage.cache_creation_input_tokens) ?? 0;
    const out: Attributes = {
      'gen_ai.usage.input_tokens': input ?? 0, 'gen_ai.usage.output_tokens': output ?? 0,
      'gen_ai.usage.cache_read.input_tokens': read, 'gen_ai.usage.cache_creation.input_tokens': created,
      // Ce que la dernière requête a envoyé au modèle : l'occupation du contexte.
      'vaultimate.context.tokens': (input ?? 0) + read + created,
    };
    const model = agentName(message?.model);
    if (model) out['gen_ai.response.model'] = model;
    return out;
  }
  return null;
}

/** L'événement « usage » de fin de tour, si le transcript a pu être lu. */
export function usageEvent(input: unknown, ctx: RecordContext, tail: string | null): OtelEvent | null {
  if (!tail) return null;
  const usage = usageFromTranscript(tail);
  if (!usage) return null;
  const data = input as Record<string, unknown>;
  const sub = typeof data.agent_id === 'string';
  return {
    timeUnixNano: ns(ctx.now), eventName: 'vaultimate.usage', severityNumber: 9, severityText: 'INFO',
    attributes: { 'session.id': sessionKey(data), 'gen_ai.agent.name': sub ? agentName(data.agent_type) ?? 'subagent' : MAIN_AGENT, ...usage },
  };
}

/* ---------- relecture (fichier hostile) ---------- */

const ATTR_KEY = /^[a-z][a-z0-9_.]{0,79}$/;
const SAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;

function readValue(value: unknown): AttrValue | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) < 1e15 ? value : null;
  if (typeof value === 'string') return cleanText(value.replace(SAFE_TEXT, ' '), '', MAX_ATTR_TEXT) || null;
  if (Array.isArray(value)) {
    const items = value.slice(0, 8).filter((v): v is string => typeof v === 'string').map((v) => v.replace(SAFE_TEXT, '').slice(0, 260));
    return items.length ? items : null;
  }
  return null;
}

/** Une ligne d'un fichier de session, revérifiée ; null si elle n'a pas la forme attendue. */
export function readEvent(line: string): OtelEvent | null {
  if (!line || line.length > 20_000) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (typeof data.timeUnixNano !== 'string' || !/^\d{1,20}$/.test(data.timeUnixNano)) return null;
  if (!(EVENT_NAMES as readonly string[]).includes(data.eventName as string)) return null;
  const attrs = (data.attributes && typeof data.attributes === 'object' && !Array.isArray(data.attributes) ? data.attributes : {}) as Record<string, unknown>;
  const attributes: Attributes = {};
  for (const [key, value] of Object.entries(attrs).slice(0, 40)) {
    if (!ATTR_KEY.test(key)) continue;
    const clean = readValue(value);
    if (clean !== null) attributes[key] = clean;
  }
  if (typeof attributes['session.id'] !== 'string') return null;
  const warn = data.severityNumber === 13;
  return { timeUnixNano: data.timeUnixNano, eventName: data.eventName as EventName, severityNumber: warn ? 13 : 9, severityText: warn ? 'WARN' : 'INFO', attributes };
}

export function parseSession(text: string, max = 20_000): { events: OtelEvent[]; skipped: number } {
  const events: OtelEvent[] = [];
  let skipped = 0;
  const lines = text.split('\n');
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const event = readEvent(line);
    if (event) {
      if (events.length < max) events.push(event);
    } else if (i < lines.length - 1) skipped++;
  }
  return { events, skipped };
}

/* ---------- export OTLP ---------- */

const otlpValue = (value: AttrValue): Record<string, unknown> => {
  if (Array.isArray(value)) return { arrayValue: { values: value.map((v) => ({ stringValue: v })) } };
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  return { stringValue: value };
};

/** Le JSON OTLP/HTTP des journaux (`resourceLogs`), prêt à être envoyé par l'utilisateur à un collecteur. */
export function toOtlp(events: OtelEvent[], version = '0'): Record<string, unknown> {
  return {
    resourceLogs: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'vaultimate' } }, { key: 'service.version', value: { stringValue: version } }] },
      scopeLogs: [{
        scope: { name: 'vaultimate.hooks', version: String(OTEL_VERSION) },
        logRecords: events.map((e) => ({
          timeUnixNano: e.timeUnixNano, observedTimeUnixNano: e.timeUnixNano, eventName: e.eventName,
          severityNumber: e.severityNumber, severityText: e.severityText,
          attributes: Object.entries(e.attributes).map(([key, value]) => ({ key, value: otlpValue(value) })),
        })),
      }],
    }],
  };
}
