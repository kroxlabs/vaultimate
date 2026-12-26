/** Les extensions du CLI : des skills partagés par tous les modèles et des mods installables.
 *
 *  Un skill est un dossier avec un `SKILL.md` (même format que Claude : en-tête `name` et `description`, puis les instructions).
 *  Un mod est un dossier avec un `mod.json` : des commandes `/…` (modèles de message), des skills, une palette, des consignes.
 *  Rien ne s'exécute : un mod ne contient que du texte et des couleurs, donc l'installer ne peut pas toucher à la machine.
 *  Les skills ne dépendent d'aucun modèle : le même texte part vers Claude, GPT ou un modèle local. */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ToolDef, ToolReply } from './loop';

export interface Skill { name: string; description: string; file: string; /** D'où il vient : « projet », « perso », « claude » ou « mod:<id> ». */ source: string }
export interface ModCommand { name: string; description: string; prompt: string }
export interface Mod {
  id: string; dir: string; name: string; version: string; description: string; author: string;
  commands: ModCommand[]; skillsDir: string | null; theme: Record<string, string>; instructions: string;
  enabled: boolean; /** Ce qui empêche le mod de se charger (vide : tout va bien). */ problems: string[];
}

export const MAX_SKILL = 30_000;
export const MAX_INSTRUCTIONS = 8_000;
const MAX_COMMANDS = 50;
export const SLUG = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const COLORS = ['ink', 'soft', 'mute', 'faint', 'amber', 'mint'];

export const slug = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

