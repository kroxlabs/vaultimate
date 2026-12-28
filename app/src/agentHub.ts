/** « Mes IA » : les connexions, qui fait quoi, et les règles de réveil.
 *  Une IA ne modifie rien de tout cela : aucun outil ne l'écrit. Pur : sans DOM. */
import { locale } from './i18n';
import type { Job } from './jobs';

export type ConnKind = 'api' | 'account' | 'generator';
export interface Conn { name: string; kind: ConnKind; provider: string; url: string; model: string; hasKey: boolean }
export const KIND_LABEL: Record<ConnKind, string> = { api: 'Clé d’API', account: 'Compte de ce PC', generator: 'Modèle qui fabrique' };
/** Les abonnements que Vaultimate sait lancer, par le programme installé sur ce PC. */
export const ACCOUNTS = {
  'claude-code': { label: 'Mon compte Claude', name: 'claude-code', uses: 'Claude Code' },
  codex: { label: 'Mon compte ChatGPT', name: 'codex', uses: 'Codex' },
};
export type AiAccount = keyof typeof ACCOUNTS;

export type ToolId = 'studio' | 'projet' | 'schema' | 'vault' | 'ide';
export const TOOL_LABEL: Record<ToolId, string> = { studio: 'Studio', projet: 'Projet', schema: 'Schémas', vault: 'Notes', ide: 'Code' };
export interface Cap { id: string; tool: ToolId; label: string; by: 'chat' | 'generator'; wake: boolean }
const cap = (id: string, tool: ToolId, label: string, by: Cap['by'] = 'chat', wake = true): Cap => ({ id, tool, label, by, wake });
export const CAPS: Cap[] = [
  cap('script', 'studio', 'Écrire un script'), cap('montage', 'studio', 'Monter un film'), cap('relecture', 'studio', 'Relire un film'), cap('affiche', 'studio', 'Créer une affiche'), cap('contenus', 'studio', 'Préparer les contenus'),
  cap('plan-video', 'studio', 'Générer un plan vidéo', 'generator', false), cap('voix-off', 'studio', 'Voix off', 'generator', false),
  cap('planifier', 'projet', 'Organiser le projet'), cap('schemas', 'schema', 'Dessiner des schémas'), cap('notes', 'vault', 'Chercher et tenir les notes'),
  // Le code passe par les outils code_* : chaque IA écrit dans sa copie, tu fusionnes.
  cap('coder', 'ide', 'Écrire du code'), cap('relire-code', 'ide', 'Relire du code'),
];
export const capOf = (id: string): Cap | undefined => CAPS.find((c) => c.id === id);
export const WAKE_TOOLS: ToolId[] = [...new Set(CAPS.filter((c) => c.wake).map((c) => c.tool))];

export interface Rule { wake: boolean; tools: ToolId[]; ask: boolean; perDay: number; minutes: number }
export const defaultRule = (): Rule => ({ wake: false, tools: [], ask: true, perDay: 5, minutes: 30 });
export type RunStatus = 'running' | 'ok' | 'failed' | 'stopped';
export const RUN_LABEL: Record<RunStatus, string> = { running: 'En cours', ok: 'Terminé', failed: 'Échoué', stopped: 'Arrêté' };
export interface Run { id: string; job: string; title: string; ai: string; start: number; end: number; status: RunStatus; note: string; tokens: number }
export interface Hub { rules: Record<string, Rule>; prefs: Record<string, string>; runs: Run[] }
export const blankHub = (): Hub => ({ rules: {}, prefs: {}, runs: [] });
const MAX_RUNS = 100;

const NAME = /^[\w-]{1,40}$/;
const int = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '');

