/** Tempo et temps forts d'un son (mesurés par le moteur Rust) : texte pour l'IA et grille de coupes sur les temps. Pur. */
export interface TempoSheet { bpm: number; confidence: number; first_beat: number; beats: number[]; duration: number }

export function parseTempo(v: unknown): TempoSheet | null {
  const o = v as Partial<TempoSheet> | null;
  if (!o || typeof o.bpm !== 'number' || !Array.isArray(o.beats)) return null;
  return { bpm: o.bpm, confidence: Number(o.confidence) || 0, first_beat: Number(o.first_beat) || 0, beats: o.beats.filter((x): x is number => typeof x === 'number'), duration: Number(o.duration) || 0 };
}
const r2 = (x: number): number => Math.round(x * 100) / 100;
export const clarity = (c: number): string => (c >= 0.6 ? 'clear pulse' : c >= 0.3 ? 'fair pulse' : 'weak pulse (treat with caution)');

/** Instants de film des temps forts : `at` = où la musique commence dans le film, `from` = d'où elle est jouée dans le fichier. */
export function filmBeats(t: TempoSheet, at: number, from: number, to: number): number[] {
  return t.beats.map((b) => r2(b - from + at)).filter((x) => x >= Math.max(0, at - 1e-6) && x <= to + 1e-6);
}

export function tempoText(path: string, t: TempoSheet, opt: { at?: number; from?: number; to?: number; every?: number } = {}): string {
  const at = opt.at ?? 0, from = opt.from ?? 0, every = [1, 2, 4, 8].includes(opt.every ?? 0) ? opt.every! : 2;
  const to = opt.to ?? Math.max(0, t.duration - from + at);
  const beats = filmBeats(t, at, from, to), spb = 60 / t.bpm;
  const grid = beats.filter((_, i) => i % every === 0);
  const lines = [
    `Tempo of "${path}": ${t.bpm} BPM (one beat every ${r2(spb)} s), ${clarity(t.confidence)} (confidence ${t.confidence}), first beat at ${r2(t.first_beat)} s in the file, ${r2(t.duration)} s analysed.`,
    `Beats in the film (music starts at ${r2(at)} s${from ? `, played from ${r2(from)} s of the file` : ''}): ${beats.slice(0, 48).join(', ')}${beats.length > 48 ? ` … (${beats.length} in all)` : ''}`,
    `Cut grid, one shot every ${every} beat(s) = ${r2(spb * every)} s: ${grid.slice(0, 40).join(', ')}${grid.length > 40 ? ' …' : ''}`,
    `Effects on the beat: video_edit {op:'film', beat:{bpm:${t.bpm}, first:${beats[0] ?? 0}, every:${every}}} then fx:['pulse'|'flash'|'shake'] on the shots (video_edit update set {fx:[…]}).`,
    `Use it: set each shot's dur to a multiple of ${r2(spb)} s (or start text blocks on these times) so cuts and texts fall ON the beat; keep the music block at start ${r2(at)}. Check with video_measures and video_view.`,
  ];
  if (t.confidence < 0.3) lines.push('Warning: the pulse is weak: do not force cuts on this grid; judge by ear and by video_listen.');
  return lines.join('\n');
}

/** Bruitages synthétisés par le Studio. */
export const SFX_KINDS = ['whoosh', 'impact', 'riser', 'pop', 'clic', 'ding'] as const;
export const SFX_HELP: Record<string, string> = { whoosh: 'airy sweep: for a transition or a text sliding in', impact: 'low hit: for a hard cut, a reveal, a punchline', riser: 'tension that grows: before a drop or a reveal', pop: 'short bubble: for a text or sticker popping in', clic: 'tiny tick: for a counter, a typing, a UI tap', ding: 'bright bell: for a success, a number, a notification' };
