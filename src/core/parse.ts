/** Sépare le bloc de propriétés du texte d'une note. */
export function splitProperties(content: string): { hasProperties: boolean; body: string } {
  const text = content.replace(/^﻿/, '');
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n?---[ \t]*(\r?\n|$)/.exec(text);
  if (!match) return { hasProperties: false, body: text };
  return { hasProperties: match[1].trim().length > 0, body: text.slice(match[0].length) };
}

export const countLines = (content: string): number => (content ? content.replace(/\r?\n$/, '').split('\n').length : 0);

/** Noms abandonnés par Obsidian 1.4, plus reconnus par défaut depuis la 1.9. */
export const legacyProperties = (content: string): string[] => {
  const block = /^\ufeff?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(content)?.[1] ?? '';
  return ['tag', 'alias', 'cssclass'].filter((name) => new RegExp(`^${name}[ \\t]*:`, 'm').test(block));
};

const MAX_TAGS = 40;

/**
 * Tags d'une note, sans « # » : ceux du texte et ceux des propriétés, tels que le cache d'Obsidian les donne.
 * Une valeur inattendue est ignorée.
 */
export function noteTags(inline: unknown[], frontmatter: unknown): string[] {
  const found = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    const tag = value.trim().replace(/^#+/, '').replace(/\/+$/, '');
    if (tag && tag.length <= 100 && !/[\s,]/.test(tag) && found.size < MAX_TAGS) found.add(tag);
  };
  inline.forEach(add);
  const data = (frontmatter && typeof frontmatter === 'object' ? frontmatter : {}) as Record<string, unknown>;
  for (const key of ['tags', 'tag']) {
    const value = data[key];
    if (Array.isArray(value)) value.forEach(add);
    else if (typeof value === 'string') value.split(/[,\s]+/).forEach(add);
  }
  return [...found];
}
