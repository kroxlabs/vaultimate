/** Flux de l'agent : sessions `.vaultimate/sessions/*.jsonl` (événements OpenTelemetry du connecteur), mises en phrases. */
import { parseSession, type OtelEvent } from '../../src/core/direct/otel';
import { summarizeAll, type SessionSummary } from '../../src/core/direct/dashboard';

export type Who = 'ai' | 'you' | 'warn';
export interface Line { t: number; who: Who; verb: string; target: string; meta: string; files: string[]; key: string; s?: string; say?: boolean }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const ms = (e: OtelEvent): number => Number(e.timeUnixNano.slice(0, -6) || '0');
const READ = new Set(['Read', 'Grep', 'Glob', 'NotebookRead', 'LS']);
const WRITE = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const DOCUMENT = /\.(md|txt|html|docx?|pdf|csv|xlsx?|pptx?)$/i;

/** Ce que l'IA fait, en mots simples : verbe, cible et famille. */
function said(tool: string, a: OtelEvent['attributes'], file: string): { verb: string; target: string; meta: string } {
  const query = str(a['vaultimate.query']);
  const host = str(a['vaultimate.host']);
  const label = str(a['vaultimate.label']);
  if (query) return { verb: 'cherche sur internet', target: query, meta: 'Recherche' };
  if (host) return { verb: 'lit une page web', target: host, meta: 'Internet' };
  if (tool === 'Bash' || tool === 'PowerShell') return { ...why(`fait une commande ${tool === 'Bash' ? 'Bash' : 'PowerShell'}`, label), meta: 'Commande' };
  if (tool === 'apply_patch') return { verb: 'modifie des fichiers', target: '', meta: 'Écriture' };
  if (tool === 'Agent' || tool === 'Task') return { ...why('confie une partie du travail', label), meta: 'Équipe' };
  if (tool === 'AskUserQuestion') return { verb: 'te pose une question', target: label, meta: 'À toi' };
  if (READ.has(tool)) return { verb: tool === 'Grep' || tool === 'Glob' ? 'cherche dans des fichiers' : 'lit', target: file || 'des fichiers', meta: 'Lecture' };
  if (WRITE.has(tool)) return { verb: DOCUMENT.test(file) ? 'rédige' : 'modifie', target: file || 'un fichier', meta: DOCUMENT.test(file) ? 'Rédaction' : 'Écriture' };
  return { verb: plain(tool), target: file, meta: 'Outil' };
}

/** « pour vérifier le dépôt » quand la phrase commence par un verbe, sinon après deux-points. */
function why(verb: string, label: string): { verb: string; target: string } {
  if (!label) return { verb, target: '' };
  return /^[A-ZÀ-Ü]?[a-zà-ÿ]+(er|ir|re)(?=\s)/.test(label)
    ? { verb: `${verb} pour`, target: label[0].toLowerCase() + label.slice(1) } : { verb: `${verb} :`, target: label };
}

/** Un outil sans son nom technique. */
function plain(tool: string): string {
  const own = /^mcp__vaultimate__(.+)$/.exec(tool)?.[1];
  if (own) return `travaille dans Vaultimate (${({ report: 'schémas', task: 'tâches', message: 'messages', video: 'Studio', poster: 'affiches', schema: 'schémas', diagram: 'diagrammes', content: 'contenus' } as Record<string, string>)[own.split('_')[0]] ?? 'ta mémoire'})`;
  if (tool.startsWith('mcp__')) return 'utilise un service connecté';
  return ({ WebSearch: 'cherche sur internet', WebFetch: 'lit une page web', Skill: 'suit une méthode', ToolSearch: 'prépare ses outils', TaskCreate: 'note ses étapes', TaskUpdate: 'met ses étapes à jour', TodoWrite: 'note ses étapes', ExitPlanMode: 'te présente son plan', SendUserFile: 't’envoie un fichier' } as Record<string, string>)[tool] ?? 'utilise un outil';
}

/** Le nom d'un outil pour un tableau ou un point de la vue 3D. */
export function toolLabel(tool: string): string {
  const known = ({ Read: 'Lire un fichier', Grep: 'Chercher dans les fichiers', Glob: 'Chercher des fichiers', Write: 'Écrire un fichier', Edit: 'Modifier un fichier', Bash: 'Commande Bash', PowerShell: 'Commande PowerShell', Agent: 'Confier à un autre agent', AskUserQuestion: 'Te poser une question' } as Record<string, string>)[tool];
  const text = known ?? plain(tool.includes('__') || /^[A-Z]/.test(tool) ? tool : `mcp__vaultimate__${tool}`);
  return text[0].toUpperCase() + text.slice(1);
}

