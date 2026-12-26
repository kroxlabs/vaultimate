/** Diagnostic du vault par règles fixes. Aucune dépendance à Obsidian, aucune IA, aucune écriture. */
import { inBackups } from './backup';
import { inExports } from './share/files';
import { missingImports } from './agentFiles';
import { deriveSummary, findability } from './ai/ready';
import { foldersOf, guarded, isInside as insideFolder, privateFolders } from './private';
import { mentions } from './privacyLeaks';
import { fill } from './care/strings';
import { isDefaultName, isEntryName, isPivotNote, isTemplateFolder } from './names';
import type { NoteMeta } from './track/items';
import { FR, Strings } from './strings';
import { CORE_RULES } from './tidy/rules';

export interface NoteInfo {
  /** Propriétés de suivi, présentes seulement sur les notes qui en ont. */
  meta?: NoteMeta;
  path: string;
  /** Nom sans extension. */
  name: string;
  /** Chemins des notes ou fichiers atteints par ses liens. */
  links: string[];
  /** Cibles de liens introuvables, une entrée par occurrence. */
  unresolved: string[];
  hasProperties: boolean;
  /** Paquet de contexte créé par Vaultimate : une copie, hors diagnostic et hors 3D. */
  pack?: true;
  /** Texte sans le bloc de propriétés. */
  body: string;
  /** Nombre total de lignes du fichier. */
  lines: number;
  /** Date de dernière modification (ms). Facultative : elle n'entre jamais dans le diagnostic. */
  mtime?: number;
  ctime?: number;
  /** Tags sans « # », seulement sur les notes qui en ont. Ils n'entrent pas dans le diagnostic. */
  tags?: string[];
  /** Propriétés abandonnées par Obsidian présentes dans la note. */
  legacy?: string[];
  /** Nom de la propriété de résumé, telle qu'elle est écrite, seulement si la note en a une. */
  summaryKey?: string;
  /** Note écrite et tenue à jour par Vaultimate (mémoire, carte, résumés, schémas traduits). */
  generated?: true;
}

export interface VaultSnapshot {
  notes: NoteInfo[];
  /** Chemins de tous les fichiers, pièces jointes comprises : un homonyme peut détourner un lien. */
  allFiles?: string[];
  folders: string[];
  /** Réglages lus dans la configuration ; null quand elle est illisible. */
  settings: { attachmentFolder: string; updateLinks: boolean } | null;
}

export type OrganId = 'brain' | 'immune' | 'veins' | 'skeleton' | 'skin';

export interface Finding {
  /** Note concernée, absente pour un constat sur le vault entier. */
  path?: string;
  text: string;
}

export interface RuleResult {
  id: string;
  organ: OrganId;
  label: string;
  /** Nombre d'éléments contrôlés et en défaut : le score est la part conforme. */
  checked: number;
  failed: number;
  findings: Finding[];
}

export interface Config {
  /** Règles désactivées. */
  off: string[];
  /** Dossiers ignorés par le contrôle. */
  excluded: string[];
  /** Dossiers privés ajoutés à la main, en plus de ceux reconnus à leur nom. */
  private?: string[];
  /** Dossiers reconnus comme privés que l'utilisateur a rendus visibles. */
  shared?: string[];
  /** Plafond de notes modifiées ou déplacées par passage d'application des soins (défaut : voir `DEFAULT_MAX_NOTES`). */
  maxNotes?: number;
  /** Nombre de sauvegardes gardées dans `.vaultimate/backups` (défaut : voir `DEFAULT_KEEP_BACKUPS`). */
  maxBackups?: number;
  /** Mots-clés de notes hub (nom de note les contenant : les soins n'y touchent pas). Absent : liste par défaut. */
  hubNames?: string[];
  /**
   * Règle de l'utilisateur : dossier racine -> valeur de « type » ajoutée aux notes sans propriétés de ce dossier.
   * Sans règle, aucune propriété n'est jamais ajoutée à une note existante. Voir `core/care/typeRules.ts`.
   */
  typeByFolder?: Record<string, string>;
}

/** Règles qui ne marquent pas les notes une à une (3D, listes de notes à corriger). */
export const SOFT_RULES: ReadonlySet<string> = new Set(['ai-summary', 'findable']);

export const DEFAULT_CONFIG: Config = { off: [], excluded: [] };

/** Catégories de règles. Les identifiants sont internes (écrits dans le journal) : jamais affichés. */
export const ORGAN_IDS: OrganId[] = ['brain', 'immune', 'veins', 'skeleton', 'skin'];

