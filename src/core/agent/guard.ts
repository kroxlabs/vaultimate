/**
 * Le verrou : un hook `PreToolUse` de Claude Code qui refuse les écritures directes (Write, Edit,
 * NotebookEdit) dans le vault. Il ne voit que ces outils : une commande, un autre agent ou un serveur MCP
 * ne passent pas par lui. Un chemin est refusé s'il est dans le vault tel qu'il est écrit **ou** une fois
 * les liens suivis. Pur : les accès au disque sont injectés.
 *
 * Verrou de lecture (en option) : le même script refuse Read, NotebookRead, Grep et Glob sur une note
 * `ai: private` ou dans un dossier réglé `private`. Il ne voit que le chemin demandé : une recherche lancée
 * sur un dossier parent peut encore renvoyer des lignes d'une note privée (les règles `deny` de Claude Code
 * filtrent les dossiers « au mieux », d'après leur documentation ; rien ne filtre une note seule).
 */
import { FolderRule, noteLevel, resolveLevel } from './permission';
export const GUARDED_TOOLS = ['Write', 'Edit', 'NotebookEdit', 'MultiEdit'];
export const GUARD_MATCHER = GUARDED_TOOLS.join('|');
const PATH_FIELDS = ['file_path', 'notebook_path', 'path'];
const MAX_HOPS = 40;

export interface GuardPath {
  resolve(...parts: string[]): string;
  isAbsolute(path: string): boolean;
  dirname(path: string): string;
  join(...parts: string[]): string;
  parse(path: string): { root: string };
  sep: string;
}

export interface GuardContext {
  /** Dossier qui contient « .vaultimate ». */
  vault: string;
  cwd: string;
  home: string;
  platform: string;
  path: GuardPath;
  /** « link » : lien symbolique ou jonction ; null : rien à cet endroit. Peut lever. */
  kind(path: string): 'link' | 'other' | null;
  readlink(path: string): string;
  /** Nom réel (noms courts de Windows compris). Peut lever. */
  realpath(path: string): string;
}

