/** Outils MCP de Vaultimate : purs (testables). Le moteur de faits répond ; rien n'est écrit, une modification n'est qu'une proposition. */
import { factsFor, slots, type Registry } from '../../src/core/facts/registry';
import { buildObj, objText, type Manifest } from './objects';
import { resolveEntity } from '../../src/core/facts/registry';
import { factsBlock } from '../../src/core/agent/ask';
import { factReport, explainReport, queryReport } from '../../src/core/agent/facts';
import { attachedNote } from './attach';

export interface Proposal { id: string; path: string; find: string; replace: string; reason: string; status: 'pending' | 'approved' | 'refused' | 'stale'; at: number; client: string }
export interface ToolCtx { /** Module « Faits » installé : le résumé parle alors des contradictions. */ facts?: boolean; manifests?: Manifest[]; /** Fichiers du vault qui ne sont pas des notes (chemin → taille), pour dire à l'IA ce qu'une note porte. */ attached?: Map<string, number>; reg: Registry; files: Map<string, string>; proposals: Proposal[]; client: string; now: number }
export interface ToolOut { text: string; isError: boolean }

const ok = (text: string): ToolOut => ({ text, isError: false });
const bad = (text: string): ToolOut => ({ text, isError: true });
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const MAX_NOTE = 60_000;

export function conflictsOf(reg: Registry): { label: string; folder: string; attr: string; values: { value: string; path: string; line: number }[] }[] {
  const out: ReturnType<typeof conflictsOf> = [];
  for (const e of reg.entities.values()) {
    if (!reg.bySubject.get(e.key)?.length) continue;
    for (const s of slots(factsFor(reg, e.key))) {
      if (!s.conflict.length) continue;
      out.push({ label: e.label, folder: e.folder || '(racine)', attr: s.current.attrLabel, values: [s.current, ...s.conflict].map((f) => ({ value: f.value, path: f.path, line: f.line })) });
    }
  }
  return out;
}

function overview(ctx: ToolCtx): string {
  const { reg, files } = ctx;
  const byFolder = new Map<string, number>();
  for (const e of reg.entities.values()) if (reg.bySubject.get(e.key)?.length) byFolder.set(e.folder || '(racine)', (byFolder.get(e.folder || '(racine)') ?? 0) + 1);
  const conf = ctx.facts ? conflictsOf(reg) : [];
  const lines = [`Vault: ${files.size} notes, ${reg.facts.length} written values, ${[...byFolder.values()].reduce((a, b) => a + b, 0)} named things.`, 'Folders (named things):', ...[...byFolder].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, n]) => `- ${k}: ${n}`)];
  if (!ctx.facts) lines.push('Use search_notes to find passages, then read_note.');
  else lines.push(conf.length ? `Conflicts: ${conf.length} (use list_conflicts). Only the user can settle them.` : 'Conflicts: none.');
  return lines.join('\n');
}

export function runTool(ctx: ToolCtx, tool: string, a: Record<string, unknown>): ToolOut {
  try {
    switch (tool) {
      case 'vault_overview': return ok(overview(ctx));
      case 'ask': {
        const q = str(a.question).trim();
        if (!q) return bad('question is required');
        const n = Math.min(12000, Math.max(600, Number(a.max_tokens) || 2200));
        return ok(factsBlock(ctx.reg, q, n) || 'No named thing of the vault is recognised in this question: no fact to give.');
      }
      case 'fact': return ok(factReport(ctx.reg, str(a.entity), str(a.attribute) || undefined).text);
      case 'explain': return ok(explainReport(ctx.reg, str(a.entity), str(a.attribute) || undefined).text);
      case 'query': {
        const where = Array.isArray(a.where) ? a.where.filter((x): x is string => typeof x === 'string') : [];
        return ok(queryReport(ctx.reg, { folder: str(a.folder) || undefined, where, select: str(a.select) || undefined, agg: str(a.agg) || undefined, limit: Math.min(200, Number(a.limit) || 50) }).text);
      }
      case 'entity': {
        const name = str(a.entity).trim(); if (!name) return bad('entity is required');
        const r = resolveEntity(ctx.reg, name);
        if (!r) return bad(`No entity named "${name}" in the vault. Try search_notes or ask.`);
        if ('ambiguous' in r) return bad(`"${name}" is ambiguous: ${r.ambiguous.map((e) => e.label).join(', ')}. Give the full name.`);
        const o = buildObj(ctx.reg, r, ctx.manifests ?? []);
        return ok(str(a.format) === 'json' ? JSON.stringify(o, null, 1) : objText(o));
      }
      case 'kind_list': {
        const ms = ctx.manifests ?? [];
        if (!ms.length) return ok('No type is defined: every folder is a plain folder. The user can define types in Vaultimate (Vault, Types).');
        return ok(ms.flatMap((m) => m.kinds.map((k) => `${k.label} [${m.id}/${k.id}] folder "${k.folder}": ${k.fields.map((f) => `${f.label} (${f.type ?? 'text'})`).join(', ') || 'no field'}`)).join('\n'));
      }
      case 'list_conflicts': {
        const c = conflictsOf(ctx.reg);
        return ok(c.length ? c.map((x) => `${x.label} (${x.folder}) · ${x.attr}:\n${x.values.map((v) => `  - ${v.value}  [${v.path}:${v.line}]`).join('\n')}`).join('\n') : 'No conflict.');
      }
      case 'read_note': {
        const p = str(a.path);
        const t = ctx.files.get(p);
        if (t === undefined) return bad(`No such note: ${p}`);
        const more = ctx.attached ? attachedNote(t, ctx.attached, p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') : '';
        return ok((t.length > MAX_NOTE ? `${t.slice(0, MAX_NOTE)}\n[cut: ${t.length - MAX_NOTE} more characters]` : t) + more);
      }
      case 'propose_edit': {
        const path = str(a.path); const find = str(a.find); const replace = str(a.replace); const reason = str(a.reason).trim();
        const t = ctx.files.get(path);
        if (t === undefined) return bad(`No such note: ${path}`);
        if (!find) return bad('find must not be empty');
        if (find === replace) return bad('find and replace are identical');
        if (!reason) return bad('reason is required: the user reads it');
        if (replace.length > 20_000) return bad('replace is too long');
        const n = t.split(find).length - 1;
        if (n === 0) return bad('find does not occur in the note (it may have changed: read it again)');
        if (n > 1) return bad(`find occurs ${n} times: add surrounding text so it occurs once`);
        if (ctx.proposals.filter((p) => p.status === 'pending').length >= 20) return bad('20 proposals are already waiting for the user');
        const id = `p${ctx.now.toString(36)}${ctx.proposals.length}`;
        ctx.proposals.unshift({ id, path, find, replace, reason, status: 'pending', at: ctx.now, client: ctx.client });
        return ok(`Proposal ${id} recorded. Nothing was written: the user must approve it in Vaultimate. Check it later with proposal_status.`);
      }
      case 'proposal_status': {
        const p = ctx.proposals.find((x) => x.id === str(a.id));
        return p ? ok(`${p.id}: ${p.status}`) : bad('unknown proposal');
      }
      default: return bad(`unknown tool: ${tool}`);
    }
  } catch (e) { return bad(`error: ${(e as Error).message}`); }
}
