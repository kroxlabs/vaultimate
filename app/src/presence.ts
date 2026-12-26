/** Présence des agents : qui est connecté, avec quels droits, sur quoi, et ce qu'il n'a pas lu. Pur. */
import { LEVEL_LABEL, type Policy } from './rights';
import { unreadFor, type ProjectState } from './project';
export const ONLINE_MS = 120000;
export const isOnline = (last: number, now: number): boolean => now - last <= ONLINE_MS;
const dur = (ms: number): string => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`; };
export function agentList(p: Policy, ps: ProjectState, now: number, me: string): string {
  const names = Object.keys(p.agents).sort((a, b) => p.agents[b].last - p.agents[a].last);
  if (!names.length) return 'No agent seen yet.';
  return names.map((n) => {
    const a = p.agents[n], claims = ps.claims.filter((c) => c.owner === n).flatMap((c) => c.paths.map((x) => x || '(whole project)')).slice(0, 6), doing = ps.tasks.filter((t) => t.status === 'doing' && t.owner === n).map((t) => t.id).slice(0, 6);
    return `${n}${n === me ? ' (you)' : ''} · ${isOnline(a.last, now) ? 'connected' : 'not seen for ' + dur(now - a.last)} · access: ${a.level === 'lecture' ? 'read and propose' : a.level !== 'bloque' ? 'read/write' : 'blocked'} · unread messages: ${unreadFor(ps, n)}${claims.length ? ` · reserved: ${claims.join(', ')}` : ''}${doing.length ? ` · tasks in progress: ${doing.join(', ')}` : ''}`;
  }).join('\n') + '\n(Write to an agent with message_post to=<name>; use channel task:<id> to talk about one task.)';
}
/** Libellé court pour le panneau humain : « ● connecté · 2 non lus ». */
export const presenceChip = (last: number, unread: number, now: number): string => `${isOnline(last, now) ? '● connecté' : '○ absent'}${unread ? ` · ${unread} non lu${unread > 1 ? 's' : ''}` : ''}`;
export { LEVEL_LABEL };
