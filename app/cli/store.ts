/** Les conversations du CLI, gardées sur disque pour être reprises : `~/.vaultimate/cli/conversations/<id>.json`. */
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Conversation } from './loop';

export interface Saved { id: string; title: string; created: number; updated: number; connection: string; /** Format des messages : 'anthropic' ou 'openai'. */ provider: string; on: string[]; conv: Conversation }
export type Meta = Pick<Saved, 'id' | 'title' | 'created' | 'updated' | 'connection'> & { messages: number };
export const baseDir = (): string => join(homedir(), '.vaultimate', 'cli');
const ID = /^[a-z0-9]{1,24}$/;
export const newId = (now = Date.now()): string => now.toString(36) + Math.floor(Math.random() * 1296).toString(36).padStart(2, '0');

export function titleOf(conv: Conversation): string {
  for (const m of conv.messages) if (m.role === 'user' && typeof m.content === 'string') return m.content.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Sans titre';
  return 'Sans titre';
}
export function save(dir: string, s: Saved): void {
  if (!ID.test(s.id)) throw new Error('Identifiant de conversation invalide.');
  const d = join(dir, 'conversations');
  mkdirSync(d, { recursive: true });
  const tmp = join(d, `${s.id}.json.tmp`);
  writeFileSync(tmp, JSON.stringify(s));
  renameSync(tmp, join(d, `${s.id}.json`));
}
export function load(dir: string, id: string): Saved {
  if (!ID.test(id)) throw new Error('Identifiant de conversation invalide.');
  let v: Saved;
  try { v = JSON.parse(readFileSync(join(dir, 'conversations', `${id}.json`), 'utf8')) as Saved; } catch { throw new Error(`Conversation « ${id} » introuvable ou illisible.`); }
  if (!v || typeof v.id !== 'string' || !v.conv || !Array.isArray(v.conv.messages)) throw new Error(`Conversation « ${id} » abîmée.`);
  return v;
}
export function list(dir: string): Meta[] {
  let names: string[] = [];
  try { names = readdirSync(join(dir, 'conversations')).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out: Meta[] = [];
  for (const f of names) {
    try { const v = load(dir, f.slice(0, -5)); out.push({ id: v.id, title: v.title, created: v.created, updated: v.updated, connection: v.connection, messages: v.conv.messages.length }); } catch { /* une conversation abîmée n'empêche pas de lister les autres */ }
  }
  return out.sort((a, b) => b.updated - a.updated).slice(0, 50);
}
/** Dernière connexion choisie, pour la reprendre au prochain lancement. */
export function readPrefs(dir: string): { connection?: string; model?: string; on?: string[]; extra?: string; pins?: string[] } {
  try { return JSON.parse(readFileSync(join(dir, 'prefs.json'), 'utf8')); } catch { return {}; }
}
export function writePrefs(dir: string, p: { connection?: string; model?: string; on?: string[]; extra?: string; pins?: string[] }): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'prefs.json'), JSON.stringify(p));
}

/** L'historique des messages saisis (200 au plus), pour remonter avec ↑ d'une fois à l'autre. */
export function readHistory(dir: string): string[] {
  try { const v = JSON.parse(readFileSync(join(dir, 'history.json'), 'utf8')); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(-200) : []; } catch { return []; }
}
export function writeHistory(dir: string, h: string[]): void {
  try { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'history.json'), JSON.stringify(h.slice(-200))); } catch { /* l'historique est un confort : jamais une erreur */ }
}

/** La consommation par jour et par connexion (90 jours), pour les graphiques de /usage. */
export function readUsage(dir: string): Record<string, Record<string, { in: number; out: number; cost: number; turns: number }>> {
  try { const v = JSON.parse(readFileSync(join(dir, 'usage.json'), 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
export function writeUsage(dir: string, u: Record<string, Record<string, { in: number; out: number; cost: number; turns: number }>>): void {
  try { mkdirSync(dir, { recursive: true }); const tmp = join(dir, 'usage.json.tmp'); writeFileSync(tmp, JSON.stringify(u)); renameSync(tmp, join(dir, 'usage.json')); } catch { /* un confort, jamais une erreur */ }
}
