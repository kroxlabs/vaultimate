/** La coque : trois lieux (Accueil, Mémoire, Outils), et des ateliers plein écran avec un bouton Retour. Pur. */
import { currentLang, LANGS } from './i18n';
import type { Job } from './jobs';
import type { Env, EnvView, NavSpace, View } from './nav';
import { icon } from './nav';
import type { Plan, StepState } from './team';
import { UNI } from './unified';
import { nameOf, type Mark, type Work } from './works';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n > 1 ? more : one}`;

/* ---------- apparence ---------- */
export type Look = 'auto' | 'clair' | 'sombre';
export const LOOKS: [Look, string][] = [['auto', 'Automatique'], ['clair', 'Clair'], ['sombre', 'Sombre']];
export const parseLook = (v: string | null): Look => (v === 'clair' || v === 'sombre' ? v : 'auto');
export const themeOf = (look: Look, systemDark: boolean): 'console' | 'papier' => (look === 'sombre' || (look === 'auto' && systemDark) ? 'console' : 'papier');

/* ---------- cadre ---------- */
export const HOMES: [View, string][] = [['accueil', 'Accueil'], ['memoire', 'Mémoire'], ['ateliers', 'Outils']];
export const isHome = (v: View): boolean => HOMES.some(([h]) => h === v);

/** Heure sans secondes : sinon l'écran se redessinerait à chaque relevé. */
export function when(t: number, now: number): string {
  const m = Math.floor(Math.max(0, now - t) / 60_000);
  return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.floor(m / 60)} h` : m < 2880 ? 'hier' : `il y a ${Math.floor(m / 1440)} j`;
}

const finder = '<button class="sh-find" data-pal-open>' + icon('search') + '<span>Rechercher</span><kbd>Ctrl K</kbd></button>';
export const homeBar = (extra = ''): string => `<header class="sh-top"><div class="brand"><img src="vaultimate.svg" alt="">Vaultimate</div><div class="sh-mid">${finder}</div><div class="sh-end">${extra}</div></header>`;
export const homeNav = (cur: View, waiting: number): string => `<nav class="sh-nav" aria-label="Navigation">${HOMES.map(([v, l]) => `<button data-tab="${v}"${v === cur ? ' aria-current="page"' : ''}>${l}${v === 'accueil' && waiting ? `<i class="sh-dot"></i><span class="sr">${many(waiting, 'chose t’attend', 'choses t’attendent')}</span>` : ''}</button>`).join('')}</nav>`;

