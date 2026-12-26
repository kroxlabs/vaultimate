/** Les commandes du chat (« /modele », « /contexte »…). Pur : l'application, l'écran et le disque sont fournis par `Env`. */
import { accountOf } from './account';
import { builtinNames, helpSource, registerExtra } from './catalog';
import { catalogText, LOAD_SKILL, type Loaded } from './ext';
import { load as loadExt, modsCommand, skillsCommand, type ModIO } from './modcmd';
import { dirname } from 'node:path';
import { approx } from './context';
import { compacted, summaryPrompt, transcript } from './compact';
import { usagePanel } from './charts';
import { contextEdit, notesGraph, savePrefs } from './ctxcmd';
import { systemWith, type Pinned } from './notes';
import { contextAround, renderDiff } from './diff';
import { proofLine, proofsOf, sourceExcerpt } from './proofs';
import { contextUse, contextWindow, dollars, pct, resetText, type LimitInfo } from './limits';
import type { Item } from './picker';
import { helpText, type Theme } from './ui';
import { contextPanel, directView, parseAgents, parseJobs, workersPanel, workingCount, type Workers } from './panels';
import { contextReport, fmt, statusLine, type ContextInput } from './context';
import { DEFAULT_ON, FAMILIES, familyOf, toolsFor } from './families';
import { newConversation, type Conversation, type ToolDef, type ToolReply } from './loop';
import { listSessions, recent, since } from './sessions';
import * as store from './store';
import { flatten, type Provider } from './turn';
import type { Conn } from './client';

export interface AppLike {
  call(name: string, args: Record<string, unknown>): Promise<ToolReply>;
  relay(tool: string, args: Record<string, unknown>): Promise<ToolReply>;
  connections(): Promise<Conn[]>;
  tools(): Promise<ToolDef[]>;
  models(name: string): Promise<string[]>;
}
export interface Env { /** Fait résumer un texte par la connexion courante, sans outils. Renvoie le résumé, ou null si ça a échoué. */ summarize?: (prompt: string, signal?: AbortSignal) => Promise<string | null>; /** Ouvre un éditeur sur un texte et rend le texte modifié (terminal interactif seulement). */ edit?: (initial: string) => Promise<string>; /** Version, port de l'application, dossier : pour /status. */ info?: { version: string; port: number; cwd: string }; /** Sélecteur à flèches (terminal) : l'indice choisi, ou null. */ choose?: (title: string, items: Item[]) => Promise<number | null>; theme?: Theme; width?: number; app: AppLike; out: (s: string) => void; storeDir: string; sessionsDir: string; system: string; agent: string; sleep?: (ms: number) => Promise<void>; signal?: AbortSignal }
export interface State { /** Conversation de Claude Code en cours (compte). */ session: { id: string }; conns: Conn[]; conn: Conn | null; allTools: ToolDef[]; on: string[]; conv: Conversation; id: string; created: number; /** Notes épinglées (envoyées avec chaque message) et consigne de l'utilisateur. */ pinned: Pinned[]; extra: string; /** Ce qui a déjà été envoyé à un compte (pour ne le renvoyer que s'il change). */ sentCtx: string; /** Comment montrer la réflexion du modèle. */ think: 'court' | 'complet' | 'masque'; /** Les dernières limites vues, par fenêtre (« 5 heures »…). */ limits: Record<string, LimitInfo>; /** La mémoire du modèle donnée par le compte (0 : inconnue). */ window: number; /** Entrée et sortie de chaque tour de la conversation, pour la courbe de /usage. */ series: { in: number; out: number }[]; /** Skills, commandes et consignes des mods installés. */ ext: Loaded }

