/** Plugin Outils, volet visualisation : lire un CSV / TSV / JSON de l'espace, le voir en tableau et en barres. Pur, sans DOM. */
export interface Table { cols: string[]; rows: string[][]; truncated: boolean }
export interface VisuState { file: string; table: Table | null; error: string; x: number; y: number; loading: boolean }
export const visuBlank = (): VisuState => ({ file: '', table: null, error: '', x: 0, y: 1, loading: false });
export const VISU_EXT = /\.(csv|tsv|json)$/i;
const MAX_ROWS = 2000, MAX_COLS = 40;

/** CSV avec guillemets, séparateur détecté (virgule, point-virgule, tabulation). */
export function parseCsv(text: string): Table {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false, truncated = false;
  const endRow = (): void => { row.push(cell); cell = ''; if (row.some((c) => c !== '')) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { endRow(); if (rows.length > MAX_ROWS) { truncated = true; break; } }
    else if (c !== '\r') cell += c;
  }
  if (!truncated && (cell !== '' || row.length)) endRow();
  if (!rows.length) return { cols: [], rows: [], truncated: false };
  const cols = rows[0].slice(0, MAX_COLS).map((c, i) => c.trim() || `col${i + 1}`);
  return { cols, rows: rows.slice(1, MAX_ROWS + 1).map((r) => cols.map((_, i) => (r[i] ?? '').trim())), truncated: truncated || rows.length > MAX_ROWS + 1 };
}
/** JSON : un tableau d'objets (ou un objet contenant un tableau d'objets). */
export function parseJsonTable(text: string): Table {
  let v: unknown; try { v = JSON.parse(text); } catch { return { cols: [], rows: [], truncated: false }; }
  if (v && typeof v === 'object' && !Array.isArray(v)) v = Object.values(v as Record<string, unknown>).find((x) => Array.isArray(x) && x.length && typeof x[0] === 'object') ?? v;
  const arr = (Array.isArray(v) ? v : []).filter((r) => r && typeof r === 'object' && !Array.isArray(r)) as Record<string, unknown>[];
  const cols: string[] = []; for (const r of arr.slice(0, 200)) for (const k of Object.keys(r)) if (!cols.includes(k) && cols.length < MAX_COLS) cols.push(k);
  const cell = (x: unknown): string => (x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x).slice(0, 80) : String(x));
  return { cols, rows: arr.slice(0, MAX_ROWS).map((r) => cols.map((c) => cell(r[c]))), truncated: arr.length > MAX_ROWS };
}
export const parseTable = (path: string, text: string): Table => (/\.json$/i.test(path) ? parseJsonTable(text) : parseCsv(text));

const num = (s: string): number => { const n = Number(s.replace(/\s/g, '').replace(',', '.')); return s.trim() !== '' && Number.isFinite(n) ? n : NaN; };
export const isNumeric = (t: Table, c: number): boolean => { const v = t.rows.map((r) => r[c]).filter((s) => s !== ''); return v.length > 0 && v.every((s) => !Number.isNaN(num(s))); };
export function stats(t: Table, c: number): { n: number; min: number; max: number; mean: number; sum: number } | null {
  const v = t.rows.map((r) => num(r[c] ?? '')).filter((n) => !Number.isNaN(n)); if (!v.length) return null;
  const sum = v.reduce((a, b) => a + b, 0); return { n: v.length, min: Math.min(...v), max: Math.max(...v), mean: sum / v.length, sum };
}
/** Barres : une par ligne (60 au plus) pour la colonne numérique y, étiquetée par la colonne x. */
export function bars(t: Table, x: number, y: number): { label: string; v: number }[] {
  return t.rows.slice(0, 60).map((r) => ({ label: r[x] ?? '', v: num(r[y] ?? '') })).filter((b) => !Number.isNaN(b.v));
}
