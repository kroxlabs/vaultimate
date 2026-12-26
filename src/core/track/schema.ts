/**
 * Ce qui est écrit dans les notes. Les noms et les valeurs sont **stables et en anglais** : une équipe qui
 * affiche Vaultimate dans des langues différentes partage les mêmes notes. Seul l'affichage est traduit.
 */

export const TYPE_PROP = 'vaultimate';
export const PACK_PROP = 'vaultimate-pack';
export const TEAM_TYPE = 'team';

export type Field = 'status' | 'owner' | 'due' | 'priority' | 'project';
export const FIELDS: Field[] = ['status', 'owner', 'due', 'priority', 'project'];

export const WORKFLOWS = {
  work: ['todo', 'doing', 'blocked', 'done'],
  decision: ['proposed', 'accepted', 'replaced'],
  doc: ['draft', 'current', 'outdated'],
  content: ['idea', 'drafting', 'review', 'published'],
  contact: ['prospect', 'discussion', 'trial', 'customer', 'lost'],
  event: ['planned', 'done'],
  report: ['draft', 'sent'],
} as const;

export type Workflow = keyof typeof WORKFLOWS;
export type Status = (typeof WORKFLOWS)[Workflow][number];

/** Statuts pour lesquels une échéance passée n'est plus un retard. */
const CLOSED: Record<Workflow, string[]> = {
  work: ['done'], decision: ['accepted', 'replaced'], doc: ['current', 'outdated'], content: ['published'],
  contact: ['lost'], event: ['done'], report: ['sent'],
};

export const PRIORITIES = ['high', 'medium', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

export type PackId = 'projects' | 'docs' | 'marketing' | 'business';
export const PACK_IDS: PackId[] = ['projects', 'docs', 'marketing', 'business'];

export type TypeId =
  'project' | 'sprint' | 'task' | 'decision' | 'meeting'
  | 'page' | 'procedure' | 'spec' | 'techspec' | 'onboarding'
  | 'persona' | 'content' | 'campaign' | 'launch'
  | 'contact' | 'interview' | 'metric' | 'update';

export interface ItemType {
  pack: PackId;
  workflow: Workflow;
  /** L'élément peut être rattaché à un projet. */
  project: boolean;
  priority: boolean;
}

const t = (pack: PackId, workflow: Workflow, project = false, priority = false): ItemType => ({ pack, workflow, project, priority });

export const TYPES: Record<TypeId, ItemType> = {
  project: t('projects', 'work', false, true), sprint: t('projects', 'work', true), task: t('projects', 'work', true, true),
  decision: t('projects', 'decision', true), meeting: t('projects', 'event', true),
  page: t('docs', 'doc'), procedure: t('docs', 'doc'), spec: t('docs', 'doc', true), techspec: t('docs', 'doc', true),
  onboarding: t('docs', 'work'),
  persona: t('marketing', 'doc'), content: t('marketing', 'content', true), campaign: t('marketing', 'work', true, true),
  launch: t('marketing', 'work', true, true),
  contact: t('business', 'contact', false, true), interview: t('business', 'event'), metric: t('business', 'doc'),
  update: t('business', 'report'),
};

export const TYPE_IDS = Object.keys(TYPES) as TypeId[];
export const isType = (value: string): value is TypeId => Object.prototype.hasOwnProperty.call(TYPES, value);

export const statusesOf = (type: string): readonly string[] => (isType(type) ? WORKFLOWS[TYPES[type].workflow] : []);
export const isClosed = (type: string, status: string): boolean => isType(type) && CLOSED[TYPES[type].workflow].includes(status);

/** Propriétés qu'un type écrit, dans l'ordre des modèles. */
export const fieldsOf = (type: TypeId): Field[] =>
  FIELDS.filter((f) => (f !== 'priority' || TYPES[type].priority) && (f !== 'project' || TYPES[type].project));
