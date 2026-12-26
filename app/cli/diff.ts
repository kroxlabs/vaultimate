/** Le diff d'une proposition de modification : ce qui disparaît en ambre, ce qui apparaît en menthe, quelques lignes de la note autour. Pur. */
import type { Theme } from './ui';

export type DiffLine = { t: ' ' | '-' | '+'; s: string };

/** Diff par lignes (plus longue sous-suite commune). Les extraits d'une proposition sont courts ; au-delà de 400 lignes, tout est remplacé. */
export function lineDiff(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > 160_000) return [...a.map((s) => ({ t: '-' as const, s })), ...b.map((s) => ({ t: '+' as const, s }))];
  const n = a.length; const m = b.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = []; let i = 0; let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ t: ' ', s: a[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: '-', s: a[i++] }); else out.push({ t: '+', s: b[j++] });
  }
  while (i < n) out.push({ t: '-', s: a[i++] });
  while (j < m) out.push({ t: '+', s: b[j++] });
  return out;
}

/** Les lignes de la note autour de l'endroit modifié, et le numéro de la première ligne touchée (null si le texte n'est pas trouvé tel quel). */
export function contextAround(note: string, find: string, size = 2): { before: string[]; after: string[]; line: number } | null {
  const at = note.indexOf(find);
  if (at < 0 || !find) return null;
  const lines = note.split('\n');
  const first = note.slice(0, at).split('\n').length - 1;
  const last = first + find.split('\n').length - 1;
  return { before: lines.slice(Math.max(0, first - size), first), after: lines.slice(last + 1, last + 1 + size), line: first + 1 };
}

export interface ProposalView { path: string; find: string; replace: string }
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Les lignes du diff, avec numéros de ligne quand on connaît la note, et une ligne de bilan « +2 −1 ». */
export function renderDiff(t: Theme, p: ProposalView, ctx: ReturnType<typeof contextAround>, width = 80, maxLines = 24): string[] {
  const d = lineDiff(p.find.split('\n'), p.replace.split('\n'));
  const room = Math.max(20, width - 10);
  let no = ctx ? ctx.line - ctx.before.length : 0;
  const num = (): string => (ctx ? t.faint(String(no++).padStart(4)) : t.faint('    '));
  const rows: string[] = [];
  for (const l of ctx?.before ?? []) rows.push(`${num()}  ${t.faint(clip(l, room))}`);
  const body = d.map((l) => {
    if (l.t === '+') return `${t.faint('    ')} ${t.mint('+')} ${t.mint(clip(l.s, room))}`;
    const n = num();
    return l.t === '-' ? `${n} ${t.amber('-')} ${t.amber(clip(l.s, room))}` : `${n}   ${t.soft(clip(l.s, room))}`;
  });
  const shown = body.length > maxLines ? [...body.slice(0, maxLines - 1), t.faint(`     … +${body.length - maxLines + 1} lignes`)] : body;
  rows.push(...shown);
  // Les lignes d'après reprennent la numérotation après les lignes supprimées ou gardées.
  for (const l of ctx?.after ?? []) rows.push(`${num()}  ${t.faint(clip(l, room))}`);
  const plus = d.filter((l) => l.t === '+').length; const minus = d.filter((l) => l.t === '-').length;
  rows.push(t.faint(`     ${t.mint(`+${plus}`)} ${t.amber(`−${minus}`)}${ctx ? ` · ligne ${ctx.line}` : ' · ligne introuvable dans la note (elle a peut-être changé)'}`));
  return rows;
}