export const providerOf = (c: Conn | null): Provider => (c?.provider === 'anthropic' ? 'anthropic' : 'openai');
/** Une connexion avec laquelle on peut discuter : par clé (ou service local), un modèle choisi. */
export const chatty = (c: Conn): boolean => accountOf(c) !== null || (c.kind === 'api' && (c.provider === 'anthropic' || c.provider === 'openai') && !!c.model);
const withModel = (c: Conn | null, saved?: string, model?: string): Conn | null => (c && saved === c.name && typeof model === 'string' && /^[\w][\w.:/@-]{0,79}$/.test(model) ? { ...c, model } : c);
export const newState = (conns: Conn[], allTools: ToolDef[], prefs: { connection?: string; model?: string; on?: string[]; extra?: string; pins?: string[] } = {}): State => {
  // Les connexions par clé d'abord : un compte ne devient le choix par défaut que s'il n'y a rien d'autre.
  const usable = [...conns.filter((c) => chatty(c) && !accountOf(c)), ...conns.filter((c) => accountOf(c))];
  return { session: { id: '' }, conns, conn: withModel(usable.find((c) => c.name === prefs.connection) ?? usable[0] ?? null, prefs.connection, prefs.model), allTools, on: prefs.on?.filter((f) => FAMILIES.some(([id]) => id === f)) ?? [...DEFAULT_ON], conv: newConversation(), id: store.newId(), created: Date.now(), think: 'court', limits: {}, window: 0, series: [], ext: NO_EXT, pinned: [], extra: prefs.extra ?? '', sentCtx: '' };
};
export const NO_EXT: Loaded = { mods: [], skills: [], commands: [], theme: {}, instructions: '' };
/** Les outils donnés au modèle : les familles choisies, plus `load_skill` s'il y a des skills (les mêmes pour tous les modèles). */
export const exposed = (s: State): ToolDef[] => [...toolsFor(s.allTools, s.on), ...(s.ext.skills.length ? [LOAD_SKILL] : [])];
/** Ce qui s'ajoute aux consignes : la consigne de l'utilisateur, celles des mods, et la liste des skills (seulement pour un modèle qui peut appeler un outil). */
export const extrasOf = (s: State, tools: boolean): string => [s.extra, s.ext.instructions, tools ? catalogText(s.ext.skills) : ''].filter(Boolean).join('\n\n');
const modIO = (s: State, env: Env): ModIO => ({
  out: env.out, theme: env.theme, home: dirname(env.storeDir), dir: env.storeDir, cwd: env.info?.cwd ?? process.cwd(), reserved: builtinNames(),
  confirm: async (lines) => { for (const l of lines) env.out(`  ${l}`); const k = env.choose ? await env.choose('Installer ce mod ?', [{ label: 'Installer', hint: 'copié dans ~/.vaultimate/mods' }, { label: 'Annuler', hint: 'rien ne change' }]) : null; return k === 0; },
  reload: () => reloadExt(s, env),
});
/** Relit les extensions du disque (après un install, un retrait, un changement de partage). */
export function reloadExt(s: State, env: Env): void {
  s.ext = loadExt(modIO(s, env));
  registerExtra([...s.ext.commands.map((c) => ({ name: c.name, desc: `${c.description} (mod ${c.mod})` })), ...s.ext.skills.map((k) => ({ name: k.name, desc: `skill : ${k.description.slice(0, 70)}` }))]);
}
export const contextInput = (s: State, env: Env): ContextInput => ({ connection: s.conn?.name ?? '', model: s.conn?.model ?? '', provider: s.conn?.provider ?? '', agent: env.agent, system: systemWith(env.system, extrasOf(s, true), s.pinned), tools: exposed(s), on: s.on, conv: s.conv });
export const status = (s: State, env: Env): string => statusLine(contextInput(s, env));

