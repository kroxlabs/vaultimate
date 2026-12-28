/** Sous-titres : l'IA donne la transcription mot à mot avec les instants (c'est elle qui transcrit), le Studio fabrique les blocs de texte.
 *  Deux modes : « phrase » (petits groupes de mots) et « mot » (un mot à la fois, style TikTok). Pur. */
export interface Word { w: string; t: number; end?: number }
export interface CaptionOpts { mode: 'phrase' | 'mot' | 'karaoke'; per: number; style: string; y?: number; color?: string; bg?: string; size?: number; hl?: string; /** couleur des mots déjà dits (karaoké) */ past?: string; replace: boolean; /** joint à chaque légende ses mots horodatés (animation mot par mot d'un élément) */ withWords?: boolean }
export const MAX_WORDS = 800;
export const CAPTION_TAG = 'sub';
/** Dans un texte, [[mot]] est le mot mis en valeur (karaoké) et {{mot}} un mot déjà dit ; ces marques ne s'affichent pas. */
export const plainText = (t: string): string => t.replace(/\[\[(.+?)\]\]|\{\{(.+?)\}\}/g, (_m, a, b) => a ?? b);
/** Le mot en valeur d'un texte, ou ''. */
export const hlWord = (t: string): string => /\[\[(.+?)\]\]/.exec(t)?.[1] ?? '';

const n = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
/** Lit la liste de mots {w, t, end?} ; un texte seul + `from`/`to` est réparti à égalité. */
export function parseWords(a: Record<string, unknown>, most = MAX_WORDS): Word[] | string {
  if (Array.isArray(a.words)) {
    if (a.words.length > most) return `at most ${most} words per call: split the transcript`;
    const out: Word[] = [];
    for (let i = 0; i < a.words.length; i++) {
      const o = a.words[i] as Record<string, unknown> | undefined, w = typeof o?.w === 'string' ? o.w.trim() : '', t = n(o?.t);
      if (!w || t === null || t < 0) return `word ${i + 1}: needs {"w": text, "t": start in seconds ≥ 0}`;
      const end = n(o?.end);
      out.push({ w: w.slice(0, 40), t, ...(end !== null && end > t ? { end } : {}) });
    }
    if (out.some((x, i) => i && x.t < out[i - 1].t)) return 'words must be in time order';
    return out.length ? out : 'words is empty';
  }
  const text = typeof a.text === 'string' ? a.text.trim() : '', from = n(a.from), to = n(a.to);
  if (!text) return 'give words [{"w","t","end"}] (from your transcription) or text with from and to (seconds)';
  if (from === null || to === null || to <= from) return 'with text, give from and to in seconds (to > from)';
  const ws = text.split(/\s+/).slice(0, MAX_WORDS), step = (to - from) / ws.length;
  return ws.map((w, i) => ({ w: w.slice(0, 40), t: Math.round((from + i * step) * 100) / 100, end: Math.round((from + (i + 1) * step) * 100) / 100 }));
}

/** Découpe en légendes : coupe sur la ponctuation forte, sur une pause de plus de 0,6 s, ou au nombre de mots voulu. */
export function captionBlocks(words: Word[], o: CaptionOpts): Record<string, unknown>[] {
  const per = o.mode === 'mot' ? 1 : Math.max(1, Math.min(o.mode === 'karaoke' ? 5 : 6, o.per));
  const groups: Word[][] = [];
  let cur: Word[] = [];
  const flush = (): void => { if (cur.length) groups.push(cur); cur = []; };
  words.forEach((w, i) => {
    const prev = words[i - 1], gap = prev ? w.t - (prev.end ?? prev.t) : 0;
    if (cur.length && (cur.length >= per || gap > 0.6 || /[.!?…]$/.test(prev?.w ?? ''))) flush();
    cur.push(w);
  });
  flush();
  const extra = (): Record<string, unknown> => ({ ...(o.y !== undefined ? { y: o.y } : {}), ...(o.color ? { color: o.color } : {}), ...(o.bg !== undefined ? { bg: o.bg } : {}), ...(o.size !== undefined ? { size: o.size } : {}), ...(o.past && o.mode === 'karaoke' ? { past: o.past } : {}), ...(o.hl ? { hl: o.hl } : {}) });
  if (o.mode === 'karaoke') {
    // un bloc par mot : toute la légende, avec le mot prononcé mis en valeur tant qu'il est dit
    return groups.flatMap((g, i) => {
      const next = groups[i + 1]?.[0].t, last = g[g.length - 1], spoken = last.end ?? last.t + 0.35;
      const groupEnd = next !== undefined && next - spoken < 0.4 ? next : spoken + 0.15;
      return g.map((wd, k) => {
        const end = k + 1 < g.length ? g[k + 1].t : groupEnd;
        return { track: 'texte', tag: CAPTION_TAG, text: g.map((x, j) => (j === k ? `[[${x.w}]]` : o.past && j < k ? `{{${x.w}}}` : x.w)).join(' '), start: wd.t, dur: Math.max(0.12, Math.round((end - wd.t) * 100) / 100), style: o.style, in: 'none', out: 'none', ...extra() };
      });
    });
  }
  return groups.map((g, i) => {
    const start = g[0].t, next = groups[i + 1]?.[0].t;
    const spoken = g[g.length - 1].end ?? g[g.length - 1].t + 0.35;
    // la légende reste jusqu'à la suivante si la pause est courte, sinon elle s'éteint avec la voix
    const end = next !== undefined && next - spoken < 0.4 ? next : spoken + 0.15;
    const text = g.map((x) => x.w).join(' ');
    return { track: 'texte', tag: CAPTION_TAG, text: o.mode === 'mot' ? text.toUpperCase() : text, start, dur: Math.max(0.15, Math.round((end - start) * 100) / 100), style: o.style, in: 'none', out: 'none',
      ...(o.withWords ? { words: g.map((x) => ({ w: x.w, t: x.t })) } : {}), ...extra() };
  });
}