export interface Shop { env: Env; view: View; tabs: EnvView[]; more: number; all: boolean; back: View; waiting: number; spaces: NavSpace[]; space: string | null; off: (v: View) => boolean; extra: string }
export function shopBar(o: Shop): string {
  const on = (v: EnvView): boolean => v.view === o.view || o.env.views.some((x) => x.view === o.view && x.sub === v.view);
  const tabs = o.tabs.length > 1 || o.more ? o.tabs.map((v) => `<button role="tab" aria-selected="${on(v)}" ${o.off(v.view) ? 'disabled' : `data-tab="${v.view}"`}>${esc(v.label)}</button>`).join('') + (o.more || o.all ? `<button class="sh-more" data-simple="${o.all ? 'on' : 'off'}">${o.all ? 'Moins' : 'Plus'}</button>` : '') : '';
  const pick = o.spaces.length ? `<label class="sh-space"><span class="sr">Projet</span><select data-space-pick>${o.spaces.map((s) => `<option value="${esc(s.id)}"${s.id === UNI ? '' : ' translate="no"'}${s.id === o.space ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>` : '';
  return `<header class="sh-top sh-shop"><button class="sh-back" data-tab="${o.back}">${icon('back')}<span>Retour</span>${o.waiting ? `<i class="sh-dot"></i><span class="sr">${many(o.waiting, 'chose t’attend', 'choses t’attendent')} à l’accueil</span>` : ''}</button>${o.tabs.some((v) => v.label === o.env.label) ? '' : `<b class="sh-name">${esc(o.env.label)}</b>`}
    <div class="sh-tabs" role="tablist" aria-label="${esc(o.env.label)}">${tabs}</div><div class="sh-end">${o.extra}${pick}<button class="sh-ico" data-pal-open aria-label="Rechercher" title="Rechercher (Ctrl K)">${icon('search')}</button></div></header>`;
}

/* ---------- le fil ---------- */
export interface Ask { id: string; title: string; note: string; body?: string; actions: string }
export interface Feed {
  /** Une IA est arrêtée au milieu de son travail : étape « Ton accord », action importante. */ waits: Ask[];
  now: number; plans: Plan[]; jobs: Job[]; /** Plans arrêtés faute de lancements. */ spent: string[];
  wakes: { id: string; ai: string; title: string }[]; proposals: { id: string; by: string; space: string; path: string; reason: string; find: string; replace: string }[];
  schemas: { key: string; title: string; method: boolean }[]; /** Outils préparés par une IA. */ drafts: Ask[]; conflicts: { space: string; label: string; n: number }[];
  /** Ce que les IA déclarent faire : objectif, étape, raison. */ works: Work[];
  /** Les créneaux d'aujourd'hui qui restent. */ day: { hours: string; title: string; now: boolean }[];
  last: { t: number; text: string }[]; undo: { id: string; title: string; path: string; t: number }[];
  /** Une IA a déjà parlé à Vaultimate. */ linked: boolean; linking: boolean; linkRows: { ok: boolean; label: string; detail: string }[]; desktop: boolean; spaces: number;
}
export const act = (attr: string, label: string, first = false): string => `<button class="btn${first ? ' ask' : ''}" ${attr}>${label}</button>`;

/** Ce qui attend une réponse, le plus bloquant d'abord. */
export function asks(f: Feed): Ask[] {
  const l: Ask[] = [...f.waits];
  for (const p of f.plans.filter((x) => x.status === 'proposed')) {
    const who = new Set(p.steps.flatMap((s) => [s.to, s.reviewer]).filter(Boolean)).size;
    l.push({ id: p.id, title: p.goal, note: `Plan de ${nameOf(p.by)} : ${many(p.steps.length, 'étape')}, ${who} IA. Rien n’est fusionné ni publié sans toi.`,
      body: `<ol class="sh-steps">${p.steps.slice(0, 6).map((s) => `<li>${esc(s.title)} <span>${esc(nameOf(s.to))}</span></li>`).join('')}</ol>${p.steps.length > 6 ? `<p>et ${p.steps.length - 6} de plus</p>` : ''}`,
      actions: act(`data-team="approve|${esc(p.id)}"`, 'Ok, vas-y', true) + act('data-tab="travaux"', 'Voir en détail') + act(`data-team="refuse|${esc(p.id)}"`, 'Non') });
  }
  l.push(...f.drafts);
  for (const p of f.plans.filter((x) => x.status === 'running' && f.spent.includes(x.id))) l.push({ id: p.id, title: p.goal, note: `L’équipe a utilisé ses ${p.max} lancements. Elle attend ton accord pour continuer.`, actions: act(`data-team="more|${esc(p.id)}"`, 'Accorder 5 lancements', true) + act(`data-team="stop|${esc(p.id)}"`, 'Arrêter') });
  for (const w of f.wakes) l.push({ id: w.id, title: w.title, note: `${nameOf(w.ai)} peut s’en charger, si tu l’autorises à démarrer.`, actions: act(`data-hub="wake|${esc(w.id)}"`, `Démarrer ${esc(nameOf(w.ai))}`, true) });
  for (const s of f.schemas) l.push({ id: s.key, title: s.title, note: s.method ? 'Ton IA te propose sa méthode.' : 'Ton IA te propose un schéma.', actions: act(`data-ask-open="${esc(s.key)}"`, 'Regarder', true) + act(`data-ask-later="${esc(s.key)}"`, 'Plus tard') });
  for (const p of f.proposals) l.push({ id: p.id, title: p.reason || `Changer ${p.path}`, note: `${p.by ? nameOf(p.by) : 'Ton IA'} veut modifier ${p.path} dans ${p.space}.`,
    body: `<div class="sh-diff"><del>${esc(clip(p.find, 400))}</del><ins>${esc(clip(p.replace, 400))}</ins></div>`, actions: act(`data-ok="${esc(p.id)}"`, 'Accepter', true) + act(`data-no="${esc(p.id)}"`, 'Refuser') });
  for (const j of f.jobs.filter((x) => x.status === 'review' && !x.plan)) l.push({ id: j.id, title: j.title, note: `${j.taker ? nameOf(j.taker) : 'L’IA'} a fini.${j.result ? ` ${clip(j.result, 260)}` : ''}`, actions: act(`data-job="accept|${esc(j.id)}"`, 'C’est bon', true) + act(`data-job="redo|${esc(j.id)}"`, 'À refaire') });
  for (const c of f.conflicts) l.push({ id: c.space, title: `${many(c.n, 'information se contredit', 'informations se contredisent')} dans ${c.label}`, note: 'Choisis la bonne valeur, tes notes seront corrigées.', actions: act(`data-solve="${esc(c.space)}"`, 'Choisir', true) });
  return l;
}

const DOING: Record<StepState, string> = { todo: 'à venir', working: 'en cours', review: 'en relecture', done: 'fait', failed: 'bloqué', skipped: 'passé' };
const MARK: Record<Mark, [string, string]> = { done: ['done', 'fait'], now: ['working', 'en cours'], wait: ['review', 'attend ton accord'], todo: ['', 'à venir'] };
/** Où en est une IA, avec ses mots. Les étapes déjà faites se résument, pour ne garder que le fil. */
function workRow(w: Work): string {
  const ok = w.marks.filter((m) => m.state === 'done').length, cur = w.marks.findIndex((m) => m.state !== 'done'), from = Math.max(0, cur < 0 ? w.marks.length - 1 : cur - 1), shown = w.marks.slice(from, from + 4);
  const steps = w.marks.length ? `<ol class="sh-steps" style="counter-reset:n ${from}">${shown.map((m) => `<li class="${MARK[m.state][0]}">${esc(m.label)} <span>${MARK[m.state][1]}</span></li>`).join('')}</ol>` : w.step ? `<p>${esc(clip(w.step, 220))}</p>` : '';
  return `<li class="sh-live"><div><b>${esc(clip(w.goal || w.step || w.last, 160))}</b><small>${esc(w.agent)}${w.marks.length ? `, ${ok} sur ${many(w.marks.length, 'étape')}` : ''}</small></div>${w.goal || w.marks.length ? steps : ''}${w.why ? `<p class="sh-why">La raison donnée : ${esc(clip(w.why, 260))}</p>` : ''}${w.open ? `<div class="btns">${act(`data-ask-open="${esc(w.open)}"`, 'Voir la méthode')}</div>` : ''}</li>`;
}
function live(f: Feed): string {
  const plan = f.plans.filter((p) => p.status === 'running' && !f.spent.includes(p.id)).map((p) => `<li class="sh-live"><b>${esc(p.goal)}</b><ol class="sh-steps">${p.steps.map((s) => `<li class="${s.state}">${esc(s.title)} <span>${esc(nameOf(s.state === 'review' ? s.reviewer || s.to : s.to))}, ${DOING[s.state]}</span></li>`).join('')}</ol><div class="btns">${act(`data-team="stop|${esc(p.id)}"`, 'Arrêter')}</div></li>`);
  const jobs = f.jobs.filter((j) => j.status === 'running' && !j.plan).map((j) => `<li class="sh-row"><span><b>${esc(j.title)}</b><small>${esc(nameOf(j.taker))}${j.note ? ` : ${esc(clip(j.note, 140))}` : ' travaille'}</small></span></li>`);
  // Une session dont le travail est déjà montré par un plan ou un travail en cours n'est pas répétée.
  const busy = new Set(f.jobs.filter((j) => j.status === 'running').map((j) => nameOf(j.taker))), works = f.works.filter((w) => w.marks.length || !busy.has(w.agent)).map(workRow);
  const last = plan.length || jobs.length || works.length ? [] : f.last.filter((x) => f.now - x.t < 120_000).slice(0, 1).map((x) => `<li class="sh-row"><span>${esc(clip(x.text, 160))}</span></li>`);
  const all = [...plan, ...works, ...jobs, ...last];
  return all.length ? `<section><h2>Maintenant</h2><ul>${all.join('')}</ul></section>` : '';
}
function past(f: Feed): string {
  const rows: { t: number; html: string }[] = [];
  const row = (t: number, title: string, sub: string, btn: string): void => { rows.push({ t, html: `<li class="sh-row"><span><b>${esc(clip(title, 140))}</b><small>${esc([clip(sub, 180), t ? when(t, f.now) : ''].filter(Boolean).join(' · '))}</small></span>${btn}</li>` }); };
  for (const p of f.plans.filter((x) => x.status === 'done')) { const coder = p.steps.find((s) => s.cap === 'coder' && s.state === 'done')?.to; row(p.updated, p.goal, p.summary, coder ? act(`data-team-review="${esc(coder)}"`, 'Relire') : ''); }
  for (const j of f.jobs.filter((x) => x.status === 'done' && !x.plan)) row(j.updated, j.title, j.result, '');
  for (const e of f.undo) row(e.t, e.title, e.path, act(`data-undo="${esc(e.id)}"`, 'Annuler'));
  return rows.length ? `<section><h2>Fait</h2><ul>${rows.sort((a, b) => (b.t || Infinity) - (a.t || Infinity) || 0).slice(0, 8).map((r) => r.html).join('')}</ul></section>` : '';
}

function today(f: Feed): string {
  return f.day.length ? `<section><div class="sh-h"><h2>Aujourd’hui</h2><button data-tab="jour">Ma journée</button></div><ul class="sh-day">${f.day.map((s) => `<li${s.now ? ' class="now"' : ''}><span>${esc(s.hours)}</span><b>${esc(clip(s.title, 120))}</b></li>`).join('')}</ul></section>` : '';
}

export function feedView(f: Feed): string {
  const l = asks(f), now = live(f), done = past(f), day = today(f);
  const rows = f.linkRows.map((r) => `<li>${r.ok ? '✓' : '○'} <b>${esc(r.label)}</b> <span>${esc(r.detail)}</span></li>`).join('');
  const start = f.linked && !f.linking ? (rows ? `<section class="sh-start"><h2>C’est branché</h2><ul class="sh-linked">${rows}</ul><div class="btns"><button class="btn" data-act="link-seen">Compris</button></div></section>` : '') : `<section class="sh-start"><h2>Pour commencer</h2><p>Relie Claude à Vaultimate, une seule fois. Ensuite, parle-lui comme d’habitude, son travail arrive ici.</p><div class="btns">${f.desktop ? `<button class="btn ask" data-act="link-all"${f.linking ? ' disabled' : ''}>${f.linking ? 'Un instant…' : 'Tout brancher'}</button>` : ''}${f.spaces ? '' : '<button class="btn" data-tab="espaces">Ouvrir un projet</button>'}</div>${rows ? `<ul class="sh-linked">${rows}</ul>` : ''}</section>`;
  return `<div class="sh-page"><div class="sh-col"><h1>${l.length ? many(l.length, 'chose t’attend', 'choses t’attendent') : f.linked ? 'Rien ne t’attend' : 'Bienvenue'}</h1>${l.length || now || day || start ? '' : '<p class="sh-lead">Parle à Claude. Ce qu’il fait, et ce qu’il te demande, arrive ici.</p>'}
    ${l.length ? `<section><h2>À toi</h2><ul>${l.map((a) => `<li class="sh-ask"><b>${esc(clip(a.title, 220))}</b><p>${esc(a.note).replace(/ ([:;?!])/g, '\u00a0$1')}</p>${a.body ?? ''}<div class="btns">${a.actions}</div></li>`).join('')}</ul></section>` : ''}${start}${now}${day}${done}</div></div>`;
}

/* ---------- outils ---------- */
export interface Tool { attr: string; icon: string; label: string; about: string }
export const SHOPS: Record<string, [string, string]> = {
  vault: ['Notes', 'Lire et chercher ce que tes IA savent de tes projets'], ide: ['Code', 'Relire et fusionner ce que tes IA ont écrit'], studio: ['Studio', 'Monter des vidéos et des affiches avec tes IA'],
  projet: ['Projet', 'Ta journée, tes tâches et ton planning'], methodes: ['Méthodes', 'Dire à tes IA comment travailler, étape par étape'], schema: ['Schémas', 'Dessiner une base de données ou un parcours'], 'ia-rapports': ['Rapports', 'Comptes rendus et décisions de tes IA'],
};
const REST: [string, [string, string, string][]][] = [
  ['Tes IA', [['connecteurs', 'Connexions', 'Relier Claude, Codex ou une autre IA'], ['travaux', 'Équipe', 'Les plans et les travaux en détail'], ['flux', 'Activité', 'Tout ce que font tes IA, en direct'], ['equipe', 'Mes IA', 'Qui fait quoi, et avec quelle limite'], ['vosoutils', 'Tes propres outils', 'Ajouter un script ou un serveur'], ['storeia', 'IA sur ce PC', 'Installer un modèle local']]],
  ['Réglages', [['espaces', 'Projets', 'Ouvrir ou fermer un dossier'], ['plugins', 'Modules', 'Ajouter ou retirer un atelier'], ['permissions', 'Autorisations', 'Ce que tes IA peuvent lire et changer'], ['guide', 'Aide', 'Comprendre et dépanner']]],
];
/** Le choix de la langue, avec le nom de chaque langue dans cette langue. */
export const langPick = (): string => `<div class="sh-look" role="radiogroup" aria-label="Langue">${LANGS.map(([v, l]) => `<button role="radio" aria-checked="${v === currentLang()}" data-lang="${v}" lang="${v}" translate="no">${l}</button>`).join('')}</div>`;
export function toolsView(envs: Env[], look: Look, foot = ''): string {
  const shops = Object.entries(SHOPS).flatMap(([id, [label, about]]) => { const e = envs.find((x) => x.id === id && x.views.length); return e ? [{ attr: `data-env="${id}"`, icon: e.icon, label, about }] : []; });
  return `<div class="sh-page"><div class="sh-col"><h1>Outils</h1><section><ul class="sh-shops">${shops.map((t) => `<li><button ${t.attr}>${icon(t.icon)}<span><b>${t.label}</b><small>${t.about}</small></span>${icon('expand')}</button></li>`).join('')}</ul></section>
    ${REST.map(([title, rows]) => `<section><h2>${title}</h2><ul class="sh-links">${rows.map(([v, l, a]) => `<li><button data-tab="${v}"><b>${l}</b><small>${a}</small></button></li>`).join('')}</ul></section>`).join('')}
    <section><h2>Apparence</h2><div class="sh-look" role="radiogroup" aria-label="Apparence">${LOOKS.map(([v, l]) => `<button role="radio" aria-checked="${v === look}" data-pick="${v}">${l}</button>`).join('')}</div></section>
    <section><h2>Langue</h2>${langPick()}</section>${foot}</div></div>`;
}
