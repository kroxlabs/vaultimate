/** Résultat de la transcription locale, mis en texte pour l'IA : un résumé puis la liste de mots à donner telle quelle à `video_captions`. */
export interface TranscriptWord { w: string; t: number; end: number }
export interface TranscriptResult { words: TranscriptWord[]; language: string; model: string; seconds: number; /** mots inventés dans un silence ou une musique, retirés */ skipped?: number }
/** `video_captions` accepte au plus ce nombre de mots par appel : au-delà, la liste est découpée en paquets. */
export const CAPTION_BATCH = 800;

export function transcriptText(r: TranscriptResult): string {
  const last = r.words.at(-1)?.end ?? 0;
  const head = `Transcription locale (${r.model}, langue ${r.language}) : ${r.words.length} mots jusqu'à ${last.toFixed(1)} s, en ${r.seconds.toFixed(1)} s.${r.skipped ? ` ${r.skipped} mot(s) retiré(s) : aucune voix à cet endroit.` : ''}`;
  const batches: TranscriptWord[][] = [];
  for (let i = 0; i < r.words.length; i += CAPTION_BATCH) batches.push(r.words.slice(i, i + CAPTION_BATCH));
  const note = batches.length > 1 ? `\nPlus de ${CAPTION_BATCH} mots : ${batches.length} paquets, un appel à video_captions chacun.` : '\nÀ passer tel quel comme `words` à video_captions.';
  return `${head}${note}\n${batches.map((b) => JSON.stringify(b)).join('\n')}`;
}

/** Les phrases d'une transcription : coupées à la ponctuation forte ou après un silence. Sert à repérer les reprises. */
export function sentences(words: TranscriptWord[]): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = []; let cur: TranscriptWord[] = [];
  const flush = (): void => { if (cur.length) out.push({ start: cur[0]!.t, end: cur.at(-1)!.end, text: cur.map((w) => w.w).join(' ') }); cur = []; };
  for (const w of words) { const prev = cur.at(-1); if (prev && (/[.!?…]$/.test(prev.w) || w.t - prev.end > 0.7)) flush(); cur.push(w); }
  flush(); return out;
}
interface Voice { src: string; start: number; from: number; dur: number; speed: number }
/** Les mots entendus dans le film monté : ceux de chaque source, remis à leur instant dans le film. Un mot coupé en deux n'est gardé que s'il en reste l'essentiel. */
export function filmWords(voices: Voice[], heard: Map<string, TranscriptWord[]>): TranscriptWord[] {
  const r2 = (n: number): number => Math.round(n * 100) / 100, out: TranscriptWord[] = [];
  for (const b of voices) {
    const end = b.from + b.dur * b.speed;
    for (const w of heard.get(b.src) ?? []) { const mid = (w.t + w.end) / 2; if (mid <= b.from || mid >= end) continue; out.push({ w: w.w, t: r2(b.start + Math.max(0, w.t - b.from) / b.speed), end: r2(b.start + (Math.min(end, w.end) - b.from) / b.speed) }); }
  }
  return out.sort((a, b) => a.t - b.t);
}