/** Catégorie de chaque règle, y compris quand elle est désactivée. */
export const RULE_CATEGORY: Record<string, OrganId> = {
  'agent-import': 'brain', 'private-leak': 'brain', 'ai-summary': 'brain', findable: 'brain',
  'broken-links': 'veins', orphans: 'veins', 'root-notes': 'skeleton', naming: 'skeleton', templates: 'skeleton',
  properties: 'immune', empty: 'immune', duplicates: 'immune', titles: 'immune',
  'link-chars': 'veins', 'old-properties': 'immune', 'agent-file': 'brain', 'agent-length': 'brain', 'entry-note': 'brain', attachments: 'skin', 'update-links': 'skin',
};

const AGENT_FILES = ['agents.md', 'claude.md'];
const MAX_AGENT_LINES = 200;

export const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const topFolder = (path: string): string => (path.includes('/') ? path.slice(0, path.indexOf('/')) : '');

const isAgentFile = (path: string) => AGENT_FILES.includes(path.toLowerCase().split('/').pop() as string);
const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

export interface Diagnosis {
  /** Chemins de toutes les notes du relevé, dossiers ignorés compris. */
  allPaths: string[];
  /** Notes retenues après les exclusions. */
  notes: NoteInfo[];
  rules: RuleResult[];
  /** null quand aucune règle de l'organe ne s'applique. */
  organs: Record<OrganId, number | null>;
  score: number | null;
  /** Constats par note. */
  byNote: Map<string, string[]>;
  linkCount: number;
}

export const ruleScore = (rule: RuleResult): number | null =>
  rule.checked === 0 ? null : Math.round((1 - rule.failed / rule.checked) * 100);

const average = (values: (number | null)[]): number | null => {
  const kept = values.filter((v): v is number => v !== null);
  return kept.length ? Math.round(kept.reduce((a, b) => a + b, 0) / kept.length) : null;
};

