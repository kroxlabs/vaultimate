/** « Ma journée / Ma semaine » : les tâches de tous les espaces ouverts, posées en créneaux. Pur ; les gestes sont dans planCtl.ts. */
import { currentLang, locale } from './i18n';
import { HUMAN, STATUS_LABEL, type Task } from './project';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
/** Hauteur d'une heure, et pas des déplacements en minutes. */
export const HOUR = 48, STEP = 15;
/** Durée montrée quand la fin n'est pas dite. */
const DEFAULT_LEN = 60;
export interface PlanItem { space: string; spaceLabel: string; task: Task }
export interface Draft { day: string; begin: string; end: string }
export interface PlanUi { mode: 'jour' | 'semaine'; day: string; sel: string; draft: Draft | null; ask: string; error: string }
export const planUi = (): PlanUi => ({ mode: 'jour', day: '', sel: '', draft: null, ask: '', error: '' });

/** Le jour de la montre de l'utilisateur (et non celui de Londres). */
export const localDay = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const noon = (day: string): number => Date.parse(`${day}T12:00:00Z`);
export const moveDay = (day: string, n: number): string => new Date(noon(day) + n * 86400000).toISOString().slice(0, 10);
export const weekOf = (day: string): string[] => { const back = (new Date(noon(day)).getUTCDay() + 6) % 7; return Array.from({ length: 7 }, (_, i) => moveDay(day, i - back)); };
export const mins = (hm: string): number => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
export const hm = (m: number): string => { const x = Math.max(0, Math.min(1440, Math.round(m))); return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
/** « 18:00 » se dit « 18h », « 18:30 » se dit « 18h30 ». */
const inHours = (t: string): string => `${Number(t.slice(0, 2))}h${t.slice(3) === '00' ? '' : t.slice(3)}`;
/** L'heure comme on l'écrit dans la langue choisie : 14h30, 2:30 pm, 14:30. */
export const said = (t: string): string => {
  const l = currentLang(), h = Number(t.slice(0, 2)), m = t.slice(3);
  if (l === 'en') return `${h % 12 || 12}${m === '00' ? '' : `:${m}`} ${h % 24 < 12 ? 'am' : 'pm'}`;
  return l === 'es' || l === 'de' ? `${h}:${m}` : inHours(t);
};
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'], MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const inLang = (day: string, o: Intl.DateTimeFormatOptions): string => new Date(noon(day)).toLocaleDateString(locale(), { ...o, timeZone: 'UTC' });
/** « 4 janvier », « January 4 », « 4. Januar ». */
const monthDay = (day: string): string => (currentLang() === 'fr' ? `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}` : inLang(day, { day: 'numeric', month: 'long' }));
const shortDay = (day: string): string => (currentLang() === 'fr' ? DAYS[new Date(noon(day)).getUTCDay()]!.slice(0, 3) : inLang(day, { weekday: 'short' }).replace('.', ''));
export const dayName = (day: string): string => currentLang() !== 'fr' ? inLang(day, { weekday: 'long', day: 'numeric', month: 'long' }) : `${DAYS[new Date(noon(day)).getUTCDay()]} ${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
export const keyOf = (i: PlanItem): string => `${i.space}|${i.task.id}`;

export interface Slot { item: PlanItem; day: string; from: number; to: number }
export function slotOf(item: PlanItem): Slot | null {
  const t = item.task, day = t.start || t.due; if (!t.begin || !day) return null;
  const from = mins(t.begin); return { item, day, from, to: t.end ? mins(t.end) : Math.min(1440, from + DEFAULT_LEN) };
}
export const slotsOn = (items: PlanItem[], day: string): Slot[] => items.map(slotOf).filter((s): s is Slot => s?.day === day).sort((a, b) => a.from - b.from || b.to - a.to);
/** Les créneaux qui se chevauchent se partagent la largeur. */
export function lanes(slots: Slot[]): (Slot & { lane: number; of: number })[] {
  const out: (Slot & { lane: number; of: number })[] = []; let group: (Slot & { lane: number; of: number })[] = [], end = -1;
  const close = (): void => { const of = Math.max(1, ...group.map((g) => g.lane + 1)); for (const g of group) g.of = of; out.push(...group); group = []; };
  for (const s of slots) {
    if (s.from >= end) { close(); end = -1; }
    const busy = group.filter((g) => g.to > s.from).map((g) => g.lane); let lane = 0; while (busy.includes(lane)) lane++;
    group.push({ ...s, lane, of: 1 }); end = Math.max(end, s.to);
  }
  close(); return out;
}
/** Dans la semaine, une colonne est trop étroite pour couper ses créneaux en deux : ceux qui se chevauchent forment une liste lisible. */
export function piles(slots: Slot[]): Slot[][] {
  const out: Slot[][] = []; let end = -1;
  for (const s of slots) { if (s.from >= end) { out.push([]); end = -1; } out[out.length - 1].push(s); end = Math.max(end, s.to); }
  return out;
}
/** Ce qui reste à placer : d'abord ce qui presse. */
export const unplaced = (items: PlanItem[]): PlanItem[] => items.filter((i) => i.task.status !== 'done' && !i.task.begin)
  .sort((a, b) => (a.task.due || a.task.start || '9').localeCompare(b.task.due || b.task.start || '9') || b.task.updated - a.task.updated);
/** Le créneau en cours et les suivants, pour l'accueil. */
export function ahead(items: PlanItem[], now: number, max = 4): (Slot & { now: boolean })[] {
  const d = new Date(now), m = d.getHours() * 60 + d.getMinutes();
  return slotsOn(items, localDay(now)).filter((s) => s.to > m && s.item.task.status !== 'done').slice(0, max).map((s) => ({ ...s, now: s.from <= m }));
}
/** Où placer une tâche sans heure quand on la choisit au clavier : le prochain quart d'heure libre. */
export function freeSlot(items: PlanItem[], day: string, now: number, len = DEFAULT_LEN): { begin: string; end: string } {
  const d = new Date(now); let from = day === localDay(now) ? Math.ceil((d.getHours() * 60 + d.getMinutes()) / STEP) * STEP : 9 * 60;
  for (const s of slotsOn(items, day)) if (s.from < from + len && s.to > from) from = s.to;
  from = Math.min(from, 1440 - len); return { begin: hm(from), end: hm(from + len) };
}

const liveNow = (s: Slot, now: number): boolean => { const d = new Date(now), m = d.getHours() * 60 + d.getMinutes(); return s.day === localDay(now) && s.item.task.status !== 'done' && s.from <= m && s.to > m; };
function block(s: Slot & { lane: number; of: number }, sel: string, now: number): string {
  const t = s.item.task, k = keyOf(s.item), w = 100 / s.of, h = Math.max(20, (s.to - s.from) * HOUR / 60 - 2);
  const live = liveNow(s, now);
  return `<div class="pl-b${k === sel ? ' on' : ''}${t.status === 'done' ? ' done' : ''}${live ? ' live' : ''}${t.owner === HUMAN ? '' : ' ai'}${h < 40 ? ' small' : ''}" data-pl-id="${esc(k)}" data-from="${s.from}" data-to="${s.to}" tabindex="0" role="button" aria-label="${esc(t.title)}, de ${said(hm(s.from))} à ${said(hm(s.to))}"
    style="top:${s.from * HOUR / 60}px;height:${h}px;left:calc(${s.lane * w}% + 2px);width:calc(${w}% - 5px)"><b>${t.status === 'done' ? '✓ ' : ''}${esc(t.title)}</b><span class="pl-h">${said(hm(s.from))} – ${said(hm(s.to))}${t.owner === HUMAN ? '' : ` · ${esc(t.owner)}`}</span><i class="pl-end" title="Tire pour changer la durée"></i></div>`;
}
const LINE = 21;
function pile(list: Slot[], sel: string, day: string, now: number): string {
  const from = list[0].from, to = Math.max(...list.map((s) => s.to)), h = Math.max(LINE * 2 + 6, (to - from) * HOUR / 60 - 2), room = Math.max(2, Math.floor((h - 6) / LINE));
  const shown = list.length > room ? list.slice(0, room - 1) : list, rest = list.length - shown.length;
  return `<div class="pl-pile${(h - 6) / shown.length >= 58 ? ' tall two' : (h - 6) / shown.length >= 40 ? ' tall' : ''}" style="top:${from * HOUR / 60}px;height:${h}px">${shown.map((s) => { const t = s.item.task, k = keyOf(s.item);
    return `<div class="pl-l${k === sel ? ' on' : ''}${t.status === 'done' ? ' done' : ''}${liveNow(s, now) ? ' live' : ''}" data-pl-id="${esc(k)}" data-from="${s.from}" data-to="${s.to}" tabindex="0" role="button" title="${esc(t.title)}, de ${said(hm(s.from))} à ${said(hm(s.to))}" aria-label="${esc(t.title)}, de ${said(hm(s.from))} à ${said(hm(s.to))}"><span>${said(hm(s.from))}</span><b translate="no">${esc(t.title)}</b></div>`; }).join('')}${rest ? `<button class="pl-rest" data-pl="day|${day}">et ${rest} de plus</button>` : ''}</div>`;
}
function column(items: PlanItem[], day: string, ui: PlanUi, now: number): string {
  const d = new Date(now), draft = ui.draft?.day === day && ui.draft.begin ? ui.draft : null;
  return `<div class="pl-col${day === localDay(now) ? ' today' : ''}" data-pl-day="${day}">${ui.mode === 'semaine' ? piles(slotsOn(items, day)).map((p) => (p.length > 1 ? pile(p, ui.sel, day, now) : block({ ...p[0], lane: 0, of: 1 }, ui.sel, now))).join('') : lanes(slotsOn(items, day)).map((s) => block(s, ui.sel, now)).join('')}
    ${draft ? `<div class="pl-b draft" style="top:${mins(draft.begin) * HOUR / 60}px;height:${Math.max(20, (mins(draft.end || hm(mins(draft.begin) + DEFAULT_LEN)) - mins(draft.begin)) * HOUR / 60 - 2)}px;left:2px;width:calc(100% - 5px)"><span class="pl-h">${said(draft.begin)}${draft.end ? ` – ${said(draft.end)}` : ''}</span></div>` : ''}
    ${day === localDay(now) ? `<div class="pl-now" style="top:${(d.getHours() * 60 + d.getMinutes()) * HOUR / 60}px"></div>` : ''}</div>`;
}
function editor(i: PlanItem, ui: PlanUi): string {
  const t = i.task, k = esc(keyOf(i));
  return `<form class="pl-card" data-pl-edit="${k}"><div class="pl-cardh"><b>Ce créneau</b><button type="button" class="pl-lnk" data-pl="sel|">fermer</button></div>
    <label>Quoi<input name="title" value="${esc(t.title)}" maxlength="200" required></label>
    <label>Jour<input name="day" type="date" value="${esc(t.start || t.due)}" required></label>
    <div class="pl-2"><label>De<input name="begin" type="time" step="300" value="${esc(t.begin ?? '')}" required></label><label>à<input name="end" type="time" step="300" value="${esc(t.end === '24:00' ? '00:00' : t.end ?? '')}"></label></div>
    <div class="pl-meta">${esc(i.spaceLabel)} · ${STATUS_LABEL[t.status]}${t.owner === HUMAN ? '' : ` · confiée à ${esc(t.owner)}`}${t.due ? ` · à finir le ${monthDay(t.due)}` : ''}</div>
    <div class="btns"><button class="btn fill" type="submit">Enregistrer</button><button type="button" class="btn" data-pl="done|${k}">${t.status === 'done' ? 'Pas fini' : 'C’est fait'}</button></div>
    <div class="btns"><button type="button" class="pl-lnk" data-pl="free|${k}">Retirer du planning</button><button type="button" class="pl-lnk" data-pl="del|${k}">${ui.ask === keyOf(i) ? 'Confirmer la suppression' : 'Supprimer la tâche'}</button></div></form>`;
}
function adder(ui: PlanUi, day: string, spaces: { id: string; label: string }[], cur: string, items: PlanItem[], now: number): string {
  const d = ui.draft ?? { day, ...freeSlot(items, day, now) };
  return `<form class="pl-card" data-pl-new><b>Ajouter un créneau</b>
    <label>Quoi<input name="title" placeholder="Ex. : préparer le devis" maxlength="200" required></label>
    <label>Jour<input name="day" type="date" value="${esc(d.day)}" required></label>
    <div class="pl-2"><label>De<input name="begin" type="time" step="300" value="${esc(d.begin)}" required></label><label>à<input name="end" type="time" step="300" value="${esc(d.end === '24:00' ? '00:00' : d.end)}"></label></div>
    ${spaces.length > 1 ? `<label>Projet<select name="space">${spaces.map((s) => `<option value="${esc(s.id)}"${s.id === cur ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>` : ''}
    <div class="btns"><button class="btn fill" type="submit">Ajouter</button>${ui.draft ? '<button type="button" class="btn" data-pl="draft|">Annuler</button>' : ''}</div></form>`;
}
export function planHtml(items: PlanItem[], ui: PlanUi, spaces: { id: string; label: string }[], cur: string, now: number): string {
  const today = localDay(now), day = ui.day || today, week = ui.mode === 'semaine', days = week ? weekOf(day) : [day];
  const sel = items.find((i) => keyOf(i) === ui.sel), todo = unplaced(items), many = spaces.length > 1;
  const title = week ? `Semaine du ${monthDay(days[0])}` : day === today ? 'Ma journée' : dayName(day)[0].toUpperCase() + dayName(day).slice(1);
  const total = days.reduce((n, d) => n + slotsOn(items, d).reduce((a, s) => a + s.to - s.from, 0), 0);
  return `<div class="cmd pl">
    <div class="fhead"><div><div class="cap">${week ? 'Ma semaine' : day === today ? dayName(day) : 'Ma journée'}${total ? ` · ${inHours(hm(total % 1440)).replace(/^0h(\d+)$/, '$1 min')}${total >= 1440 ? ` et ${Math.floor(total / 1440)} j` : ''} prévues` : ''}</div><div class="h1" style="font-size:34px">${title}</div></div>
      <div class="btns pl-nav"><span class="pl-seg"><button data-pl="mode|jour" aria-pressed="${!week}">Jour</button><button data-pl="mode|semaine" aria-pressed="${week}">Semaine</button></span>
        <button class="btn" data-pl="go|-1" aria-label="Avant">‹</button><button class="btn" data-pl="go|0">Aujourd’hui</button><button class="btn" data-pl="go|1" aria-label="Après">›</button></div></div>
    ${ui.error ? `<div class="err"><i class="adot"></i>${esc(ui.error)}</div>` : ''}
    <div class="pl-body"><aside class="pl-side">${sel ? editor(sel, ui) : adder(ui, day, spaces, cur, items, now)}
        <div class="pl-todo"><b>À placer <span class="cap">${todo.length}</span></b>${todo.length ? `<p>Glisse une tâche dans la journée.</p>${todo.slice(0, 40).map((i) => `<div class="pl-t" data-pl-todo="${esc(keyOf(i))}"><span>${esc(i.task.title)}<small>${[many ? esc(i.spaceLabel) : '', i.task.owner === HUMAN ? '' : esc(i.task.owner), i.task.due ? `<span class="${i.task.due < today ? 'late' : ''}">pour le ${monthDay(i.task.due)}</span>` : ''].filter(Boolean).join(' · ')}</small></span><button data-pl="put|${esc(keyOf(i))}" title="Placer au prochain moment libre" aria-label="Placer ${esc(i.task.title)}">+</button></div>`).join('')}` : '<p>Tout est placé. Tu peux aussi demander à ton IA : « organise ma soirée ».</p>'}</div></aside>
      <div class="pl-cal${week ? ' week' : ''}">${week ? `<div class="pl-heads"><span></span>${days.map((d) => `<button data-pl="day|${d}" class="${d === today ? 'today' : ''}"><small>${shortDay(d)}</small>${Number(d.slice(8))}</button>`).join('')}</div>` : ''}
        <div class="pl-scroll"><div class="pl-grid" style="height:${24 * HOUR}px"><div class="pl-hours">${Array.from({ length: 23 }, (_, i) => `<span style="top:${(i + 1) * HOUR}px">${said(hm((i + 1) * 60))}</span>`).join('')}</div>${days.map((d) => column(items, d, ui, now)).join('')}</div></div></div></div></div>`;
}
/** Première heure à montrer : un peu avant maintenant aujourd'hui, sinon un peu avant le premier créneau. */
export function firstHour(items: PlanItem[], ui: PlanUi, now: number): number {
  const day = ui.day || localDay(now), days = ui.mode === 'semaine' ? weekOf(day) : [day], starts = days.flatMap((d) => slotsOn(items, d).map((s) => s.from));
  if (days.includes(localDay(now))) return Math.max(0, new Date(now).getHours() - 1);
  return Math.max(0, Math.min(8 * 60, ...starts) - 60) / 60;
}
