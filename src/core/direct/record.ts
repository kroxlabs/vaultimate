/**
 * Ce que le connecteur garde d'un événement d'un hook de Claude Code. Pur : utilisé par le script du
 * connecteur (généré à partir de ce fichier) et par les tests. Le même détecteur de secrets que le plugin
 * (`core/secrets`) est compilé dans le script : il n'y en a pas deux.
 *
 * Liste blanche : rien n'est recopié de l'entrée en dehors des champs construits ici. Jamais de contenu
 * de fichier, de sortie d'outil, de demande de l'utilisateur, d'URL ni d'argument de commande.
 */
import { MASK, redact } from '../secrets';

export type Where = 'vault' | 'project' | 'outside';
export type SaidKind = 'step' | 'why' | 'done';
export interface FileRef { p: string; w: Where }
export interface Said { k: SaidKind; x: string }

export interface LogRecord {
  v: 1;
  /** Millisecondes depuis 1970. */
  t: number;
  /** Début de l'identifiant de session. */
  s: string;
  e: 'tool' | 'say' | 'stop';
  /** Vient d'un sous-agent. */
  sub?: true;
  /**
   * L'agent : « claude-code » pour la session principale, sinon le type du sous-agent donné par Claude Code
   * (`agent_type`, par exemple « Explore »). Absent dans les lignes écrites avant ce champ.
   */
  ag?: string;
  tool?: string;
  ok?: boolean;
  files?: FileRef[];
  /** Motif de recherche, masqué et borné. */
  q?: string;
  /** Nom du programme et au plus une sous-commande connue ; « ? » sinon. */
  cmd?: string;
  said?: Said[];
}

export const MAX_TEXT = 240;
export const MAIN_AGENT = 'claude-code';
/** Un nom d'agent sûr : lettres, chiffres et « _ . : - », borné. Autre chose est écarté. */
export const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,59}$/;
export const agentName = (raw: unknown): string | null => (typeof raw === 'string' && AGENT_NAME.test(raw) ? raw : null);
export const MAX_PATH = 240;
export const MAX_QUERY = 80;
export const MAX_SAID = 12;
/** Au-delà, un texte n'est pas examiné. */
const MAX_SCANNED = 8000;

/** Sous-ensemble du module `path` de Node : `path.win32`, `path.posix` ou celui du système. */
export interface PathTools {
  resolve(...parts: string[]): string;
  relative(from: string, to: string): string;
  isAbsolute(path: string): boolean;
  basename(path: string): string;
  sep: string;
}