/** /preuves : les faits vus dans la conversation avec leur source ; /preuves <n> ouvre la ligne de la note. */
async function proofsCommand(arg: string, s: State, env: Env): Promise<'ok'> {
  const list = proofsOf(s.conv.messages); const t = env.theme;
  if (!list.length) { env.out('Aucun fait vu dans cette conversation. Quand le modèle consulte les faits (fact, explain, ask), leurs preuves sont listées ici.'); return 'ok'; }
  const n = Number(arg.trim());
  if (!arg.trim()) {
    env.out(t ? t.bold(t.ink(`Faits vus dans la conversation (${list.length})`)) : `Faits vus dans la conversation (${list.length})`);
    list.forEach((p, i) => env.out(t ? proofLine(t, p, i + 1) : `${i + 1}. ${p.entity} · ${p.attr} = ${p.value} [${p.path} L${p.line}]`));
    env.out(`\n/preuves <numéro> ouvre la ligne de la note d'où vient le fait.`); return 'ok';
  }
  const p = list[n - 1];
  if (!Number.isInteger(n) || !p) { say(env, `Numéro entre 1 et ${list.length}.`, true); return 'ok'; }
  const note = await env.app.call('read_note', { path: p.path }).catch(() => null);
  env.out(t ? proofLine(t, p) : `${p.entity} · ${p.attr} = ${p.value}`);
  if (!note || note.isError) { say(env, `Note illisible : ${p.path}`, true); return 'ok'; }
  for (const l of t ? sourceExcerpt(t, note.text, p.line) : note.text.split('\n').slice(Math.max(0, p.line - 3), p.line + 2)) env.out(l);
  return 'ok';
}

const HELP = helpSource();

const when = (t: number): string => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const sleepMs = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const say = (env: Env, text: string, isError = false): void => env.out(isError ? `✗ ${text}` : text);

/** Écrit à un agent (ou à tous). */
export async function tell(env: Env, text: string, to?: string): Promise<void> {
  const r = await env.app.call('message_post', to ? { text, to } : { text });
  say(env, r.isError ? r.text : `Message envoyé${to ? ` à ${to}` : ' à tous'}. Il le lira quand il consultera ses messages.`, r.isError);
}

type Prop = { id: string; space: string; by: string; path: string; reason: string; find: string; replace: string; status: string; at: number };
const parseProps = (env: Env, text: string): Prop[] | null => { try { return JSON.parse(text) as Prop[]; } catch { say(env, text, true); return null; } };

/** Une proposition : en-tête, raison, puis le diff avec les lignes de la note autour (si la note se lit). */
async function showProposal(env: Env, p: Prop): Promise<void> {
  const t = env.theme;
  const head = `${p.id} · ${p.by || 'une IA'} · ${p.space} · ${p.path}`;
  env.out(t ? `${t.amber('◆')} ${t.ink(head)}\n  ${t.soft(p.reason)}` : `${head}\n  ${p.reason}`);
  const note = await env.app.call('read_note', { path: p.path }).catch(() => null);
  const ctx = note && !note.isError ? contextAround(note.text, p.find) : null;
  if (t) for (const l of renderDiff(t, p, ctx, env.width ?? 80)) env.out(l);
  else { for (const l of p.find.split('\n').slice(0, 8)) env.out(`  - ${l}`); for (const l of p.replace.split('\n').slice(0, 8)) env.out(`  + ${l}`); }
}

async function showProposals(env: Env, text: string): Promise<Prop[]> {
  const list = parseProps(env, text); if (!list) return [];
  const pending = list.filter((p) => p.status === 'pending');
  if (!pending.length) { env.out(`Aucune proposition en attente${list.length ? ` (${list.length} déjà tranchée${list.length > 1 ? 's' : ''})` : ''}.`); return []; }
  for (const p of pending) { await showProposal(env, p); env.out(''); }
  env.out(`${pending.length} en attente : /revue pour trancher une à une, ou /accepter id · /refuser id`);
  return pending;
}

