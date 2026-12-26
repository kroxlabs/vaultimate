/** Sous-titres : extraire des répliques d'un script Markdown, les minuter, les éditer, les exporter. Pur, sans DOM. */
export interface SubLine { t0: number; t1: number; text: string }
export interface SubStyle { font: string; size: number; weight: number; color: string; bg: string; bgOpacity: number; margin: number; maxWidth: number }
export interface SubTrack { id: string; name: string; lines: SubLine[]; style: SubStyle; by: string; status: 'proposé' | 'validé'; inRender: boolean; source: string }
export const SUB_STYLE: SubStyle = { font: 'Space Grotesk', size: 54, weight: 600, color: '#ffffff', bg: '#000000', bgOpacity: 0.6, margin: 70, maxWidth: 0.8 };
const HUMAN = 'Vous';
const n = (v: unknown, lo: number, hi: number, d: number): number => { const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN; return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const color = (v: unknown, d: string): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
let seq = 0;

export type SplitMode = 'phrase' | 'paragraphe' | 'ligne';
export interface ScriptOpts { mode: SplitMode; maxChars: number; stage: boolean }
/** Le texte à dire : sans métadonnées, titres, code, commentaires, liens, mise en forme, et (si demandé) sans indications entre crochets ou parenthèses. */
export function spokenText(md: string, dropStage: boolean): string {
  let t = md.replace(/\r/g, '');
  t = t.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/```[\s\S]*?```/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/%%[\s\S]*?%%/g, '');
  t = t.split('\n').filter((l) => !/^\s{0,3}#{1,6}\s/.test(l) && !/^\s*(\*\*\*|---|___)\s*$/.test(l) && !/^\s*\|/.test(l) && !/^\s*[a-zA-Z_-]+::/.test(l)).join('\n');
  t = t.replace(/!\[\[[^\]]*\]\]/g, '').replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2').replace(/\[\[([^\]]*)\]\]/g, '$1').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  if (dropStage) t = t.replace(/\[[^\]]*\]/g, '').replace(/\([^)]*\)/g, '');
  t = t.replace(/^\s*>\s?/gm, '').replace(/^\s*([-*+]|\d+[.)])\s+/gm, '').replace(/(\*\*|__|~~|`)/g, '').replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,;:!?]|$)/g, '$1$2');
  return t.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
/** Coupe un texte trop long en parties à peu près égales, aux espaces (de préférence après une virgule). */
export function chunk(text: string, max: number): string[] {
  const t = text.trim(); if (t.length <= max) return t ? [t] : [];
  const parts = Math.ceil(t.length / max), target = t.length / parts; const words = t.split(/\s+/); const out: string[] = []; let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    const remaining = parts - out.length;
    if (cur && remaining > 1 && (next.length > max || (cur.length >= target * 0.85 && /[,;:]$/.test(cur)) || cur.length >= target)) { out.push(cur); cur = w; } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}
export function scriptLines(md: string, o: ScriptOpts): string[] {
  const text = spokenText(md, o.stage); const out: string[] = [];
  const units = o.mode === 'paragraphe' ? text.split(/\n{2,}/).map((x) => x.replace(/\n/g, ' ')) : o.mode === 'ligne' ? text.split('\n') : text.replace(/\n{2,}/g, '\n').replace(/\n/g, ' ').split(/(?<=[.!?…])\s+(?=[\p{Lu}«"'(\[\d])/u);
  for (const u of units) for (const c of chunk(u.trim(), Math.max(12, Math.min(200, o.maxChars)))) if (/[\p{L}\p{N}]/u.test(c)) out.push(c);
  return out.slice(0, 1500);
}
export interface TimeOpts { start: number; wps: number; minDur: number; gap: number; target?: number }
/** Minutage : à la vitesse de lecture (mots par seconde), ou réparti sur une durée cible au prorata des lettres. */
export function autoTime(texts: string[], o: TimeOpts): SubLine[] {
  const out: SubLine[] = []; const words = (s: string): number => Math.max(1, s.split(/\s+/).filter(Boolean).length);
  if (o.target && o.target > 0 && texts.length) {
    const avail = Math.max(0.1, o.target - o.gap * texts.length); const sum = texts.reduce((a, t) => a + t.length, 0) || 1; let t = o.start;
    for (const x of texts) { const d = Math.max(0.3, (avail * x.length) / sum); out.push({ t0: round(t), t1: round(t + d), text: x }); t += d + o.gap; }
    return out;
  }
  let t = o.start; const wps = Math.max(0.5, o.wps);
  for (const x of texts) { const d = Math.max(o.minDur, words(x) / wps); out.push({ t0: round(t), t1: round(t + d), text: x }); t += d + o.gap; }
  return out;
}
const round = (v: number): number => Math.round(v * 100) / 100;
const srtTime = (v: number): string => { const ms = Math.round(v * 1000); const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
export const toSrt = (lines: SubLine[]): string => lines.map((l, i) => `${i + 1}\n${srtTime(l.t0)} --> ${srtTime(l.t1)}\n${l.text}\n`).join('\n');

export function cleanLine(r: Record<string, unknown>): SubLine | null {
  const text = typeof r.text === 'string' ? r.text.replace(/\s+/g, ' ').trim().slice(0, 300) : ''; if (!text) return null;
  const t0 = n(r.t0 ?? r.start, 0, 86400, NaN); const t1 = n(r.t1 ?? r.end, 0, 86400, NaN); if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return null;
  return { t0: round(t0), t1: round(t1), text };
}
export function cleanStyle(r: Partial<SubStyle> & Record<string, unknown> | undefined): SubStyle {
  const x = r ?? {};
  return { font: typeof x.font === 'string' ? x.font.slice(0, 60).replace(/[;{}"'<>]/g, '') || SUB_STYLE.font : SUB_STYLE.font, size: n(x.size, 12, 300, SUB_STYLE.size), weight: [300, 400, 500, 600, 700, 800, 900].includes(Number(x.weight)) ? Number(x.weight) : SUB_STYLE.weight, color: color(x.color, SUB_STYLE.color), bg: color(x.bg, SUB_STYLE.bg), bgOpacity: n(x.bgOpacity, 0, 1, SUB_STYLE.bgOpacity), margin: n(x.margin, 0, 600, SUB_STYLE.margin), maxWidth: n(x.maxWidth, 0.3, 1, SUB_STYLE.maxWidth) };
}
export function newTrack(name: string, lines: SubLine[], by: string, now: number, source = ''): SubTrack {
  return { id: `u${now.toString(36)}${(seq++).toString(36)}`, name: name.slice(0, 80) || 'Sous-titres', lines: lines.slice(0, 1500), style: { ...SUB_STYLE }, by, status: by === HUMAN ? 'validé' : 'proposé', inRender: true, source: source.slice(0, 300) };
}
export function parseTracks(text: string | null): SubTrack[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as unknown; if (!Array.isArray(raw)) return [];
    const out: SubTrack[] = [];
    for (const r of raw as Record<string, unknown>[]) {
      if (!r || typeof r.id !== 'string') continue;
      const lines = (Array.isArray(r.lines) ? r.lines : []).slice(0, 1500).map((l) => (l && typeof l === 'object' ? cleanLine(l as Record<string, unknown>) : null)).filter((l): l is SubLine => !!l);
      out.push({ id: r.id.slice(0, 40), name: typeof r.name === 'string' ? r.name.slice(0, 80) : 'Sous-titres', lines, style: cleanStyle(r.style as Record<string, unknown>), by: typeof r.by === 'string' ? r.by.slice(0, 40) : HUMAN, status: r.status === 'proposé' ? 'proposé' : 'validé', inRender: r.inRender !== false, source: typeof r.source === 'string' ? r.source.slice(0, 300) : '' });
      if (out.length >= 20) break;
    }
    return out;
  } catch { return []; }
}
export const serializeTracks = (t: SubTrack[]): string => JSON.stringify(t, null, 1);
/** Décale toutes les répliques (jamais sous zéro). */
export function shiftLines(lines: SubLine[], by: number): void { for (const l of lines) { l.t0 = round(Math.max(0, l.t0 + by)); l.t1 = round(Math.max(l.t0 + 0.1, l.t1 + by)); } }
/** Répliques qui se chevauchent : le début de la suivante raccourcit la précédente. */
export function overlaps(lines: SubLine[]): number { const s = [...lines].sort((a, b) => a.t0 - b.t0); let k = 0; for (let i = 1; i < s.length; i++) if (s[i].t0 < s[i - 1].t1 - 0.001) k++; return k; }

export const SUB_TOOLS = ['subtitle_list', 'subtitle_propose'];
export function subTool(tracks: SubTrack[], tool: string, a: Record<string, unknown>, client: string, now: number): { text: string; isError: boolean; dirty: boolean } {
  const who = (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
  if (tool === 'subtitle_list') return { text: tracks.length ? tracks.map((t) => `${t.id} [${t.status}] "${t.name}" ${t.lines.length} line(s), ${t.lines.length ? `${t.lines[0].t0}s to ${t.lines[t.lines.length - 1].t1}s` : 'empty'}${t.inRender ? '' : ' (not in render)'} by ${t.by}${t.source ? ` from ${t.source}` : ''}\n${t.lines.slice(0, 200).map((l) => `  ${l.t0}-${l.t1} ${l.text}`).join('\n')}`).join('\n') : 'No subtitle track.', isError: false, dirty: false };
  if (tool === 'subtitle_propose') {
    if (tracks.length >= 20) return { text: 'Too many tracks.', isError: true, dirty: false };
    const raw = (Array.isArray(a.lines) ? a.lines : []).slice(0, 1500).filter((l): l is Record<string, unknown> => !!l && typeof l === 'object');
    const lines = raw.map(cleanLine).filter((l): l is SubLine => !!l).sort((x, y) => x.t0 - y.t0);
    if (!lines.length) return { text: 'lines must be a non-empty list of {start, end, text} (seconds on the video timeline, end after start).', isError: true, dirty: false };
    const t = newTrack(typeof a.name === 'string' ? a.name : 'Sous-titres', lines, who, now, typeof a.source === 'string' ? a.source : ''); t.status = 'proposé';
    if (a.style && typeof a.style === 'object') t.style = cleanStyle(a.style as Record<string, unknown>);
    tracks.push(t);
    return { text: `Track ${t.id} proposed with ${lines.length} line(s)${overlaps(lines) ? ` (${overlaps(lines)} overlap(s) to fix)` : ''}. The user previews, edits and validates it; only validated tracks are rendered.`, isError: false, dirty: true };
  }
  return { text: `unknown tool: ${tool}`, isError: true, dirty: false };
}
