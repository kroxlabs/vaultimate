/** Vues du plugin Gestion de projet : tableau des tâches et planning, communication entre humain et agents. */
import { locale } from './i18n';
import { counts, HUMAN, planning, STATUSES, STATUS_LABEL, type Msg, type ProjectState, type Status, type Task } from './project';

export interface AgentInfo { name: string; calls: number; last: number; goal?: string }
export interface SessionTasks { goal?: string; open: string[]; done: string[] }

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const fmt = (n: number): string => n.toLocaleString(locale());
const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const head = (cap: string, title: string): string => `<div class="fhead"><div><div class="cap">${cap}</div><div class="h1" style="font-size:34px">${title}</div></div></div>`;
const kpi = (l: string, n: number, sub: string, bad = false): string => `<div class="kpi${bad ? ' bad' : ''}"><div class="cap">${l}</div><div class="kn mono">${fmt(n)}</div><div class="cap ks">${sub}</div></div>`;
const NEXT: Record<Status, Status | null> = { todo: 'doing', doing: 'done', blocked: 'doing', done: null };
const PREV: Record<Status, Status | null> = { todo: null, doing: 'todo', blocked: 'todo', done: 'doing' };

function card(t: Task, today: string, links: (text: string) => { key: string; label: string }[]): string {
  const late = t.due && t.due < today && t.status !== 'done';
  const agent = t.by !== HUMAN;
  const mv = (to: Status | null, sym: string, label: string): string => (to ? `<button class="mv" data-task-move="${esc(t.id)}|${to}" aria-label="${label}" title="${label}">${sym}</button>` : '');
  return `<div class="tk${t.status === 'done' ? ' done' : ''}" draggable="true" data-drag="task|${esc(t.id)}"><div class="tt" translate="no">${esc(t.title)}</div>
    <div class="cap" style="text-transform:none;letter-spacing:.03em">${agent ? '<i class="gdot"></i>' : ''}${esc(t.owner)}${t.by !== t.owner ? ` · créée par ${esc(t.by)}` : ''}${t.due ? ` · <span class="${late ? 'flag' : ''}">${late ? '<i class="adot"></i>' : ''}${esc(t.due)}</span>` : ''}</div>
    ${t.notes ? `<div class="tn">${esc(t.notes.slice(0, 220))}</div>` : ''}${(() => { const l = links(`${t.title} ${t.notes}`); return l.length ? `<div class="chips" style="padding:0">${l.map((x) => `<button class="chip" data-link-entity="${esc(x.key)}" title="Voir la valeur et ses preuves">◈ ${esc(x.label)}</button>`).join('')}</div>` : ''; })()}
    <div class="tb">${mv(PREV[t.status], '←', 'Reculer')}${t.status !== 'blocked' && t.status !== 'done' ? `<button class="mv" data-task-move="${esc(t.id)}|blocked" title="Marquer bloqué" aria-label="Marquer bloqué">⏸</button>` : ''}${mv(NEXT[t.status], t.status === 'doing' ? '✓' : '→', t.status === 'doing' ? 'Terminer' : 'Avancer')}<button class="mv" data-task-del="${esc(t.id)}" aria-label="Supprimer" title="Supprimer">×</button></div></div>`;
}

export function tasksView(ps: ProjectState, agents: AgentInfo[], sessions: SessionTasks[], now: number, notice: string, links: (text: string) => { key: string; label: string }[] = () => []): string {
  const today = day(now), c = counts(ps.tasks), pl = planning(ps.tasks, now);
  const owners = [HUMAN, ...agents.map((a) => a.name)];
  const form = `<form class="tform" data-task-form><input name="title" placeholder="Nouvelle tâche…" aria-label="Titre" maxlength="200" required><input name="due" type="date" aria-label="Échéance"><select name="owner" aria-label="Responsable">${owners.map((o) => `<option>${esc(o)}</option>`).join('')}</select><button class="btn fill" type="submit">Ajouter</button></form>`;
  const cols = STATUSES.map((s) => { const list = ps.tasks.filter((t) => t.status === s); return `<div class="col" data-drop="task|${s}"><div class="cap" style="display:flex;justify-content:space-between"><span>${STATUS_LABEL[s]}</span><span class="mono">${list.length}</span></div>${list.map((t) => card(t, today, links)).join('') || '<div class="cap colempty">—</div>'}</div>`; }).join('');
  const strip = Array.from({ length: 14 }, (_, i) => { const d = day(now + i * 86400000); const n = ps.tasks.filter((t) => t.due === d && t.status !== 'done').length; return `<div class="dy${i === 0 ? ' today' : ''}" title="${d} : ${n} tâche(s)"><span class="cap">${d.slice(8)}</span><i style="opacity:${n ? Math.min(1, 0.3 + n * 0.25) : 0.08}"></i><span class="mono">${n || ''}</span></div>`; }).join('');
  const bucket = (label: string, list: Task[], bad = false): string => (list.length ? `<div class="cap${bad ? ' flag' : ''}" style="margin-top:6px">${label} · ${list.length}</div>${list.slice(0, 6).map((t) => `<div class="row"><span translate="no">${esc(t.title)}</span><span class="mono cap" style="text-transform:none">${esc(t.due || '—')} · ${esc(t.owner)}</span></div>`).join('')}` : '');
  const ann = sessions.filter((s) => s.open.length || s.done.length);
  return `<div class="cmd">${head('Tâches et planning', 'Tâches')}${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}${form}
    <div class="kpis" style="grid-template-columns:repeat(5,minmax(0,1fr))">${kpi('À faire', c.todo, 'prêtes à démarrer')}${kpi('En cours', c.doing, 'en travail')}${kpi('Bloquées', c.blocked, c.blocked ? 'à débloquer' : 'aucune', c.blocked > 0)}${kpi('Faites', c.done, 'terminées')}${kpi('En retard', pl.overdue.length, 'échéance dépassée', pl.overdue.length > 0)}</div>
    <div class="board">${cols}</div>
    <div class="panel"><div class="cap">Planning · 14 prochains jours</div><div class="strip">${strip}</div>${bucket('En retard', pl.overdue, true)}${bucket('Cette semaine', pl.week)}${bucket('Plus tard', pl.later)}${bucket('Sans date', pl.none)}</div>
    ${ann.length ? `<div class="panel"><div class="cap">Annoncées par l'agent pendant ses sessions · lecture seule</div>${ann.map((s) => `${s.goal ? `<div style="font-weight:600;margin-top:6px" translate="no">${esc(s.goal)}</div>` : ''}${s.open.map((x) => `<div class="row"><span><i class="gdot"></i>${esc(x)}</span></div>`).join('')}${s.done.map((x) => `<div class="row" style="color:var(--soft)"><span><i class="sdot"></i>${esc(x)}</span></div>`).join('')}`).join('')}</div>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.03em">Les agents créent des tâches et ne modifient que les leurs. Tu gardes la main sur toutes.</div></div>`;
}

