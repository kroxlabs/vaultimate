/** Tableau de bord IDE : widgets personnalisables dont l'ordre et la mise en avant suivent les événements (appels d'agents, commits, branches en retard, réservations). Pur : données → HTML. */
import type { Wt } from './worktrees';
import type { GitInfo } from './dev';
import type { Claim } from './claims';
import { expiresAt, covers } from './claims';
import type { Task } from './project';

export type WidgetId = 'alertes' | 'agents' | 'branches' | 'changements' | 'commits' | 'reservations' | 'taches';
export interface WidgetDef { id: WidgetId; label: string; about: string }
export const WIDGETS: WidgetDef[] = [
  { id: 'alertes', label: 'Alertes', about: 'Ce qui demande ton attention : branches en retard, fichiers modifiés sans réservation, réservations qui expirent.' },
  { id: 'agents', label: 'Agents au travail', about: 'Chaque agent : sur quelle section du code il travaille, depuis quand, avec quelle branche.' },
  { id: 'branches', label: 'Branches', about: 'Branche principale et branche de chaque agent : avance, retard, fichiers non validés.' },
  { id: 'changements', label: 'Changements en cours', about: 'Fichiers modifiés, regroupés par section du code.' },
  { id: 'commits', label: 'Derniers commits', about: 'Les commits les plus récents de la branche courante.' },
  { id: 'reservations', label: 'Fichiers réservés', about: 'Les chemins réservés par les agents et le temps restant.' },
  { id: 'taches', label: 'Tâches en cours', about: 'Ce qui est en cours et qui le porte.' },
];
export interface Slot { id: WidgetId; on: boolean; wide: boolean }
export interface Layout { slots: Slot[]; auto: boolean }
export const defaultLayout = (): Layout => ({ auto: true, slots: WIDGETS.map((w) => ({ id: w.id, on: true, wide: w.id === 'agents' || w.id === 'alertes' })) });

/** Relit un fichier de disposition : tout ce qui est inconnu est ignoré, tout widget manquant est rajouté à la fin (désactivé s'il est nouveau et que la disposition existait). */
export function parseLayout(text: string | null): Layout {
  if (!text) return defaultLayout();
  try {
    const j = JSON.parse(text) as { auto?: unknown; slots?: unknown };
    const known = new Set<string>(WIDGETS.map((w) => w.id)); const seen = new Set<string>(); const slots: Slot[] = [];
    if (Array.isArray(j.slots)) for (const s of j.slots as Record<string, unknown>[]) {
      if (!s || typeof s.id !== 'string' || !known.has(s.id) || seen.has(s.id)) continue;
      seen.add(s.id); slots.push({ id: s.id as WidgetId, on: s.on !== false, wide: s.wide === true });
    }
    for (const w of WIDGETS) if (!seen.has(w.id)) slots.push({ id: w.id, on: true, wide: false });
    return { auto: j.auto !== false, slots };
  } catch { return defaultLayout(); }
}
export const serializeLayout = (l: Layout): string => JSON.stringify(l, null, 1);
export function move(l: Layout, id: WidgetId, dir: -1 | 1): Layout {
  const i = l.slots.findIndex((s) => s.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= l.slots.length) return l;
  const slots = l.slots.slice(); [slots[i], slots[j]] = [slots[j], slots[i]]; return { ...l, slots };
}
export const toggle = (l: Layout, id: WidgetId, key: 'on' | 'wide'): Layout => ({ ...l, slots: l.slots.map((s) => (s.id === id ? { ...s, [key]: !s[key] } : s)) });

