/** Les panneaux du CLI : ce que le modèle voit (barres), et qui travaille (agents, travaux, sessions). Purs : les données sont fournies. */
import { approx, fmt, notesTouched, totalIn, type ContextInput } from './context';
import { FAMILIES } from './families';
import type { SessionInfo } from './sessions';
import { rule, visible, type Theme } from './ui';

/* ---------- lecture des réponses de l'application ---------- */

export interface AgentRow { name: string; you: boolean; online: boolean; seen: string; access: string; unread: number; reserved: string[]; doing: string[] }
export interface JobRow { id: string; status: string; title: string; by: string; to: string; taker: string; progress: number }

/** `agent_list` : « nom (you) · connected · access: read/write · unread messages: 0 · reserved: a, b · tasks in progress: t1 ». */
export function parseAgents(text: string): AgentRow[] {
  const rows: AgentRow[] = [];
  for (const raw of text.split('\n')) {
    const parts = raw.split(' · ').map((p) => p.trim());
    if (parts.length < 4 || !/^(connected|not seen)/.test(parts[1] ?? '')) continue;
    const you = / \(you\)$/.test(parts[0]);
    const get = (key: string): string => parts.find((p) => p.startsWith(key))?.slice(key.length).trim() ?? '';
    const list = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
    const access = get('access:');
    rows.push({
      name: parts[0].replace(/ \(you\)$/, ''), you, online: parts[1] === 'connected', seen: parts[1].replace(/^not seen for\s*/, ''),
      access: access.startsWith('read/write') ? 'écriture' : access.startsWith('read') ? 'lecture' : access.startsWith('blocked') ? 'bloqué' : access,
      unread: Number(get('unread messages:')) || 0, reserved: list(get('reserved:')), doing: list(get('tasks in progress:')),
    });
  }
  return rows;
}

/** `job_list` : « j3 [doing] "titre" (cap) from a to b, taken by c (40%) ». */
export function parseJobs(text: string): JobRow[] {
  const rows: JobRow[] = [];
  for (const raw of text.split('\n')) {
    const m = /^(\S+) \[(\w+)\] "(.*)"(?: \([^)]*\))? from (\S+) to (\S+?)(?:, taken by (\S+) \((\d+)%\))?$/.exec(raw.trim());
    if (m) rows.push({ id: m[1], status: m[2], title: m[3], by: m[4], to: m[5] === 'anyone' ? '' : m[5], taker: m[6] ?? '', progress: Number(m[7] ?? 0) });
  }
  return rows;
}

/* ---------- aides de dessin ---------- */

