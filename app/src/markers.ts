/** Lecteur vidéo : repères posés sur la timeline (à retravailler, titre, coupe, note). Pur, sans DOM.
 *  L'humain marque ; l'IA lit les repères (marker_list) et répond par une proposition (marker_reply) que l'humain valide. */
export type MKind = 'retravailler' | 'titre' | 'coupe' | 'note';
export const MKINDS: MKind[] = ['retravailler', 'titre', 'coupe', 'note'];
export const MKIND_LABEL: Record<MKind, string> = { retravailler: 'À retravailler', titre: 'Titre', coupe: 'Coupe', note: 'Note' };
export type MPos = 'haut' | 'centre' | 'bas';
export interface Marker { id: string; src: string; t0: number; t1: number; kind: MKind; text: string; by: string; done: boolean; pos: MPos; reply: string; replyBy: string }
export interface MarkerState { markers: Marker[]; loaded: boolean; error: string; src: string; fileUrl: string; sel: string; kind: MKind; t0: number | null }
export const markerBlank = (): MarkerState => ({ markers: [], loaded: false, error: '', src: '', fileUrl: '', sel: '', kind: 'retravailler', t0: null });
const MAX = 500, HUMAN = 'Vous';
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 86400 * 12 ? Math.round(v * 100) / 100 : 0);
let seq = 0;
export const mid = (now: number): string => `m${now.toString(36)}${(seq++).toString(36)}`;
export const isKind = (v: unknown): v is MKind => typeof v === 'string' && (MKINDS as string[]).includes(v);
export const isPos = (v: unknown): v is MPos => v === 'haut' || v === 'centre' || v === 'bas';

export function parseMarkers(text: string | null): Marker[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as unknown; if (!Array.isArray(raw)) return [];
    const out: Marker[] = [];
    for (const r of raw as Record<string, unknown>[]) {
      if (!r || typeof r.id !== 'string' || !isKind(r.kind)) continue;
      const t0 = num(r.t0); out.push({ id: r.id.slice(0, 40), src: clip(r.src, 300), t0, t1: Math.max(t0, num(r.t1)), kind: r.kind, text: clip(r.text, 1000), by: clip(r.by, 40) || HUMAN, done: r.done === true, pos: isPos(r.pos) ? r.pos : 'bas', reply: clip(r.reply, 1000), replyBy: clip(r.replyBy, 40) });
      if (out.length >= MAX) break;
    }
    return out;
  } catch { return []; }
}
export const serializeMarkers = (m: Marker[]): string => JSON.stringify(m, null, 1);
export const sorted = (ms: Marker[], src: string): Marker[] => ms.filter((m) => m.src === src).sort((a, b) => a.t0 - b.t0 || a.id.localeCompare(b.id));

export function addMarker(ms: Marker[], v: { src: string; t0: number; t1?: number; kind: MKind; text?: string; by?: string; pos?: MPos }, now: number): Marker | string {
  const src = clip(v.src, 300); if (!src) return 'Ouvre d\'abord une vidéo.';
  if (ms.length >= MAX) return 'Trop de repères.';
  const t0 = num(v.t0), t1 = Math.max(t0, num(v.t1 ?? v.t0));
  const m: Marker = { id: mid(now), src, t0, t1, kind: v.kind, text: clip(v.text, 1000), by: clip(v.by, 40) || HUMAN, done: false, pos: v.pos ?? 'bas', reply: '', replyBy: '' };
  ms.push(m); return m;
}
export const toggleDone = (ms: Marker[], id: string): boolean => { const m = ms.find((x) => x.id === id); if (!m) return false; m.done = !m.done; return true; };
export const removeMarker = (ms: Marker[], id: string): boolean => { const i = ms.findIndex((x) => x.id === id); if (i < 0) return false; ms.splice(i, 1); return true; };
/** Titres visibles à l'instant t (pour la superposition sur l'image). */
export const titlesAt = (ms: Marker[], src: string, t: number): Marker[] => ms.filter((m) => m.src === src && m.kind === 'titre' && m.text && t >= m.t0 && t <= Math.max(m.t1, m.t0 + 2));
export const openCount = (ms: Marker[], src: string): number => ms.filter((m) => m.src === src && m.kind === 'retravailler' && !m.done).length;
const tc = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
export const MARKER_TOOLS = ['marker_list', 'marker_reply'];
export function markerTool(ms: Marker[], tool: string, a: Record<string, unknown>, client: string): { text: string; isError: boolean; dirty: boolean } {
  const who = (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
  if (tool === 'marker_list') {
    const rows = ms.filter((m) => !m.done || a.include_done === true).map((m) => `${m.id} [${MKIND_LABEL[m.kind]}${m.done ? ', fait' : ''}] ${m.src} ${tc(m.t0)}${m.t1 > m.t0 ? '–' + tc(m.t1) : ''}${m.text ? ' : ' + m.text : ''}${m.reply ? `\n   réponse de ${m.replyBy} : ${m.reply}` : ''}`);
    return { text: rows.length ? rows.join('\n') : 'Aucun repère ouvert.', isError: false, dirty: false };
  }
  if (tool === 'marker_reply') {
    const m = ms.find((x) => x.id === String(a.id ?? '')); if (!m) return { text: `Unknown marker "${String(a.id ?? '')}". Use marker_list.`, isError: true, dirty: false };
    const t = clip(a.text, 1000); if (!t) return { text: 'text is required.', isError: true, dirty: false };
    m.reply = t; m.replyBy = who; return { text: `Réponse enregistrée sur ${m.id} ; l'humain la voit sous le repère.`, isError: false, dirty: true };
  }
  return { text: `Unknown tool ${tool}`, isError: true, dirty: false };
}