/** /revue : chaque proposition en attente avec son diff, puis le choix au clavier (flèches et Entrée). */
async function reviewProposals(env: Env, text: string): Promise<void> {
  const list = parseProps(env, text); if (!list) return;
  const pending = list.filter((p) => p.status === 'pending');
  if (!pending.length) { env.out('Aucune proposition en attente.'); return; }
  if (!env.choose) { await showProposals(env, text); return; }
  let done = 0; let refused = 0;
  for (const [i, p] of pending.entries()) {
    env.out(`\n${env.theme ? env.theme.faint(`Proposition ${i + 1} sur ${pending.length}`) : `Proposition ${i + 1} sur ${pending.length}`}`);
    await showProposal(env, p);
    const k = await env.choose('Que faire de cette modification ?', [{ label: 'Accepter', hint: 'appliquée à la note, annulable dans l\'application' }, { label: 'Refuser', hint: 'la note ne change pas' }, { label: 'Passer', hint: 'la laisser en attente' }, { label: 'Terminer', hint: 'quitter la revue' }]);
    if (k === null || k === 3) break;
    if (k === 2) continue;
    const r = await env.app.relay('cli_decide', { id: p.id, yes: k === 0 });
    say(env, r.isError ? r.text : k === 0 ? `Acceptée : ${p.path}` : `Refusée : ${p.path}`, r.isError);
    if (!r.isError) { if (k === 0) done++; else refused++; }
  }
  env.out(`Revue terminée : ${done} acceptée${done > 1 ? 's' : ''}, ${refused} refusée${refused > 1 ? 's' : ''}.`);
}


/** Ce que dit la ligne d'une connexion dans la liste. */
const describe = (c: Conn): string => (c.kind === 'api' ? `${c.provider} ${c.model || '(modèle à choisir)'}` : `compte ${c.provider}`);
/** Les modèles qu'on peut choisir pour une connexion : ceux du service pour une clé, les alias de Claude Code pour son compte. */
async function modelsOf(env: Env, c: Conn): Promise<string[]> {
  if (accountOf(c) === 'claude') return ['', 'sonnet', 'opus', 'haiku'];
  if (c.kind !== 'api') return [];
  try { const l = await env.app.models(c.name); return [...new Set([c.model, ...l].filter(Boolean))].sort(); } catch (e) { say(env, `Liste des modèles indisponible : ${(e as Error).message}`, true); return c.model ? [c.model] : []; }
}
/** Change de connexion (et de modèle). L'historique est gardé ; si le format du service change, il est ramené au texte. */
export function choose(s: State, env: Env, pick: Conn, model: string): 'ok' {
  if (!chatty(pick)) { say(env, pick.kind !== 'api' ? `« ${pick.name} » est un compte (${pick.provider}) que le chat ne sait pas lancer.` : `« ${pick.name} » n'a pas de modèle choisi : choisis-en un dans Connexions IA de l'application.`, true); return 'ok'; }
  if (model && !/^[\w][\w.:/@-]{0,79}$/.test(model)) { say(env, `Nom de modèle refusé : « ${model} ».`, true); return 'ok'; }
  if (s.conn && providerOf(s.conn) !== providerOf(pick) && s.conv.messages.length) { s.conv.messages = flatten(s.conv.messages); env.out('(changement de service : les appels d\'outils passés sont résumés en texte)'); }
  s.conn = model || pick.model ? { ...pick, model: model || pick.model } : pick;
  s.session.id = ''; s.sentCtx = '';
  savePrefs(s, env);
  env.out(accountOf(pick) ? `Compte : ${pick.name}${model ? ` · ${model}` : ''}. Les outils sont appelés par le compte lui-même, sous les droits de l'agent « ${pick.name} ».` : `Modèle : ${pick.name} (${s.conn.model}).`);
  return 'ok';
}

/** Ce que l'application dit des agents, des travaux et des sessions suivies, d'un coup. */
export async function gatherWorkers(env: Env): Promise<Workers> {
  const [a, j] = await Promise.all([env.app.call('agent_list', {}), env.app.call('job_list', {})]);
  return { agents: parseAgents(a.text), jobs: parseJobs(j.text), sessions: listSessions(env.sessionsDir), now: Date.now() };
}
const rightsOf = (w: Workers, agent: string): string => { const a = w.agents.find((x) => x.name === agent); return a ? `droits : ${a.access}${a.access === 'lecture' ? ' (lit et propose)' : ''}` : ''; };
/** Le petit résumé du filet d'état : combien d'agents travaillent. Jamais bloquant ni bavard : sans réponse, rien. */
export async function ambient(env: Env): Promise<string> {
  try { const n = workingCount(await gatherWorkers(env)); return n ? `${n} agent${n > 1 ? 's' : ''} au travail` : ''; } catch { return ''; }
}

