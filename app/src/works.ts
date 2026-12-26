/** Les travaux en cours, pour la partie « Maintenant » de l'Accueil : objectif, étape, raison donnée par l'IA.
 *  Tout vient de ce que l'IA déclare et de ses gestes enregistrés ; rien n'est présenté comme sa pensée. Pur : sans DOM. */
import type { Line } from './flux';
import { gatesAsked, type MState } from './plugins/methodes';

export type Mark = 'done' | 'now' | 'wait' | 'todo';
export interface Work { key: string; agent: string; goal: string; step: string; last: string; why: string; t: number; marks: { label: string; state: Mark }[]; /** Pour ouvrir le tableau. */ open: string; space: string }
export interface Src { id: string; label: string; methods: MState | undefined; sessions: { session: string; agent: string; goal?: string; ended?: string }[]; lines: Line[] }
const RECENT = 6 * 3600_000, NAMES: Record<string, string> = { 'claude-code': 'Claude', codex: 'ChatGPT', cli: 'Le terminal' };
export const nameOf = (a: string): string => NAMES[a] ?? (a || 'Une IA');

/** Les travaux suivis par une méthode, le plus récent d'abord. */
function runs(s: Src): Work[] {
  return (s.methods?.reports ?? []).flatMap((m) => m.runs.filter((r) => !r.closed).map((r) => {
    const label = (id: string): string => m.nodes.find((n) => n.id === id)?.label ?? '', asked = new Set(gatesAsked(s.methods!).filter((g) => g.run === r).map((g) => g.node.id));
    const cur = m.nodes.filter((n) => r.states[n.id] === 'doing'), log = [...r.log].reverse(), done = [...log.filter((l) => l.state === 'done'), ...Object.entries(r.gates).filter(([, g]) => g.ok).map(([step, g]) => ({ step, t: g.t }))].sort((a, b) => b.t - a.t)[0];
    const mark = (id: string): Mark => (asked.has(id) ? 'wait' : r.states[id] === 'doing' ? 'now' : r.states[id] ? 'done' : 'todo');
    return { key: `${s.id}|${m.id}|${r.job}`, agent: nameOf(r.by), goal: r.job, step: cur.map((n) => n.label).join(', '), last: done ? label(done.step) : '', why: (log.find((l) => l.why && cur.some((n) => n.id === l.step)) ?? log.find((l) => l.why))?.why ?? '', t: log[0]?.t ?? r.t, marks: m.nodes.map((n) => ({ label: n.label, state: mark(n.id) })), open: `${s.id}|methodes|${m.id}`, space: s.label };
  }));
}
/** Les sessions récentes, d'après ce que l'IA a déclaré ; ses gestes seuls ne suffisent pas à inventer un objectif. */
function sessions(s: Src, now: number): Work[] {
  const by = new Map<string, Line[]>(); for (const l of s.lines) if (l.s && now - l.t < RECENT) by.set(l.s, [...(by.get(l.s) ?? []), l]);
  return [...by].map(([id, raw]) => {
    const lines = [...raw].sort((a, b) => b.t - a.t), info = s.sessions.find((x) => x.session === id), said = (...v: string[]): string => lines.find((l) => v.includes(l.verb))?.target ?? '';
    return { key: `${s.id}|${id}`, agent: nameOf(info?.agent ?? ''), goal: said('Objectif') || info?.goal || '', step: info?.ended ? '' : said('Étape') || (lines.find((l) => l.say)?.target ?? ''), last: said('Terminé', 'Tâche terminée'), why: said('Raison'), t: lines[0].t, marks: [], open: '', space: s.label };
  }).filter((w) => w.goal || w.step || w.last);
}
/** Une méthode suivie reste affichée jusqu'à sa fin ; une session, tant qu'elle donne signe de vie. */
const FRESH = 15 * 60_000;
export function works(list: Src[], now: number): Work[] {
  const m = list.flatMap(runs), s = list.flatMap((x) => sessions(x, now)); return [...m.sort((a, b) => b.t - a.t), ...s.filter((w) => now - w.t < FRESH).sort((a, b) => b.t - a.t).slice(0, 2)].slice(0, 4);
}