export function analyze(snapshot: VaultSnapshot, config: Config = DEFAULT_CONFIG, s: Strings = FR): Diagnosis {
  const excluded = guarded(config, snapshot).excluded;
  const notes = snapshot.notes.filter((n) => !n.pack && !inExports(n.path) && !inBackups(n.path) && !excluded.some((f) => insideFolder(n.path, f)));
  const templateFolders = snapshot.folders.filter((f) => isTemplateFolder(f.slice(f.lastIndexOf('/') + 1)));
  // Les modèles et les fichiers de consignes suivent d'autres conventions que les notes.
  const regular = notes.filter((n) => !isAgentFile(n.path) && !templateFolders.some((f) => isInside(n.path, f)));

  const incoming = new Set<string>();
  for (const note of snapshot.notes) for (const target of note.links) if (target !== note.path) incoming.add(target);

  const rules: RuleResult[] = [];
  const add = (id: string, organ: OrganId, label: string, checked: number, findings: Finding[], failed = findings.length) => {
    if (CORE_RULES.has(id) || !config.off.includes(id)) rules.push({ id, organ, label, checked, failed: Math.min(failed, checked), findings });
  };
  const perNote = (list: NoteInfo[], test: (n: NoteInfo) => string | null): Finding[] =>
    list.flatMap((n) => {
      const text = test(n);
      return text ? [{ path: n.path, text }] : [];
    });

  // Liens
  const linkTotal = regular.reduce((sum, n) => sum + n.links.length + n.unresolved.length, 0);
  const broken = regular.flatMap((n) => n.unresolved.map((target) => ({ path: n.path, text: fill(s.findBrokenLink, { target }) })));
  add('broken-links', 'veins', s.rule_broken_links, linkTotal, broken);
  add('orphans', 'veins', s.rule_orphans, regular.length,
    perNote(regular, (n) => (!n.links.length && !n.unresolved.length && !incoming.has(n.path) ? s.findOrphan : null)));

  add('link-chars', 'veins', s.rule_link_chars, regular.length,
    perNote(regular, (n) => (/[#|^:]|%%|\[\[|\]\]/.test(n.name) ? s.findLinkChars : null)));

  // Structure
  add('root-notes', 'skeleton', s.rule_root_notes, regular.length,
    perNote(regular, (n) => (!n.path.includes('/') && !isEntryName(n.name) && !isPivotNote(n.name) ? s.findRoot : null)));
  add('naming', 'skeleton', s.rule_naming, regular.length,
    perNote(regular, (n) => (isDefaultName(n.name) ? s.findNaming : null)));
  add('templates', 'skeleton', s.rule_templates, 1, templateFolders.length ? [] : [{ text: s.findTemplates }]);

  // Hygiène
  add('properties', 'immune', s.rule_properties, regular.length,
    perNote(regular, (n) => (n.hasProperties ? null : s.findProperties)));
  add('old-properties', 'immune', s.rule_old_properties, regular.length,
    perNote(regular, (n) => (n.legacy?.length ? fill(s.findOldProperties, { list: n.legacy.join(', ') }) : null)));
  add('empty', 'immune', s.rule_empty, regular.length, perNote(regular, (n) => (n.body.trim() ? null : s.findEmpty)));
  const groupBy = (key: (n: NoteInfo) => string) => {
    const groups = new Map<string, NoteInfo[]>();
    for (const n of regular) {
      const k = key(n);
      if (k) groups.set(k, [...(groups.get(k) ?? []), n]);
    }
    return [...groups.values()].filter((group) => group.length > 1);
  };
  const twins = (groups: NoteInfo[][], text: string): Finding[] =>
    groups.flatMap((group) => group.map((n) => ({ path: n.path, text: fill(text, { n: group.length }) })));
  add('duplicates', 'immune', s.rule_duplicates, regular.length, twins(groupBy((n) => n.body.replace(/\s+/g, ' ').trim()), s.findDuplicate));
  add('titles', 'immune', s.rule_titles, regular.length, twins(groupBy((n) => n.name.toLowerCase()), s.findTitle));

  // IA et mémoire
  const rootAgents = notes.filter((n) => !n.path.includes('/') && isAgentFile(n.path));
  add('agent-file', 'brain', s.rule_agent_file, 1,
    rootAgents.length ? [] : [{ text: s.findAgentFile }]);
  add('agent-length', 'brain', s.rule_agent_length, rootAgents.length,
    perNote(rootAgents, (n) => (n.lines > MAX_AGENT_LINES ? fill(s.findAgentLength, { n: n.lines, max: MAX_AGENT_LINES }) : null)));
  const everyPath = [...snapshot.notes.map((n) => n.path), ...(snapshot.allFiles ?? [])];
  add('agent-import', 'brain', s.rule_agent_import, rootAgents.length,
    perNote(rootAgents, (n) => {
      const missing = missingImports(n.body, everyPath);
      return missing.length ? fill(s.findAgentImport, { list: missing.join(', ') }) : null;
    }));
  const secret = privateFolders(foldersOf(snapshot), config);
  const generated = snapshot.notes.filter((n) => !isAgentFile(n.path) && /<!-- vaultimate:start -->/.test(n.body) && !excluded.some((f) => isInside(n.path, f)));
  add('private-leak', 'brain', s.rule_private_leak, secret.length ? generated.length : 0,
    secret.length ? perNote(generated, (n) => (mentions(n.body, secret) ? s.findPrivateLeak : null)) : []);
  const authored = regular.filter((n) => !n.generated && !/<!-- vaultimate:start -->/.test(n.body));
  add('ai-summary', 'brain', s.rule_ai_summary, authored.length,
    perNote(authored, (n) => (n.summaryKey || !deriveSummary(n.body) ? null : s.findAiSummary)));
  const probe = findability(authored.map((n) => ({ path: n.path, name: n.name, text: n.body })));
  add('findable', 'brain', s.rule_findable, probe.checked, probe.missed.map((path) => ({ path, text: s.findFindable })));
  add('entry-note', 'brain', s.rule_entry_note, 1,
    notes.some((n) => isEntryName(n.name)) ? [] : [{ text: s.findEntryNote }]);

  // Réglages du vault
  if (snapshot.settings) {
    add('attachments', 'skin', s.rule_attachments, 1,
      snapshot.settings.attachmentFolder && snapshot.settings.attachmentFolder !== '/'
        ? [] : [{ text: s.findAttachments }]);
    add('update-links', 'skin', s.rule_update_links, 1,
      snapshot.settings.updateLinks ? [] : [{ text: s.findUpdateLinks }]);
  }

  const organs = Object.fromEntries(
    ORGAN_IDS.map((id) => [id, average(rules.filter((r) => r.organ === id).map(ruleScore))]),
  ) as Record<OrganId, number | null>;

  const byNote = new Map<string, string[]>();
  // Les règles « prêt pour l'IA » comptent dans le score mais ne colorent pas chaque note : sinon presque tout le vault
  // apparaîtrait à corriger pour un simple résumé manquant.
  for (const rule of rules.filter((r) => !SOFT_RULES.has(r.id))) {
    for (const finding of rule.findings) {
      if (finding.path) byNote.set(finding.path, [...(byNote.get(finding.path) ?? []), finding.text]);
    }
  }

  return { allPaths: snapshot.notes.map((n) => n.path), notes, rules, organs, score: average(ORGAN_IDS.map((id) => organs[id])), byNote, linkCount: linkTotal };
}
