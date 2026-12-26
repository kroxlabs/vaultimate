/** Bloc délimité : la seule partie d'un fichier existant que le plugin ajoute ou remplace. */

export const BLOCK_START = '<!-- vaultimate:start -->';
export const BLOCK_END = '<!-- vaultimate:end -->';

interface Scan {
  /** Contenu dont les lignes de blocs de code délimités sont vidées. */
  outsideFences: string;
  /** Rangs des lignes qui commencent dans un bloc de code ou un commentaire. */
  hidden: Set<number>;
  /** Un bloc de code ou un commentaire reste ouvert à la fin. */
  open: boolean;
}

function scan(content: string): Scan {
  const hidden = new Set<number>();
  const kept: string[] = [];
  let fence = '';
  let comment = false;
  content.replace(/^﻿/, '').split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    if (fence) {
      hidden.add(i);
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = '';
      kept.push('');
      return;
    }
    if (comment) hidden.add(i);
    else {
      const start = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line);
      if (start) {
        fence = start[1];
        hidden.add(i);
        kept.push('');
        return;
      }
    }
    kept.push(line);
    // Les marques de commentaire citées en code en ligne ne comptent pas.
    const text = comment ? line : line.replace(/(`+)[\s\S]*?\1/g, '');
    for (const token of text.match(/<!--|-->/g) ?? []) comment = token === '<!--';
  });
  return { outsideFences: kept.join('\n'), hidden, open: fence !== '' || comment };
}

export type BlockState =
  /** Aucun marqueur ; `open` interdit tout ajout en fin de fichier. */
  | { kind: 'none'; open: boolean }
  /** start et end encadrent le bloc, marqueurs compris. */
  | { kind: 'ok'; start: number; end: number }
  | { kind: 'broken' };

/** `name` désigne un second bloc, indépendant du bloc principal (« links » : les liens ajoutés depuis « Mon IA »). */
const marker = (name: string, edge: 'start' | 'end'): string => `<!-- vaultimate:${name ? `${name}:` : ''}${edge} -->`;

export function findBlock(content: string, name = ''): BlockState {
  const marks = [...content.matchAll(new RegExp(`<!--\\s*vaultimate:${name ? `${name}:` : ''}(start|end)\\s*-->`, 'g'))];
  const { hidden, open } = scan(content);
  if (!marks.length) return { kind: 'none', open };
  if (marks.length !== 2 || marks[0][0] !== marker(name, 'start') || marks[1][0] !== marker(name, 'end')) return { kind: 'broken' };
  for (const mark of marks) {
    const index = mark.index as number;
    // Chaque marqueur doit être seul sur sa ligne, hors code et hors autre commentaire.
    const before = content.slice(content.lastIndexOf('\n', index) + 1, index).replace(/^﻿/, '');
    const after = content.slice(index + mark[0].length).split('\n')[0];
    const row = content.slice(0, index).split('\n').length - 1;
    if (before !== '' || after.trim() !== '' || hidden.has(row)) return { kind: 'broken' };
  }
  return { kind: 'ok', start: marks[0].index as number, end: (marks[1].index as number) + marks[1][0].length };
}

/** Les lignes vides gardent le contenu hors des commentaires, que Claude Code retire. */
export const makeBlock = (inner: string, name = ''): string => `${marker(name, 'start')}\n\n${inner}\n\n${marker(name, 'end')}`;

const withEol = (text: string, content: string): string => (content.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text);

export function appendBlock(content: string, block: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const bare = content.replace(/^﻿/, '');
  const gap = !bare ? '' : /\n[ \t]*\r?\n$/.test(content) ? '' : content.endsWith('\n') ? eol : eol + eol;
  return content + gap + withEol(block, content) + eol;
}

export const replaceBlock = (content: string, start: number, end: number, block: string): string =>
  content.slice(0, start) + withEol(block, content) + content.slice(end);

/** Texte lu par Claude Code pour ses imports : hors code (en bloc et en ligne) et hors commentaires. */
export const importText = (content: string): string => scan(content).outsideFences
  .replace(/(`+)(?:(?!\n[ \t]*\n)[\s\S])*?\1/g, ' ')
  .replace(/<!--[\s\S]*?(-->|$)/g, ' ');

/** Vrai si le texte lu par Claude Code (hors code et commentaires) importe ce fichier. */
export function importsFile(content: string, name: string): boolean {
  const visible = importText(content);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\s)@(\\./)?${escaped}(?![\\w/-]|\\.\\w)`, 'i').test(visible);
}
