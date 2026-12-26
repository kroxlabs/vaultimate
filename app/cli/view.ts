/** Le dessin de la zone de saisie, comme Claude Code : un filet, « > » et le texte, un filet, puis le menu des commandes, l'aide des raccourcis
 *  ou la ligne d'état. Pur : renvoie des lignes et la position du curseur. `Screen` les écrit en redessinant sur place. */
import { menuItems, type EditorState } from './editor';
import { visible, type Theme } from './ui';

export interface Frame { lines: string[]; row: number; col: number }
export interface ViewOpts { width: number; left: string; right: string; /** Un message d'attention (ambre) à la place de l'aide : « Ctrl+C encore pour quitter ». */ notice?: string }

const PREFIX = 2;

/** Le texte découpé en lignes d'écran, avec pour chacune où elle commence dans le texte. */
export function wrap(text: string, room: number): { start: number; text: string }[] {
  const rows: { start: number; text: string }[] = [];
  let off = 0;
  for (const logical of text.split('\n')) {
    if (!logical) rows.push({ start: off, text: '' });
    for (let i = 0; i < logical.length; i += room) rows.push({ start: off + i, text: logical.slice(i, i + room) });
    off += logical.length + 1;
  }
  return rows.length ? rows : [{ start: 0, text: '' }];
}

/** Où tombe le curseur : à la fin d'une ligne coupée il passe au début de la suivante, comme dans un éditeur. */
export function cursorAt(rows: { start: number; text: string }[], cursor: number): { row: number; col: number } {
  let found = 0;
  for (let i = 0; i < rows.length; i++) {
    const end = rows[i].start + rows[i].text.length;
    if (cursor >= rows[i].start && cursor <= end) { found = i; if (cursor < end || i === rows.length - 1 || rows[i + 1].start > end) break; }
  }
  return { row: found, col: cursor - rows[found].start };
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, Math.max(0, n - 1))}…` : s);

export function renderInput(t: Theme, s: EditorState, o: ViewOpts): Frame {
  const w = Math.max(30, o.width - 1);
  const room = Math.max(10, w - PREFIX);
  const rows = wrap(s.text, room);
  const cur = cursorAt(rows, s.cursor);
  const lines: string[] = [t.faint('─'.repeat(w))];
  rows.forEach((r, i) => lines.push(`${i === 0 ? t.bold(t.ink('>')) : ' '} ${t.ink(r.text)}`));
  lines.push(t.faint('─'.repeat(w)));
  const items = menuItems(s);
  if (items.length) {
    const size = 8;
    const sel = Math.min(s.menu, items.length - 1);
    const first = Math.min(Math.max(0, sel - size + 1), Math.max(0, items.length - size));
    const name = Math.min(32, Math.max(...items.map((c) => c.name.length + (c.arg ? c.arg.length + 1 : 0))) + 3);
    for (const [k, c] of items.slice(first, first + size).entries()) {
      const at = first + k === sel;
      const label = `/${c.name}${c.arg ? ` ${c.arg}` : ''}`.padEnd(name + 1);
      lines.push(`  ${at ? t.amber(label) : t.mute(label)}${at ? t.soft(clip(c.desc, w - name - 4)) : t.faint(clip(c.desc, w - name - 4))}`);
    }
    if (items.length > size) lines.push(`  ${t.faint(`… ${items.length} commandes (↑↓)`)}`);
  } else if (s.shortcuts) {
    const L: [string, string][] = [['/', 'commandes'], ['@agent', 'écrire à un agent'], ['↑ ↓', 'historique'], ['\\ puis Entrée', 'nouvelle ligne'], ['Échap', 'interrompre / effacer'], ['Ctrl+C ×2', 'quitter']];
    const col = Math.floor((w - 2) / 2);
    for (let i = 0; i < L.length; i += 2) {
      const cell = (x?: [string, string]): string => (x ? `${t.soft(x[0].padEnd(14))}${t.mute(x[1])}` : '');
      const a = cell(L[i]);
      lines.push(`  ${a}${' '.repeat(Math.max(1, col - visible(a)))}${cell(L[i + 1])}`);
    }
  } else {
    const left = o.notice ? t.amber(o.notice) : t.mute(o.left);
    const right = t.faint(clip(o.right, Math.max(0, w - visible(left) - 6)));
    lines.push(`  ${left}${' '.repeat(Math.max(2, w - 2 - visible(left) - visible(right)))}${right}`);
  }
  return { lines, row: 1 + cur.row, col: PREFIX + cur.col };
}

/** Écrit un cadre en redessinant au même endroit : remonte jusqu'à la première ligne de la zone, efface vers le bas, réécrit, replace le curseur. */
export class Screen {
  private height = 0;
  private at = 0;
  constructor(private readonly write: (s: string) => void) {}

  draw(f: Frame): void {
    let seq = this.height ? `${this.at ? `\x1b[${this.at}A` : ''}\r\x1b[J` : '';
    seq += f.lines.join('\n');
    const up = f.lines.length - 1 - f.row;
    seq += `${up ? `\x1b[${up}A` : ''}\x1b[${f.col + 1}G`;
    this.write(seq);
    this.height = f.lines.length; this.at = f.row;
  }
  /** Retire la zone (avant d'écrire du texte à la place). Le curseur se retrouve où elle commençait. */
  erase(): void {
    if (this.height) this.write(`${this.at ? `\x1b[${this.at}A` : ''}\r\x1b[J`);
    this.height = 0; this.at = 0;
  }
}
