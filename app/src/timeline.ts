/** Gestion de projet : la frise (qui fait quoi, quand) et l'avancement calculé, partagés entre l'humain et les IA. Pur. */
import { HUMAN, type ProjectState, type Task } from './project';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const DAY = 86400000;
export const DAY_W = 26;
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const at = (d: string): number => Date.parse(d + 'T00:00:00Z');
export const addDays = (d: string, n: number): string => dayOf(at(d) + n * DAY);
export const gap = (a: string, b: string): number => Math.round((at(b) - at(a)) / DAY);
const fr = (d: string): string => `${d.slice(8)}/${d.slice(5, 7)}`;

/** Les jours qu'occupe une tâche ; null si elle n'a ni début ni échéance. */
export function span(t: Task): { from: string; to: string } | null {
  const from = t.start || t.due, to = t.due || from;
  if (!from) return null;
  return from <= to ? { from, to } : { from: to, to: from };
}

/** Glisser toute la barre (`move`) ou seulement sa fin (`end`). */
export function shift(ps: ProjectState, id: string, days: number, part: 'move' | 'end', now: number): boolean {
  const t = ps.tasks.find((x) => x.id === id), s = t && span(t); if (!t || !s || !days) return false;
  if (part === 'move') { t.start = addDays(s.from, days); t.due = addDays(s.to, days); }
  else { const to = addDays(s.to, days); t.start = s.from; t.due = to < s.from ? s.from : to; }
  t.updated = now; return true;
}

export interface Status {
  total: number; done: number; percent: number; late: Task[]; blocked: Task[]; waiting: { task: Task; on: Task }[]; clash: { task: Task; on: Task }[];
  undated: number; end: string; forecast: string; recent: number; owners: { name: string; todo: number; doing: number; done: number; late: number }[];
}
export function status(tasks: Task[], now: number): Status {
  const today = dayOf(now), open = tasks.filter((t) => t.status !== 'done'), done = tasks.length - open.length;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const pairs = open.map((task) => ({ task, on: byId.get(task.after ?? '') })).filter((x): x is { task: Task; on: Task } => !!x.on && x.on.status !== 'done');
  // Rythme : ce qui a été terminé ces 14 derniers jours.
  const recent = tasks.filter((t) => t.status === 'done' && now - t.updated < 14 * DAY).length;
  const forecast = open.length && recent ? dayOf(now + Math.ceil((open.length * 14) / recent) * DAY) : '';
  const names = [...new Set(tasks.map((t) => t.owner))];
  const late = open.filter((t) => t.due && t.due < today);
  return {
    total: tasks.length, done, percent: tasks.length ? Math.round((done * 100) / tasks.length) : 0, late, blocked: open.filter((t) => t.status === 'blocked'),
    waiting: pairs, clash: pairs.filter(({ task, on }) => { const a = span(task), b = span(on); return !!a && !!b && a.from <= b.to; }),
    undated: open.filter((t) => !span(t)).length, end: open.map((t) => span(t)?.to ?? '').sort().pop() ?? '', forecast, recent,
    owners: names.map((name) => { const mine = tasks.filter((t) => t.owner === name); return { name, todo: mine.filter((t) => t.status === 'todo').length, doing: mine.filter((t) => t.status === 'doing' || t.status === 'blocked').length, done: mine.filter((t) => t.status === 'done').length, late: late.filter((t) => t.owner === name).length }; })
      .sort((a, b) => b.doing + b.todo - (a.doing + a.todo)),
  };
}

