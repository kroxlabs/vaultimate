/** Mise en forme et neutralisation des noms venus du vault. */
import { redact } from '../secrets';

export const MAX_NAME = 80;

/** Remplace les {clés} en une seule passe : une valeur insérée n'est jamais réinterprétée. */
export const fmt = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => (Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : all));

/** Coupe par points de code, sans casser une paire de substitution. */
const cut = (text: string, max: number): string => {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
};

/**
 * Rend un nom inoffensif : une seule ligne, sans caractère invisible, sans accent grave (il fermerait
 * le code en ligne), sans chevrons (commentaires et balises) ni arobase (import de fichier de Claude Code).
 */
export function neutralize(raw: string, max = MAX_NAME): string {
  const flat = raw
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/`/g, '\'')
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/@/g, '＠')
    .replace(/\s+/g, ' ')
    .trim();
  return cut(flat, max) || '?';
}

/** Nom présenté comme une donnée : code en ligne, que Markdown n'interprète pas. */
export const data = (raw: string, max = MAX_NAME): string => `\`${neutralize(redact(raw), max)}\``;

/** Partie de nom de fichier valable partout et utilisable dans un lien [[...]]. */
export function fileSafe(raw: string, fallback: string): string {
  const clean = neutralize(raw, 200)
    .replace(/[\\/:*?"|#^[\]＠‹›…]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(clean).slice(0, 40).join('').replace(/[. ]+$/, '') || fallback;
}

/** Ordre indépendant de la langue de l'appareil. */
export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Clé de comparaison des chemins : iOS et Windows ignorent la casse, iOS décompose les accents. */
export const pathKey = (path: string): string => path.normalize('NFC').toLowerCase();

export const byteLength = (text: string): number => new TextEncoder().encode(text).length;