/** Le travail d'une IA que Vaultimate a réveillée : la demande reçue, puis ce qu'elle dit et fait. */
export function wakeSaid(ai: string, text: string, run: string, t: number): Line {
  return { t, s: run, who: 'ai', verb: ai, target: text, meta: '', files: [], key: `${run}|${t}|said`, say: true };
}
export function wakeAct(ai: string, tool: string, what: string, run: string, t: number, error: boolean): Line {
  const label = toolLabel(tool);
  return { t, s: run, who: error ? 'warn' : 'ai', verb: `${error ? '▲ ' : ''}${ai} : ${label[0].toLowerCase()}${label.slice(1)}`, target: what, meta: error ? 'Erreur' : '', files: [], key: `${run}|${t}|${tool}` };
}

export interface Group { t: number; say: Line | null; acts: Line[] }
/** Chaque phrase de l'IA avec ce qu'elle a fait ensuite, la plus récente en premier. */
export function grouped(lines: Line[]): Group[] {
  const open = new Map<string, Group>();
  const out: Group[] = [];
  for (const l of [...lines].sort((a, b) => a.t - b.t)) {
    const s = l.s ?? '';
    if (l.say) { const g = { t: l.t, say: l, acts: [] as Line[] }; open.set(s, g); out.push(g); continue; }
    let g = open.get(s);
    if (!g) { g = { t: l.t, say: null, acts: [] }; open.set(s, g); out.push(g); }
    g.t = l.t;
    // Des lectures à la suite tiennent sur une seule ligne.
    const last = g.acts[g.acts.length - 1];
    if (last && l.meta === 'Lecture' && last.meta === 'Lecture' && l.who === 'ai' && last.who === 'ai') {
      const names = [...new Set([...last.target.split(', '), l.target])];
      g.acts[g.acts.length - 1] = { ...last, t: l.t, verb: last.verb.replace(/ (lit|cherche dans des fichiers)$/, ' lit'), target: names.join(', '), files: [] };
      continue;
    }
    g.acts.push(l);
  }
  return out.sort((a, b) => b.t - a.t);
}

export function toLine(e: OtelEvent): Line | null {
  const a = e.attributes;
  const tool = str(a['gen_ai.tool.name']);
  const files = (Array.isArray(a['vaultimate.files']) ? (a['vaultimate.files'] as string[]) : []).filter((f) => f.startsWith('vault:')).map((f) => f.slice(6));
  const agent = str(a['gen_ai.agent.name']);
  const base = { t: ms(e), s: str(a['session.id']), files, key: `${e.timeUnixNano}|${e.eventName}|${str(a['gen_ai.tool.call.id'])}|${files.join(',')}|${tool}` };
  const who = agent && agent !== 'claude-code' ? (agent === 'codex' ? 'ChatGPT' : agent) : 'L’IA';
  switch (e.eventName) {
    case 'vaultimate.tool.call': {
      // Les fichiers hors du vault n'ont pas de lien : leur nom seul est montré.
      const named = (Array.isArray(a['vaultimate.files']) ? (a['vaultimate.files'] as string[]) : [])[0]?.replace(/^\w+:/, '') ?? '';
      const what = said(tool, a, files[0] ?? named);
      const deny = str(a['vaultimate.lock.would_deny']);
      return { ...base, who: deny ? 'warn' : 'ai', verb: `${who} ${what.verb}`, target: what.target, meta: deny ? `▲ le verrou refuserait cet appel (${deny})` : what.meta };
    }
    case 'vaultimate.tool.error': return { ...base, who: 'warn', verb: `▲ ${who} n’a pas réussi`, target: str(a['vaultimate.label']) || files[0] || said(tool, a, '').verb, meta: 'Erreur' };
    case 'vaultimate.permission.request': return { ...base, who: 'you', verb: `${who} attend ton accord`, target: str(a['vaultimate.label']) || said(tool, a, files[0] ?? '').verb, meta: 'À toi' };
    case 'vaultimate.permission.denied': return { ...base, who: 'warn', verb: `▲ permission refusée à ${who}`, target: str(a['vaultimate.label']) || files[0] || said(tool, a, '').verb, meta: str(a['vaultimate.denied.reason']) };
    case 'vaultimate.said':
      if (str(a['vaultimate.said.kind']) === 'note') return { ...base, who: 'ai', verb: who, target: str(a['vaultimate.said.text']), meta: '', say: true };
      return { ...base, who: 'ai', verb: ({ goal: 'Objectif', step: 'Étape', why: 'Raison', done: 'Terminé' } as Record<string, string>)[str(a['vaultimate.said.kind'])] ?? 'Dit', target: str(a['vaultimate.said.text']), meta: 'déclaré par l\'agent' };
    case 'vaultimate.task.created': return { ...base, who: 'ai', verb: 'Tâche créée', target: str(a['vaultimate.task.subject']), meta: '' };
    case 'vaultimate.task.completed': return { ...base, who: 'ai', verb: 'Tâche terminée', target: str(a['vaultimate.task.subject']), meta: '' };
    case 'vaultimate.subagent.start': return { ...base, who: 'ai', verb: `${who} lance un sous-agent`, target: str(a['vaultimate.subagent.type']), meta: '' };
    case 'vaultimate.subagent.stop': return { ...base, who: 'ai', verb: 'Sous-agent terminé', target: str(a['vaultimate.subagent.type']), meta: '' };
    case 'vaultimate.context.compact': return { ...base, who: 'warn', verb: '▲ Contexte compacté', target: '', meta: str(a['vaultimate.compact.trigger']) };
    case 'vaultimate.session.start': return { ...base, who: 'ai', verb: 'Session démarrée', target: str(a['gen_ai.request.model']), meta: '' };
    case 'vaultimate.session.end': return { ...base, who: 'ai', verb: 'Session terminée', target: '', meta: '' };
    default: return null; // tool.result, turn.end, usage : pas de ligne propre
  }
}