/** Relit les réglages enregistrés. Tout ce qui est abîmé revient au réglage prudent. */
export function parseHub(text: string | null): Hub {
  const h = blankHub(); if (!text) return h;
  try {
    const o = JSON.parse(text) as { rules?: Record<string, Partial<Rule>>; prefs?: Record<string, unknown>; runs?: Partial<Run>[] };
    for (const [k, r] of Object.entries(o.rules ?? {}).slice(0, 50)) if (NAME.test(k) && r && typeof r === 'object') h.rules[k] = { wake: r.wake === true, tools: (Array.isArray(r.tools) ? r.tools : []).filter((t): t is ToolId => WAKE_TOOLS.includes(t as ToolId)), ask: r.ask !== false, perDay: int(r.perDay, 1, 50, 5), minutes: int(r.minutes, 1, 120, 30) };
    for (const [k, v] of Object.entries(o.prefs ?? {})) if (capOf(k) && typeof v === 'string' && NAME.test(v)) h.prefs[k] = v;
    for (const r of (Array.isArray(o.runs) ? o.runs : []).slice(-MAX_RUNS)) if (r && typeof r.job === 'string' && typeof r.ai === 'string') {
      // Un réveil « en cours » retrouvé à l'ouverture n'a plus de programme derrière lui.
      const lost = r.status === 'running' || !(String(r.status) in RUN_LABEL);
      h.runs.push({ id: clip(r.id, 20), job: clip(r.job, 20), title: clip(r.title, 200), ai: clip(r.ai, 40), start: Number(r.start) || 0, end: Number(r.end) || 0, status: lost ? 'failed' : r.status as RunStatus, note: lost ? 'interrompu : l’application a été fermée' : clip(r.note, 600), tokens: Number(r.tokens) || 0 });
    }
  } catch { /* texte illisible */ }
  return h;
}
export const serializeHub = (h: Hub): string => JSON.stringify(h);

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const connOf = (conns: Conn[], name: string): Conn | undefined => conns.find((c) => same(c.name, name));
export const ruleOf = (h: Hub, name: string): Rule => h.rules[name] ?? defaultRule();
export const local = (url: string): boolean => /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);
/** Une connexion que Vaultimate sait lancer lui-même. */
export const canRun = (c: Conn): boolean => c.kind === 'account' || (c.kind === 'api' && !!c.model && (c.hasKey || local(c.url)));

/** Règle de choix : 1. ce que tu dis dans la demande ; 2. le choix réglé ; 3. sinon personne de désigné. */
export function route(h: Hub, said: unknown, capId: unknown): string {
  const to = typeof said === 'string' ? said.trim() : '';
  return to || (typeof capId === 'string' ? h.prefs[capId] ?? '' : '');
}

const day = (t: number): string => new Date(t).toDateString();
export const runsToday = (h: Hub, ai: string, now: number): number => h.runs.filter((r) => same(r.ai, ai) && day(r.start) === day(now)).length;
export const runningAll = (h: Hub): Run[] => h.runs.filter((r) => r.status === 'running');
export const running = (h: Hub, ai = ''): Run | undefined => runningAll(h).find((r) => !ai || same(r.ai, ai));
/** Des IA différentes travaillent en même temps ; une même IA fait un travail à la fois (elle n'a qu'une copie du projet). */
export const MAX_PARALLEL = 3;
const busy = (h: Hub, ai: string): string => (running(h, ai) ? 'finit d’abord un autre travail' : runningAll(h).length >= MAX_PARALLEL ? `${MAX_PARALLEL} IA travaillent déjà` : '');

export type Wake = { state: 'none' } | { state: 'blocked'; ai: string; why: string } | { state: 'ask' | 'auto'; ai: string };
/** Peut-on réveiller quelqu'un pour ce travail, et faut-il d'abord te demander ?
 *  `plan` : le travail est une étape d'un plan que tu as approuvé ; cet accord remplace les règles par IA, sauf la limite du jour si tu l'as réglée. */
