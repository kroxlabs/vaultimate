/** Plugin Outils, volet montage : un agent propose une liste de coupes, l'humain la retouche et la valide. Pur, sans DOM.
 *  Base posée : on manipule la liste de coupes (source, début, fin) ; aucun média n'est lu ni encodé. */
export type CutStatus = 'proposé' | 'validé';
export interface Cut { id: string; src: string; label: string; start: number; end: number; status: CutStatus; by: string; note: string; speed?: number; volume?: number; section?: string; image?: boolean }
export interface MontageState { cuts: Cut[]; loaded: boolean; error: string }
export const montageBlank = (): MontageState => ({ cuts: [], loaded: false, error: '' });
const HUMAN = 'Vous', MAX = 300, MAX_T = 86400 * 12;
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
let seq = 0;

export function parseTime(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= MAX_T ? Math.round(v * 100) / 100 : null;
  if (typeof v !== 'string') return null;
  const p = v.trim().replace(',', '.').split(':');
  if (p.length > 3 || !p.every((x) => /^\d+(\.\d+)?$/.test(x))) return null;
  return parseTime(p.reduce((a, x) => a * 60 + Number(x), 0));
}
export function timecode(s: number): string {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s - h * 3600 - m * 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${r.toFixed(2).padStart(5, '0')}`;
}
export const duration = (c: Cut): number => Math.max(0, c.end - c.start);
export const total = (cuts: Cut[]): number => cuts.reduce((a, c) => a + duration(c), 0);

export function addCut(s: MontageState, v: { src: string; label?: string; start: unknown; end: unknown; by: string; note?: string; image?: boolean; section?: string }, now: number): Cut | string {
  const src = clip(v.src, 200); if (!src) return 'La source est obligatoire.';
  const a = parseTime(v.start), b = parseTime(v.end);
  if (a === null || b === null) return 'Début et fin : secondes ou hh:mm:ss.';
  if (b <= a) return 'La fin doit être après le début.';
  if (s.cuts.length >= MAX) return 'Trop de coupes.';
  const c: Cut = { id: `c${now.toString(36)}${(seq++).toString(36)}`, src, label: clip(v.label, 80), start: a, end: b, status: v.by === HUMAN ? 'validé' : 'proposé', by: v.by, note: clip(v.note, 300), ...(v.image ? { image: true } : {}), ...(v.section ? { section: v.section.slice(0, 40) } : {}) };
  s.cuts.push(c); return c;
}
export function parseMontage(text: string | null): Cut[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as unknown; if (!Array.isArray(raw)) return [];
    const out: Cut[] = [];
    for (const r of raw as Record<string, unknown>[]) {
      if (!r || typeof r.id !== 'string') continue;
      const a = parseTime(r.start), b = parseTime(r.end), src = clip(r.src, 200);
      if (a === null || b === null || b <= a || !src) continue;
      out.push({ id: r.id.slice(0, 40), src, label: clip(r.label, 80), start: a, end: b, status: r.status === 'validé' ? 'validé' : 'proposé', by: clip(r.by, 40) || HUMAN, note: clip(r.note, 300), ...opt(r) });
      if (out.length >= MAX) break;
    }
    return out;
  } catch { return []; }
}
function opt(r: Record<string, unknown>): Partial<Cut> {
  const o: Partial<Cut> = {};
  const sp = Number(r.speed), vo = Number(r.volume);
  if (Number.isFinite(sp) && sp >= 0.25 && sp <= 4 && sp !== 1) o.speed = sp;
  if (Number.isFinite(vo) && vo >= 0 && vo <= 4 && vo !== 1) o.volume = vo;
  if (typeof r.section === 'string' && r.section) o.section = r.section.slice(0, 40);
  if (r.image === true) o.image = true;
  return o;
}
/** Retouches à la main : vitesse, volume, section du plan, découpe en deux, doublon. */
export function setAdjust(s: MontageState, id: string, patch: { speed?: unknown; volume?: unknown; section?: string | null }): string | null {
  const c = s.cuts.find((x) => x.id === id); if (!c) return 'Coupe inconnue.';
  if (patch.speed !== undefined) { const v = Number(String(patch.speed).replace(',', '.')); if (!(v >= 0.25 && v <= 4)) return 'Vitesse : 0,25 à 4.'; if (v === 1) delete c.speed; else c.speed = v; }
  if (patch.volume !== undefined) { const v = Number(String(patch.volume).replace(',', '.')); if (!(v >= 0 && v <= 4)) return 'Volume : 0 à 4 (1 = inchangé).'; if (v === 1) delete c.volume; else c.volume = v; }
  if (patch.section !== undefined) { if (patch.section) c.section = patch.section.slice(0, 40); else delete c.section; }
  return null;
}
export function splitCut(s: MontageState, id: string, at: unknown, now: number): string | null {
  const i = s.cuts.findIndex((x) => x.id === id); if (i < 0) return 'Coupe inconnue.';
  const c = s.cuts[i], t = parseTime(at);
  if (t === null) return 'Instant : secondes ou hh:mm:ss.';
  if (c.image) return 'Une image ne se découpe pas.';
  if (!(t > c.start + 0.05 && t < c.end - 0.05)) return `L'instant doit tomber dans la coupe (${timecode(c.start)} – ${timecode(c.end)}).`;
  if (s.cuts.length >= MAX) return 'Trop de coupes.';
  const b: Cut = { ...c, id: `c${now.toString(36)}${(seq++).toString(36)}`, start: t };
  c.end = t; s.cuts.splice(i + 1, 0, b); return null;
}
export function duplicateCut(s: MontageState, id: string, now: number): string | null {
  const i = s.cuts.findIndex((x) => x.id === id); if (i < 0) return 'Coupe inconnue.'; if (s.cuts.length >= MAX) return 'Trop de coupes.';
  s.cuts.splice(i + 1, 0, { ...s.cuts[i], id: `c${now.toString(36)}${(seq++).toString(36)}`, status: 'validé', by: HUMAN }); return null;
}
export const serializeMontage = (c: Cut[]): string => JSON.stringify(c, null, 1);

