/** Les faits avec leur preuve : l'application écrit chaque fait `- Entité · attribut = valeur  [chemin L12, date, rang]`.
 *  Le CLI les repère dans les retours d'outils, les montre proprement et sait ouvrir la ligne source. Pur. */
import { calls } from './notes';
import type { Msg } from './turn';
import type { Theme } from './ui';

export interface Proof { entity: string; attr: string; value: string; path: string; line: number; date: string; standing: string; kind: 'courant' | 'remplace' | 'conflit'; tool: string }

const FACT = /^\s*(?:- |replaced: |! CONFLICT[^:]*: )?(.+?) · (.+?) = (.+?)\s+\[(.+?) L(\d+)(?:, (\d{4}-\d{2}-\d{2}))?, ([a-z]+)\]/;
const ALT = /(.+?)\s+\[(.+?) L(\d+)(?:, (\d{4}-\d{2}-\d{2}))?, ([a-z]+)\]/;

/** Les faits d'un retour d'outil (fact, explain, ask). */
export function parseFacts(text: string, tool = ''): Proof[] {
  const out: Proof[] = [];
  let last: Proof | null = null;
  for (const raw of text.split('\n')) {
    const m = FACT.exec(raw);
    if (m && /^\s*- /.test(raw)) { last = { entity: m[1].trim(), attr: m[2].trim(), value: m[3].trim(), path: m[4], line: Number(m[5]), date: m[6] ?? '', standing: m[7], kind: 'courant', tool }; out.push(last); continue; }
    if (!last) continue;
    const r = /^\s*replaced: (.+?)\s+\[(.+?) L(\d+)(?:, (\d{4}-\d{2}-\d{2}))?, ([a-z]+)\]/.exec(raw);
    if (r) { out.push({ ...last, value: r[1].trim(), path: r[2], line: Number(r[3]), date: r[4] ?? '', standing: r[5], kind: 'remplace' }); continue; }
    if (/^\s*! CONFLICT/.test(raw)) for (const part of raw.slice(raw.indexOf(':') + 1).split(' ; ')) { const c = ALT.exec(part); if (c) out.push({ ...last, value: c[1].trim(), path: c[2], line: Number(c[3]), date: c[4] ?? '', standing: c[5], kind: 'conflit' }); }
  }
  return out;
}

/** Toutes les preuves vues dans la conversation, sans doublon, la plus récente en dernier. */
export function proofsOf(messages: Msg[]): Proof[] {
  const seen = new Set<string>(); const out: Proof[] = [];
  for (const c of calls(messages)) {
    if (!['fact', 'explain', 'ask'].includes(c.name) || c.isError || !c.result) continue;
    for (const p of parseFacts(c.result, c.name)) { const k = `${p.entity}|${p.attr}|${p.value}|${p.path}|${p.line}|${p.kind}`; if (!seen.has(k)) { seen.add(k); out.push(p); } }
  }
  return out;
}

const STANDING: Record<string, string> = { decision: 'décision', record: 'enregistrement', journal: 'journal', proposal: 'proposition', archive: 'archive' };
export const standingName = (s: string): string => STANDING[s] ?? s;

/** Un fait sur une ligne : valeur, puis sa preuve (rang, chemin, ligne, date). */
export function proofLine(t: Theme, p: Proof, n?: number): string {
  const mark = p.kind === 'conflit' ? t.amber('!') : p.kind === 'remplace' ? t.faint('↳') : t.mint('✓');
  const val = p.kind === 'remplace' ? t.faint(`${p.value} (remplacé)`) : p.kind === 'conflit' ? t.amber(`${p.value} (conflit)`) : t.ink(p.value);
  return `${n !== undefined ? t.faint(String(n).padStart(2)) : ' '} ${mark} ${t.soft(`${p.entity} · ${p.attr}`)} = ${val}  ${t.mute(`${standingName(p.standing)} · ${p.path} L${p.line}${p.date ? ` · ${p.date}` : ''}`)}`;
}

/** Le passage de la note d'où vient le fait : la ligne et deux lignes autour. */
export function sourceExcerpt(t: Theme, note: string, line: number, size = 2): string[] {
  const lines = note.split('\n');
  if (line < 1 || line > lines.length) return [t.amber(`La note n'a pas de ligne ${line} : elle a changé depuis.`)];
  const from = Math.max(1, line - size); const to = Math.min(lines.length, line + size);
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(`${t.faint(String(i).padStart(4))} ${i === line ? t.amber('▸') : ' '} ${i === line ? t.ink(lines[i - 1]) : t.mute(lines[i - 1])}`);
  return out;
}