/** Pour les IA : les mêmes chiffres que l'écran. */
export function statusText(ps: ProjectState, now: number): string {
  const s = status(ps.tasks, now), list = (ts: Task[]): string => ts.slice(0, 15).map((t) => `${t.id} ${t.title} (${t.owner})`).join('; ') || 'none';
  const notes = ps.messages.filter((m) => m.channel === 'avancement').slice(-5);
  return [
    `Progress: ${s.done}/${s.total} tasks done (${s.percent} %).`, `Late: ${list(s.late)}`, `Blocked: ${list(s.blocked)}`,
    `Waiting on another task: ${s.waiting.map((w) => `${w.task.title} <- ${w.on.title}`).join('; ') || 'none'}`,
    `Date clashes (starts before the task it depends on ends): ${s.clash.map((w) => w.task.title).join('; ') || 'none'}`,
    `Last planned day: ${s.end || 'unknown'}; at the pace of the last 14 days: ${s.forecast || 'unknown'}; open tasks without a date: ${s.undated}.`,
    ...s.owners.map((o) => `- ${o.name}: ${o.todo} to do, ${o.doing} in progress, ${o.done} done, ${o.late} late`),
    notes.length ? `Progress notes:\n${notes.map((m) => `- ${m.from}: ${m.text}`).join('\n')}` : 'No progress note yet.',
    "To leave a short plain-language progress note the user will read, use message_post with channel 'avancement'.",
  ].join('\n');
}

export function ganttHtml(ps: ProjectState, now: number, notice = ''): string {
  const today = dayOf(now), dated = ps.tasks.map((t) => ({ t, s: span(t) })).filter((x): x is { t: Task; s: { from: string; to: string } } => !!x.s).sort((a, b) => a.s.from.localeCompare(b.s.from) || a.s.to.localeCompare(b.s.to));
  const none = ps.tasks.filter((t) => !span(t) && t.status !== 'done');
  const first = [addDays(today, -3), ...dated.map((x) => x.s.from)].sort()[0];
  const last = [addDays(today, 21), ...dated.map((x) => addDays(x.s.to, 3))].sort().pop()!;
  const from = gap(first, today) > 90 ? addDays(today, -90) : first, days = Math.min(240, gap(from, last) + 1);
  const head = Array.from({ length: days }, (_, i) => { const d = addDays(from, i), w = new Date(at(d)).getUTCDay(); return `<span class="gd${d === today ? ' today' : ''}${w === 0 || w === 6 ? ' we' : ''}">${d.slice(8) === '01' || i === 0 ? fr(d) : d.slice(8)}</span>`; }).join('');
  const clash = new Set(status(ps.tasks, now).clash.map((x) => x.task.id));
  const rows = dated.map(({ t, s }) => {
    const left = Math.max(0, gap(from, s.from)) * DAY_W, width = (gap(s.from < from ? from : s.from, s.to) + 1) * DAY_W - 4;
    const cls = t.status === 'done' ? ' done' : t.due && t.due < today ? ' late' : t.status === 'blocked' ? ' blocked' : '';
    const after = `<select class="gafter" data-after="${esc(t.id)}" aria-label="Commence après" title="Commence après"><option value="">après : rien</option>${ps.tasks.filter((o) => o.id !== t.id).map((o) => `<option value="${esc(o.id)}"${o.id === t.after ? ' selected' : ''}>après : ${esc(o.title.slice(0, 40))}</option>`).join('')}</select>`;
    return `<div class="grow"><div class="gname"><b translate="no">${esc(t.title)}</b><span class="cap">${t.owner === HUMAN ? '' : '◆ '}${esc(t.owner)}${clash.has(t.id) ? ' · <span class="flag">commence trop tôt</span>' : ''}</span>${after}</div>
      <div class="gline" style="width:${days * DAY_W}px"><div class="gbar${cls}" data-bar="${esc(t.id)}" style="left:${left + 2}px;width:${Math.max(width, 22)}px" title="${fr(s.from)} → ${fr(s.to)}"><span class="gend" data-bar-end="${esc(t.id)}"></span></div></div></div>`;
  }).join('');
  return `<div class="cmd"><div class="fhead"><div><div class="h1" style="font-size:34px">Frise</div></div></div>${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="cap" style="text-transform:none">Glisse une barre pour la déplacer, tire son bord droit pour l’allonger. Tes IA voient les mêmes dates.</div>
    ${dated.length ? `<div class="gantt"><div class="grow ghead"><div class="gname"></div><div class="gline" style="width:${days * DAY_W}px">${head}</div></div>${rows}</div>` : '<div class="empty">Aucune tâche datée pour l’instant.</div>'}
    ${none.length ? `<div class="panel"><div class="cap">Sans date · ${none.length}</div>${none.slice(0, 30).map((t) => `<div class="row"><span>${esc(t.title)} <span class="cap">${esc(t.owner)}</span></span><button class="btn" data-place="${esc(t.id)}">Placer aujourd’hui</button></div>`).join('')}</div>` : ''}</div>`;
}