/** Retouches humaines. */
export function validate(s: MontageState, id: string | 'all'): void { for (const c of s.cuts) if (id === 'all' || c.id === id) c.status = 'validé'; }
export function removeCut(s: MontageState, id: string): void { s.cuts = s.cuts.filter((c) => c.id !== id); }
export function move(s: MontageState, id: string, dir: -1 | 1): void {
  const i = s.cuts.findIndex((c) => c.id === id), j = i + dir; if (i < 0 || j < 0 || j >= s.cuts.length) return;
  [s.cuts[i], s.cuts[j]] = [s.cuts[j], s.cuts[i]];
}
export function setTimes(s: MontageState, id: string, start: unknown, end: unknown): string | null {
  const c = s.cuts.find((x) => x.id === id); if (!c) return 'Coupe inconnue.';
  const a = parseTime(start), b = parseTime(end);
  if (a === null || b === null) return 'Début et fin : secondes ou hh:mm:ss.';
  if (b <= a) return 'La fin doit être après le début.';
  c.start = a; c.end = b; return null;
}
/** Liste de coupes validées, en texte (une ligne par coupe, dans l'ordre). */
export function exportCuts(cuts: Cut[]): string {
  const ok = cuts.filter((c) => c.status === 'validé');
  return ok.map((c, i) => `${String(i + 1).padStart(3, '0')}  ${timecode(c.start)} - ${timecode(c.end)}  ${c.src}${c.label ? '  ' + c.label : ''}`).join('\n') + (ok.length ? `\n\nDurée totale : ${timecode(total(ok))}` : '');
}

export const MONTAGE_TOOLS = ['montage_list', 'montage_propose'];
export function montageTool(s: MontageState, tool: string, a: Record<string, unknown>, client: string, now: number): { text: string; isError: boolean; dirty: boolean } {
  const who = (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
  if (tool === 'montage_list') return { text: s.cuts.length ? s.cuts.map((c) => `${c.id} [${c.status}] ${c.src} ${timecode(c.start)}-${timecode(c.end)}${c.label ? ' ' + c.label : ''}`).join('\n') : 'No cut.', isError: false, dirty: false };
  if (tool === 'montage_propose') {
    const list = Array.isArray(a.cuts) ? (a.cuts as Record<string, unknown>[]).slice(0, 50) : [];
    if (!list.length) return { text: 'cuts must be a non-empty list of {src, start, end, label?}.', isError: true, dirty: false };
    const errs: string[] = []; let n = 0;
    list.forEach((c, i) => { const r = addCut(s, { src: String(c?.src ?? ''), label: typeof c?.label === 'string' ? c.label : undefined, start: c?.start, end: c?.end, by: who, note: typeof c?.note === 'string' ? c.note : undefined }, now + i); if (typeof r === 'string') errs.push(`#${i + 1}: ${r}`); else n++; });
    return { text: `${n} cut(s) proposed (the user reviews and validates them).${errs.length ? ' Rejected: ' + errs.join(' ') : ''}`, isError: n === 0, dirty: n > 0 };
  }
  return { text: `unknown tool: ${tool}`, isError: true, dirty: false };
}
