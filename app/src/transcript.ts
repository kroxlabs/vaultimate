/** Résultat de la transcription locale, mis en texte pour l'IA : un résumé puis la liste de mots à donner telle quelle à `video_captions`. */
export interface TranscriptWord { w: string; t: number; end: number }
export interface TranscriptResult { words: TranscriptWord[]; language: string; model: string; seconds: number }
/** `video_captions` accepte au plus ce nombre de mots par appel : au-delà, la liste est découpée en paquets. */
export const CAPTION_BATCH = 800;

export function transcriptText(r: TranscriptResult): string {
  const last = r.words.at(-1)?.end ?? 0;
  const head = `Transcription locale (${r.model}, langue ${r.language}) : ${r.words.length} mots jusqu'à ${last.toFixed(1)} s, en ${r.seconds.toFixed(1)} s.`;
  const batches: TranscriptWord[][] = [];
  for (let i = 0; i < r.words.length; i += CAPTION_BATCH) batches.push(r.words.slice(i, i + CAPTION_BATCH));
  const note = batches.length > 1 ? `\nPlus de ${CAPTION_BATCH} mots : ${batches.length} paquets, un appel à video_captions chacun.` : '\nÀ passer tel quel comme `words` à video_captions.';
  return `${head}${note}\n${batches.map((b) => JSON.stringify(b)).join('\n')}`;
}
