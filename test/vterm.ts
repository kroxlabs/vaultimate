/** Un écran de terminal minimal pour les tests : rejoue ce que le CLI écrit (texte, retours, déplacements du curseur, effacements)
 *  et donne l'écran tel qu'un utilisateur le verrait. Pas de couleurs : les séquences « m » sont ignorées. */
export class VTerm {
  rows: string[][] = [[]];
  row = 0; col = 0;
  constructor(readonly width = 80) {}

  private put(ch: string): void {
    if (this.col >= this.width) { this.row++; this.col = 0; }
    while (this.rows.length <= this.row) this.rows.push([]);
    const r = this.rows[this.row];
    while (r.length < this.col) r.push(' ');
    r[this.col++] = ch;
  }
  write(s: string): void {
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === '\x1b' && s[i + 1] === '[') {
        const m = /^\x1b\[([?0-9;]*)([A-Za-z])/.exec(s.slice(i));
        if (!m) { i++; continue; }
        const n = Number(m[1].replace('?', '')) || 1;
        switch (m[2]) {
          case 'A': this.row = Math.max(0, this.row - n); break;
          case 'B': this.row += n; break;
          case 'G': this.col = n - 1; break;
          case 'J': this.rows = this.rows.slice(0, this.row + 1); this.rows[this.row] = (this.rows[this.row] ?? []).slice(0, this.col); break;
          case 'K': this.rows[this.row] = []; break;
          default: break;
        }
        i += m[0].length; continue;
      }
      if (c === '\r') { this.col = 0; i++; continue; }
      if (c === '\n') { this.row++; this.col = 0; while (this.rows.length <= this.row) this.rows.push([]); i++; continue; }
      this.put(c); i++;
    }
  }
  /** Les lignes de l'écran, sans les espaces de fin. */
  screen(): string[] { return this.rows.map((r) => r.join('').replace(/\s+$/, '')); }
  text(): string { return this.screen().join('\n'); }
  cursor(): { row: number; col: number } { return { row: this.row, col: this.col }; }
}