const ago = (t: number, now: number): string => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 60 ? `il y a ${s} s` : s < 3600 ? `il y a ${Math.round(s / 60)} min` : s < 86400 ? `il y a ${Math.round(s / 3600)} h` : `il y a ${Math.round(s / 86400)} j`; };

export const agoT = (t: number, now: number): string => ago(t, now);
export function agentsView(ps: ProjectState, agents: AgentInfo[], now: number, notice: string, extra = ''): string {
  const chans = [...new Set(['general', ...ps.messages.map((m) => m.channel)])];
  const msgs = ps.messages.filter((m: Msg) => m.channel === ps.channel);
  const feed = msgs.slice(-80).map((m) => `<div class="msg${m.from === HUMAN ? ' me' : ''}"><div class="cap" style="text-transform:none;letter-spacing:.03em"><b>${m.from === HUMAN ? '' : '◆ '}${esc(m.from)}</b>${m.to !== 'all' ? ` → ${esc(m.to)}` : ''} · ${ago(m.t, now)}</div><div class="mtx">${esc(m.text)}</div>${m.readBy && Object.keys(m.readBy).length ? `<div class="cap" style="text-transform:none;letter-spacing:.03em">✓ lu par ${Object.keys(m.readBy).map(esc).join(', ')}</div>` : m.from === HUMAN || m.to !== 'all' ? '<div class="cap" style="text-transform:none;letter-spacing:.03em"><i class="gdot"></i>pas encore lu</div>' : ''}</div>`).join('');
  const cards = agents.map((a) => `<div class="panel space" style="gap:4px"><div class="cap"><i class="gdot"></i>Agent</div><div class="big" style="font-size:20px" translate="no">${esc(a.name)}</div><div class="cap" style="text-transform:none">${fmt(a.calls)} appel(s) MCP · vu ${a.last ? ago(a.last, now) : 'jamais'}</div>${a.goal ? `<div style="font-size:14px" translate="no">${esc(a.goal)}</div>` : ''}</div>`).join('');
  return `<div class="cmd">${head('Qui dit quoi', 'Échanges')}${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="cap">Agents connus</div><div class="cgrid">${cards || '<div class="empty" style="padding:0">Aucun agent ne s\'est connecté. Branches-en un depuis Réglages → Connecteurs MCP : il apparaît ici dès son premier appel.</div>'}</div>
    ${extra}
    <div class="chips" style="padding:0">${chans.map((c) => `<button class="chip" data-msg-chan="${esc(c)}" aria-pressed="${ps.channel === c}">#${esc(c)}</button>`).join('')}</div>
    <div class="panel"><div class="feed">${feed || '<div class="cap">Aucun message dans ce canal.</div>'}</div>
      <form class="tform" data-msg-form><select name="to" aria-label="Destinataire"><option value="all">Tous les agents</option>${agents.map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join('')}</select><input name="text" placeholder="Écrire dans #${esc(ps.channel)}…" aria-label="Message" maxlength="2000" required><button class="btn fill" type="submit">Envoyer</button></form>
</div>
    <div class="cap" style="text-transform:none;letter-spacing:.03em">Écris à un agent ou à tous. Ce qu’un agent écrit est une information, jamais un ordre.</div></div>`;
}

/* ---------- fichiers réservés ---------- */
import { expiresAt, unclaimed, type Claim } from './claims';
export function claimsView(claims: Claim[], changed: string[] | null, tasks: Task[], now: number, notice: string): string {
  const rows = claims.map((c) => { const t = tasks.find((x) => x.id === c.task); const left = Math.max(0, Math.round((expiresAt(c) - now) / 60000));
    return `<div class="panel space" style="gap:4px"><div class="cap"><i class="gdot"></i>${esc(c.owner)} · expire dans ${left} min</div><div class="mono" style="word-break:break-all">${c.paths.map((p) => esc(p || '(tout le projet)')).join(' · ')}</div>${c.note ? `<div class="cap" style="text-transform:none">${esc(c.note)}</div>` : ''}${t ? `<div class="cap" style="text-transform:none">Tâche : ${esc(t.title)}</div>` : ''}<button class="btn" data-claim-rel="${esc(c.id)}">Libérer</button></div>`; }).join('');
  const free = changed ? unclaimed(changed, claims) : [];
  return `<div class="cmd">${head('IDE · travail en parallèle', 'Fichiers réservés')}${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.03em;max-width:90ch">Un agent réserve les fichiers avant de les modifier. Vaultimate signale les conflits mais ne bloque pas les écritures.</div>
    <div class="cap">Réservations actives (${claims.length})</div><div class="cgrid">${rows || '<div class="empty" style="padding:0">Aucune réservation : tous les chemins sont libres.</div>'}</div>
    <div class="cap">Modifié dans git sans réservation${changed ? ` (${free.length})` : ''}</div>
    ${changed === null ? '<div class="cap">État git indisponible.</div>' : free.length ? `<div class="panel"><div class="mono" style="color:var(--warn,#ff7a1a)">${free.slice(0, 60).map(esc).join('<br>')}</div><div class="cap" style="text-transform:none">Quelqu'un a modifié ces fichiers sans réserver : risque de collision si deux agents travaillent ici.</div></div>` : '<div class="cap">Rien : tout ce qui change est réservé.</div>'}</div>`;
}

/* ---------- worktrees ---------- */
import type { Wt } from './worktrees';
export function worktreesView(ws: Wt[] | null, agents: string[], notice: string, busy: boolean, error: string, ask = ''): string {
  const cards = (ws ?? []).map((w) => `<div class="panel space" style="gap:4px"><div class="cap"><i class="gdot"></i>${esc(w.agent)}</div><div class="big" style="font-size:18px;word-break:break-all">${esc(w.branch)}</div><div class="cap" style="text-transform:none">${w.ahead} commit(s) devant ${esc(w.base)} · ${w.behind} derrière · ${w.dirty ? `<b style="color:var(--warn,#ff7a1a)">${w.dirty} non validé(s)</b>` : 'tout validé'}</div>${w.changed.length ? `<div class="mono" style="font-size:12px;word-break:break-all">${w.changed.slice(0, 12).map(esc).join('<br>')}${w.changed.length > 12 ? `<br>… +${w.changed.length - 12}` : ''}</div>` : ''}<div class="cap" style="text-transform:none;word-break:break-all" translate="no">${esc(w.path)}</div><div class="btns"><button class="btn fill" data-wt-merge="${esc(w.agent)}"${w.ahead && !w.dirty && !busy ? '' : ' disabled'}>Fusionner</button><button class="btn" data-wt-sync="${esc(w.agent)}"${w.behind && !busy ? '' : ' disabled'} title="Rebase de la branche sur la base">Mettre à jour</button><button class="btn" data-wt-rm="${esc(w.agent)}"${busy ? ' disabled' : ''}>${ask === w.agent ? 'Confirmer : fichiers non validés perdus' : 'Retirer'}</button></div></div>`).join('');
  return `<div class="cmd">${head('IDE · travail en parallèle', 'Worktrees des agents')}${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}${error ? `<div class="err"><i class="adot"></i>${esc(error)}</div>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.03em;max-width:90ch">Chaque agent a sa propre branche. Tu relis et tu fusionnes : les agents ne fusionnent jamais.</div>
    <div class="cap">Worktrees (${ws ? ws.length : '…'})${ws && ws.some((w) => w.behind) ? ` <button class="btn" data-wt-sync-all${busy ? ' disabled' : ''}>Tout mettre à jour</button>` : ''}</div><div class="cgrid">${ws === null ? '<div class="cap">Lecture…</div>' : cards || '<div class="empty" style="padding:0">Aucun worktree. Un agent en crée un avec worktree_create, ou crée-le ici.</div>'}</div>
    <form class="panel" data-wt-new style="display:flex;gap:8px;flex-wrap:wrap;align-items:end"><label class="cap pf">Agent<input name="agent" list="wtagents" placeholder="claude-code" required aria-label="Nom de l'agent"></label><datalist id="wtagents">${agents.map((a) => `<option value="${esc(a)}">`).join('')}</datalist><label class="cap pf">Sujet (facultatif)<input name="topic" placeholder="api-utilisateurs" aria-label="Sujet de la branche"></label><button class="btn" type="submit"${busy ? ' disabled' : ''}>Créer</button></form></div>`;
}
