/**
 * Mots-clés de notes hub : réglage de l'utilisateur, lecture hostile, comparaison sans casse ni accents.
 * Une note dont le nom contient un de ces mots (mot entier, ou expression entière) est un hub : les soins
 * n'y touchent pas. Aucun numéro de tri n'est exigé. Aucune dépendance à Obsidian.
 */

/** Liste par défaut, utilisée tant que l'utilisateur n'a rien saisi. */
export const DEFAULT_HUB_NAMES: readonly string[] = ['index', 'accueil', 'home', 'moc', 'hub', 'tableau de bord', 'dashboard', 'sommaire'];

export const MAX_HUB_NAMES = 100;
export const MAX_HUB_LENGTH = 60;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// eslint-disable-next-line no-control-regex
const CONTROL = new RegExp(`[\\x00-\\x1f\\x7f${String.fromCharCode(0x2028, 0x2029)}]`);

/** Forme comparable : NFC, sans accents, minuscules, apostrophes unifiées, espaces réduits. */
export const foldHubText = (text: string): string =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Un mot-clé valable : une ligne, borné, avec au moins une lettre ou un chiffre, sans caractère interdit
 * dans un nom de fichier (il ne pourrait jamais se trouver dans un nom de note).
 */
export const validHubName = (word: string): boolean =>
  !!word && word === word.trim() && word.length <= MAX_HUB_LENGTH && !CONTROL.test(word)
  && !/[\\/:*?"<>|[\]#^]/.test(word) && /[\p{L}\p{N}]/u.test(word) && !FORBIDDEN_KEYS.has(foldHubText(word));

/** Relit une liste enregistrée sans faire confiance à son contenu : entrées invalides ou doubles ignorées. */
export function cleanHubNames(raw: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(raw)) return out;
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_HUB_NAMES) break;
    if (typeof item !== 'string') continue;
    const word = item.trim();
    const key = foldHubText(word);
    if (validHubName(word) && !seen.has(key)) {
      seen.add(key);
      out.push(word);
    }
  }
  return out;
}

export interface ParsedHubNames {
  names: string[];
  /** Lignes refusées, telles qu'écrites (jamais corrigées en silence). */
  invalid: string[];
  /** Mots écrits deux fois (la première occurrence est gardée). */
  duplicates: string[];
}

/** Un mot-clé par ligne (une virgule sépare aussi). Les lignes vides sont ignorées. */
export function parseHubNames(text: string): ParsedHubNames {
  const names: string[] = [];
  const invalid: string[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    for (const part of line.split(',')) {
      const word = part.trim();
      if (!word) continue;
      if (!validHubName(word) || names.length >= MAX_HUB_NAMES) {
        invalid.push(word);
        continue;
      }
      const key = foldHubText(word);
      if (seen.has(key)) duplicates.push(word);
      else {
        seen.add(key);
        names.push(word);
      }
    }
  }
  return { names, invalid, duplicates };
}

/** Texte du réglage : un mot-clé par ligne, dans l'ordre saisi. */
export const formatHubNames = (names: readonly string[] | undefined): string => (names ?? DEFAULT_HUB_NAMES).join('\n');

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Comparateur compilé une fois : le nom contient-il un mot-clé, mot entier ? Sans liste, la liste par défaut. */
export function hubMatcher(names?: readonly string[]): (name: string) => boolean {
  const words = [...new Set((names && names.length ? names : DEFAULT_HUB_NAMES).map(foldHubText).filter(Boolean))];
  if (!words.length) return () => false;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`, 'u');
  return (name) => pattern.test(foldHubText(name));
}
