/** Correction d'un conflit : quelles lignes réécrire pour que les notes disent la même valeur. Pur, sans disque. */
import type { Change } from '../../src/core/changes';
import type { Fact } from '../../src/core/facts/registry';

export interface Fix { path: string; line: number; before: string; after: string }
export interface Blocked { fact: Fact; why: string }
export interface Plan { changes: Change[]; fixes: Fix[]; blocked: Blocked[] }

/** Réécrit la valeur de chaque fait `wrong` sur sa ligne, par `value`. Une ligne où la valeur n'apparaît pas telle quelle n'est jamais devinée. */
export function planFix(files: Map<string, string>, wrong: Fact[], value: string, label: string): Plan {
  const fixes: Fix[] = [];
  const blocked: Blocked[] = [];
  const byPath = new Map<string, Fact[]>();
  for (const f of wrong) byPath.set(f.path, [...(byPath.get(f.path) ?? []), f]);
  const changes: Change[] = [];
  const target = value.trim();
  if (!target) return { changes, fixes, blocked: wrong.map((fact) => ({ fact, why: 'valeur vide' })) };
  for (const [path, facts] of byPath) {
    const before = files.get(path);
    if (before === undefined) { facts.forEach((fact) => blocked.push({ fact, why: 'note introuvable' })); continue; }
    const lines = before.split('\n');
    let changed = false;
    for (const f of facts) {
      const text = lines[f.line - 1];
      const found = text === undefined ? null : written(text, f.value);
      if (text === undefined || !found) { blocked.push({ fact: f, why: 'la valeur n\'est pas écrite telle quelle sur cette ligne : ouvre la note' }); continue; }
      const next = text.slice(0, found.index) + grouped(target, found[0]) + text.slice(found.index + found[0].length);
      if (next === text) continue;
      fixes.push({ path, line: f.line, before: text.replace(/\r$/, ''), after: next.replace(/\r$/, '') });
      lines[f.line - 1] = next;
      changed = true;
    }
    if (changed) {
      changes.push({ kind: 'modify', id: `fix-${changes.length}`, title: `${label} : ${target}`, reason: 'Tu as tranché une valeur en conflit.', organ: 'brain', recommended: true, path, before, after: lines.join('\n') });
    }
  }
  return { changes, fixes, blocked };
}

const SPACES = '[ \\u00a0\\u202f]';
/** Retrouve la valeur telle qu'elle est écrite : « 19000 € » peut être noté « 19 000 € ». Jamais un morceau d'un autre nombre. */
function written(text: string, value: string): RegExpExecArray | null {
  const chars = [...value];
  const source = chars.map((c, i) => {
    if (c === ' ') return `${SPACES}*`;
    const e = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return /\d/.test(c) && /\d/.test(chars[i + 1] ?? '') ? `${e}${SPACES}?` : e;
  }).join('');
  // Un nombre ne commence pas au milieu d'un autre (« 119000 », « 19 000 », « 9,99 ») et n'y finit pas non plus.
  const start = /^\d/.test(value) ? `(?<!\\d|\\d${SPACES}|\\d[.,])` : '';
  const end = /\d$/.test(value) ? `(?!${SPACES}?\\d|[.,]\\d)` : '';
  return new RegExp(`${start}${source}${end}`).exec(text);
}
/** La nouvelle valeur garde les milliers écrits comme l'ancienne. */
function grouped(target: string, old: string): string {
  const sep = /\d([ \u00a0\u202f])\d{3}(?!\d)/.exec(old)?.[1];
  return sep ? target.replace(/(?<![\d.,])\d{4,}/, (d) => d.replace(/\B(?=(\d{3})+(?!\d))/g, sep)) : target;
}
