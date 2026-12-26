/**
 * Chemins venus d'un agent : des entrées hostiles. Validation stricte (refus plutôt que correction),
 * comparaison insensible à la casse et à la forme Unicode, dossiers protégés et fichiers de consignes.
 * Pur : partagé par le plugin et le script de l'agent.
 */
import { inTemplates } from '../track/items';

export type PathProblem =
  | 'type' | 'too-long' | 'unicode' | 'chars' | 'absolute' | 'traversal' | 'hidden' | 'reserved' | 'short-name' | 'extension' | 'depth';

export const MAX_PATH_CHARS = 240;
export const MAX_DEPTH = 10;
const MAX_SEGMENT_BYTES = 200;

/** Contrôle, formats invisibles, demi-paires, usage privé, non attribués, séparateurs de ligne. */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;
/** Un espace autre que l'espace ordinaire : Obsidian et Windows ne les traitent pas pareil. */
const ODD_SPACE = /(?! )\p{Zs}/u;
/** Interdits par Windows, iOS ou les liens d'Obsidian. « : » couvre les lecteurs et les flux NTFS. */
const FORBIDDEN = /[\\:*?"<>|#^[\]]/;
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$|clock\$)$/;

/** Clé de comparaison : sans casse (repli complet) et en NFC. */
export const pathKey = (path: string): string => path.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');

/**
 * Le chemin est-il acceptable pour une demande ? Rend la raison du refus, sinon null.
 * Rien n'est corrigé : un chemin douteux est refusé.
 */
export function pathProblem(raw: unknown, extensions: RegExp = /^.+\.(md|canvas)$/): PathProblem | null {
  if (typeof raw !== 'string' || !raw) return 'type';
  if (raw.length > MAX_PATH_CHARS) return 'too-long';
  if (INVISIBLE.test(raw) || ODD_SPACE.test(raw)) return 'chars';
  if (raw !== raw.normalize('NFC')) return 'unicode';
  if (raw.startsWith('/') || raw.startsWith('\\') || /^[A-Za-z]:/.test(raw) || raw.startsWith('~')) return 'absolute';
  if (FORBIDDEN.test(raw)) return 'chars';
  const parts = raw.split('/');
  if (parts.length > MAX_DEPTH) return 'depth';
  for (const [i, part] of parts.entries()) {
    if (part === '' || part === '.' || part === '..') return 'traversal';
    // Couvre .obsidian, .claude, .vaultimate, .git, .trash et tout dossier caché, quelle que soit la casse.
    if (part.startsWith('.')) return 'hidden';
    // Windows retire les points et les espaces de fin : « .obsidian. » désignerait un autre dossier.
    if (part.startsWith(' ') || part.endsWith(' ') || part.endsWith('.')) return 'chars';
    if (RESERVED.test(part.split('.')[0].trimEnd().toLowerCase())) return 'reserved';
    // Nom court de Windows (« OBSIDI~1 ») : il peut désigner un dossier caché.
    if (/~\d/.test(part)) return 'short-name';
    if (new TextEncoder().encode(part).length > MAX_SEGMENT_BYTES) return 'too-long';
    if (i < parts.length - 1 && /\.(md|canvas)$/i.test(part)) return 'extension';
  }
  const name = parts[parts.length - 1];
  return extensions.test(name) ? null : 'extension';
}

export const isHiddenPath = (path: string): boolean => path.split(/[\\/]/).some((part) => part.startsWith('.'));

/** Dossiers (ou fichiers) d'une liste de réglages, comparés sans casse ni forme Unicode. */
export function folderMatcher(folders: string[]): (path: string) => boolean {
  const keys = folders.map((f) => pathKey(String(f).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))).filter(Boolean);
  return (path) => {
    const key = pathKey(path);
    return keys.some((f) => key === f || key.startsWith(`${f}/`));
  };
}

/** Fichiers que des agents chargent comme des consignes. « MEMORY.md » en fait partie. */
const INSTRUCTION_FILES = new Set([
  'agents.md', 'agents.override.md', 'claude.md', 'claude.local.md', 'gemini.md', 'memory.md', 'skill.md', 'copilot-instructions.md',
  'conventions.md',
]);
/** « Règles », « consignes », « instructions », « conventions » : en, fr, es, de, it, pt, en mot entier, où qu'il soit. */
const RULE_LATIN = new RegExp('(?<!\\p{L})(?:' + [
  'r[eè]gles?', 'consignes?', 'rules?', 'instructions?', 'guidelines?', 'conventions',
  'reglas?', 'instrucci[oó]n(?:es)?', 'normas', 'pautas', 'convenciones', 'directrices',
  'regel(?:n|werk)?', 'anweisung(?:en)?', 'richtlinien?', 'konventionen', 'vorgaben',
  'regole', 'regola', 'istruzion[ei]', 'convenzioni', 'linee[ _-]guida',
  'regras?', 'instru[cç](?:ão|ões|ao|oes)', 'diretrizes', 'conven[cç][oõ]es',
].join('|') + ')(?!\\p{L})', 'iu');
/** Chinois et japonais : sans séparation des mots, le terme suffit. */
const RULE_WIDE = /规则|規則|指令|指南|规范|守则|约定|ルール|指示|指針|ガイドライン|規約/;

/** Consignes de l'IA ou règles du vault, d'après le seul chemin. */
export function isInstructionPath(path: string): boolean {
  const parts = path.normalize('NFC').split('/');
  const name = parts[parts.length - 1].toLowerCase();
  if (INSTRUCTION_FILES.has(name)) return true;
  return parts.some((part) => {
    const word = part.replace(/\.(md|canvas)$/i, '');
    return RULE_LATIN.test(word) || RULE_WIDE.test(word);
  });
}

/** Un modèle est recopié dans de futures notes : y écrire demande un accord. */
export const isTemplatePath = (path: string): boolean => inTemplates(path);
