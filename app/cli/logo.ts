/** Le logo de Vaultimate (le coffre : un cube isométrique dans un hexagone, app/public/vaultimate.svg) dessiné en caractères.
 *  La géométrie vient du SVG ; chaque case du terminal porte deux pixels (▀ ▄) pour garder des proportions justes.
 *  Pur : on donne un état (apparition, reflet), on reçoit des lignes. L'animation est dans intro.ts. */

type P = [number, number];
/** Les trois faces du cube, dans les coordonnées du SVG (100 × 100). */
const TOP: P[] = [[50, 8], [86, 29], [50, 50], [14, 29]];
const LEFT: P[] = [[14, 29], [50, 50], [50, 92], [14, 71]];
const RIGHT: P[] = [[86, 29], [86, 71], [50, 92], [50, 50]];
const HEX: P[] = [[50, 8], [86, 29], [86, 71], [50, 92], [14, 71], [14, 29]];

export const LOGO_COLS = 20;
export const LOGO_ROWS = 12;
const UNIT = 72 / LOGO_COLS; // unités du SVG par pixel
const X0 = 14;
const Y0 = 8;

type RGB = [number, number, number];
/** Teintes du cube : le dessus le plus clair, la face gauche, la face droite dans l'ombre. Le fond est le noir de l'application. */
const FACE: Record<'top' | 'left' | 'right', RGB> = { top: [244, 244, 245], left: [161, 161, 170], right: [82, 82, 91] };
const EDGE: RGB = [24, 24, 29];
const AMBER: RGB = [245, 177, 76];
const BG: RGB = [5, 5, 7];

function inside(poly: P[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const dist = (a: P, b: P, x: number, y: number): number => {
  const dx = b[0] - a[0]; const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
};
/** Les trois arêtes intérieures (du centre vers les sommets) : elles séparent les faces. */
const SEAMS: [P, P][] = [[[14, 29], [50, 50]], [[86, 29], [50, 50]], [[50, 50], [50, 92]]];

export interface Pixel { face: 'top' | 'left' | 'right' | 'edge'; /** Position dans la diagonale (0 à 1), pour le reflet. */ diag: number }
/** La grille des pixels du logo (null hors de l'hexagone). Calculée une fois. */
const GRID: (Pixel | null)[][] = (() => {
  const g: (Pixel | null)[][] = [];
  for (let py = 0; py < LOGO_ROWS * 2; py++) {
    const row: (Pixel | null)[] = [];
    for (let px = 0; px < LOGO_COLS; px++) {
      const x = X0 + (px + 0.5) * UNIT; const y = Y0 + (py + 0.5) * UNIT;
      if (!inside(HEX, x, y)) { row.push(null); continue; }
      const seam = SEAMS.some(([a, b]) => dist(a, b, x, y) < UNIT * 0.42);
      const face = seam ? 'edge' : inside(TOP, x, y) ? 'top' : inside(LEFT, x, y) ? 'left' : inside(RIGHT, x, y) ? 'right' : 'edge';
      row.push({ face, diag: (px / LOGO_COLS + py / (LOGO_ROWS * 2)) / 2 });
    }
    g.push(row);
  }
  return g;
})();

export interface LogoState {
  /** Apparition : 0 (rien) à 1 (complet). Le dessus, puis la gauche, puis la droite. */
  reveal: number;
  /** Position du reflet ambre dans la diagonale (0 à 1) ; null : pas de reflet. */
  glint: number | null;
}
export const STILL: LogoState = { reveal: 1, glint: null };

const mix = (a: RGB, b: RGB, k: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * k)) as RGB;

/** La couleur d'un pixel pour un état donné, ou null s'il est invisible. */
export function colorOf(p: Pixel | null, s: LogoState): RGB | null {
  if (!p) return null;
  let base = p.face === 'edge' ? EDGE : FACE[p.face];
  const start = p.face === 'top' ? 0 : p.face === 'left' ? 1 / 3 : p.face === 'right' ? 2 / 3 : 0;
  const k = Math.max(0, Math.min(1, (s.reveal - start) / (1 / 3)));
  if (k <= 0) return null;
  base = mix(BG, base, k);
  if (s.glint !== null && p.face !== 'edge') base = mix(base, AMBER, 0.85 * Math.max(0, 1 - Math.abs(p.diag - s.glint) / 0.09));
  return base;
}

/** Le plus proche des 256 couleurs d'un terminal qui n'a pas le vrai noir-et-blanc 24 bits. */
export function to256(c: RGB): number {
  const q = (v: number): number => (v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40));
  const [r, g, b] = c;
  if (Math.abs(r - g) < 10 && Math.abs(g - b) < 10) { const gray = Math.round((r - 8) / 10); return gray < 0 ? 16 : gray > 23 ? 231 : 232 + gray; }
  return 16 + 36 * q(r) + 6 * q(g) + q(b);
}

/** Le logo en lignes de texte. Sans couleur : des blocs pleins, sans nuance (reconnaissable quand même). */
export function logoRows(s: LogoState, mode: 'truecolor' | '256' | 'plain'): string[] {
  const out: string[] = [];
  const code = (c: RGB, bg: boolean): string => (mode === 'truecolor' ? `${bg ? 48 : 38};2;${c[0]};${c[1]};${c[2]}` : `${bg ? 48 : 38};5;${to256(c)}`);
  for (let r = 0; r < LOGO_ROWS; r++) {
    let line = '';
    for (let x = 0; x < LOGO_COLS; x++) {
      const a = colorOf(GRID[r * 2][x], s); const b = colorOf(GRID[r * 2 + 1][x], s);
      if (mode === 'plain') { line += a && b ? '█' : a ? '▀' : b ? '▄' : ' '; continue; }
      if (!a && !b) line += ' ';
      else if (a && !b) line += `\x1b[${code(a, false)}m▀\x1b[0m`;
      else if (!a && b) line += `\x1b[${code(b, false)}m▄\x1b[0m`;
      else line += `\x1b[${code(a!, false)};${code(b!, true)}m▀\x1b[0m`;
    }
    out.push(line);
  }
  return out;
}
