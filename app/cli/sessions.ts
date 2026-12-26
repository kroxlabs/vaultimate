/** Les sessions Claude Code / Codex suivies « En direct » : leurs fichiers `~/.vaultimate/sessions/<id>.jsonl` (événements au format OpenTelemetry). Lecture seule. */
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const sessionsDir = (): string => join(homedir(), '.vaultimate', 'sessions');
const ID = /^[A-Za-z0-9]{1,24}$/;
const TAIL = 400_000;

export interface Ev { t: number; agent: string; kind: 'start' | 'end' | 'said' | 'tool' | 'stop' | 'other'; text: string }
export interface SessionInfo { id: string; mtime: number; start: number; agents: string[]; last: Ev | null; lastSaid: string; calls: number }

const s = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Un événement lisible, ou null si la ligne n'en est pas un (fichier hostile : tout est vérifié). */
export function parseEvent(line: string): Ev | null {
  let o: Record<string, unknown>;
  try { const v = JSON.parse(line); if (!v || typeof v !== 'object' || Array.isArray(v)) return null; o = v as Record<string, unknown>; } catch { return null; }
  if (typeof o.eventName !== 'string') return null;
  const a = (o.attributes && typeof o.attributes === 'object' ? o.attributes : {}) as Record<string, unknown>;
  let t = 0;
  try { t = Number(BigInt(String(o.timeUnixNano ?? '0')) / 1_000_000n); } catch { t = 0; }
  const name = s(o.eventName), agent = s(a['gen_ai.agent.name']).slice(0, 60) || '?';
  const clean = (x: string): string => x.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 240);
  if (name === 'vaultimate.session.start') return { t, agent, kind: 'start', text: 'session ouverte' };
  if (name === 'vaultimate.session.end') return { t, agent, kind: 'end', text: 'session terminée' };
  if (name === 'vaultimate.said') return { t, agent, kind: 'said', text: clean(s(a['vaultimate.said.text'])) };
  if (name === 'vaultimate.tool.call') return { t, agent, kind: 'tool', text: clean(s(a['gen_ai.tool.name']) || 'outil') };
  if (name.endsWith('.stop')) return { t, agent, kind: 'stop', text: 'fin du tour' };
  return { t, agent, kind: 'other', text: clean(name.replace(/^vaultimate\./, '')) };
}
export const eventLine = (e: Ev): string => {
  const d = new Date(e.t), hh = (n: number): string => String(n).padStart(2, '0');
  const when = e.t ? `${hh(d.getHours())}:${hh(d.getMinutes())}:${hh(d.getSeconds())}` : '--:--:--';
  return `${when} ${e.agent} · ${e.kind === 'said' ? `dit : ${e.text}` : e.kind === 'tool' ? `outil ${e.text}` : e.text}`;
};

function tail(file: string, max = TAIL, from?: number): { text: string; end: number } {
  let fd = -1;
  try {
    fd = openSync(file, 'r');
    const size = statSync(file).size;
    const start = from !== undefined ? Math.min(from, size) : Math.max(0, size - max);
    const buf = Buffer.alloc(Math.min(size - start, max));
    readSync(fd, buf, 0, buf.length, start);
    let text = buf.toString('utf8');
    // En lecture depuis la fin, la première ligne peut être coupée : on la jette.
    if (from === undefined && start > 0) text = text.slice(text.indexOf('\n') + 1);
    return { text, end: start + buf.length };
  } catch { return { text: '', end: 0 }; } finally { if (fd >= 0) closeSync(fd); }
}
const events = (text: string): Ev[] => text.split('\n').map(parseEvent).filter((e): e is Ev => e !== null);

export function summarize(id: string, text: string, mtime: number): SessionInfo {
  const evs = events(text);
  const agents = [...new Set(evs.map((e) => e.agent))].slice(0, 6);
  const said = [...evs].reverse().find((e) => e.kind === 'said');
  return { id, mtime, start: evs[0]?.t ?? 0, agents, last: evs[evs.length - 1] ?? null, lastSaid: said?.text ?? '', calls: evs.filter((e) => e.kind === 'tool').length };
}
export function listSessions(dir = sessionsDir()): SessionInfo[] {
  let names: string[] = [];
  try { names = readdirSync(dir).filter((f) => f.endsWith('.jsonl') && ID.test(f.slice(0, -6))); } catch { return []; }
  const out: SessionInfo[] = [];
  for (const f of names) { try { out.push(summarize(f.slice(0, -6), tail(join(dir, f)).text, statSync(join(dir, f)).mtimeMs)); } catch { /* fichier disparu entre-temps */ } }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 30);
}
/** Les `n` derniers événements d'une session (identifiant complet ou début unique). */
export function recent(id: string, n = 20, dir = sessionsDir()): { id: string; lines: string[] } {
  const all = listSessions(dir).map((x) => x.id), hits = all.filter((x) => x === id || (id.length >= 3 && x.startsWith(id)));
  if (hits.length !== 1) throw new Error(hits.length ? `Plusieurs sessions commencent par « ${id} » : précise.` : `Session « ${id} » introuvable (voir /sessions).`);
  return { id: hits[0], lines: events(tail(join(dir, `${hits[0]}.jsonl`)).text).slice(-n).filter((e) => e.kind !== 'other').map(eventLine) };
}
/** Suivi en continu : les lignes écrites depuis la position donnée, et la nouvelle position. */
export function since(id: string, pos: number | undefined, dir = sessionsDir()): { lines: string[]; pos: number } {
  const file = join(dir, `${id}.jsonl`);
  let size = 0;
  try { size = statSync(file).size; } catch { return { lines: [], pos: pos ?? 0 }; }
  const from = pos === undefined ? Math.max(0, size - 4000) : pos;
  const r = tail(file, TAIL, from);
  const upto = r.text.lastIndexOf('\n') + 1;
  const text = r.text.slice(0, upto);
  const used = Buffer.byteLength(text, 'utf8');
  return { lines: events(pos === undefined ? text.slice(text.indexOf('\n') + 1) : text).filter((e) => e.kind !== 'other').map(eventLine), pos: from + used };
}
