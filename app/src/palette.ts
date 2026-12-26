/** Recherche globale (Ctrl+K) : une seule barre pour aller à une vue, un espace, une note ou une chose du vault. Pur. */
export type PalKind = 'vue' | 'espace' | 'note' | 'fait' | 'action';
export interface PalItem { kind: PalKind; label: string; hint: string; data: Record<string, string> }
const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Score : début de mot > contient > lettres dans l'ordre. 0 = pas un résultat. */
export function score(label: string, q: string): number {
  const l = norm(label), s = norm(q).trim(); if (!s) return 1;
  if (l === s) return 100; if (l.startsWith(s)) return 80;
  if (l.split(/[\s/_\-.·]+/).some((w) => w.startsWith(s))) return 60;
  if (l.includes(s)) return 40;
  let i = 0; for (const c of l) if (c === s[i]) i++; return i === s.length && s.length >= 3 ? 10 : 0;
}
const ORDER: Record<PalKind, number> = { action: 0, vue: 1, espace: 2, fait: 3, note: 4 };
export function search(items: PalItem[], q: string, limit = 30): PalItem[] {
  const per: Record<string, number> = {};
  return items.map((it) => ({ it, s: Math.max(score(it.label, q), score(`${it.hint} ${it.label}`, q) / 2) })).filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || ORDER[a.it.kind] - ORDER[b.it.kind] || a.it.label.localeCompare(b.it.label, 'fr'))
    .filter((x) => (per[x.it.kind] = (per[x.it.kind] ?? 0) + 1) <= 12).slice(0, limit).map((x) => x.it);
}
