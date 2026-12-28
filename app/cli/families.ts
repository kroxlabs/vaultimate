/** Les outils donnés au modèle : toutes les familles pèsent lourd à chaque tour, donc on choisit. Mêmes familles que les droits (rights.ts, vérifié par un test). */
import type { ToolDef } from './loop';

export const FAMILIES: [string, string, RegExp][] = [
  ['memoire', 'Lire et proposer des notes', /^(vault_overview|ask|fact|explain|query|entity|kind_list|list_conflicts|search_notes|read_note|attachment_read|propose_edit|proposal_status)$|^memory_/],
  ['projet', 'Tâches et messages', /^(task|message|feature)_|^project_status$/],
  ['studio', 'Vidéos, affiches, contenus', /^(storyboard|video|poster|content|campaign|publish|template|marketing|audio|reference|media|marker|sfx|style|motion)_|^(studio_more|consignes_read|rush_check)$/],
  ['schemas', 'Schémas, rapports et méthodes', /^(schema|diagram|report|method|decision|review)_/],
  ['code', 'Lire le code du projet', /^(dev|worktree|claim|code)_|^project_(structure|describe)$/],
  ['perso', 'Tes outils', /^(user|mcp|tool)_/],
];
/** Toujours donnés : de quoi voir qui travaille et suivre les jobs. */
const ALWAYS = new Set(['team_plan', 'team_start', 'team_wait', 'team_step', 'team_finish', 'agent_list', 'list_spaces', 'ai_directory', 'job_list', 'job_create', 'job_update', 'task_result']);
export const DEFAULT_ON = ['memoire', 'projet', 'perso'];

export const familyOf = (tool: string): string => FAMILIES.find(([, , re]) => re.test(tool))?.[0] ?? '';
export const toolsFor = (all: ToolDef[], on: string[]): ToolDef[] => all.filter((t) => ALWAYS.has(t.name) || on.includes(familyOf(t.name)));
