/** Droits des agents, choisis par l'humain : me demander tout, seulement l'important, laisser faire (ou bloquée). Pur : sans DOM.
 *  Les noms enregistrés datent d'avant : « lecture » demande tout, « ecriture » laisse faire. Un réglage existant garde donc sa portée. */
import { HUMAN } from './project';
import { CARDS } from './toolCard';
import { nameOf } from './works';
export type Level = 'lecture' | 'important' | 'ecriture' | 'bloque';
export type Kind = 'read' | 'propose' | 'write';
export const LEVELS: Level[] = ['lecture', 'important', 'ecriture', 'bloque'];
export const LEVEL_LABEL: Record<Level, string> = { lecture: 'Me demander tout', important: 'Seulement l’important', ecriture: 'Laisser faire', bloque: 'Bloquée' };
export const LEVEL_ABOUT: Record<Level, string> = {
  lecture: 'Elle lit et propose. Chaque autre changement attend ton oui.', important: 'Elle avance seule. Supprimer, publier, envoyer, dépenser, lancer un programme ou tout changer d’un coup attend ton oui.',
  ecriture: 'Elle agit sans demander.', bloque: 'Elle n’a plus accès à rien.',
};
/** Outils qui ne changent rien (même ceux que tools.json n'annote pas comme lecture seule). */
const READ = new Set(['tool_list', 'memory_search', 'studio_more', 'code_search', 'code_read', 'code_diff', 'team_wait', 'production_chain', 'storyboard_read', 'ai_directory', 'project_status', 'report_wait', 'method_list', 'method_read', 'job_list', 'project_structure', 'diagram_list', 'diagram_read', 'task_result', 'vault_overview', 'list_spaces', 'ask', 'fact', 'explain', 'query', 'list_conflicts', 'search_notes', 'read_note', 'attachment_read', 'proposal_status', 'dev_files', 'dev_git', 'task_list', 'message_read', 'schema_read', 'schema_diff', 'montage_list', 'claim_list', 'worktree_list', 'feature_list', 'brief_list', 'brief_read', 'decision_list', 'decision_read', 'decision_check', 'report_read', 'report_list', 'review_read', 'review_list', 'entity', 'kind_list', 'studio_overview', 'scene_list', 'scene_read', 'subtitle_list', 'agent_list', ...CARDS.flatMap((c) => c.read)]);
/** Outils qui ne font que proposer ou parler : l'humain valide ensuite. Autorisés en lecture. */
const PROPOSE = new Set(['storyboard_set', 'tool_write', 'tool_connect', 'memory_save', 'team_start', 'code_edit', 'code_commit', 'code_test', 'worktree_create', 'team_plan', 'team_step', 'team_finish', 'job_create', 'job_take', 'job_update', 'diagram_edit', 'propose_edit', 'montage_propose', 'scene_propose', 'subtitle_propose', 'brief_question', 'brief_restate', 'report_submit', 'project_describe', 'method_propose', 'method_step', 'method_result', 'review_submit', 'decision_log', 'message_post', 'schema_comment', ...CARDS.flatMap((c) => c.propose)]);
/** Les outils de l'utilisateur en lecture seule, tels qu'il les a autorisés. Les autres comptent comme une écriture. */
export const OWN_READ = new Set<string>();
/** Outil de l'utilisateur → les IA pour qui il l'a accepté, même en lecture seule. */
export const OWN_LENT = new Map<string, string[]>();
export const kindOf = (tool: string): Kind => (READ.has(tool) || OWN_READ.has(tool) ? 'read' : PROPOSE.has(tool) ? 'propose' : 'write');