/** L'en-tête `---` d'un fichier Markdown : des lignes « clé: valeur », avec les valeurs sur plusieurs lignes (`>` ou `|`) recollées. */
export function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  let key = '';
  for (const raw of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(raw);
    if (kv && !/^\s/.test(raw)) { key = kv[1].toLowerCase(); meta[key] = /^[>|][+-]?$/.test(kv[2].trim()) ? '' : kv[2].trim().replace(/^(["'])(.*)\1$/, '$2'); }
    else if (key && raw.trim()) meta[key] = `${meta[key] ? `${meta[key]} ` : ''}${raw.trim()}`;
  }
  return { meta, body: text.slice(m[0].length) };
}

const readText = (file: string, max: number): string | null => { try { if (statSync(file).size > max * 4) return null; return readFileSync(file, 'utf8'); } catch { return null; } };
const dirs = (root: string): string[] => { try { return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name); } catch { return []; } };

/** Les skills d'un dossier (un sous-dossier par skill, avec son SKILL.md). Un skill illisible est ignoré. */
export function scanSkills(root: string, source: string): Skill[] {
  const out: Skill[] = [];
  for (const d of dirs(root)) {
    const file = join(root, d, 'SKILL.md');
    const text = existsSync(file) ? readText(file, MAX_SKILL) : null;
    if (text === null) continue;
    const { meta, body } = parseFrontmatter(text);
    const name = slug(meta.name || d);
    const description = (meta.description || body.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#')) || '').trim().slice(0, 400);
    if (name && description) out.push({ name, description, file, source });
  }
  return out;
}

const hex = (v: unknown): v is string => typeof v === 'string' && /^#?[0-9a-fA-F]{6}$/.test(v);

/** Lit un mod : valide tout ce qu'il déclare et dit ce qui ne va pas, sans jamais lever. */
export function readMod(dir: string, id: string, enabled = true): Mod {
  const mod: Mod = { id, dir, name: id, version: '', description: '', author: '', commands: [], skillsDir: null, theme: {}, instructions: '', enabled, problems: [] };
  const raw = readText(join(dir, 'mod.json'), 100_000);
  if (raw === null) { mod.problems.push('mod.json introuvable ou trop gros'); return mod; }
  let j: Record<string, unknown>;
  try { const v = JSON.parse(raw); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(); j = v as Record<string, unknown>; } catch { mod.problems.push('mod.json n\'est pas du JSON valide'); return mod; }
  const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  mod.name = str(j.name, 60) || id; mod.version = str(j.version, 20); mod.description = str(j.description, 300); mod.author = str(j.author, 80);
  if (Array.isArray(j.commands)) {
    if (j.commands.length > MAX_COMMANDS) mod.problems.push(`plus de ${MAX_COMMANDS} commandes`);
    for (const c of j.commands.slice(0, MAX_COMMANDS)) {
      const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
      const name = str(o.name, 48).replace(/^\//, '').toLowerCase(); const prompt = str(o.prompt, 8000);
      if (!SLUG.test(name) || !prompt) { mod.problems.push(`commande ignorée : « ${name || '?'} » (nom en minuscules sans espace, et un « prompt » non vide)`); continue; }
      mod.commands.push({ name, description: str(o.description, 120) || `commande du mod ${mod.name}`, prompt });
    }
  }
  if (typeof j.skills === 'string' && j.skills) {
    const rel = j.skills.replace(/\\/g, '/');
    if (rel.startsWith('/') || rel.split('/').includes('..') || /^[a-zA-Z]:/.test(rel)) mod.problems.push('le dossier « skills » doit rester dans le mod');
    else mod.skillsDir = join(dir, rel);
  } else if (existsSync(join(dir, 'skills'))) mod.skillsDir = join(dir, 'skills');
  if (j.theme && typeof j.theme === 'object') for (const [k, v] of Object.entries(j.theme as Record<string, unknown>)) { if (COLORS.includes(k) && hex(v)) mod.theme[k] = (v as string).replace('#', '').toUpperCase(); else mod.problems.push(`couleur ignorée : « ${k} »`); }
  mod.instructions = str(j.instructions, MAX_INSTRUCTIONS);
  return mod;
}

export interface Loaded {
  mods: Mod[]; skills: Skill[]; commands: (ModCommand & { mod: string })[]; theme: Record<string, string>; instructions: string;
}
export interface Roots { /** `~/.vaultimate` */ home: string; /** Dossier de travail (pour `.vaultimate/skills`). */ project: string; /** `~/.claude/skills`, si l'utilisateur a accepté de les partager. */ claude?: string; disabled?: string[]; /** Noms déjà pris par les commandes du CLI. */ reserved?: Set<string> }

/** Tout ce qui est installé : skills (projet avant perso avant mods avant Claude, le premier nom gagne) et mods actifs. */
export function loadAll(r: Roots): Loaded {
  const off = new Set(r.disabled ?? []);
  const mods = dirs(join(r.home, 'mods')).map((id) => readMod(join(r.home, 'mods', id), id, !off.has(id)));
  const active = mods.filter((m) => m.enabled && !m.problems.some((p) => /introuvable|JSON/.test(p)));
  const skills: Skill[] = []; const seen = new Set<string>();
  const take = (list: Skill[]): void => { for (const s of list) if (!seen.has(s.name)) { seen.add(s.name); skills.push(s); } };
  take(scanSkills(join(r.project, '.vaultimate', 'skills'), 'projet'));
  take(scanSkills(join(r.home, 'skills'), 'perso'));
  for (const m of active) if (m.skillsDir) take(scanSkills(m.skillsDir, `mod:${m.id}`));
  if (r.claude) take(scanSkills(r.claude, 'claude'));
  const commands: Loaded['commands'] = []; const names = new Set(r.reserved ?? []);
  for (const s of skills) names.add(s.name);
  for (const m of active) for (const c of m.commands) { if (names.has(c.name)) { m.problems.push(`commande « ${c.name} » déjà prise`); continue; } names.add(c.name); commands.push({ ...c, mod: m.id }); }
  const theme: Record<string, string> = {}; let instructions = '';
  for (const m of active) { Object.assign(theme, m.theme); if (m.instructions) instructions += `${instructions ? '\n\n' : ''}[${m.name}] ${m.instructions}`; }
  return { mods, skills, commands, theme, instructions };
}

/* ---------- ce qui part vers le modèle ---------- */

/** La liste des skills dans les consignes : leur nom et à quoi ils servent, pas leur contenu. */
export function catalogText(skills: Skill[]): string {
  if (!skills.length) return '';
  return `Skills disponibles (méthodes écrites par l'utilisateur). Quand l'un d'eux correspond à la demande, appelle l'outil load_skill avec son nom avant de répondre :\n${skills.map((s) => `- ${s.name} : ${s.description}`).join('\n')}`;
}

export const LOAD_SKILL: ToolDef = {
  name: 'load_skill',
  description: 'Charge les instructions complètes d\'un skill de l\'utilisateur (voir la liste dans les consignes). À appeler quand la demande correspond au skill.',
  inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Le nom du skill' } }, required: ['name'] },
};

/** Le corps d'un skill (sans l'en-tête), plafonné. null : introuvable. */
export function skillBody(s: Skill): string | null {
  const text = readText(s.file, MAX_SKILL);
  if (text === null) return null;
  const body = parseFrontmatter(text).body.trim();
  return body.length > MAX_SKILL ? `${body.slice(0, MAX_SKILL)}\n[… skill tronqué à ${MAX_SKILL} caractères]` : body;
}

/** La réponse à l'outil load_skill. */
export function runLoadSkill(skills: Skill[], args: Record<string, unknown>): ToolReply {
  const name = slug(String(args.name ?? ''));
  const s = skills.find((x) => x.name === name);
  if (!s) return { text: `Skill « ${name} » inconnu. Disponibles : ${skills.map((x) => x.name).join(', ') || 'aucun'}.`, isError: true };
  const body = skillBody(s);
  return body === null ? { text: `Skill « ${name} » illisible.`, isError: true } : { text: `Skill ${s.name} :\n\n${body}`, isError: false };
}

/** Le message envoyé quand l'utilisateur invoque un skill lui-même : valable pour tous les modèles, comptes compris. */
export function skillMessage(s: Skill, body: string, request: string): string {
  return `Applique le skill « ${s.name} » ci-dessous à ma demande.\n\n<skill name="${s.name}">\n${body}\n</skill>\n\nMa demande : ${request.trim() || '(aucune précision : applique le skill au contexte de la conversation)'}`;
}

/** Le texte d'une commande de mod : `$ARGUMENTS` (ou `$1`, `$2`…) reçoit ce que tape l'utilisateur ; sans emplacement, il est ajouté à la fin. */
export function renderCommand(c: ModCommand, args: string): string {
  const words = args.trim().split(/\s+/).filter(Boolean);
  let used = false;
  const text = c.prompt.replace(/\$ARGUMENTS|\$(\d)/g, (_m, n: string | undefined) => { used = true; return n ? words[Number(n) - 1] ?? '' : args.trim(); });
  return !used && args.trim() ? `${text}\n\n${args.trim()}` : text;
}

/** Ce que tape l'utilisateur : une commande de mod, ou un skill (`/skill nom texte` ou `/nom texte`). null : ce n'est ni l'un ni l'autre. */
export function invocation(line: string, l: Loaded): { kind: 'command'; text: string; mod: string } | { kind: 'skill'; skill: Skill; request: string } | { kind: 'missing'; name: string } | null {
  const m = /^\/([^\s]+)\s*([\s\S]*)$/.exec(line.trim());
  if (!m) return null;
  const head = m[1].toLowerCase();
  if (head === 'skill') {
    const [first, ...rest] = m[2].trim().split(/\s+/);
    if (!first) return null;
    const s = l.skills.find((x) => x.name === slug(first));
    return s ? { kind: 'skill', skill: s, request: rest.join(' ') } : { kind: 'missing', name: first };
  }
  const c = l.commands.find((x) => x.name === head);
  if (c) return { kind: 'command', text: renderCommand(c, m[2]), mod: c.mod };
  const s = l.skills.find((x) => x.name === head);
  return s ? { kind: 'skill', skill: s, request: m[2] } : null;
}
