/**
 * Permission de l'IA par note ou par dossier : propriété `ai` d'une note, règles de dossiers réglées par
 * l'utilisateur. Quatre niveaux, du plus libre au plus fermé :
 *
 * | Niveau     | Lecture par l'agent | Écriture par une demande |
 * |------------|---------------------|--------------------------|
 * | `managed`  | oui                 | règles habituelles       |
 * | `ask`      | oui                 | toujours à valider       |
 * | `readonly` | oui                 | refusée                  |
 * | `private`  | non                 | refusée                  |
 *
 * **La plus restrictive gagne** : règles de dossiers (tous les dossiers parents) et propriété de la note.
 * Une valeur inconnue (faute de frappe, autre usage de `ai`) compte comme `private` : un oubli ne doit
 * jamais ouvrir une note, il la ferme ; elle est signalée comme invalide.
 *
 * `ai-seal` : empreinte du contenu posée par l'utilisateur. Une note scellée dont le texte a changé depuis
 * est signalée (« sceau rompu »). C'est une détection de modification, **pas une signature** : qui peut
 * écrire la note peut aussi recalculer le sceau.
 *
 * Limite honnête : tout ceci ne vaut que pour ce qui passe par Vaultimate (commandes de lecture, demandes)
 * et pour un agent qui respecte le hook `PreToolUse` et les règles `deny` de Claude Code. Un agent qui
 * lit les fichiers par un autre chemin (commande, script, autre outil) n'est pas arrêté. Pur.
 */
import { shortHash } from './hash';
import { folderMatcher } from './paths';

export const AI_LEVELS = ['managed', 'ask', 'readonly', 'private'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];
export const AI_PROP = 'ai';
export const SEAL_PROP = 'ai-seal';
export const DEFAULT_LEVEL: AiLevel = 'managed';

export interface FolderRule { folder: string; level: AiLevel }

export const isAiLevel = (value: unknown): value is AiLevel => typeof value === 'string' && (AI_LEVELS as readonly string[]).includes(value);
export const levelRank = (level: AiLevel): number => AI_LEVELS.indexOf(level);
export const strictest = (...levels: AiLevel[]): AiLevel =>
  levels.reduce<AiLevel>((a, b) => (levelRank(b) > levelRank(a) ? b : a), DEFAULT_LEVEL);

/** L'agent peut-il lire ? */
export const canRead = (level: AiLevel): boolean => level !== 'private';
/** Une demande peut-elle écrire (avec ou sans accord) ? */
export const canWrite = (level: AiLevel): boolean => level === 'managed' || level === 'ask';

/** Le bloc de propriétés brut (lignes entre les deux `---`), ou null. Volontairement plus large que l'analyse YAML. */
function rawProperties(content: string): string[] | null {
  const lines = content.replace(/^﻿/, '').split(/\r?\n/);
  if (!/^---[ \t]*$/.test(lines[0] ?? '')) return null;
  const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line));
  // Bloc jamais fermé : tout ce qui suit compte, une propriété mal formée ne doit pas ouvrir la note.
  return lines.slice(1, end < 0 ? lines.length : end);
}

const KEY = (name: string) => new RegExp(`^[ \\t]*(["']?)${name.replace('-', '\\-')}\\1[ \\t]*:(.*)$`, 'i');
const clean = (raw: string): string => raw.replace(/[ \t]+#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();

/** Toutes les valeurs écrites pour une propriété (y compris en double ou en liste), en minuscules. */
function rawValues(content: string, name: string): string[] {
  const lines = rawProperties(content);
  if (!lines) return [];
  const pattern = KEY(name);
  const out: string[] = [];
  lines.forEach((line, i) => {
    const found = pattern.exec(line);
    if (!found) return;
    const value = clean(found[2]);
    if (value.startsWith('[')) {
      out.push(...value.replace(/^\[|\]$/g, '').split(',').map(clean).filter(Boolean));
      return;
    }
    if (value) {
      out.push(value);
      return;
    }
    // Liste en dessous : « - private ».
    for (const next of lines.slice(i + 1)) {
      const item = /^[ \t]*-[ \t]+(.*)$/.exec(next);
      if (!item) break;
      out.push(clean(item[1]));
    }
  });
  return out.map((v) => v.toLowerCase()).filter(Boolean);
}

export interface NoteLevel {
  /** Absent : la note ne dit rien. */
  level?: AiLevel;
  /** Une valeur au moins n'est pas un niveau connu : la note est tenue pour privée. */
  invalid: boolean;
}

/** Le niveau que la note déclare elle-même. Synonyme accepté : `read-only`. */
export function noteLevel(content: string | null | undefined): NoteLevel {
  if (!content) return { invalid: false };
  const values = rawValues(content, AI_PROP).map((v) => (v === 'read-only' ? 'readonly' : v));
  if (!values.length) return { invalid: false };
  const invalid = values.some((v) => !isAiLevel(v));
  const known = values.filter(isAiLevel);
  return { level: invalid ? 'private' : strictest(...known), invalid };
}

export interface Resolved {
  level: AiLevel;
  /** D'où vient le niveau retenu. */
  source: 'default' | 'folder' | 'note';
  /** Le dossier de la règle retenue (source « folder »). */
  folder?: string;
  invalid: boolean;
}

/** Les règles de dossiers propres (chemins nettoyés, niveaux connus seulement). */
export function cleanRules(raw: unknown): FolderRule[] {
  if (!Array.isArray(raw)) return [];
  const out: FolderRule[] = [];
  for (const item of raw.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const { folder, level } = item as Record<string, unknown>;
    if (typeof folder !== 'string' || !isAiLevel(level)) continue;
    const trimmed = folder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (trimmed && trimmed.length <= 240 && !trimmed.split('/').includes('..')) out.push({ folder: trimmed, level });
  }
  return out;
}

/** Le niveau d'un chemin : règles de tous les dossiers parents et propriété de la note ; la plus restrictive gagne. */
export function resolveLevel(path: string, content: string | null | undefined, rules: FolderRule[]): Resolved {
  let result: Resolved = { level: DEFAULT_LEVEL, source: 'default', invalid: false };
  for (const rule of rules) {
    if (folderMatcher([rule.folder])(path) && levelRank(rule.level) > levelRank(result.level)) {
      result = { level: rule.level, source: 'folder', folder: rule.folder, invalid: false };
    }
  }
  const own = noteLevel(content);
  if (own.level && levelRank(own.level) > levelRank(result.level)) result = { level: own.level, source: 'note', invalid: own.invalid };
  else if (own.invalid) result = { ...result, invalid: true };
  return result;
}

/** Les chemins de dossiers qu'une règle ferme à la lecture. */
export const privateFolders = (rules: FolderRule[]): string[] => rules.filter((r) => r.level === 'private').map((r) => r.folder);

/* ---------- sceau ---------- */

export const SEAL_VERSION = 'v1';
const SEAL_PATTERN = /^v1-[0-9a-f]{16}$/;

/** Le texte scellé : fins de ligne unifiées, sans marque d'ordre des octets ni ligne `ai-seal` des propriétés. */
function sealedText(content: string): string {
  const text = content.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (!/^---[ \t]*$/.test(lines[0] ?? '')) return text;
  const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line));
  const pattern = KEY(SEAL_PROP);
  return lines.filter((line, i) => !(i > 0 && (end < 0 || i < end) && pattern.test(line))).join('\n');
}