/** Pourquoi cette action demande un accord, ou rien si elle est ordinaire. Un outil inconnu au nom parlant est pris au sérieux. */
export function important(tool: string, args: Record<string, unknown> = {}): string {
  const action = typeof args.action === 'string' ? args.action.toLowerCase() : '';
  if (/^(remove|delete|clear|purge)$/.test(action) || args.remove === true || /(^|_)(delete|remove|purge|clear)(_|$)/.test(tool)) return 'Supprime quelque chose';
  if (tool !== 'publish_prepare' && tool !== 'publish_read' && /(^|_)(publish|deploy)(_|$)/.test(tool)) return 'Publie quelque chose';
  if (/(^|_)(send|email|mail)(_|$)/.test(tool)) return 'Envoie quelque chose';
  if ((tool === 'render_job' && action === 'approve') || /(^|_)(pay|buy|purchase|order)(_|$)/.test(tool)) return 'Peut coûter de l’argent';
  if (tool === 'tool_run') return 'Lance un programme sur cet ordinateur';
  if (tool === 'schema_generate' || (tool === 'consignes_set' && args.mode === 'replace')) return 'Remplace beaucoup de choses d’un coup';
  if (kindOf(tool) === 'write' && Object.values(args).some((v) => Array.isArray(v) && v.length > BULK)) return 'Change beaucoup de choses d’un coup';
  return '';
}
const BULK = 20, BURST = 25, MINUTE = 60_000;
/** Les changements récents de chaque IA, en mémoire : une rafale demande un accord, puis le compte repart. */
const recent = new WeakMap<Policy, Map<string, number[]>>();
function burst(p: Policy, agent: string, now: number): boolean {
  const all = recent.get(p) ?? new Map<string, number[]>(); recent.set(p, all);
  const list = (all.get(agent) ?? []).filter((t) => now - t < MINUTE); if (list.length >= BURST) { all.set(agent, []); return true; }
  list.push(now); all.set(agent, list); return false;
}

