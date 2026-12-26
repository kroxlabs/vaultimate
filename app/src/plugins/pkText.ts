/** Outils de texte communs aux plugins « brief » et « decisions » : échappement, mots porteurs de sens (repliés, racinés, sans mots vides, ramenés à leur concept multilingue), négations. Pur. Réutilise le replieur et les racines du moteur de recherche et le pivot de concepts du moteur de faits. */
import { fold, stem, STOP } from '../../../src/core/agent/search';
import { conceptOf } from '../../../src/core/facts/concepts';

export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
export const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : typeof v === 'number' ? String(v) : '');
/** Texte long : on garde les retours à la ligne. */
export const clipLong = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\r/g, '').trim().slice(0, n) : '');
export const list = (v: unknown, n: number, each: number): string[] => {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : [];
  return arr.map((x) => clip(x, each).replace(/^[-*•]\s*/, '')).filter(Boolean).slice(0, n);
};
export const day = (t: number): string => (t ? new Date(t).toISOString().slice(0, 10) : '');

/** Mots repliés bruts (avec mots vides). */
export const raw = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
/** Clé d'un mot : racine puis concept (« active » et « actif » donnent la même clé). */
export const key = (w: string): string => { const s = stem(w); return conceptOf(w) !== w ? conceptOf(w) : s; };
/** Mots porteurs de sens d'un texte, en clés comparables. */
export const content = (text: string): string[] => raw(text).filter((w) => w.length > 1 && !STOP.has(w) && !NEG.has(w)).map(key);
export const contentSet = (text: string): Set<string> => new Set(content(text));
/** Marques de négation ou de renoncement (français, anglais). */
export const NEG = new Set(['ne', 'pas', 'jamais', 'aucun', 'aucune', 'sans', 'plus', 'non', 'ni', 'no', 'not', 'never', 'without', 'dont', 'don', 'doesn', 'isn', 'nor', 'none']);
export const negated = (text: string): boolean => {
  const r = raw(text); const s = new Set(r);
  if (s.has('ne') || s.has('jamais') || s.has('aucun') || s.has('aucune') || s.has('sans') || s.has('not') || s.has('never') || s.has('without') || s.has('no') || s.has('dont') || s.has('don')) return true;
  return /\bn'/i.test(fold(text));
};
