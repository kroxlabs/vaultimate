/** Permissions par dossier : ce qu'un agent peut lire et écrire. Un fichier `.vaultimate/store/permissions.json` par espace. Pur. */
export type ReadMode = 'allow' | 'deny';
export type WriteMode = 'allow' | 'ask' | 'deny';
export interface Rule { path: string; read?: ReadMode; write?: WriteMode }
export interface Perms { read: ReadMode; write: WriteMode; rules: Rule[] }
export const permsBlank = (): Perms => ({ read: 'allow', write: 'allow', rules: [] });
export const READ_LABEL: Record<ReadMode, string> = { allow: 'Lecture libre', deny: 'Lecture interdite' };
export const WRITE_LABEL: Record<WriteMode, string> = { allow: 'Écriture libre', ask: 'Écriture sur demande', deny: 'Écriture interdite' };
const isRead = (v: unknown): v is ReadMode => v === 'allow' || v === 'deny';
const isWrite = (v: unknown): v is WriteMode => v === 'allow' || v === 'ask' || v === 'deny';
const cleanPath = (p: string): string => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

export function parsePerms(text: string | null): Perms {
  const out = permsBlank(); if (!text) return out;
  try {
    const r = JSON.parse(text) as { read?: unknown; write?: unknown; rules?: unknown };
    if (isRead(r.read)) out.read = r.read; if (isWrite(r.write)) out.write = r.write;
    for (const x of (Array.isArray(r.rules) ? r.rules : []) as Record<string, unknown>[]) {
      if (!x || typeof x.path !== 'string') continue; const path = cleanPath(x.path).slice(0, 300); if (!path || path.split('/').includes('..')) continue;
      const rule: Rule = { path }; if (isRead(x.read)) rule.read = x.read; if (isWrite(x.write)) rule.write = x.write;
      if (rule.read || rule.write) out.rules.push(rule);
      if (out.rules.length >= 200) break;
    }
  } catch { /* fichier abîmé : permissions par défaut */ }
  return out;
}
export const serializePerms = (p: Perms): string => JSON.stringify(p, null, 1);

/** Règle la plus précise qui couvre le chemin (un dossier couvre ses sous-dossiers) ; sinon le réglage par défaut. */
export function policy(p: Perms, rel: string): { read: ReadMode; write: WriteMode } {
  const path = cleanPath(rel); let read = p.read, write = p.write; let rl = -1, wl = -1;
  for (const r of p.rules) {
    if (!(path === r.path || path.startsWith(r.path + '/'))) continue;
    if (r.read && r.path.length > rl) { read = r.read; rl = r.path.length; }
    if (r.write && r.path.length > wl) { write = r.write; wl = r.path.length; }
  }
  return { read, write };
}
export function setRule(p: Perms, path: string, patch: { read?: ReadMode | null; write?: WriteMode | null }): void {
  const key = cleanPath(path); if (!key) return;
  let r = p.rules.find((x) => x.path === key); if (!r) { r = { path: key }; p.rules.push(r); }
  if (patch.read !== undefined) { if (patch.read) r.read = patch.read; else delete r.read; }
  if (patch.write !== undefined) { if (patch.write) r.write = patch.write; else delete r.write; }
  if (!r.read && !r.write) p.rules = p.rules.filter((x) => x !== r);
}
/** Y a-t-il quelque chose à cacher en lecture ? */
export const hidesSomething = (p: Perms): boolean => p.read === 'deny' || p.rules.some((r) => r.read === 'deny');