/** Écritures Windows d'un même chemin ramenées à une seule. */
function windowsForm(raw: string): string {
  let p = raw.replace(/\//g, '\\');
  p = p.replace(/^\\\\[?.]\\UNC\\/i, '\\\\').replace(/^\\\\[?.]\\(?=[A-Za-z]:)/, '').replace(/^\\\?\?\\(?=[A-Za-z]:)/, '');
  // Partage d'administration de la machine elle-même.
  p = p.replace(/^\\\\(?:localhost|127\.0\.0\.1)\\([A-Za-z])\$(?=\\|$)/i, '$1:');
  const drive = /^[A-Za-z]:/.exec(p)?.[0] ?? '';
  // Windows ignore les points et espaces de fin de nom, et « :flux » désigne le même fichier.
  const rest = p.slice(drive.length).split('\\').map((part) => {
    if (part === '.' || part === '..') return part;
    return part.split(':')[0].replace(/[. ]+$/, '');
  }).join('\\');
  return drive + rest;
}

/** Les écritures possibles du chemin demandé, avant résolution. */
function spellings(raw: string, ctx: GuardContext): string[] {
  const found = new Set<string>();
  const home = /^~(?=$|[\\/])/.test(raw) ? ctx.home + raw.slice(1) : raw;
  for (const text of new Set([raw, home])) {
    if (ctx.platform !== 'win32') {
      found.add(text);
      continue;
    }
    found.add(windowsForm(text));
    // Formes de Git Bash, Cygwin et WSL : « /c/x », « /cygdrive/c/x », « /mnt/c/x ».
    const unix = /^\/(?:cygdrive\/|mnt\/)?([A-Za-z])(?=\/|$)(.*)$/.exec(text);
    if (unix) found.add(windowsForm(`${unix[1]}:${unix[2] || '\\'}`));
  }
  return [...found];
}

const absolute = (text: string, ctx: GuardContext): string => {
  if (ctx.path.isAbsolute(text)) return text;
  return `${ctx.cwd}${ctx.path.sep}${text}`;
};

/**
 * Chemin physique : chaque élément est suivi dans l'ordre (un « .. » après un lien remonte depuis sa cible),
 * les liens brisés compris. Ce qui n'existe pas est gardé tel quel.
 */
export function physical(target: string, ctx: GuardContext): string {
  const { path } = ctx;
  const split = (p: string) => p.split(ctx.platform === 'win32' ? /[\\/]+/ : /\/+/).filter(Boolean);
  const root = path.parse(target).root || path.sep;
  let current = root;
  const todo = split(target.slice(root.length));
  let hops = 0;
  while (todo.length) {
    const part = todo.shift() as string;
    if (part === '.') continue;
    if (part === '..') {
      current = path.dirname(current);
      continue;
    }
    const next = path.join(current, part);
    if (ctx.kind(next) === 'link' && hops++ < MAX_HOPS) {
      const link = ctx.readlink(next).replace(/^\\\\\?\\(?=[A-Za-z]:)/, '').replace(/^\\\?\?\\(?=[A-Za-z]:)/, '');
      const full = path.isAbsolute(link) ? link : `${current}${path.sep}${link}`;
      const base = path.parse(full).root || path.sep;
      current = base;
      todo.unshift(...split(full.slice(base.length)));
      continue;
    }
    current = next;
  }
  return current;
}

/** Le plus long début existant est remplacé par son nom réel. */
function named(target: string, ctx: GuardContext): string {
  const rest: string[] = [];
  let current = target;
  for (let i = 0; i < 80; i++) {
    try {
      return ctx.path.join(ctx.realpath(current), ...rest);
    } catch {
      const parent = ctx.path.dirname(current);
      if (parent === current) return target;
      rest.unshift(current.slice(parent.length).replace(/^[\\/]+/, ''));
      current = parent;
    }
  }
  return target;
}

const attempt = (run: () => string): string | null => {
  try {
    return run();
  } catch {
    return null;
  }
};

/** Le chemin touche-t-il le vault ? Une panne de lecture du disque laisse le jugement au texte du chemin. */
export const touchesVault = (raw: string, ctx: GuardContext): boolean => locate(raw, ctx) !== null;

/**
 * Le chemin relatif au vault (séparateurs « / », « » pour la racine), ou null s'il est hors du vault.
 * Sous Windows et macOS, il est en minuscules : ces systèmes ne distinguent pas la casse.
 */
export function locate(raw: string, ctx: GuardContext): string | null {
  return locateAll(raw, ctx, true)[0] ?? null;
}

/** Toutes les formes du chemin dans le vault : écrite, liens suivis, nom réel. `first` : s'arrête à la première. */
export function locateAll(raw: string, ctx: GuardContext, first = false): string[] {
  const loose = ctx.platform === 'win32' || ctx.platform === 'darwin';
  const fold = (p: string) => {
    const trimmed = ctx.path.resolve(p).replace(/[\\/]+$/, '').normalize('NFC');
    return loose ? trimmed.toUpperCase().toLowerCase() : trimmed;
  };
  const roots = new Set<string>();
  for (const root of [ctx.vault, attempt(() => physical(ctx.vault, ctx)), attempt(() => named(ctx.vault, ctx))]) {
    if (root) roots.add(fold(root));
  }
  const inside = (p: string): string | null => {
    const key = fold(p);
    for (const root of roots) {
      if (key === root) return '';
      if (key.startsWith(`${root}${ctx.path.sep}`)) return key.slice(root.length + 1).split(ctx.path.sep).join('/');
    }
    return null;
  };
  const found = new Set<string>();
  for (const spelling of spellings(raw, ctx)) {
    const full = absolute(spelling, ctx);
    const lexical = ctx.path.resolve(full);
    const plain = inside(lexical);
    if (plain !== null) {
      found.add(plain);
      if (first) return [...found];
    }
    // Les deux lectures d'un « .. » : après avoir suivi les liens, ou simplifié d'abord.
    for (const start of [full, lexical]) {
      const real = attempt(() => physical(start, ctx));
      if (real === null) continue;
      for (const candidate of [real, attempt(() => named(real, ctx))]) {
        const hit = candidate === null ? null : inside(candidate);
        if (hit === null) continue;
        found.add(hit);
        if (first) return [...found];
      }
    }
  }
  return [...found];
}

export const denyReason = (script: string): string =>
  'Vaultimate: direct writes to this vault (notes, .obsidian, .vaultimate, .claude) are blocked. Drop a request instead: '
  + `write the JSON in a temporary file outside the vault, then run: node "${script}" request --file <that file>. `
  + `Format: node "${script}" help. Do not work around this with shell commands.`;

export const readDenyReason = (): string =>
  'Vaultimate: this note or folder is private to AI (ai: private). Do not read it, and do not work around this with shell commands '
  + 'or other tools. Ask the user if you need something from it.';

/** Outils de lecture que le verrou de lecture surveille. */
export const READ_TOOLS = ['Read', 'NotebookRead', 'Grep', 'Glob'];
export const READ_LOCK_MATCHER = READ_TOOLS.join('|');

export interface Privacy {
  /** Règles de dossiers (copie de `.vaultimate/agent.json`). */
  rules: FolderRule[];
  /** Le début d'un fichier ordinaire du vault (chemin relatif), ou null (absent, dossier, illisible). */
  head(relative: string): string | null;
}

/** Refus de lecture pour une note ou un dossier privé, sinon null. */
function readLock(data: Record<string, unknown>, where: GuardContext, privacy: Privacy): string | null {
  const args = (data.tool_input && typeof data.tool_input === 'object' ? data.tool_input : {}) as Record<string, unknown>;
  const asked = PATH_FIELDS.map((field) => args[field]).filter((v): v is string => typeof v === 'string' && !!v);
  // Grep et Glob sans chemin cherchent dans le dossier courant.
  if (!asked.length && (data.tool_name === 'Grep' || data.tool_name === 'Glob')) asked.push(where.cwd);
  for (const raw of asked) {
    // Toutes les formes du chemin : un lien vers une note privée est refusé comme la note.
    for (const relative of locateAll(raw, where)) {
      if (relative === '') continue;
      if (resolveLevel(relative, null, privacy.rules).level === 'private') return denyOutput(readDenyReason());
      if (noteLevel(privacy.head(relative)).level === 'private') return denyOutput(readDenyReason());
    }
  }
  return null;
}

/**
 * La réponse à écrire sur la sortie, ou null : aucun avis, le déroulement normal continue. `privacy` : active
 * le verrou de lecture (sans lui, les outils de lecture ne sont jamais refusés).
 */
export function guardAnswer(input: unknown, ctx: Omit<GuardContext, 'cwd'> & { cwd: string }, script: string, privacy?: Privacy): string | null {
  if (!input || typeof input !== 'object') return null;
  const data = input as Record<string, unknown>;
  if (data.hook_event_name !== 'PreToolUse' || typeof data.tool_name !== 'string') return null;
  const where = { ...ctx, cwd: typeof data.cwd === 'string' && data.cwd ? data.cwd : ctx.cwd };
  if (READ_TOOLS.includes(data.tool_name)) return privacy ? readLock(data, where, privacy) : null;
  if (!GUARDED_TOOLS.includes(data.tool_name)) return null;
  const args = (data.tool_input && typeof data.tool_input === 'object' ? data.tool_input : {}) as Record<string, unknown>;
  const hit = PATH_FIELDS.some((field) => {
    const value = args[field];
    return typeof value === 'string' && !!value && touchesVault(value, where);
  });
  return hit ? denyOutput(denyReason(script)) : null;
}

export const denyOutput = (reason: string): string => JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
});
