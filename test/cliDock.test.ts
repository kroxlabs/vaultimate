import test from 'node:test';
import assert from 'node:assert/strict';
import { Bar, fit } from '../app/cli/dock';
import { Screen, type Frame } from '../app/cli/view';

/** Un écran de taille fixe avec région de défilement, positionnement absolu et défilement (SU) : de quoi vérifier ce qu'un utilisateur voit. */
class Grid {
  cells: string[][];
  row = 0; col = 0; top = 0; bottom: number;
  constructor(readonly w: number, readonly h: number) { this.cells = Array.from({ length: h }, () => Array(w).fill(' ')); this.bottom = h - 1; }
  private scroll(n: number): void {
    for (let i = 0; i < n; i++) { this.cells.splice(this.top, 1); this.cells.splice(this.bottom, 0, Array(this.w).fill(' ')); }
  }
  write(s: string): void {
    for (let i = 0; i < s.length;) {
      const m = /^\x1b\[([0-9;?]*)([A-Za-z])/.exec(s.slice(i));
      if (s[i] === '\x1b' && m) {
        const a = m[1].split(';').map((x) => Number(x) || 0); const n = a[0] || 1;
        switch (m[2]) {
          case 'H': this.row = Math.min(this.h - 1, (a[0] || 1) - 1); this.col = (a[1] || 1) - 1; break;
          case 'A': this.row = Math.max(this.top, this.row - n); break;
          case 'G': this.col = n - 1; break;
          case 'S': this.scroll(n); break;
          case 'r': this.top = (a[0] || 1) - 1; this.bottom = (a[1] || this.h) - 1; this.row = 0; this.col = 0; break;
          case 'K': if (a[0] === 2) this.cells[this.row].fill(' '); else this.cells[this.row].fill(' ', this.col); break;
          case 'J': for (let r = this.row; r < this.h; r++) this.cells[r].fill(' ', r === this.row ? this.col : 0); break;
          default: break;
        }
        i += m[0].length; continue;
      }
      const c = s[i++];
      if (c === '\r') this.col = 0;
      else if (c === '\n') { this.col = 0; if (this.row === this.bottom) this.scroll(1); else this.row++; }
      else { if (this.col >= this.w) { this.col = 0; if (this.row === this.bottom) this.scroll(1); else this.row++; } this.cells[this.row][this.col++] = c; }
    }
  }
  lines(): string[] { return this.cells.map((r) => r.join('').replace(/\s+$/, '')); }
}

const frame = (n: number, text = 'bonjour'): Frame => ({ lines: ['─'.repeat(10), `> ${text}`, '─'.repeat(10), ...Array(n - 4).fill('  menu'), '  pied'], row: 1, col: 2 + text.length });
const work: Frame = { lines: ['─'.repeat(10), '>', '─'.repeat(10), '  Échap pour interrompre'], row: 1, col: 2 };

function setup(rows = 20) {
  const g = new Grid(40, rows);
  const write = (s: string): void => { g.write(s); };
  const bar = new Bar({ write, rows: () => rows, cursor: async () => ({ row: g.row + 1, col: g.col + 1 }) }, new Screen(write));
  return { g, write, bar };
}

test('la zone de saisie occupe les dernières lignes, même quand il y a peu de texte', async () => {
  const { g, write, bar } = setup();
  write('bandeau\n\n');
  await bar.begin(frame(4));
  const L = g.lines();
  assert.equal(L[0], 'bandeau');
  assert.equal(L[16], '─'.repeat(10));
  assert.equal(L[17], '> bonjour');
  assert.equal(L[19], '  pied');
  assert.deepEqual([g.row, g.col], [17, 9]); // le curseur est dans la saisie
});

test('le texte défile au-dessus sans toucher à la zone', async () => {
  const { g, write, bar } = setup();
  write('début\n');
  await bar.begin(frame(4));
  bar.leave(work);
  for (let i = 0; i < 40; i++) write(`ligne ${i}\n`);
  const L = g.lines();
  assert.equal(L[14], 'ligne 39');
  assert.equal(L[16], '─'.repeat(10));
  assert.equal(L[17], '>');
  assert.equal(L[19], '  Échap pour interrompre');
  assert.ok(!L.includes('début'), 'le haut est parti dans l\'historique du terminal');
});

test('un menu qui s\'ouvre en bas remonte le texte au lieu de l\'écraser, et se referme sans trou', async () => {
  const { g, write, bar } = setup(14);
  for (let i = 0; i < 8; i++) write(`texte ${i}\n`);
  await bar.begin(frame(4));
  bar.draw(frame(9));
  let L = g.lines();
  assert.ok(L.includes('texte 7'), 'la dernière ligne de texte reste visible');
  assert.equal(L[13], '  pied');
  assert.equal(L[5], '─'.repeat(10));
  bar.draw(frame(4));
  L = g.lines();
  assert.equal(L[13], '  pied');
  assert.equal(L[10], '─'.repeat(10));
  assert.equal(L[9], '', 'les lignes du menu sont vidées');
  assert.ok(L.includes('texte 7'));
});

test('en envoyant, le curseur retourne où le texte continue', async () => {
  const { g, write, bar } = setup();
  write('a\nb\n');
  await bar.begin(frame(4));
  bar.leave(work);
  write('réponse\n');
  const L = g.lines();
  assert.equal(L[2], 'réponse');
  assert.equal(L[19], '  Échap pour interrompre');
});

test('à la fermeture la région est rendue et la zone effacée', async () => {
  const { g, write, bar } = setup();
  write('a\n');
  await bar.begin(frame(4));
  bar.close();
  const L = g.lines();
  assert.equal(L[0], 'a');
  assert.ok(L.slice(1).every((l) => l === ''));
  assert.equal(g.bottom, 19);
});

test('si le terminal ne dit pas où est le curseur, ou s\'il est trop petit, la zone suit le texte comme avant', async () => {
  const g = new Grid(40, 20);
  const write = (s: string): void => { g.write(s); };
  const mute = new Bar({ write, rows: () => 20, cursor: async () => null }, new Screen(write));
  write('a\n');
  await mute.begin(frame(4));
  assert.equal(g.lines()[1], '─'.repeat(10));
  assert.equal(g.bottom, 19, 'aucune région réservée');
  const g2 = new Grid(40, 8);
  const small = new Bar({ write: (s) => { g2.write(s); }, rows: () => 8, cursor: async () => ({ row: 1, col: 1 }) }, new Screen((s) => { g2.write(s); }));
  await small.begin(frame(4));
  assert.equal(g2.bottom, 7);
});

test('une zone trop haute pour le terminal garde la ligne du curseur visible', () => {
  const f = fit({ lines: Array.from({ length: 30 }, (_, i) => `l${i}`), row: 25, col: 3 }, 10);
  assert.equal(f.lines.length, 10);
  assert.equal(f.lines[f.row], 'l25');
});
