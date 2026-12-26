/**
 * Ce qu'une note contient et qu'un outil de ménage ne touche pas : propriétés, code et commentaires, liens et
 * adresses. Ici le doute va dans l'autre sens que pour `core/agent/inert` : ce qui ressemble à du code ou à un
 * lien est tenu pour tel, et une note dont le découpage est douteux est laissée entière. Pur.
 */
import { frontmatterEnd, maskBlocks, maskInline } from '../care/links';

export const PROPS = 1;
export const CODE = 2;
export const LINK = 4;

export interface Zones {
  /** Un masque de bits par caractère. */
  flags: Uint8Array;
  /** Longueur du bloc de propriétés. */
  head: number;
  /** Découpage douteux : fins de ligne anciennes, bloc de code que l'analyse ne reconnaît pas. */
  doubt: boolean;
}

const CONTAINERS = /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t]|\[[ xX]\][ \t]|\[\^[^\]\n]*\]:)*/;
/** Balise ou instruction entre chevrons, guillemets compris. */
const TAG = /<[A-Za-z/!?%](?:"[^"]*"|'[^']*'|[^<>"'])*>/g;
/** Toutes les répétitions sont bornées ou arrêtées par un délimiteur : pas de recherche quadratique. */
const LINKS: RegExp[] = [
  /!?\[\[[^\n]{0,1000}?\]\]/g,
  // Texte ou adresse d'un lien Markdown, même coupés sur plusieurs lignes.
  /!?\[(?:[^[\]]|\[[^[\]]{0,500}\]){0,1000}\]\((?:[^()]|\([^()\n]{0,500}\)){0,2000}\)/g,
  /^[ \t>]{0,6}\[[^\]\n]+\]:.*$/gm,
  /!?\[[^[\]\n]{0,1000}\]\[[^[\]\n]{0,1000}\]/g,
  /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,30}:\/\/[^\s<>\0]*/gi,
  /\b(?:www\.|mailto:|tel:|data:|obsidian:)[^\s<>\0]+/gi,
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}.-]{1,253}\.\p{L}{2,24}/gu,
  // Un domaine sans « http » (« exemple.com/page ») : dans le doute, « mot.suite » est tenu pour une adresse.
  /(?<![\p{L}\p{N}.@-])(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,24}(?![\p{L}\p{N}])(?::\d{1,5})?(?:[/?#][^\s<>\0]*)?/gu,
];

export function zonesOf(content: string): Zones {
  const flags = new Uint8Array(content.length);
  const head = frontmatterEnd(content);
  flags.fill(PROPS, 0, head);
  const paint = (from: number, to: number, bit: number) => {
    for (let i = from; i < to; i++) flags[i] |= bit;
  };
  let doubt = /\0|\r(?!\n)|[\u0085\u2028\u2029]/.test(content);
  const chars = content.split('');
  if (maskBlocks(content, chars, head)) doubt = true;
  // Un début de bloc de code que l'analyse n'a pas reconnu (liste dans une citation…) : la note est laissée.
  let offset = 0;
  for (const line of content.split('\n')) {
    if (offset >= head) {
      const at = (CONTAINERS.exec(line) as RegExpExecArray)[0].length;
      const fence = /^(?:`{3,}(?=[^`]*\r?$)|~{3,})/.test(line.slice(at));
      if (fence && chars[offset + at] !== '\0') doubt = true;
    }
    offset += line.length + 1;
  }
  maskInline(chars, head);
  for (let i = head; i < chars.length; i++) if (chars[i] === '\0') flags[i] |= CODE;
  const masked = chars.join('');
  const each = (pattern: RegExp, bit: number) => {
    pattern.lastIndex = 0;
    let found: RegExpExecArray | null;
    while ((found = pattern.exec(masked))) {
      if (found.index >= head) paint(found.index, found.index + found[0].length, bit);
      if (!found[0]) pattern.lastIndex++;
    }
  };
  // Formules en ligne.
  each(/(?<![\\$])\$(?=[^\s$])[^$\n]*?(?<=[^\s\\])\$(?![\d$])/g, CODE);
  each(TAG, CODE);
  for (const pattern of LINKS) each(pattern, LINK);
  // Un lien commencé et non reconnu : le reste de sa ligne est tenu pour un lien.
  for (const opener of [/\[\[/g, /\]\(/g]) {
    let found: RegExpExecArray | null;
    while ((found = opener.exec(masked))) {
      if (found.index < head || flags[found.index] & LINK) continue;
      const eol = masked.indexOf('\n', found.index);
      paint(found.index, eol < 0 ? masked.length : eol, LINK);
    }
  }
  return { flags, head, doubt };
}