export function analyse(texts: string[]): { lines: Line[]; summaries: SessionSummary[]; skipped: number; calls: number; denied: number; errors: number; sessions: number } {
  const events: OtelEvent[] = [];
  let skipped = 0;
  for (const t of texts) { const p = parseSession(t); events.push(...p.events); skipped += p.skipped; }
  const lines = events.map(toLine).filter((l): l is Line => !!l).sort((a, b) => b.t - a.t);
  const calls = events.filter((e) => e.eventName === 'vaultimate.tool.call').length;
  const denied = events.filter((e) => e.eventName === 'vaultimate.permission.denied' || (e.eventName === 'vaultimate.tool.call' && !!e.attributes['vaultimate.lock.would_deny'])).length;
  const errors = events.filter((e) => e.eventName === 'vaultimate.tool.error').length;
  const sessions = new Set(events.map((e) => str(e.attributes['session.id']))).size;
  return { lines: lines.slice(0, 300), summaries: summarizeAll(events), skipped, calls, denied, errors, sessions };
}

/** Sortie simulée, au format exact du connecteur : sert à essayer l'écran sans agent. */
export function simulated(now: number, step: number): string {
  const sid = 'demo0001';
  const ev = (name: string, attributes: Record<string, unknown>, warn = false): string => JSON.stringify({ timeUnixNano: `${now + step * 1500}000000`, eventName: name, severityNumber: warn ? 13 : 9, severityText: warn ? 'WARN' : 'INFO', attributes: { 'session.id': sid, 'gen_ai.agent.name': 'claude-code', ...attributes } });
  const call = (tool: string, files: string[], more: Record<string, unknown> = {}, warn = false): string => ev('vaultimate.tool.call', { 'gen_ai.tool.name': tool, 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.call.id': `c${step}`, ...(files.length ? { 'vaultimate.files': files.map((f) => `vault:${f}`) } : {}), ...more }, warn);
  const script: string[] = [
    ev('vaultimate.session.start', { 'gen_ai.request.model': 'claude-sonnet-5-5' }),
    ev('vaultimate.said', { 'vaultimate.said.kind': 'goal', 'vaultimate.said.text': 'Préparer le bilan de récolte' }),
    call('Read', ['Parcelles/Nord.md']),
    call('Read', ['Bilans/Bilan 2026.md']),
    ev('vaultimate.said', { 'vaultimate.said.kind': 'why', 'vaultimate.said.text': 'Nord a deux récoltes : 134 kg et 143 kg' }),
    call('Grep', ['Journal/2026-09-18.md']),
    call('Write', ['Bilans/Bilan 2026.md'], { 'vaultimate.lock.would_deny': 'write' }, true),
    ev('vaultimate.permission.request', { 'gen_ai.tool.name': 'Write' }),
    ev('vaultimate.permission.denied', { 'gen_ai.tool.name': 'Write', 'vaultimate.files': ['vault:Bilans/Bilan 2026.md'], 'vaultimate.denied.reason': 'écriture refusée par l\'utilisateur' }, true),
    ev('vaultimate.task.created', { 'vaultimate.task.id': 't1', 'vaultimate.task.subject': 'Relire les récoltes de Nord' }),
    ev('vaultimate.task.created', { 'vaultimate.task.id': 't2', 'vaultimate.task.subject': 'Écrire le bilan 2026' }),
    ev('vaultimate.task.completed', { 'vaultimate.task.id': 't1', 'vaultimate.task.subject': 'Relire les récoltes de Nord' }),
    ev('vaultimate.said', { 'vaultimate.said.kind': 'step', 'vaultimate.said.text': 'Comparer la fiche et le bilan' }),
    ev('vaultimate.said', { 'vaultimate.said.kind': 'done', 'vaultimate.said.text': 'Bilan prêt, valeur de Nord à trancher' }),
  ];
  return script[step % script.length];
}