export function wakeFor(h: Hub, conns: Conn[], j: Job, now: number, plan: { left: number; auto?: boolean } | null = null): Wake {
  if (j.status !== 'waiting' || !j.to || (same(j.to, j.by) && !plan?.auto)) return { state: 'none' };
  const c = connOf(conns, j.to);
  if (!c || !canRun(c)) return { state: 'none' };
  const rule = ruleOf(h, c.name), ai = c.name;
  if (plan) {
    if (plan.left <= 0) return { state: 'blocked', ai, why: 'limite de lancements du plan atteinte' };
    if (h.rules[c.name] && runsToday(h, ai, now) >= rule.perDay) return { state: 'blocked', ai, why: `limite du jour atteinte (${rule.perDay})` };
    return busy(h, ai) ? { state: 'blocked', ai, why: busy(h, ai) } : { state: 'auto', ai };
  }
  if (!rule.wake) return { state: 'none' };
  const kind = j.cap ? capOf(j.cap) : undefined;
  if (kind && !kind.wake) return { state: 'blocked', ai, why: `« ${kind.label} » demande que tu ouvres l’IA toi-même` };
  if (kind && !rule.tools.includes(kind.tool)) return { state: 'blocked', ai, why: `pas autorisé pour ${TOOL_LABEL[kind.tool]}` };
  if (runsToday(h, ai, now) >= rule.perDay) return { state: 'blocked', ai, why: `limite du jour atteinte (${rule.perDay})` };
  if (busy(h, ai)) return { state: 'blocked', ai, why: busy(h, ai) };
  // Sans toi : seulement un premier essai, d'un travail dont on connaît la nature, et pas demandé par une IA elle-même réveillée.
  const tried = h.runs.some((r) => r.job === j.id && r.start >= j.created);
  return { state: rule.ask || !kind || tried ? 'ask' : 'auto', ai };
}

export function startRun(h: Hub, j: Job, ai: string, now: number): Run {
  const run: Run = { id: `w${now.toString(36)}`, job: j.id, title: j.title, ai, start: now, end: 0, status: 'running', note: '', tokens: 0 };
  h.runs.push(run); while (h.runs.length > MAX_RUNS) h.runs.shift();
  return run;
}
/** Clôt un réveil et remet en attente un travail que l'IA n'a pas rendu. Rend vrai si le travail a changé. */
export function endRun(run: Run, j: Job | undefined, status: RunStatus, note: string, tokens: number, now: number): boolean {
  run.end = now; run.status = status; run.note = note.slice(0, 600); run.tokens = tokens;
  if (!j || (j.status !== 'running' && j.status !== 'waiting') || (j.taker && !same(j.taker, run.ai))) return false;
  if (run.status === 'ok') { run.status = 'failed'; run.note = `n’a pas rendu le travail. ${note}`.slice(0, 600); }
  j.status = 'waiting'; j.taker = ''; j.progress = 0; j.updated = now; j.note = (run.status === 'stopped' ? 'arrêté par toi' : `${run.ai} n’a pas rendu le travail : ${run.note || 'aucune raison donnée'}`).slice(0, 500);
  j.log.push({ t: now, by: 'Vaultimate', text: `${j.note} (${run.ai})` });
  return true;
}

/** Réponse de l'outil ai_directory : ce qu'une IA a besoin de savoir pour confier un travail. */
export function directory(h: Hub, conns: Conn[], connected: string[]): string {
  const names = [...new Set([...conns.map((c) => c.name), ...connected])];
  const who = names.map((n) => {
    const c = connOf(conns, n), r = ruleOf(h, c?.name ?? n);
    const wake = c && canRun(c) && r.wake && r.tools.length ? `Vaultimate can wake it for: ${r.tools.join(', ')}${r.ask ? ' (the user approves each time)' : ''}` : 'not woken by Vaultimate: it takes jobs when the user opens it';
    return `- ${n} (${c ? (c.kind === 'generator' ? 'media generator, not usable yet' : c.kind === 'api' ? 'API model' : c.provider === 'codex' ? 'ChatGPT account, through Codex' : 'Claude account') : 'connected agent'}): ${c?.kind === 'generator' ? '-' : wake}`;
  });
  const caps = CAPS.map((c) => `- ${c.id} (${c.label}): ${h.prefs[c.id] ? `the user chose ${h.prefs[c.id]}` : 'no one chosen: do it yourself unless the user asks you to delegate'}`);
  return ['Who does what. Choice order: what the user says, then the setting below, otherwise you, the agent being talked to. Only the user changes these settings.', ...caps, '', 'Agents:', ...(who.length ? who : ['- none yet']), '', 'Delegate with job_create {title, details, cap, to (only if the user named someone)}.'].join('\n');
}

