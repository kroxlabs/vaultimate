/** Réservations de fichiers entre agents : qui travaille où, pour éviter que deux agents modifient la même chose en même temps.
 *  Conseillères, pas bloquantes : Vaultimate ne contrôle pas les écritures d'un agent externe, il rend le conflit visible et refusable à la source. */
import { HUMAN, agentName } from './project';
export interface Claim { id: string; owner: string; paths: string[]; task: string; note: string; t0: number; ttl: number }
export const CLAIM_TOOLS = ['claim_create', 'claim_renew', 'claim_release', 'claim_list'];
const MAX_CLAIMS = 60, MAX_PATHS = 20, DEFAULT_TTL = 60, MAX_TTL = 480;
let seq = 0;
/** Chemin normalisé : "/" partout, sans "./" ni "/" final ; "" = tout le projet. Refuse les sorties du dossier. */
export function normPath(p: string): string | null {
  const s = p.replace(/\\/g, '/').trim().replace(/^\.\//, '').replace(/^\/+/, '').replace(/\/+$/, '');
  if (s === '.' || s === '*' || s === '**') return '';
  if (s.split('/').some((x) => x === '..') || s.length > 300) return null;
  return s.replace(/\/\*\*?$/, '');
}
const overlap = (a: string, b: string): boolean => a === '' || b === '' || a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
export const covers = (c: Claim, file: string): boolean => c.paths.some((p) => p === '' || file === p || file.startsWith(p + '/'));
export const expiresAt = (c: Claim): number => c.t0 + c.ttl * 60000;
/** Retire les réservations expirées et renvoie les actives. */
export function active(claims: Claim[], now: number): Claim[] { for (let i = claims.length - 1; i >= 0; i--) if (expiresAt(claims[i]) <= now) claims.splice(i, 1); return claims; }
export function parseClaims(text: string | null): Claim[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as unknown; if (!Array.isArray(raw)) return [];
    const out: Claim[] = [];
    for (const r of raw as Record<string, unknown>[]) {
      if (!r || typeof r.id !== 'string' || !Array.isArray(r.paths)) continue;
      const paths = (r.paths as unknown[]).map((p) => (typeof p === 'string' ? normPath(p) : null)).filter((p): p is string => p !== null).slice(0, MAX_PATHS); if (!paths.length) continue;
      out.push({ id: r.id.slice(0, 40), owner: typeof r.owner === 'string' ? r.owner.slice(0, 40) : 'agent', paths, task: typeof r.task === 'string' ? r.task.slice(0, 40) : '', note: typeof r.note === 'string' ? r.note.slice(0, 300) : '', t0: Number(r.t0) || 0, ttl: Math.min(MAX_TTL, Math.max(1, Number(r.ttl) || DEFAULT_TTL)) });
      if (out.length >= MAX_CLAIMS) break;
    }
    return out;
  } catch { return []; }
}
export const serializeClaims = (c: Claim[]): string => JSON.stringify(c, null, 1);
const hhmm = (t: number): string => new Date(t).toISOString().slice(11, 16) + ' UTC';
const show = (c: Claim, now: number): string => `${c.id} ${c.owner}: ${c.paths.map((p) => p || '(whole project)').join(', ')}${c.task ? ` · task ${c.task}` : ''}${c.note ? ` · ${c.note}` : ''} · expires in ${Math.max(0, Math.round((expiresAt(c) - now) / 60000))} min (${hhmm(expiresAt(c))})`;
export function claimTool(claims: Claim[], tool: string, a: Record<string, unknown>, client: string, now: number): { text: string; isError: boolean; dirty: boolean } {
  const who = agentName(client); active(claims, now);
  const ok = (text: string, dirty = false) => ({ text, isError: false, dirty });
  const bad = (text: string) => ({ text, isError: true, dirty: false });
  if (tool === 'claim_list') return ok(claims.length ? claims.map((c) => show(c, now)).join('\n') : 'No active claim: every path is free.');
  if (tool === 'claim_create') {
    const raw = (Array.isArray(a.paths) ? a.paths : typeof a.path === 'string' ? [a.path] : []).filter((p): p is string => typeof p === 'string').slice(0, MAX_PATHS);
    const paths = raw.map(normPath); if (!raw.length) return bad('paths: give at least one file or folder (relative to the workspace root).'); if (paths.some((p) => p === null)) return bad('Invalid path (".." is not allowed).');
    const ps = [...new Set(paths as string[])];
    const clash = claims.filter((c) => c.owner !== who && c.paths.some((q) => ps.some((p) => overlap(p, q))));
    if (clash.length) return bad(`Already claimed by another agent:\n${clash.map((c) => show(c, now)).join('\n')}\nPick other paths, wait for the claim to expire, or ask the owner with message_post (to: "${clash[0].owner}").`);
    if (claims.length >= MAX_CLAIMS) return bad('Too many active claims.');
    const mine = claims.find((c) => c.owner === who && c.paths.length === ps.length && c.paths.every((p) => ps.includes(p)));
    const ttl = Math.min(MAX_TTL, Math.max(1, Number(a.minutes) || DEFAULT_TTL));
    if (mine) { mine.t0 = now; mine.ttl = ttl; if (typeof a.note === 'string') mine.note = a.note.slice(0, 300); return ok(`Claim ${mine.id} renewed for ${ttl} min.`, true); }
    const c: Claim = { id: `c${now.toString(36)}${(seq++).toString(36)}`, owner: who, paths: ps, task: typeof a.task === 'string' ? a.task.slice(0, 40) : '', note: typeof a.note === 'string' ? a.note.slice(0, 300) : '', t0: now, ttl };
    claims.push(c);
    return ok(`Claim ${c.id} created for ${ttl} min on ${ps.map((p) => p || 'the whole project').join(', ')}. Other agents are refused these paths until you call claim_release or it expires. Renew with claim_renew if you need longer. Claims are advisory: stay inside them.`, true);
  }
  const c = claims.find((x) => x.id === a.id); if (!c) return bad('Unknown or expired claim id.');
  if (c.owner !== who && who !== HUMAN) return bad(`This claim belongs to ${c.owner}.`);
  if (tool === 'claim_renew') { c.t0 = now; c.ttl = Math.min(MAX_TTL, Math.max(1, Number(a.minutes) || DEFAULT_TTL)); return ok(`Claim ${c.id} renewed for ${c.ttl} min.`, true); }
  if (tool === 'claim_release') { claims.splice(claims.indexOf(c), 1); return ok(`Claim ${c.id} released.`, true); }
  return bad(`unknown tool: ${tool}`);
}
/** Fichiers modifiés (git) qu'aucune réservation ne couvre : un agent a travaillé sans prévenir. */
export const unclaimed = (changed: string[], claims: Claim[]): string[] => changed.filter((f) => !claims.some((c) => covers(c, f)));
