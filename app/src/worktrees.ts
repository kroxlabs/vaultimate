/** Worktrees par agent : noms, textes pour les agents. Pur ; git est piloté côté Rust. */
import { agentName } from './project';
export interface Wt { agent: string; path: string; branch: string; base: string; ahead: number; behind: number; dirty: number; changed: string[] }
export interface Created { path: string; branch: string; base: string; existed: boolean }
export const WT_TOOLS = ['worktree_create', 'worktree_list', 'worktree_sync'];
export interface Synced { agent: string; ok: boolean; msg: string }
/** Identité MCP → nom de dossier/branche sûr (« Claude Code 2.1 » → « claude-code »). */
export function wtName(client: string): string {
  const n = agentName(client).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return n || 'agent';
}
export const createdText = (c: Created): string => `${c.existed ? 'Your worktree already exists' : 'Worktree created'}.\nFolder: ${c.path}\nBranch: ${c.branch} (from ${c.base})\nWork ONLY in that folder (cd into it, and edit files there with absolute paths under it). Commit there when a piece is done. Do not edit the main project folder and do not merge: the user reviews and merges your branch in Vaultimate. Other agents have their own folders, so you will not collide; use claim_create only for shared files outside code.`;
export function listText(ws: Wt[]): string {
  if (!ws.length) return 'No agent worktree yet. Call worktree_create to get your own folder and branch.';
  return ws.map((w) => `${w.agent}: branch ${w.branch} · ${w.ahead} commit(s) ahead of ${w.base}, ${w.behind} behind · ${w.dirty} uncommitted file(s)${w.changed.length ? ` · changes: ${w.changed.slice(0, 15).join(', ')}${w.changed.length > 15 ? '…' : ''}` : ''}\n  folder: ${w.path}`).join('\n');
}