export interface AgentRight { level: Level; first: number; last: number; denied: number; lastDenied: string; /** Sa fiche : règles et familles d'outils retirées. */ always?: string; never?: string; off?: string[] }
export const FAMILIES: [string, string, RegExp][] = [
  ['memoire', 'Lire et proposer des notes', /^(vault_overview|ask|fact|explain|query|entity|kind_list|list_conflicts|search_notes|read_note|attachment_read|propose_edit|proposal_status)$|^memory_/],
  ['projet', 'Tâches et messages', /^(task|message|feature)_|^project_status$/],
  ['studio', 'Vidéos, affiches, contenus', /^(storyboard|video|poster|content|campaign|publish|template|marketing|audio|reference|media|marker|sfx|style|motion)_|^(studio_more|consignes_read|rush_check)$/],
  ['schemas', 'Schémas, rapports et méthodes', /^(schema|diagram|report|method|decision|review)_/],
  ['code', 'Lire le code du projet', /^(dev|worktree|claim|code)_|^project_(structure|describe)$/],
  ['perso', 'Tes outils', /^(user|mcp|tool)_/],
];
export const familyOf = (tool: string): string => FAMILIES.find(([, , re]) => re.test(tool))?.[0] ?? '';
/** Ce que l'IA doit respecter ; vide si sa fiche n'a pas de règle. */
export function rulesText(a: AgentRight | undefined): string {
  const lines = [a?.always ? `ALWAYS: ${a.always}` : '', a?.never ? `NEVER: ${a.never}` : ''].filter(Boolean);
  return lines.length ? `[The user's rules for you, written in Vaultimate]\n${lines.join('\n')}\n[end of rules]` : '';
}
export function setSheet(p: Policy, agent: string, v: { always: string; never: string; off: string[] }): boolean {
  const a = p.agents[agent]; if (!a) return false;
  a.always = v.always.trim().slice(0, 1500); a.never = v.never.trim().slice(0, 1500); a.off = v.off.filter((x) => FAMILIES.some(([id]) => id === x)); return true;
}
export interface Policy { def: Level; agents: Record<string, AgentRight> }
/** Sans aucun réglage enregistré : seulement l'important. */
export const blankPolicy = (): Policy => ({ def: 'important', agents: {} });
const lvl = (v: unknown, d: Level): Level => (LEVELS.includes(v as Level) ? (v as Level) : d);
const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
export function parsePolicy(text: string | null): Policy {
  const p = blankPolicy(); if (!text) return p;
  // Un réglage existe : s'il est incomplet ou illisible, on prend le plus prudent.
  p.def = 'lecture';
  try {
    const o = JSON.parse(text) as { def?: unknown; agents?: Record<string, Record<string, unknown>> }; p.def = lvl(o.def, 'lecture');
    for (const [k, v] of Object.entries(o.agents && typeof o.agents === 'object' ? o.agents : {}).slice(0, 200)) { if (!/^[\w.-]{1,40}$/.test(k) || k === HUMAN || !v || typeof v !== 'object') continue; p.agents[k] = { level: lvl(v.level, p.def), first: n(v.first), last: n(v.last), denied: n(v.denied), lastDenied: typeof v.lastDenied === 'string' ? v.lastDenied.slice(0, 60) : '' }; setSheet(p, k, { always: typeof v.always === 'string' ? v.always : '', never: typeof v.never === 'string' ? v.never : '', off: Array.isArray(v.off) ? (v.off as string[]) : [] }); const x = p.agents[k]; if (!x.always) delete x.always; if (!x.never) delete x.never; if (!x.off?.length) delete x.off; }
  } catch { /* texte illisible : on repart du réglage prudent */ }
  return p;
}
export const serializePolicy = (p: Policy): string => JSON.stringify(p);
export const levelOf = (p: Policy, agent: string): Level => (agent === HUMAN ? 'ecriture' : p.agents[agent]?.level ?? p.def);
/** Enregistre un agent à sa première apparition (niveau par défaut) et note son dernier passage. */
export function touch(p: Policy, agent: string, now: number): AgentRight | null {
  if (agent === HUMAN || !/^[\w.-]{1,40}$/.test(agent)) return null;
  const a = p.agents[agent] ?? (p.agents[agent] = { level: p.def, first: now, last: now, denied: 0, lastDenied: '' }); a.last = now; return a;
}
export type Verdict = { ok: true } | { ok: false; reason: string } | { ok: false; ask: string };
/** Ce que l'IA peut faire : oui, non, ou « demande à l'humain » (`ask` dit pourquoi). */
export function check(p: Policy, agent: string, tool: string, now: number, args: Record<string, unknown> = {}): Verdict {
  const a = touch(p, agent, now), level = a ? a.level : 'ecriture', kind = kindOf(tool);
  if (a?.off?.includes(familyOf(tool))) { a.denied++; a.lastDenied = tool; return { ok: false, reason: `Permission refusée : dans la fiche de « ${agent} », cet outil est retiré (${FAMILIES.find(([id]) => id === familyOf(tool))![1]}).` }; }
  if (level === 'bloque') { if (a) { a.denied++; a.lastDenied = tool; } return { ok: false, reason: `Accès refusé : l'utilisateur a bloqué l'agent « ${agent} » dans Vaultimate (Outils › Autorisations).` }; }
  if (level === 'ecriture' || kind === 'read' || OWN_LENT.get(tool)?.includes(agent)) return { ok: true };
  // Équipe, travaux, outils préparés, mémoire, copies de code : l'accord se donne déjà ailleurs (plan, brouillon, relecture). Pas deux fois.
  if (kind === 'propose' && /^(team|job|tool|memory|code|worktree)_/.test(tool)) return { ok: true };
  const why = /^(user|mcp)_/.test(tool) ? 'Se sert d’un de tes outils' : important(tool, args); if (why) return { ok: false, ask: why };
  if (level === 'lecture') return kind === 'write' ? { ok: false, ask: 'Tu as choisi « Me demander tout »' } : { ok: true };
  return kind === 'write' && burst(p, agent, now) ? { ok: false, ask: `Plus de ${BURST} changements en une minute` } : { ok: true };
}
export function setLevel(p: Policy, agent: string, level: Level, now: number): boolean {
  if (!LEVELS.includes(level) || agent === HUMAN) return false; const a = touch(p, agent, now); if (!a) return false; a.level = level; if (level !== 'bloque') a.denied = 0; return true;
}
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
/** Panneau « Droits des agents » : un choix par agent, les demandes refusées en tête. */
const sheetHtml = (name: string, a: AgentRight): string => `<div class="sheet" data-pk-form data-sheet-of="${esc(name)}"><label class="cap" for="sh-a-${esc(name)}">Ce qu’elle doit toujours faire</label><textarea class="inp" id="sh-a-${esc(name)}" name="always" rows="2" maxlength="1500" placeholder="Ex. : répondre en français simple">${esc(a.always ?? '')}</textarea>
  <label class="cap" for="sh-n-${esc(name)}">Ce qu’elle ne doit jamais faire</label><textarea class="inp" id="sh-n-${esc(name)}" name="never" rows="2" maxlength="1500" placeholder="Ex. : publier sans mon accord">${esc(a.never ?? '')}</textarea>
  <div class="cap">Ce qu’elle peut utiliser</div>${FAMILIES.map(([id, label]) => `<label class="sheet-c"><input type="checkbox" name="f-${id}"${a.off?.includes(id) ? '' : ' checked'}> ${label}</label>`).join('')}
  <div><button class="btn fill" data-sheet-save="${esc(name)}">Enregistrer la fiche</button></div></div>`;