/* ---------- écran ---------- */
export type Service = 'anthropic' | 'openai' | 'gemini' | 'mistral' | 'deepseek' | 'grok' | 'openrouter' | 'local' | 'other';
export const SERVICES: Record<Service, { label: string; provider: 'anthropic' | 'openai'; url: string; name: string; model: string; editUrl: boolean; key: string }> = {
  anthropic: { label: 'Claude (Anthropic)', provider: 'anthropic', url: 'https://api.anthropic.com', name: 'claude-api', model: 'claude-opus-5-5', editUrl: false, key: 'La clé se crée sur console.anthropic.com. Elle est facturée à part de ton abonnement.' },
  openai: { label: 'GPT (OpenAI)', provider: 'openai', url: 'https://api.openai.com', name: 'gpt', model: '', editUrl: false, key: 'La clé se crée sur platform.openai.com. Elle est facturée à part d’un abonnement ChatGPT.' },
  gemini: { label: 'Gemini (Google)', provider: 'openai', url: 'https://generativelanguage.googleapis.com/v1beta/openai', name: 'gemini', model: '', editUrl: false, key: 'La clé se crée sur aistudio.google.com.' },
  mistral: { label: 'Mistral', provider: 'openai', url: 'https://api.mistral.ai', name: 'mistral', model: '', editUrl: false, key: 'La clé se crée sur console.mistral.ai.' },
  deepseek: { label: 'DeepSeek', provider: 'openai', url: 'https://api.deepseek.com', name: 'deepseek', model: '', editUrl: false, key: 'La clé se crée sur platform.deepseek.com.' },
  grok: { label: 'Grok (xAI)', provider: 'openai', url: 'https://api.x.ai', name: 'grok', model: '', editUrl: false, key: 'La clé se crée sur console.x.ai.' },
  openrouter: { label: 'Tous les autres (OpenRouter)', provider: 'openai', url: 'https://openrouter.ai/api', name: 'openrouter', model: '', editUrl: false, key: 'Une seule clé, créée sur openrouter.ai, pour des centaines de modèles de tous les fournisseurs.' },
  local: { label: 'Modèle sur ce PC', provider: 'openai', url: 'http://127.0.0.1:11434', name: 'modele-local', model: '', editUrl: true, key: 'Pour Ollama ou LM Studio déjà lancé sur ce PC : aucune clé n’est nécessaire.' },
  other: { label: 'Autre service compatible', provider: 'openai', url: 'https://', name: 'autre-ia', model: '', editUrl: true, key: 'Pour un service qui parle comme OpenAI (Mistral, un hébergeur…).' },
};
export interface HubUi { kind: ConnKind; service: Service; editing: string; account: AiAccount; busy: string; msg: string; ok: boolean; models: Record<string, string[]> }
export const blankHubUi = (): HubUi => ({ kind: 'api', service: 'anthropic', account: 'claude-code', editing: '', busy: '', msg: '', ok: true, models: {} });

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export function hubView(h: Hub, conns: Conn[], connected: string[], ui: HubUi, now: number, ago: (t: number, now: number) => string): string {
  const chip = (attr: string, on: boolean, t: string): string => `<button type="button" class="chip" ${attr} aria-pressed="${on}">${esc(t)}</button>`;
  const field = (label: string, name: string, value: string, extra = ''): string => `<label class="cap pf">${esc(label)}<input name="${name}" value="${esc(value)}" autocomplete="off" spellcheck="false" ${extra}></label>`;
  const run = running(h);

  const cards = conns.map((c) => {
    const state = c.kind === 'generator' ? 'Enregistré. Vaultimate ne sait pas encore le faire travailler.' : canRun(c) ? (c.kind === 'account' ? `Utilise ${ACCOUNTS[c.provider as AiAccount]?.uses ?? 'Claude Code'}, installé sur ce PC, avec ton abonnement.` : c.hasKey ? 'Clé enregistrée sur ce PC (chiffrée par Windows ; ailleurs, dans un fichier lisible par toi seul).' : 'Sur ce PC, sans clé.') : !c.model ? 'Il manque le modèle : modifie la connexion.' : 'Il manque la clé : modifie la connexion.';
    return `<article class="panel hub-card"><div class="job-head"><b translate="no">${esc(c.name)}</b><span class="job-st">${KIND_LABEL[c.kind]}</span></div><div class="cap">${esc([c.model, c.kind === 'account' ? '' : c.url].filter(Boolean).join(' · '))}</div><p class="job-note">${state}</p>
      <div class="btns">${c.kind === 'api' ? `<button class="btn" data-hub="test|${esc(c.name)}"${ui.busy ? ' disabled' : ''}>${ui.busy === c.name ? 'Essai en cours…' : 'Tester la connexion'}</button>` : ''}<button class="btn" data-hub="edit|${esc(c.name)}">Modifier</button><button class="btn" data-hub="remove|${esc(c.name)}">Retirer</button></div></article>`;
  }).join('');

  const s = SERVICES[ui.service], cur = conns.find((c) => c.name === ui.editing);
  const list = ui.models[cur?.name ?? ''] ?? [];
  const acc = ACCOUNTS[ui.account];
  const fields = ui.kind === 'account'
    ? `${field('Nom', 'name', cur?.name ?? acc.name, cur ? 'readonly' : '')}${field(`Modèle (vide : celui de ${acc.uses})`, 'model', cur?.model ?? '')}<p class="hub-help">Rien à saisir d’autre : Vaultimate lance ${acc.uses} sur ce PC, avec ton abonnement.</p>`
    : ui.kind === 'generator'
      ? `${field('Nom', 'name', cur?.name ?? 'wan', cur ? 'readonly' : '')}${field('Modèle', 'model', cur?.model ?? 'wan-2.2')}${field('Adresse (sur ce PC ou en ligne)', 'url', cur?.url ?? 'http://127.0.0.1:8188')}<label class="cap pf">Clé, si le service en demande une<input name="key" type="password" autocomplete="off"></label><p class="hub-help">La connexion est gardée pour la suite. Faire fabriquer des vidéos par ce modèle n’est pas encore branché.</p>`
      : `<div class="chips">${(Object.keys(SERVICES) as Service[]).map((k) => chip(`data-hub="service|${k}"`, ui.service === k, SERVICES[k].label)).join('')}</div>
        ${field('Nom', 'name', cur?.name ?? s.name, cur ? 'readonly' : '')}${field('Modèle', 'model', cur?.model ?? s.model, `list="hub-models"${s.model ? '' : ' placeholder="Enregistre, teste, puis choisis"'}`)}<datalist id="hub-models">${list.map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
        ${s.editUrl ? field('Adresse', 'url', cur?.url ?? s.url) : ''}${ui.service === 'local' ? '' : `<label class="cap pf">${cur?.hasKey ? 'Clé (laisser vide pour la garder)' : 'Clé d’API'}<input name="key" type="password" autocomplete="off"></label>`}<p class="hub-help">${s.key}</p>`;
  const form = `<form class="panel hub-form" data-pk-form="hub-${ui.kind}-${ui.kind === 'account' ? ui.account : ui.service}-${esc(ui.editing)}" data-hub-form><div class="cap">${cur ? `Modifier « ${esc(cur.name)} »` : 'Ajouter une IA'}</div>
    <div class="chips">${chip('data-hub="kind|api"', ui.kind === 'api', 'Avec une clé d’API')}${(Object.keys(ACCOUNTS) as AiAccount[]).map((k) => chip(`data-hub="account|${k}"`, ui.kind === 'account' && ui.account === k, ACCOUNTS[k].label)).join('')}${chip('data-hub="kind|generator"', ui.kind === 'generator', 'Un modèle qui fabrique (Wan…)')}</div>
    ${fields}<div class="btns"><button class="btn fill" type="submit"${ui.busy ? ' disabled' : ''}>Enregistrer</button>${cur ? '<button type="button" class="btn" data-hub="cancel|">Annuler</button>' : ''}</div></form>`;

  const wakeRows = conns.filter((c) => c.kind !== 'generator').map((c) => {
    const r = ruleOf(h, c.name), box = (key: string, on: boolean, t: string): string => `<label class="hub-check"><input type="checkbox" data-hub-rule="${esc(c.name)}|${key}"${on ? ' checked' : ''}> ${esc(t)}</label>`;
    const num = (key: 'perDay' | 'minutes', t: string, max: number): string => `<label class="hub-check">${t} <input type="number" min="1" max="${max}" value="${r[key]}" data-hub-rule="${esc(c.name)}|${key}"></label>`;
    return `<article class="panel hub-card"><b translate="no">${esc(c.name)}</b>${box('wake', r.wake, 'Vaultimate peut la réveiller')}${r.wake ? `<div class="cap">Pour quels outils</div><div class="hub-line">${WAKE_TOOLS.map((t) => box(`tool:${t}`, r.tools.includes(t), TOOL_LABEL[t])).join('')}</div>
      <div class="hub-line">${box('ask', r.ask, 'Me demander avant chaque réveil')}${num('perDay', 'Réveils par jour', 50)}${num('minutes', 'Minutes par travail', 120)}</div>
      <div class="cap">${runsToday(h, c.name, now)} réveil(s) aujourd’hui${canRun(c) ? '' : ' · connexion incomplète'}</div>` : ''}</article>`;
  }).join('');
  const journal = h.runs.slice(-12).reverse().map((r) => `<div class="row hub-run"><span><b>${esc(r.ai)}</b> · ${esc(r.title)}<br><span class="cap">${esc(ago(r.start, now))}${r.note ? ` · ${esc(r.note)}` : ''}${r.tokens ? ` · ${r.tokens.toLocaleString(locale())} jetons` : ''}</span></span><span class="job-st">${RUN_LABEL[r.status]}</span></div>`).join('');

  const names = [...new Set([...conns.map((c) => c.name), ...connected])];
  const who = CAPS.map((c) => {
    const options = c.by === 'generator' ? conns.filter((x) => x.kind === 'generator').map((x) => x.name) : names.filter((n) => connOf(conns, n)?.kind !== 'generator');
    const chosen = h.prefs[c.id] ?? '';
    return `<tr><td>${esc(c.label)}${c.by === 'generator' ? '<br><span class="cap">pas encore exécuté par Vaultimate</span>' : ''}</td><td class="cap">${TOOL_LABEL[c.tool]}</td><td><select data-hub-pref="${c.id}" aria-label="Qui fait : ${esc(c.label)}"><option value="">${c.by === 'generator' ? 'personne' : 'l’IA à qui tu parles'}</option>${[...new Set([...options, chosen].filter(Boolean))].map((n) => `<option value="${esc(n)}"${n === chosen ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></td></tr>`;
  }).join('');

  return `<div class="cmd hub"><div class="fhead"><div><div class="cap">Les IA qui travaillent pour toi</div><div class="h1" style="font-size:34px">Mes IA</div></div>${run ? '<button class="btn fill" data-hub="stop|">Tout arrêter</button>' : ''}</div>
    ${ui.msg ? `<div class="${ui.ok ? 'decide' : 'err'}" role="status">${esc(ui.msg)}</div>` : ''}
    <div class="cap job-h">Connexions</div><div class="job-grid">${cards}${form}</div>
    <div class="cap job-h">Réveil</div><p class="hub-help">Réveiller une IA, c’est la lancer pour un travail sans que tu l’ouvres. Elle n’agit qu’avec les outils de Vaultimate, sous les droits réglés dans Outils › Autorisations. Un réveil consomme ton abonnement ou ta clé.</p>
    <div class="job-grid">${wakeRows || '<div class="empty">Ajoute d’abord une connexion ci-dessus.</div>'}</div>${journal ? `<div class="panel"><div class="cap">Derniers réveils</div>${journal}</div>` : ''}
    <div class="cap job-h">Qui fait quoi</div><div class="panel hub-who"><table><thead><tr><th>Travail</th><th>Outil</th><th>Fait par</th></tr></thead><tbody>${who}</tbody></table></div></div>`;
}
