/** Fusion des copies en conflit : quand deux personnes écrivent le même fichier d'un dossier partagé (iCloud, Dropbox, Syncthing…),
 *  le service de synchro garde les deux versions. On les réunit sans rien perdre : union par identifiant, la plus récente gagne. Pur. */
import type { Task, Msg } from './project';
import type { Claim } from './claims';

export function mergeTasks(a: Task[], b: Task[]): Task[] {
  const m = new Map<string, Task>();
  for (const t of [...a, ...b]) { const o = m.get(t.id); if (!o || t.updated > o.updated) m.set(t.id, t); }
  return [...m.values()].sort((x, y) => x.created - y.created);
}
export function mergeMessages(a: Msg[], b: Msg[]): Msg[] {
  const m = new Map<string, Msg>();
  for (const x of [...a, ...b]) {
    const o = m.get(x.id);
    if (!o) { m.set(x.id, { ...x, readBy: x.readBy ? { ...x.readBy } : undefined }); continue; }
    const rb: Record<string, number> = { ...(o.readBy ?? {}) };
    for (const [k, v] of Object.entries(x.readBy ?? {})) rb[k] = Math.max(rb[k] ?? 0, v);
    m.set(x.id, { ...o, readBy: Object.keys(rb).length ? rb : undefined });
  }
  return [...m.values()].sort((x, y) => x.t - y.t || x.id.localeCompare(y.id));
}
export function mergeClaims(a: Claim[], b: Claim[]): Claim[] {
  const m = new Map<string, Claim>();
  for (const c of [...a, ...b]) { const o = m.get(c.id); if (!o || c.t0 > o.t0) m.set(c.id, c); }
  return [...m.values()];
}
/** Même règle que côté Rust (store_conflicts) : « tasks (conflicted copy …).json », « tasks.sync-conflict-….json », « tasks 2.json ». */
export function isConflictCopy(base: string, file: string): boolean {
  if (file === base || /[\\/]/.test(file)) return false;
  const dot = base.lastIndexOf('.'); const stem = dot < 0 ? base : base.slice(0, dot), ext = dot < 0 ? '' : base.slice(dot);
  if (!file.startsWith(stem) || !file.endsWith(ext) || file.length <= stem.length + ext.length) return false;
  const mid = file.slice(stem.length, file.length - ext.length);
  return /conflict/i.test(mid) || /^ \d{1,2}$/.test(mid);
}