/** Section du code = les deux premiers niveaux du chemin (un seul s'il n'y en a qu'un), « (racine) » pour un fichier à la racine. */
export function section(path: string): string {
  const p = path.replace(/\\/g, '/').replace(/^\.?\//, '').split('/').filter(Boolean);
  if (p.length <= 1) return '(racine)';
  return p.length === 2 ? p[0] : `${p[0]}/${p[1]}`;
}
export function bySection(files: string[]): { section: string; files: string[] }[] {
  const m = new Map<string, string[]>(); for (const f of files) { const s = section(f); (m.get(s) ?? m.set(s, []).get(s) as string[]).push(f); }
  return [...m].map(([s, f]) => ({ section: s, files: f })).sort((a, b) => b.files.length - a.files.length || a.section.localeCompare(b.section));
}

export interface Call { t: number; tool: string; client: string; error: boolean }
export interface DashIn {
  wts: Wt[] | null; git: GitInfo | { error: string } | null; claims: Claim[]; tasks: Task[]; calls: Call[]; now: number;
  /** Dernier commit vu par l'utilisateur dans cette vue : un autre en tête signale un nouveau commit. */
  seenHead?: string;
}
export interface Alert { kind: 'retard' | 'libre' | 'expire' | 'erreur'; text: string }
const agentOf = (client: string): string => (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
const gitOk = (g: DashIn['git']): g is GitInfo => !!g && 'status' in g;
const FRESH = 120000;

export interface AgentRow { name: string; last: number; calls: number; branch: string; ahead: number; behind: number; dirty: number; sections: string[]; claimed: string[]; tasks: string[]; errors: number }
export function agentRows(d: DashIn): AgentRow[] {
  const names = new Set<string>();
  for (const c of d.calls) if (c.client) names.add(agentOf(c.client));
  for (const w of d.wts ?? []) names.add(w.agent);
  for (const c of d.claims) names.add(c.owner);
  return [...names].map((name) => {
    const w = (d.wts ?? []).find((x) => x.agent === name) ?? (d.wts ?? []).find((x) => x.agent.toLowerCase() === name.toLowerCase());
    const mine = d.calls.filter((c) => c.client && agentOf(c.client) === name);
    const claimed = d.claims.filter((c) => c.owner === name && expiresAt(c) > d.now).flatMap((c) => c.paths.map((p) => p || '(tout le projet)'));
    const secs = new Set<string>(); for (const f of w?.changed ?? []) secs.add(section(f)); for (const p of claimed) secs.add(p === '(tout le projet)' ? p : section(p + '/x'));
    return { name, last: Math.max(0, ...mine.map((c) => c.t)), calls: mine.length, branch: w?.branch ?? '', ahead: w?.ahead ?? 0, behind: w?.behind ?? 0, dirty: w?.dirty ?? 0, sections: [...secs].sort(), claimed, tasks: d.tasks.filter((t) => t.owner === name && t.status !== 'done').map((t) => t.title), errors: mine.filter((c) => c.error && d.now - c.t < 600000).length };
  }).sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
}
export function alerts(d: DashIn): Alert[] {
  const out: Alert[] = [];
  for (const w of d.wts ?? []) if (w.behind > 0) out.push({ kind: 'retard', text: `${w.agent} : branche en retard de ${w.behind} commit${w.behind > 1 ? 's' : ''}` });
  if (gitOk(d.git)) {
    const live = d.claims.filter((c) => expiresAt(c) > d.now);
    const free = d.git.status.changed.map((c) => c[1]).filter((f) => !live.some((c) => covers(c, f)));
    if (free.length && live.length) out.push({ kind: 'libre', text: `${free.length} fichier${free.length > 1 ? 's' : ''} modifié${free.length > 1 ? 's' : ''} sans réservation` });
  }
  for (const c of d.claims) { const left = expiresAt(c) - d.now; if (left > 0 && left < 300000) out.push({ kind: 'expire', text: `La réservation de ${c.owner} expire dans ${Math.max(1, Math.round(left / 60000))} min` }); }
  for (const a of agentRows(d)) if (a.errors >= 3) out.push({ kind: 'erreur', text: `${a.name} : ${a.errors} appels en erreur ces 10 dernières minutes` });
  return out;
}

/** Chaleur d'un widget : > 0 si un événement récent le concerne. Sert à remonter les widgets concernés et à les signaler. */
export function heat(d: DashIn): Record<WidgetId, number> {
  const fresh = (t: number): boolean => d.now - t < FRESH;
  const al = alerts(d).length;
  const rows = agentRows(d);
  const gh = gitOk(d.git) ? d.git : null;
  return {
    alertes: al ? 100 + al : 0,
    agents: rows.some((a) => fresh(a.last)) ? 60 : 0,
    branches: (d.wts ?? []).some((w) => w.behind > 0 || w.dirty > 0) ? 40 : 0,
    changements: gh && gh.status.changed.length ? 30 : 0,
    commits: gh && d.seenHead !== undefined && gh.commits[0] && gh.commits[0].h !== d.seenHead ? 50 : 0,
    reservations: d.claims.some((c) => expiresAt(c) > d.now && expiresAt(c) - d.now < 300000) ? 45 : 0,
    taches: d.tasks.some((t) => t.status !== 'done' && fresh(t.updated)) ? 35 : 0,
  };
}
/** Ordre affiché : en mode réactif, les widgets « chauds » passent devant (tri stable, donc l'ordre choisi sert de départ) ; un widget sans événement garde sa place. */
export function ordered(l: Layout, h: Record<WidgetId, number>): Slot[] {
  const on = l.slots.filter((s) => s.on);
  if (!l.auto) return on;
  return on.map((s, i) => ({ s, i })).sort((a, b) => (h[b.s.id] > 0 ? h[b.s.id] : 0) - (h[a.s.id] > 0 ? h[a.s.id] : 0) || a.i - b.i).map((x) => x.s);
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const ago = (now: number, t: number): string => { if (!t) return 'jamais'; const s = Math.max(0, Math.round((now - t) / 1000)); return s < 60 ? `il y a ${s} s` : s < 3600 ? `il y a ${Math.round(s / 60)} min` : `il y a ${Math.round(s / 3600)} h`; };
const empty = (t: string): string => `<div class="cap" style="text-transform:none">${t}</div>`;

function body(id: WidgetId, d: DashIn): string {
  const gh = gitOk(d.git) ? d.git : null;
  if (id === 'alertes') { const a = alerts(d); return a.length ? a.map((x) => `<div class="row"><span>${esc(x.text)}</span><span class="flag"><i class="adot"></i></span></div>`).join('') : empty('Rien à signaler.'); }
  if (id === 'agents') {
    const r = agentRows(d); if (!r.length) return empty('Aucun agent connecté. Connectes-en un dans « Connexions MCP ».');
    return r.map((a) => { const live = d.now - a.last < FRESH && a.last > 0;
      return `<div class="row" style="align-items:flex-start;gap:12px"><span><b>${live ? '<i class="sdot"></i>' : '<i class="gdot"></i>'}${esc(a.name)}</b><br><span class="cap" style="text-transform:none">${a.sections.length ? 'Section : ' + a.sections.map(esc).join(', ') : 'Aucune section déclarée'}${a.tasks.length ? '<br>Tâche : ' + esc(a.tasks[0]) : ''}</span></span><span class="mono" style="text-align:right">${esc(a.branch || '—')}<br><span class="cap">${a.last ? ago(d.now, a.last) : 'aucun appel'}${a.dirty ? ` · ${a.dirty} non validé${a.dirty > 1 ? 's' : ''}` : ''}</span></span></div>`; }).join('');
  }
  if (id === 'branches') {
    const rows: string[] = [];
    if (gh) rows.push(`<div class="row"><span><b>${esc(gh.status.branch || '(détachée)')}</b> <span class="cap">principale</span></span><span class="mono">↑${gh.status.ahead} ↓${gh.status.behind}${gh.status.changed.length ? ` · ${gh.status.changed.length} modifié${gh.status.changed.length > 1 ? 's' : ''}` : ''}</span></div>`);
    for (const w of d.wts ?? []) rows.push(`<div class="row"><span>${esc(w.branch)} <span class="cap">${esc(w.agent)}</span></span><span class="mono">↑${w.ahead} <span class="${w.behind ? 'flag' : ''}">↓${w.behind}</span>${w.dirty ? ` · ${w.dirty} non validé${w.dirty > 1 ? 's' : ''}` : ''}</span></div>`);
    return rows.join('') || empty('État git indisponible.');
  }
  if (id === 'changements') {
    if (!gh) return empty('État git indisponible.'); const s = bySection(gh.status.changed.map((c) => c[1]));
    return s.length ? s.slice(0, 12).map((x) => `<div class="row"><span class="mono" title="${esc(x.files.slice(0, 8).join('\n'))}">${esc(x.section)}</span><span class="mono">${x.files.length}</span></div>`).join('') : empty('Aucun changement non validé.');
  }
  if (id === 'commits') return gh ? (gh.commits.slice(0, 8).map((c) => `<div class="row"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.s)}</span><span class="mono cap">${esc(c.h.slice(0, 7))} · ${esc(c.a)}</span></div>`).join('') || empty('Aucun commit.')) : empty('État git indisponible.');
  if (id === 'reservations') { const live = d.claims.filter((c) => expiresAt(c) > d.now); return live.length ? live.map((c) => `<div class="row"><span class="mono" style="word-break:break-all">${c.paths.map((p) => esc(p || '(tout le projet)')).join(', ')}</span><span class="cap">${esc(c.owner)} · ${Math.max(1, Math.round((expiresAt(c) - d.now) / 60000))} min</span></div>`).join('') : empty('Aucune réservation.'); }
  const t = d.tasks.filter((x) => x.status !== 'done').slice(0, 8);
  return t.length ? t.map((x) => `<div class="row"><span translate="no">${esc(x.title)}</span><span class="cap">${esc(x.owner)}</span></div>`).join('') : empty('Aucune tâche en cours.');
}

export function ideDashView(l: Layout, d: DashIn, editing: boolean, notice = ''): string {
  const h = heat(d); const hot = (id: WidgetId): boolean => l.auto && h[id] > 0;
  const def = (id: WidgetId): WidgetDef => WIDGETS.find((w) => w.id === id) as WidgetDef;
  const cards = ordered(l, h).map((s) => `<div class="panel${s.wide ? ' wide' : ''}${hot(s.id) ? ' hot' : ''}" data-w="${s.id}"><div class="cap" style="display:flex;justify-content:space-between"><span>${esc(def(s.id).label)}${hot(s.id) ? ' · <b class="flag">à jour</b>' : ''}</span>${editing ? `<span class="btns" style="gap:4px"><button class="btn" data-dw-move="${s.id}:-1" title="Monter">↑</button><button class="btn" data-dw-move="${s.id}:1" title="Descendre">↓</button><button class="btn" data-dw-wide="${s.id}">${s.wide ? 'Étroit' : 'Large'}</button><button class="btn" data-dw-on="${s.id}">Masquer</button></span>` : ''}</div>${body(s.id, d)}</div>`).join('');
  const off = l.slots.filter((s) => !s.on);
  const palette = editing && off.length ? `<div class="cap">Widgets masqués</div><div class="btns">${off.map((s) => `<button class="btn" data-dw-on="${s.id}" title="${esc(def(s.id).about)}">+ ${esc(def(s.id).label)}</button>`).join('')}</div>` : '';
  return `<div class="cmd"><div class="fhead"><div><div class="cap">IDE · vue d'ensemble</div><div class="h1" style="font-size:34px">Tableau de bord</div></div><div class="btns"><button class="btn${l.auto ? ' fill' : ''}" data-dw-auto="1" title="Les widgets concernés par un événement récent passent devant">Vues réactives : ${l.auto ? 'Oui' : 'Non'}</button><button class="btn${editing ? ' fill' : ''}" data-dw-edit="1">${editing ? 'Terminer' : 'Personnaliser'}</button>${editing ? '<button class="btn" data-dw-reset="1">Réinitialiser</button>' : ''}</div></div>${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}<div class="cgrid">${cards || '<div class="empty">Tous les widgets sont masqués.</div>'}</div>${palette}</div>`;
}