/** La valeur à écrire dans `ai-seal` pour ce contenu. */
export const sealOf = (content: string): string => `${SEAL_VERSION}-${shortHash(sealedText(content))}`;

export type SealState = 'none' | 'ok' | 'broken' | 'invalid';

/** « broken » : le texte a changé depuis le sceau. « invalid » : valeur illisible ou plusieurs sceaux. */
export function checkSeal(content: string | null | undefined): SealState {
  if (!content) return 'none';
  const values = rawValues(content, SEAL_PROP);
  if (!values.length) return 'none';
  if (values.length > 1 || !SEAL_PATTERN.test(values[0])) return 'invalid';
  return values[0] === sealOf(content) ? 'ok' : 'broken';
}

/** Le même contenu avec `ai-seal` posé (ou remplacé). Une note sans propriétés en reçoit un bloc. */
export function seal(content: string): string {
  const bom = content.startsWith('\ufeff') ? '\ufeff' : '';
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const body = content.slice(bom.length);
  const lines = body.split(/\r?\n/);
  const PLACE = `${SEAL_PROP}: ${SEAL_VERSION}-${'0'.repeat(16)}`;
  const end = /^---[ \t]*$/.test(lines[0] ?? '') ? lines.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l)) : -1;
  let draft: string;
  if (end < 0) draft = `${bom}---${eol}${PLACE}${eol}---${eol}${body}`;
  else {
    const pattern = KEY(SEAL_PROP);
    const kept = lines.filter((line, i) => !(i > 0 && i < end && pattern.test(line)));
    const close = kept.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l));
    kept.splice(close, 0, PLACE);
    draft = `${bom}${kept.join(eol)}`;
  }
  // Le sceau est calculé sans sa propre ligne : la valeur de la ligne provisoire ne compte pas.
  return draft.replace(PLACE, `${SEAL_PROP}: ${sealOf(draft)}`);
}

/* ---------- jugement d'une écriture ---------- */

export type PermissionRefuse = 'ai-private' | 'ai-readonly';
export type PermissionApprove = 'ai-ask' | 'ai-permission-change' | 'ai-sealed' | 'ai-seal-broken';

export interface PermissionWrite {
  /** Chemins visés (deux pour un déplacement). */
  paths: string[];
  /** Le texte existant (modification, corbeille, source d'un déplacement si connue), sinon null. */
  before: string | null;
  /** Le texte écrit (création, modification), sinon null. */
  after: string | null;
}

export interface PermissionVerdict {
  refuse: { code: PermissionRefuse; path: string }[];
  approve: { code: PermissionApprove; path: string }[];
}

const sameValues = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Ce que la permission impose à une écriture prévue. */
export function judgeWrite(write: PermissionWrite, rules: FolderRule[]): PermissionVerdict {
  const verdict: PermissionVerdict = { refuse: [], approve: [] };
  const main = write.paths[0] ?? '';
  for (const path of write.paths) {
    // La note telle qu'elle est (avant) et telle qu'elle serait (après) : la plus restrictive gagne.
    const level = strictest(resolveLevel(path, write.before, rules).level, resolveLevel(path, write.after, rules).level);
    if (level === 'private') verdict.refuse.push({ code: 'ai-private', path });
    else if (level === 'readonly') verdict.refuse.push({ code: 'ai-readonly', path });
    else if (level === 'ask') verdict.approve.push({ code: 'ai-ask', path });
  }
  const before = write.before ?? '';
  const after = write.after ?? '';
  if (write.after !== null) {
    const changed = (name: string) => !sameValues(rawValues(before, name), rawValues(after, name));
    if (changed(AI_PROP) || changed(SEAL_PROP)) verdict.approve.push({ code: 'ai-permission-change', path: main });
  }
  const sealState = checkSeal(write.before);
  if (sealState !== 'none') verdict.approve.push({ code: 'ai-sealed', path: main });
  if (sealState === 'broken' || sealState === 'invalid') verdict.approve.push({ code: 'ai-seal-broken', path: main });
  return verdict;
}
