/**
 * Paquet de contexte : un seul fichier Markdown reprenant des notes choisies. Pur, aucune écriture.
 * Chaque note est placée dans un bloc de code : Obsidian n'y lit ni lien ni tag, et le paquet porte une
 * propriété qui le retire du diagnostic et de la 3D. Les secrets reconnus sont masqués avant toute coupe.
 */
import { fill } from '../care/strings';
import { neutralize } from '../prepare/text';
import { countSecrets, redact } from '../secrets';
import type { Strings } from './strings';

export const PACK_FLAG = 'vaultimate-context';
export const MAX_PACK_NOTES = 60;
/** Au-delà, la note est coupée. */
export const MAX_NOTE_CHARS = 60_000;
/** Au-delà, les notes suivantes sont laissées de côté. */
export const MAX_PACK_CHARS = 400_000;
export const PREVIEW_CHARS = 1500;

export function isContextPack(content: string): boolean {
  const block = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(content);
  return !!block && block[1].split(/\r?\n/).some((line) => line.trimEnd() === `${PACK_FLAG}: true`);
}

const WIDE = /[぀-ヿ㐀-鿿가-힯＀-￯]/g;

/** Repère grossier : quatre caractères pour un token, un token par caractère chinois, japonais ou coréen. */
export function estimateTokens(text: string): number {
  const wide = (text.match(WIDE) ?? []).length;
  return Math.ceil((text.length - wide) / 4) + wide;
}

export interface PackSource { path: string; content: string }

export interface Pack {
  content: string;
  /** Notes reprises, dans l'ordre. */
  included: { path: string; tokens: number; secrets: number; cut: boolean }[];
  /** Notes laissées de côté faute de place. */
  omitted: string[];
  tokens: number;
  secrets: number;
}

/** Clôture plus longue que toutes celles que contient le texte. */
function fenceFor(text: string): string {
  let longest = 3;
  for (const run of text.match(/~{3,}/g) ?? []) longest = Math.max(longest, run.length);
  return '~'.repeat(longest + 1);
}

export function buildPack(sources: PackSource[], date: string, s: Strings): Pack {
  const included: Pack['included'] = [];
  const omitted: string[] = [];
  const parts: string[] = [];
  let size = 0;
  for (const source of sources) {
    // Masquer d'abord, couper ensuite : un secret coupé en deux ne serait plus reconnu.
    const secrets = countSecrets(source.content);
    let text = redact(source.content).replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    const cut = text.length > MAX_NOTE_CHARS;
    if (cut) text = text.slice(0, MAX_NOTE_CHARS).replace(/[\ud800-\udbff]$/, '');
    if (included.length >= MAX_PACK_NOTES || size + text.length > MAX_PACK_CHARS) {
      omitted.push(source.path);
      continue;
    }
    size += text.length;
    const fence = fenceFor(text);
    parts.push([
      `## ${included.length + 1}. \`${neutralize(redact(source.path), 240)}\``, '',
      ...(secrets ? [fill(s.packNoteMasked, { n: secrets }), ''] : []),
      `${fence}markdown`, text, fence,
      ...(cut ? ['', s.packNoteCut] : []),
    ].join('\n'));
    included.push({ path: source.path, tokens: estimateTokens(text), secrets, cut });
  }
  const masked = included.reduce((sum, n) => sum + n.secrets, 0);
  const content = `${[
    `---\n${PACK_FLAG}: true\n---`, '',
    `# ${s.packHeading}`, '',
    fill(s.packFileIntro, { date, n: included.length }), '',
    s.packData,
    ...(masked ? ['', fill(s.packFileMasked, { n: masked })] : []),
    ...(omitted.length ? ['', fill(s.packOmitted, { n: omitted.length })] : []),
    '', parts.join('\n\n'),
  ].join('\n')}\n`;
  return { content, included, omitted, tokens: estimateTokens(content), secrets: masked };
}

/** Premier nom libre : un paquet n'écrase jamais rien. */
export async function freePackPath(
  folder: string, base: string, exists: (path: string) => Promise<boolean>,
): Promise<string> {
  for (let i = 1; i < 1000; i++) {
    const path = `${folder}/${base}${i > 1 ? ` ${i}` : ''}.md`;
    if (!(await exists(path))) return path;
  }
  return `${folder}/${base} ${Date.now()}.md`;
}