/** Une barre de `n` cases : la part de `value` dans `total`. Toujours au moins une case pleine si la valeur n'est pas nulle. */
export function bar(t: Theme, value: number, total: number, n = 24): string {
  const full = total > 0 && value > 0 ? Math.min(n, Math.max(1, Math.round((value / total) * n))) : 0;
  return t.ink('█'.repeat(full)) + t.faint('░'.repeat(n - full));
}
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ago = (ms: number): string => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`);

/* ---------- contexte ---------- */

/** Le panneau « contexte » : ce qui part à chaque tour (en barres), ce qui a été consommé, lu, appelé. */
export function contextPanel(t: Theme, i: ContextInput, rights: string, width: number): string {
  const L: string[] = [];
  const toolChars = JSON.stringify(i.tools.map((x) => ({ n: x.name, d: x.description, s: x.inputSchema }))).length;
  const parts: [string, number, string][] = [
    ['consignes', approx(i.system.length), ''],
    ['outils', approx(toolChars), `${i.tools.length} outils`],
    ['historique', approx(JSON.stringify(i.conv.messages).length), `${i.conv.messages.length} messages`],
  ];
  const sum = parts.reduce((s, p) => s + p[1], 0);
  L.push(`${t.ink('◆')} ${t.bold(t.ink('Contexte'))}  ${t.soft(`${i.connection || 'aucune connexion'}${i.model ? ` · ${i.model}` : ''}`)}`);
  L.push(t.mute(`agent ${i.agent}${rights ? ` · ${clip(rights, Math.max(20, width - 14))}` : ''}`));
  L.push('');
  L.push(`${t.soft('Envoyé à chaque tour')} ${t.mute(`≈ ${fmt(sum)} jetons (estimation, 4 caractères par jeton)`)}`);
  for (const [name, n, note] of parts) L.push(`  ${t.soft(name.padEnd(10))} ${bar(t, n, sum)} ${t.ink(fmt(n).padStart(7))} ${t.mute(`${sum ? Math.round((n / sum) * 100) : 0} %`.padStart(5))}${note ? `  ${t.mute(note)}` : ''}`);
  L.push(`  ${t.soft('familles'.padEnd(10))} ${FAMILIES.map(([id]) => (i.on.includes(id) ? `${t.mint('●')} ${t.ink(id)}` : `${t.faint('○')} ${t.mute(id)}`)).join('  ')}`);
  L.push('');
  const u = i.conv.usage;
  L.push(t.soft('Consommation réelle'));
  L.push(i.conv.turns
    ? `  ${t.ink(String(i.conv.turns))} tour${i.conv.turns > 1 ? 's' : ''} · ${t.ink(fmt(totalIn(u)))} ↑ ${t.mute(`(${fmt(u.cacheRead)} relus du cache)`)} · ${t.ink(fmt(u.output))} ↓`
    : `  ${t.mute('aucun tour pour l\'instant')}`);
  const { read, proposed } = notesTouched(i.conv);
  L.push('');
  L.push(`${t.soft('Notes lues')} ${t.mute(`(${read.length})`)}`);
  if (read.length) for (const p of read.slice(-8)) L.push(`  ${t.mute('·')} ${t.ink(clip(p, width - 6))}`); else L.push(`  ${t.mute('aucune')}`);
  if (read.length > 8) L.push(`  ${t.mute(`… ${read.length - 8} de plus`)}`);
  if (proposed.length) { L.push(`${t.soft('Modifications proposées')} ${t.mute(`(${proposed.length})`)}`); for (const p of proposed.slice(-5)) L.push(`  ${t.amber('±')} ${t.ink(clip(p, width - 6))}`); }
  const bad = i.conv.log.filter((l) => l.isError).length;
  L.push('');
  L.push(`${t.soft('Outils appelés')} ${t.mute(`(${i.conv.log.length}${bad ? `, ${bad} refusés ou en erreur` : ''})`)}`);
  if (!i.conv.log.length) L.push(`  ${t.mute('aucun')}`);
  for (const l of i.conv.log.slice(-8)) L.push(`  ${t.mute(`tour ${l.turn}`)} ${l.isError ? t.amber('✗') : t.mute('·')} ${t.ink(l.name)} ${t.mute(`${fmt(l.chars)} car. · ${l.ms} ms${l.cut ? ' · coupé' : ''}`)}`);
  if (i.conv.log.length > 8) L.push(`  ${t.mute(`… ${i.conv.log.length - 8} appels plus anciens`)}`);
  return L.join('\n');
}

/* ---------- agents au travail ---------- */

export interface Workers { agents: AgentRow[]; jobs: JobRow[]; sessions: SessionInfo[]; now: number }
const OPEN = new Set(['waiting', 'doing', 'blocked', 'review']);
/** Une session suivie est « en cours » si elle a bougé depuis moins de deux minutes. */
export const LIVE_MS = 120_000;
export const liveSessions = (w: Workers): SessionInfo[] => w.sessions.filter((s) => w.now - s.mtime < LIVE_MS);

/** Combien d'agents travaillent vraiment : une tâche en cours, un travail pris, ou une session qui bouge. */
export function workingCount(w: Workers): number {
  const names = new Set<string>();
  for (const a of w.agents) if (!a.you && a.doing.length) names.add(a.name);
  for (const j of w.jobs) if (j.taker && j.status === 'doing') names.add(j.taker);
  for (const s of liveSessions(w)) for (const a of s.agents) names.add(a);
  return names.size;
}

export function workersPanel(t: Theme, w: Workers, width: number): string {
  const L: string[] = [];
  const working = workingCount(w);
  L.push(`${t.ink('◆')} ${t.bold(t.ink('Agents'))}  ${working ? t.amber(`${working} au travail`) : t.mute('personne ne travaille')}`);
  L.push('');
  if (!w.agents.length) L.push(`  ${t.mute('Aucun agent vu pour l\'instant.')}`);
  const busy = new Set<string>([...w.jobs.filter((j) => j.status === 'doing').map((j) => j.taker), ...liveSessions(w).flatMap((s) => s.agents)]);
  for (const a of w.agents) {
    const active = !a.you && (a.doing.length > 0 || busy.has(a.name));
    const dot = active ? t.amber('●') : a.online ? t.mint('●') : t.faint('○');
    const state = active ? t.amber('au travail') : a.online ? t.soft('connecté') : t.mute(`absent ${a.seen}`);
    const extra = [a.access, a.unread ? `${a.unread} non lu${a.unread > 1 ? 's' : ''}` : '', a.doing.length ? `tâches ${a.doing.join(', ')}` : '', a.reserved.length ? `réserve ${clip(a.reserved.join(', '), 30)}` : ''].filter(Boolean).join(' · ');
    L.push(`  ${dot} ${t.ink((a.name + (a.you ? ' (toi)' : '')).padEnd(18))} ${state}${' '.repeat(Math.max(1, 12 - visible(state)))}${t.mute(clip(extra, Math.max(10, width - 40)))}`);
  }
  const open = w.jobs.filter((j) => OPEN.has(j.status));
  L.push('');
  L.push(`${t.soft('Travaux confiés')} ${t.mute(`(${open.length})`)}`);
  if (!open.length) L.push(`  ${t.mute('aucun travail ouvert')}`);
  for (const j of open.slice(0, 8)) {
    const who = j.taker ? `${j.taker} ${bar(t, j.progress, 100, 8)} ${j.progress} %` : `en attente de ${j.to || 'n\'importe quelle IA'}`;
    L.push(`  ${t.mute(j.id.padEnd(4))} ${t.ink(clip(j.title, Math.max(16, width - 52)))} ${t.mute(`${j.by} →`)} ${j.taker ? t.soft(who) : t.mute(who)}`);
  }
  if (open.length > 8) L.push(`  ${t.mute(`… ${open.length - 8} de plus (/jobs)`)}`);
  const live = liveSessions(w);
  L.push('');
  L.push(`${t.soft('Sessions Claude Code / Codex')} ${t.mute(`(${live.length} en cours sur ${w.sessions.length})`)}`);
  if (!w.sessions.length) L.push(`  ${t.mute('aucune session suivie : active « En direct » dans l\'application')}`);
  for (const s of w.sessions.slice(0, 5)) {
    const on = w.now - s.mtime < LIVE_MS;
    L.push(`  ${on ? t.amber('●') : t.faint('○')} ${t.ink(s.id.slice(0, 8))} ${t.soft(s.agents.join(', ') || '—')} ${t.mute(`${s.calls} outils · ${on ? 'en cours' : `il y a ${ago(w.now - s.mtime)}`}`)}${s.lastSaid ? `\n      ${t.mute(clip(s.lastSaid.replace(/\s+/g, ' '), width - 8))}` : ''}`);
  }
  return L.join('\n');
}

/** La vue en direct : contexte et agents l'un sous l'autre, avec un filet et l'heure. */
export function directView(t: Theme, i: ContextInput, rights: string, w: Workers, width: number, clock: string): string {
  return [contextPanel(t, i, rights, width), '', rule(t, `agents · ${clock} · Ctrl+C pour quitter`, width), '', workersPanel(t, w, width)].join('\n');
}