export interface RecordContext {
  /** Racine du vault : le dossier qui contient « .vaultimate ». */
  vault: string;
  /** Racine du projet où l'agent a démarré, si elle est connue. */
  project: string;
  home: string;
  path: PathTools;
  now: number;
  /** Nom de l'IA principale quand ce n'est pas Claude Code. */
  agent?: string;
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g;
const URLS = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s"'`<>]*|\bwww\.[^\s"'`<>]+/gi;
const EMAILS = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,120}\.[A-Za-z]{2,12}/g;
const USER_FOLDER = /(?:[A-Za-z]:)?(?:[\\/]{1,2}[A-Za-z])?[\\/]{1,2}(?:Users|home)[\\/]{1,2}[^\\/\s"'`]+/gi;
const ASSIGNED = /(password|passwd|passphrase|pwd|mdp|mot de passe|secret|token|api[ _-]?key|apikey|bearer|authorization|cl[ée] api)(["'`]?(?:[ \t]*[:=：][ \t]*|[ \t]+(?=[^\s"'`]*\d))["'`]?)([^\s"'`]+)/gi;
const LONG = /[A-Za-z0-9_+=-]{20,}/g;
/** Une longue suite mêlant lettres et chiffres sans coupure ressemble à un jeton, pas à un mot. */
const opaque = (word: string): boolean => word.split(/[-_]/).some((part) => part.length >= 16 && /\d/.test(part) && /[A-Za-z]/.test(part));

const cut = (text: string, max: number): string => {
  if (text.length <= max) return text;
  // Jamais au milieu d'une paire de substitution.
  const end = /[\ud800-\udbff]/.test(text[max - 2]) ? max - 2 : max - 1;
  return `${text.slice(0, end)}…`;
};

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Remplace le dossier personnel, quelle que soit l'écriture de ses séparateurs. */
function hideHome(text: string, home: string): string {
  let out = text;
  if (home.length > 3) out = out.replace(new RegExp(home.split(/[\\/]+/).map(escaped).join('[\\\\/]+'), 'gi'), '~');
  return out.replace(USER_FOLDER, '~');
}

/**
 * Texte libre (déclaration, motif de recherche) : plus sévère que le masquage des notes. Le découpage
 * vient après le masquage, pour qu'aucun début de secret ne passe sous les seuils de détection.
 */
export function cleanText(raw: unknown, home = '', max = MAX_TEXT): string {
  if (typeof raw !== 'string') return '';
  let text = redact(raw.slice(0, MAX_SCANNED)).replace(CONTROL, ' ');
  text = hideHome(text.replace(URLS, '(url)').replace(EMAILS, '(email)'), home);
  text = text.replace(ASSIGNED, (_all, name: string, between: string) => `${name}${between}${MASK}`);
  text = text.replace(LONG, (word) => (opaque(word) ? MASK : word));
  return cut(text.replace(/\s+/g, ' ').trim(), max);
}

/** Un nom de fichier doit rester reconnaissable : seules les formes de secrets connues sont masquées. */
const cleanName = (raw: string): string => cut(redact(raw.slice(0, 1000)).replace(CONTROL, ' '), MAX_PATH);

function within(path: PathTools, root: string, target: string): string | null {
  const rel = path.relative(root, target);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

/**
 * Chemin relatif au vault, sinon au projet, sinon le seul nom du fichier. Un projet qui est le dossier
 * personnel ou un de ses parents ne compte pas : un chemin relatif y contiendrait le nom d'utilisateur.
 */
export function fileRef(raw: unknown, cwd: string, ctx: RecordContext): FileRef | null {
  if (typeof raw !== 'string' || !raw || raw.length > 4000) return null;
  const { path } = ctx;
  const expanded = /^~(?=$|[\\/])/.test(raw) ? ctx.home + raw.slice(1) : raw;
  const target = path.resolve(cwd || ctx.project || ctx.vault, expanded);
  const homeOrAbove = (root: string) => !!ctx.home && (!path.relative(root, ctx.home) || within(path, root, ctx.home) !== null);
  const roots: [string, Where][] = [[ctx.vault, 'vault'], [ctx.project, 'project']];
  for (const [root, where] of roots) {
    if (!root || homeOrAbove(root)) continue;
    const rel = within(path, root, target);
    if (rel !== null) return { p: cleanName(rel.normalize('NFC')), w: where };
  }
  if (homeOrAbove(target)) return { p: '~', w: 'outside' };
  const name = path.basename(target);
  return name ? { p: cleanName(name.normalize('NFC')), w: 'outside' } : null;
}

const SUB: Record<string, string> = {
  git: 'add bisect blame branch checkout cherry-pick clone commit diff fetch grep init log merge mv pull push rebase reset restore revert rm show stash status switch tag worktree',
  npm: 'audit build ci exec init install link ls outdated publish run start test update version',
  pnpm: 'add audit build exec install run start test update', yarn: 'add audit build install run start test upgrade',
  bun: 'add build install run test', cargo: 'add bench build check clippy doc fmt run test update', go: 'build fmt get mod run test vet',
  docker: 'build compose exec images logs ps pull push run stop', gh: 'api auth issue pr release repo run workflow',
  pip: 'freeze install list show uninstall', pip3: 'freeze install list show uninstall', dotnet: 'build publish restore run test',
  uv: 'add lock pip run sync venv',
};
const PROGRAMS = new Set(('awk bash brew bun cargo cat cd chmod cmake cp curl deno diff docker dotnet du echo env eslint find gh git go gradle grep head jest jq '
  + 'kubectl ls make mkdir mvn mv node npm npx pip pip3 pnpm powershell prettier pwd pytest python python3 rg rm rmdir ruff rustc sed sh sort ssh swift tail tar '
  + 'terraform touch tsc uv vite vitest wc wget which xcodebuild yarn zip unzip zsh get-childitem get-content set-content add-content select-string remove-item '
  + 'new-item copy-item move-item rename-item test-path get-location set-location invoke-webrequest invoke-restmethod').split(' '));

/**
 * Seuls des mots d'une liste écrite ici sortent d'une commande : un programme inconnu, une affectation de
 * variable ou des guillemets donnent « ? ». Aucun argument, jamais.
 */
export function commandName(raw: unknown): string {
  if (typeof raw !== 'string') return '?';
  const [first = '', second = ''] = raw.slice(0, 400).trim().split(/\s+/);
  if (!/^[A-Za-z0-9_.\-\\/:]+$/.test(first)) return '?';
  const program = (first.split(/[\\/]/).pop() as string).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
  if (!PROGRAMS.has(program)) return '?';
  const known = Object.prototype.hasOwnProperty.call(SUB, program) ? SUB[program].split(' ') : [];
  return known.includes(second) ? `${program} ${second}` : program;
}

/** Relit un nom de commande déjà réduit (journal) : la même liste s'applique. */
export const readCommand = commandName;

/** « VA-STEP: … », « VA-WHY: … », « VA-DONE: … », seuls sur leur ligne (puce ou gras tolérés). */
const MARKER = /^ {0,3}(?:[-*+] +|> +)?(?:\*\*)?VA-(STEP|WHY|DONE)(?:\*\*)? ?[:：](?:\*\*)? *(\S.*)$/;

/** Ne garde que les lignes à marqueur : le reste du texte n'est jamais écrit. */
export function declarations(text: unknown, home = ''): Said[] {
  if (typeof text !== 'string' || !text.includes('VA-')) return [];
  // Une clé privée sur plusieurs lignes est masquée avant le découpage ; le nombre de lignes ne change pas.
  const lines = redact(text.slice(0, 200_000)).split(/\r?\n/);
  const out: Said[] = [];
  for (const line of lines) {
    const found = MARKER.exec(line);
    if (!found) continue;
    const x = cleanText(found[2], home);
    if (x) out.push({ k: found[1].toLowerCase() as SaidKind, x });
    if (out.length >= MAX_SAID) break;
  }
  return out;
}

const PATH_FIELDS = ['file_path', 'notebook_path', 'path'];
const COMMAND_TOOLS = ['Bash', 'PowerShell'];
const SEARCH_TOOLS = ['Glob', 'Grep'];
const FILE_TOOLS = ['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'NotebookRead', 'LS', ...SEARCH_TOOLS];

/** La ligne à ajouter au journal, ou null s'il n'y a rien à garder. */
export function buildRecord(input: unknown, ctx: RecordContext): LogRecord | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const data = input as Record<string, unknown>;
  const event = data.hook_event_name;
  const session = typeof data.session_id === 'string' ? data.session_id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) : '';
  const sub = typeof data.agent_id === 'string';
  const base = {
    v: 1 as const, t: ctx.now, s: session || '?', ...(sub ? { sub: true as const } : {}),
    ag: (sub ? agentName(data.agent_type) : null) ?? (sub ? 'subagent' : MAIN_AGENT),
  };
  if (event === 'MessageDisplay') {
    const said = declarations(data.delta, ctx.home);
    return said.length ? { ...base, e: 'say', said } : null;
  }
  if (event === 'Stop') {
    const said = declarations(data.last_assistant_message, ctx.home);
    return { ...base, e: 'stop', ...(said.length ? { said } : {}) };
  }
  if (event !== 'PostToolUse' && event !== 'PostToolUseFailure') return null;
  const tool = typeof data.tool_name === 'string' ? data.tool_name.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) : '';
  if (!tool) return null;
  const record: LogRecord = { ...base, e: 'tool', tool, ok: event === 'PostToolUse' };
  const args = (data.tool_input && typeof data.tool_input === 'object' ? data.tool_input : {}) as Record<string, unknown>;
  if (FILE_TOOLS.includes(tool)) {
    const cwd = typeof data.cwd === 'string' ? data.cwd : '';
    const files = PATH_FIELDS.map((field) => fileRef(args[field], cwd, ctx)).filter((f): f is FileRef => !!f).slice(0, 4);
    if (files.length) record.files = files;
  }
  if (SEARCH_TOOLS.includes(tool)) {
    const q = cleanText(args.pattern, ctx.home, MAX_QUERY);
    if (q) record.q = q;
  }
  if (COMMAND_TOOLS.includes(tool)) record.cmd = commandName(args.command);
  return record;
}