export function rightsPanel(p: Policy, now: number, ago: (t: number, now: number) => string, chips: Record<string, string> = {}, open = ''): string {
  const rows = Object.entries(p.agents).sort((a, b) => (b[1].denied > 0 ? 1 : 0) - (a[1].denied > 0 ? 1 : 0) || b[1].last - a[1].last).map(([name, a]) => {
    const btn = (l: Level): string => `<button class="btn${a.level === l ? ' fill' : ''}" data-rights="${esc(name)}|${l}" aria-pressed="${a.level === l}" style="min-height:34px;padding:0 12px;font-size:11px">${esc(LEVEL_LABEL[l])}</button>`;
    return `<div class="row${a.denied ? ' hot' : ''}" style="align-items:center;gap:12px;flex-wrap:wrap"><span style="min-width:150px"><b><i class="gdot"></i>${esc(nameOf(name))}</b><br><span class="cap" style="text-transform:none">${chips[name] ? esc(chips[name]) + ' · ' : ''}vu ${ago(a.last, now)}</span></span><span class="btns">${LEVELS.map(btn).join('')}<button class="btn" data-sheet="${esc(name)}" aria-expanded="${open === name}" style="min-height:34px;padding:0 12px;font-size:11px">Fiche${a.always || a.never || a.off?.length ? ' ●' : ''}</button></span>${a.denied ? `<span class="badge">${a.denied} refus · dernier : ${esc(a.lastDenied)}</span>` : ''}${open === name ? sheetHtml(name, a) : ''}</div>`;
  }).join('');
  const def = (l: Level): string => `<button class="okl" data-rights-default="${l}" aria-pressed="${p.def === l}"><b>${esc(LEVEL_LABEL[l])}</b><span>${esc(LEVEL_ABOUT[l])}</span></button>`;
  return `<div class="panel"><div class="cap">Quand tes IA doivent-elles te demander ?</div><div class="okls">${def('lecture')}${def('important')}${def('ecriture')}</div>
    <div class="cap" style="text-transform:none;letter-spacing:.03em;max-width:90ch">Ce choix vaut pour les prochaines IA. Celles déjà connues gardent le leur, ci-dessous. Les plans d’équipe, les étapes « Ton accord » et les nouvelles méthodes te sont toujours soumis. Les corrections de notes aussi, sauf dans les dossiers où l’écriture est libre.</div>
    ${rows || '<div class="cap" style="text-transform:none">Aucune IA pour l’instant. Elle apparaît ici dès son premier appel.</div>'}</div>`;
}
