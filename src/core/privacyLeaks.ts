/**
 * Fichiers générés par Vaultimate qui citent un dossier devenu privé : carte, résumés et Canvas de mémoire.
 * Seuls ces fichiers sont examinés, jamais les notes écrites par l'utilisateur.
 */
import { findBlock } from './prepare/block';

const GENERATED = /^---\r?\ntype: (vault-map|folder-summary)\r?\n/;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Une citation du dossier : nom entre accents graves, début de chemin, ou fin d'un nom de résumé. */
export function mentions(text: string, folders: string[]): boolean {
  return folders.some((folder) => {
    const name = escape(folder);
    return new RegExp(`\`${name}(?:\`|/)|(?:^|[\\[\`" ])${name}/| - ${name}(?: \\(\\d+\\))?(?:[\\]|"]|\\.md|$)`, 'imu').test(text);
  });
}

export const isGenerated = (content: string): boolean =>
  GENERATED.test(content.replace(/^﻿/, '')) && findBlock(content).kind === 'ok';

/** Le résumé d'un dossier privé lui-même : son titre le nomme. */
export function summaryOf(content: string, folders: string[]): string | null {
  if (!/^﻿?---\r?\ntype: folder-summary\r?\n/.test(content) || !isGenerated(content)) return null;
  const title = /^# .*$/m.exec(content)?.[0] ?? '';
  return folders.find((folder) => title.includes(`\`${folder}\``) || title.includes(`\`${folder}/`)) ?? null;
}

/** Retire les lignes qui citent un dossier privé, avec les lignes en retrait qui les détaillent. */
export function scrubText(content: string, folders: string[]): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const kept: string[] = [];
  let skipping = false;
  for (const line of content.split(/\r?\n/)) {
    if (skipping && /^\s+\S/.test(line)) continue;
    skipping = mentions(line, folders);
    if (!skipping) kept.push(line);
  }
  return kept.join(eol);
}

/** Retire d'un Canvas les cartes qui citent un dossier privé, et leurs liens ; null s'il n'y a rien à faire. */
export function scrubCanvas(content: string, folders: string[]): string | null {
  try {
    const data = JSON.parse(content) as {
      nodes?: { id?: string; text?: string; file?: string; label?: string }[];
      edges?: { fromNode?: string; toNode?: string }[];
    };
    const nodes = data.nodes ?? [];
    const gone = new Set(nodes.filter((n) => [n.text, n.file, n.label].some((v) => typeof v === 'string'
      && (mentions(v, folders) || folders.includes(v)))).map((n) => n.id));
    if (!gone.size) return null;
    return JSON.stringify({
      ...data,
      nodes: nodes.filter((n) => !gone.has(n.id)),
      edges: (data.edges ?? []).filter((e) => !gone.has(e.fromNode) && !gone.has(e.toNode)),
    }, null, '\t');
  } catch {
    return null;
  }
}
