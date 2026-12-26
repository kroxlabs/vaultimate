/**
 * D'où vient chaque règle. Seules ces quatre-là s'appuient sur une source officielle (relevée le 01/12/2026) ;
 * toutes les autres sont des bonnes pratiques de Vaultimate, et le disent. Aucune requête : l'adresse est du
 * texte, ouverte seulement sur un clic.
 */
import type { Strings } from './strings';

export interface RuleSource { urls: string[]; key: keyof Strings }

export const RULE_SOURCES: Record<string, RuleSource> = {
  'agent-file': { urls: ['https://agents.md/', 'https://code.claude.com/docs/en/memory'], key: 'src_agent_file' },
  'agent-length': { urls: ['https://code.claude.com/docs/en/memory'], key: 'src_agent_length' },
  'link-chars': { urls: ['https://obsidian.md/help/links'], key: 'src_link_chars' },
  'old-properties': { urls: ['https://obsidian.md/help/properties'], key: 'src_old_properties' },
};

/** Le socle : toujours contrôlé, quels que soient les réglages. Les autres règles se règlent. */
export const CORE_RULES: ReadonlySet<string> = new Set(['broken-links', 'agent-file', 'agent-import', 'private-leak', 'entry-note']);
