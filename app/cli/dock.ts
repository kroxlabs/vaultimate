/** La barre de saisie collée en bas du terminal, comme dans Claude Code : les messages défilent au-dessus, la zone de saisie ne bouge pas.
 *  On réserve les dernières lignes de l'écran (région de défilement du terminal) et on les redessine à la place voulue.
 *  Le terminal ne dit pas où est le curseur : on le demande une fois à chaque retour à la saisie (`cursor`).
 *  Si le terminal ne répond pas, ou s'il est trop petit, on retombe sur le dessin « à la suite » (`Screen`). */
import type { Frame, Screen } from './view';

export interface DockIO {
  write: (s: string) => void;
  /** Hauteur du terminal en lignes (0 ou indéfinie : inconnue). */
  rows: () => number;
  /** Où est le curseur (ligne et colonne à partir de 1), ou null si le terminal ne répond pas. */
  cursor: () => Promise<{ row: number; col: number } | null>;
}

/** En dessous de cette hauteur, on ne réserve rien : la zone de saisie suivrait le texte comme avant. */
export const MIN_ROWS = 12;
/** Lignes laissées au texte quoi qu'il arrive. */
const KEEP = 5;

/** Garde de `f` ce qui tient dans `max` lignes, en gardant visible la ligne du curseur. */
export function fit(f: Frame, max: number): Frame {
  if (f.lines.length <= max) return f;
  const start = Math.min(Math.max(0, f.row - Math.floor(max / 2)), f.lines.length - max);
  return { lines: f.lines.slice(start, start + max), row: Math.max(0, f.row - start), col: f.col };
}

export class Bar {
  private h = 0;
  private seenRows = 0;
  private outRow = 1;
  private outCol = 1;
  private input = false;
  private docked = false;
  private broken = false;
  private work: Frame | null = null;
  private away = false;
  constructor(private readonly io: DockIO, private readonly inline: Screen) {}

  private usable(): boolean { return !this.broken && this.io.rows() >= MIN_ROWS; }
  get active(): boolean { return this.docked; }

  /** La zone de saisie (on tape). Demande où en est le texte la première fois après un travail. */
  async begin(f: Frame): Promise<void> {
    if (!this.usable()) { this.inline.draw(f); return; }
    if (!this.input) {
      const p = await this.io.cursor();
      if (!p) { this.broken = true; this.inline.draw(f); return; }
      this.outRow = p.row; this.outCol = p.col;
      this.input = true;
    }
    this.paint(f, true);
  }

  /** Redessine la zone pendant la saisie. */
  draw(f: Frame): void {
    if (this.docked) { if (this.input) this.paint(f, true); } else this.inline.draw(f);
  }

  /** On a envoyé le message : le curseur retourne où le texte continue, la zone reste en bas avec `work` (l'aide de l'attente). */
  leave(work: Frame): void {
    if (!this.docked) { this.inline.erase(); return; }
    this.input = false; this.work = work;
    this.paint(work, false);
  }

  /** Pendant le travail, change ce que montre la zone sans déplacer le texte. */
  status(f: Frame): void {
    if (!this.docked || this.input) return;
    const rows = this.io.rows();
    const g = fit(f, rows - KEEP);
    if (g.lines.length !== this.h) return; // la hauteur ne change pas pendant le travail
    this.io.write(`\x1b7${this.lines(g, rows)}\x1b8`);
  }

  /** Fin : plus de région réservée, la zone disparaît et le curseur revient sous le texte. */
  close(): void {
    if (!this.docked) { this.inline.erase(); return; }
    this.io.write(`\x1b[r\x1b[${this.outRow};${this.outCol}H\x1b[J`);
    this.docked = false; this.h = 0; this.input = false;
  }

  /** Rend le terminal au programme extérieur (un éditeur en plein écran) ; `begin` ou `leave` reprennent ensuite. */
  suspend(): void {
    if (!this.docked) return;
    this.io.write('\x1b[r\x1b[J');
    this.docked = false; this.h = 0; this.away = true;
  }

  /** Après `suspend` : reprend la région réservée là où est maintenant le curseur. */
  async resume(): Promise<void> {
    if (!this.away) return;
    this.away = false;
    const p = await this.io.cursor();
    if (!p || !this.work) { this.broken = !p; return; }
    this.outRow = p.row; this.outCol = p.col;
    this.paint(this.work, false);
  }

  private lines(f: Frame, rows: number): string {
    const top = rows - f.lines.length + 1;
    return f.lines.map((l, i) => `\x1b[${top + i};1H\x1b[2K${l}`).join('');
  }

  private paint(frame: Frame, input: boolean): void {
    const rows = this.io.rows();
    const f = fit(frame, rows - KEEP);
    const h = f.lines.length;
    const bottom = rows - h;
    let seq = '';
    if (this.docked && rows !== this.seenRows) {
      // Le terminal a changé de taille : les anciennes lignes de la zone sont effacées là où elles étaient.
      const was = Math.min(this.seenRows, rows);
      seq += `\x1b[${Math.max(1, was - this.h + 1)};1H\x1b[J`;
      this.h = 0;
    }
    if (!this.docked) this.h = 0;
    if (h !== this.h || !this.docked) {
      // Si la zone grandit sur la ligne du curseur, le texte remonte d'autant : rien n'est écrasé.
      if (this.outRow > bottom) { seq += `\x1b[${this.outRow - bottom}S`; this.outRow = bottom; }
      // La zone rétrécit : ses anciennes lignes, devenues du texte, sont vidées.
      for (let r = rows - this.h + 1; this.docked && this.h > h && r <= rows - h; r++) seq += `\x1b[${r};1H\x1b[2K`;
      seq += `\x1b[1;${bottom}r`;
    }
    seq += this.lines(f, rows);
    seq += input ? `\x1b[${rows - h + 1 + f.row};${f.col + 1}H` : `\x1b[${Math.min(this.outRow, bottom)};${this.outCol}H`;
    this.io.write(seq);
    this.h = h; this.seenRows = rows; this.docked = true;
  }
}