export function progressHtml(ps: ProjectState, now: number, notice = ''): string {
  const s = status(ps.tasks, now);
  const kpi = (l: string, v: string, sub: string, bad = false): string => `<div class="kpi${bad ? ' bad' : ''}"><div class="cap">${l}</div><div class="kn mono">${v}</div><div class="cap ks">${sub}</div></div>`;
  const list = (title: string, lines: string[]): string => (lines.length ? `<div class="panel"><div class="cap">${title} · ${lines.length}</div>${lines.slice(0, 12).map((l) => `<div class="row"><span>${l}</span></div>`).join('')}</div>` : '');
  const notes = ps.messages.filter((m) => m.channel === 'avancement').slice(-20).reverse();
  return `<div class="cmd"><div class="fhead"><div><div class="h1" style="font-size:34px">Avancement</div></div></div>${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="gprog" role="progressbar" aria-valuenow="${s.percent}" aria-valuemin="0" aria-valuemax="100"><i style="width:${s.percent}%"></i></div>
    <div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">${kpi('Terminé', `${s.percent} %`, `${s.done} sur ${s.total} tâches`)}${kpi('En retard', String(s.late.length), s.late.length ? 'à rattraper' : 'aucune', s.late.length > 0)}${kpi('Fin prévue', s.end ? fr(s.end) : '—', s.undated ? `${s.undated} sans date` : 'dernière échéance')}${kpi('Au rythme actuel', s.forecast ? fr(s.forecast) : '—', s.recent ? `${s.recent} finie(s) en 14 jours` : 'pas encore de rythme', !!s.forecast && !!s.end && s.forecast > s.end)}</div>
    ${list('En retard', s.late.map((t) => `${esc(t.title)} <span class="cap">${esc(t.owner)} · prévu le ${fr(t.due)}</span>`))}
    ${list('Bloquées', s.blocked.map((t) => `${esc(t.title)} <span class="cap">${esc(t.owner)}</span>`))}
    ${list('En attente d’une autre', s.waiting.map((w) => `${esc(w.task.title)} <span class="cap">attend « ${esc(w.on.title)} » (${esc(w.on.owner)})</span>`))}
    ${s.owners.length ? `<div class="panel"><div class="cap">Qui fait quoi</div>${s.owners.map((o) => `<div class="row"><span><b>${o.name === HUMAN ? '' : '◆ '}${esc(o.name)}</b></span><span class="cap" style="text-transform:none">${o.doing} en cours · ${o.todo} à faire · ${o.done} finie(s)${o.late ? ` · <span class="flag">${o.late} en retard</span>` : ''}</span></div>`).join('')}</div>` : ''}
    <div class="panel"><div class="cap">Points d’avancement</div>
      <form class="tform" data-note-form><input name="text" placeholder="Ton point, en une phrase…" aria-label="Point d’avancement" maxlength="600" required><button class="btn fill">Ajouter</button></form>
      ${notes.length ? notes.map((m) => `<div class="msg${m.from === HUMAN ? ' me' : ''}"><div class="cap" style="text-transform:none"><b>${m.from === HUMAN ? '' : '◆ '}${esc(m.from)}</b> · ${fr(dayOf(m.t))}</div><div>${esc(m.text)}</div></div>`).join('') : '<div class="cap" style="text-transform:none">Demande à une IA : « fais le point sur le projet ». Son texte apparaîtra ici.</div>'}</div></div>`;
}