export async function command(line: string, s: State, env: Env): Promise<'ok' | 'quit' | 'unknown'> {
  const [head, ...rest] = line.trim().slice(1).split(/\s+/);
  const arg = rest.join(' ');
  const cmd = head.toLowerCase();
  try {
    switch (cmd) {
      case 'aide': case 'help': case '?': env.out(env.theme ? helpText(env.theme, HELP) : HELP); return 'ok';
      case 'usage': case 'cout': case 'limites': {
        const u = s.conv.usage; const c = s.conn; const t = env.theme;
        const win = s.window || contextWindow(c?.model || '', c ? (accountOf(c) === 'codex' ? 'codex' : c.provider) : '');
        if (t) {
          env.out(usagePanel(t, {
            connection: c ? `${c.name}${c.model ? ` · ${c.model}` : ''}` : '', turns: s.conv.turns, tools: s.conv.log.length, usage: u,
            memory: s.conv.lastIn && win ? { used: s.conv.lastIn, window: win, estimated: !s.window } : null,
            cost: s.conv.cost ?? 0, costKnown: false, series: s.series,
            limits: Object.entries(s.limits), days: store.readUsage(env.storeDir), now: Date.now(), width: env.width ?? 80,
          }));
          return 'ok';
        }
        const inAll = u.input + u.cacheRead + u.cacheWrite;
        const hit = inAll ? u.cacheRead / inAll : 0;
        const rows: [string, string][] = [
          ['Tours', `${s.conv.turns} · ${s.conv.log.length} outil${s.conv.log.length > 1 ? 's' : ''} appelé${s.conv.log.length > 1 ? 's' : ''}`],
          ['Entrée', `${fmt(inAll)} jetons${u.cacheRead ? ` (dont ${fmt(u.cacheRead)} lus en cache : ${pct(hit)})` : ''}`],
          ['Sortie', `${fmt(u.output)} jetons`],
          ['Mémoire', s.conv.lastIn && win ? `${pct(contextUse(s.conv.lastIn, win))} de ${fmt(win)} jetons${s.window ? '' : ' (estimé)'}` : win ? `${fmt(win)} jetons${s.window ? '' : ' (estimé)'}` : '—'],
          ['Coût', s.conv.cost ? `${dollars(s.conv.cost)} (donné par le compte)` : accountOf(c ?? ({} as Conn)) ? 'non communiqué' : 'non calculé : dépend de ton tarif'],
        ];
        const k = (a: string): string => (t ? t.mute(a.padEnd(10)) : a.padEnd(10));
        const v = (a: string): string => (t ? t.ink(a) : a);
        const out = [t ? t.bold(t.ink('Cette conversation')) : 'Cette conversation', ...rows.map(([a, b]) => `  ${k(a)}${v(b)}`)];
        const lim = Object.entries(s.limits);
        out.push('', t ? t.bold(t.ink('Limites du compte')) : 'Limites du compte');
        if (!lim.length) out.push(`  ${t ? t.mute('Aucune limite vue pour l\'instant (les comptes les annoncent en répondant).') : 'Aucune limite vue pour l\'instant.'}`);
        for (const [name, i] of lim) {
          const state = i.status === 'blocked' ? 'atteinte' : i.status === 'warning' ? 'bientôt atteinte' : 'ok';
          const line = `${k(name)}${v(`${state}${i.used !== null ? ` · ${pct(i.used)} utilisés` : ''}${i.resetsAt ? ` · reprise ${resetText(i.resetsAt, Date.now())}` : ''}`)}`;
          out.push(`  ${i.status === 'ok' || !t ? line : t.amber(line.replace(/\x1b\[[0-9;]*m/g, ''))}`);
        }
        env.out(out.join('\n')); return 'ok';
      }
      case 'reflexion': case 'réflexion': case 'thinking': {
        const m = arg.trim().toLowerCase();
        if (m === 'court' || m === 'complet' || m === 'masque') s.think = m;
        else if (m === 'off' || m === 'non') s.think = 'masque';
        else if (m === 'on' || m === 'oui') s.think = 'court';
        else if (m) { env.out(`✗ « ${m} » : choisis court, complet ou masque.`); return 'ok'; }
        env.out(`Réflexion : ${s.think}${s.think === 'masque' ? ' (cachée)' : s.think === 'court' ? ' (quelques lignes)' : ' (en entier)'}. /reflexion court | complet | masque`); return 'ok';
      }
      case 'status': case 'statut': {
        const i = env.info; const c = s.conn;
        const rows: [string, string][] = [['Version', i?.version ?? '—'], ['Application', i ? `127.0.0.1:${i.port} (agent ${env.agent})` : '—'], ['Connexion', c ? `${c.name}${accountOf(c) ? ` (compte ${c.provider})` : ''}` : 'aucune'], ['Modèle', c?.model || (c && accountOf(c) ? 'par défaut du compte' : '—')], ['Outils', `${exposed(s).length} donnés au modèle (familles : ${s.on.join(', ') || 'aucune'})`], ['Dossier', i?.cwd ?? '—'], ['Conversation', `${s.id} · ${s.conv.messages.length} messages`]];
        const t = env.theme; env.out(rows.map(([k, v]) => (t ? `${t.mute(k.padEnd(13))}${t.ink(v)}` : `${k.padEnd(13)}${v}`)).join('\n')); return 'ok';
      }
      case 'quitter': case 'q': case 'exit': case 'quit': return 'quit';
      case 'modele': case 'modèle': case 'model': {
        if (!s.conns.length) { env.out('Aucune connexion IA : ajoutes-en une dans l\'application (Connexions IA).'); return 'ok'; }
        if (arg) {
          // « nom », « numéro », ou « nom:modèle » pour changer les deux d'un coup.
          const [ref, ...tail] = arg.split(':');
          const pick = /^\d+$/.test(ref) ? s.conns[Number(ref) - 1] : s.conns.find((c) => c.name === ref);
          if (!pick) { say(env, `Connexion « ${ref} » inconnue. /modele sans argument les liste.`, true); return 'ok'; }
          return choose(s, env, pick, tail.join(':').trim());
        }
        if (env.choose) {
          const i = await env.choose('Connexion', s.conns.map((c) => ({ label: c.name, hint: describe(c), current: s.conn?.name === c.name })));
          if (i === null) return 'ok';
          const pick = s.conns[i];
          if (!chatty(pick)) return choose(s, env, pick, '');
          const list = await modelsOf(env, pick);
          let model = '';
          if (list.length) {
            const now = s.conn?.name === pick.name ? s.conn.model : pick.model;
            const j = await env.choose(`Modèle · ${pick.name}`, list.map((m) => ({ label: m || 'par défaut', current: m === now })));
            if (j === null) return 'ok';
            model = list[j];
          }
          return choose(s, env, pick, model);
        }
        s.conns.forEach((c, i) => env.out(`${s.conn?.name === c.name ? '●' : ' '} ${i + 1}) ${c.name} — ${describe(c)}${c.kind === 'api' && !c.hasKey && !/localhost|127\.0\.0\.1/.test(c.url) ? ' · sans clé' : ''}`));
        env.out('/modele nom[:modèle] pour choisir');
        return 'ok';
      }
      case 'outils': {
        const [fam, onoff] = rest;
        if (fam) {
          if (!FAMILIES.some(([id]) => id === fam) || !['on', 'off'].includes(onoff ?? '')) { say(env, `Usage : /outils <${FAMILIES.map(([id]) => id).join('|')}> on|off`, true); return 'ok'; }
          s.on = onoff === 'on' ? [...new Set([...s.on, fam])] : s.on.filter((f) => f !== fam);
          savePrefs(s, env);
        }
        for (const [id, label] of FAMILIES) env.out(`${s.on.includes(id) ? '●' : '○'} ${id.padEnd(8)} ${label} (${s.allTools.filter((t) => familyOf(t.name) === id).length} outils)`);
        env.out(`→ ${exposed(s).length} outils donnés au modèle (chaque outil pèse sur chaque tour : voir /contexte).`);
        return 'ok';
      }
      case 'contexte': case 'context': {
        if (await contextEdit(arg, s, env)) return 'ok';
        let rights = '';
        try { rights = rightsOf(await gatherWorkers(env), env.agent); } catch { /* le reste du rapport reste valable */ }
        env.out(env.theme ? contextPanel(env.theme, contextInput(s, env), rights, env.width ?? 80) : contextReport(contextInput(s, env), rights)); return 'ok';
      }
      case 'notes': case 'graphe': case 'graph': env.out(notesGraph(s, env)); return 'ok';
      case 'mods': case 'mod': await modsCommand(arg, modIO(s, env)); return 'ok';
      case 'skills': case 'skill': skillsCommand(arg, modIO(s, env)); return 'ok';
      case 'agents': {
        const w = await gatherWorkers(env);
        env.out(env.theme ? workersPanel(env.theme, w, env.width ?? 80) : `${w.agents.map((a) => a.name).join(', ') || '(aucun agent)'}`); return 'ok';
      }
      case 'direct': {
        // Contexte et agents en direct, rafraîchis toutes les deux secondes jusqu'à Ctrl+C.
        const nap = env.sleep ?? sleepMs;
        const live = !!env.theme?.color;
        do {
          const w = await gatherWorkers(env);
          const view = env.theme ? directView(env.theme, contextInput(s, env), rightsOf(w, env.agent), w, env.width ?? 80, new Date().toLocaleTimeString('fr-FR')) : '';
          env.out(`${live ? '\x1b[2J\x1b[H' : ''}${view}`);
          if (!live) break;
          await nap(2000);
        } while (!env.signal?.aborted);
        return 'ok';
      }
      case 'jobs': { const r = await env.app.call('job_list', arg ? { id: arg } : {}); say(env, r.text || '(aucun travail)', r.isError); return 'ok'; }
      case 'messages': { const n = Math.min(100, Math.max(1, Number(arg) || 20)); const r = await env.app.call('message_read', { limit: n }); say(env, r.text || '(aucun message)', r.isError); return 'ok'; }
      case 'dire': {
        const m = /^@([\w.-]{1,40})\s+([\s\S]+)$/.exec(arg);
        if (!arg) { say(env, 'Usage : /dire @agent texte', true); return 'ok'; }
        await tell(env, m ? m[2] : arg, m?.[1]); return 'ok';
      }
      case 'propositions': { const r = await env.app.relay('cli_proposals', {}); if (r.isError) say(env, r.text, true); else await showProposals(env, r.text); return 'ok'; }
      case 'revue': case 'review': case 'relire': { const r = await env.app.relay('cli_proposals', {}); if (r.isError) say(env, r.text, true); else await reviewProposals(env, r.text); return 'ok'; }
      case 'preuves': case 'preuve': case 'proof': return proofsCommand(arg, s, env);
      case 'accepter': case 'refuser': {
        if (!arg) { say(env, `Usage : /${cmd} id (voir /propositions)`, true); return 'ok'; }
        const r = await env.app.relay('cli_decide', { id: arg, yes: cmd === 'accepter' });
        say(env, r.isError ? r.text : cmd === 'accepter' ? `Acceptée et appliquée (annulable dans l'application) : ${r.text}` : `Refusée : ${r.text}`, r.isError); return 'ok';
      }
      case 'sessions': {
        const l = listSessions(env.sessionsDir);
        if (!l.length) { env.out('Aucune session suivie. Active « En direct » dans l\'application pour voir Claude Code et Codex ici.'); return 'ok'; }
        for (const x of l.slice(0, 15)) env.out(`${x.id.slice(0, 8)} · ${when(x.mtime)} · ${x.agents.join(', ')} · ${x.calls} outils${x.lastSaid ? `\n    ${x.lastSaid.slice(0, 110)}` : ''}`);
        env.out('\n/session id pour le détail, /suivre id pour suivre en direct.'); return 'ok';
      }
      case 'session': { const [id, n] = rest; if (!id) { say(env, 'Usage : /session id [n]', true); return 'ok'; } const r = recent(id, Math.min(100, Number(n) || 20), env.sessionsDir); env.out(r.lines.length ? r.lines.join('\n') : '(rien à montrer)'); return 'ok'; }
      case 'suivre': {
        if (!rest[0]) { say(env, 'Usage : /suivre id', true); return 'ok'; }
        const id = recent(rest[0], 1, env.sessionsDir).id;
        env.out(`Suivi de ${id.slice(0, 8)} (Ctrl+C pour arrêter)…`);
        let pos: number | undefined;
        const nap = env.sleep ?? sleepMs;
        while (!env.signal?.aborted) {
          const r = since(id, pos, env.sessionsDir); pos = r.pos;
          for (const l of r.lines) env.out(l);
          await nap(1000);
        }
        return 'ok';
      }
      case 'conversations': {
        const l = store.list(env.storeDir);
        if (!l.length) { env.out('Aucune conversation enregistrée.'); return 'ok'; }
        for (const m of l.slice(0, 15)) env.out(`${m.id} · ${when(m.updated)} · ${m.connection || '—'} · ${m.messages} messages · ${m.title}`);
        return 'ok';
      }
      case 'reprendre': case 'resume': {
        const id = arg || store.list(env.storeDir)[0]?.id;
        if (!id) { say(env, 'Aucune conversation à reprendre.', true); return 'ok'; }
        const v = store.load(env.storeDir, id);
        s.conv = v.conv; s.id = v.id; s.created = v.created; s.on = v.on.filter((f) => FAMILIES.some(([x]) => x === f));
        const c = s.conns.find((x) => x.name === v.connection && chatty(x));
        if (c) s.conn = c;
        // Une conversation écrite pour l'autre service est ramenée au texte : les deux formats d'appel d'outil ne se mélangent pas.
        if (s.conn && v.provider && v.provider !== providerOf(s.conn)) s.conv.messages = flatten(s.conv.messages);
        env.out(`Conversation reprise : ${v.title} (${v.conv.messages.length} messages${c ? `, ${c.name}` : `, ${v.connection} indisponible : choisis-en une avec /modele`}).`); return 'ok';
      }
      case 'compact': case 'compacter': case 'resume': {
        if (!s.conv.messages.length) { env.out('Rien à compacter : la conversation est vide.'); return 'ok'; }
        if (!env.summarize) { say(env, 'Le compactage demande une connexion IA utilisable.', true); return 'ok'; }
        const before = s.conv.messages.length; const chars = transcript(s.conv.messages).length;
        env.out('Résumé de la conversation en cours…');
        const sum = await env.summarize(summaryPrompt(s.conv.messages, arg), env.signal);
        if (!sum || !sum.trim()) { say(env, 'Le résumé a échoué : la conversation est gardée telle quelle.', true); return 'ok'; }
        s.conv.messages = compacted(s.conv.messages, sum);
        s.conv.lastIn = undefined; s.session.id = ''; s.sentCtx = ''; s.window = 0;
        env.out(`Conversation compactée : ${before} messages → ${s.conv.messages.length}, environ ${fmt(approx(chars))} → ${fmt(approx(transcript(s.conv.messages).length))} jetons. Le résumé est gardé tel quel (/contexte texte pour le lire).`);
        return 'ok';
      }
      case 'nouveau': case 'new': case 'clear': case 'effacer': s.conv = newConversation(); s.id = store.newId(); s.created = Date.now(); s.window = 0; s.series = []; s.sentCtx = ''; env.out('Nouvelle conversation.'); return 'ok';
      default: return 'unknown';
    }
  } catch (e) { say(env, e instanceof Error ? e.message : String(e), true); return 'ok'; }
}

export { fmt };
