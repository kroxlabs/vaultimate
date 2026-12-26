/** Écoute d'un fichier du dossier : parole / musique / silence par tranches, spectrogramme, extrait pour la transcription. Pur : met en texte la mesure de Rust. */
export interface Heard { from: number; to: number; parts: { from: number; to: number; kind: string }[]; speech_share: number; music_share: number; silence_share: number; spectrogram: string; excerpt?: string | null }
const NAME: Record<string, string> = { speech: 'speech-like', music: 'steady sound (music or ambience)', silence: 'silence' };
const pc = (x: number): string => `${Math.round(x * 100)}%`;
export function hearText(path: string, h: Heard): string {
  const rows = h.parts.slice(0, 60).map((p) => `- ${p.from}s to ${p.to}s: ${NAME[p.kind] ?? p.kind}`);
  return [
    `${path}, ${h.from}s to ${h.to}s: ${pc(h.speech_share)} speech-like, ${pc(h.music_share)} steady sound, ${pc(h.silence_share)} silence.`,
    ...rows, ...(h.parts.length > 60 ? [`(${h.parts.length - 60} more parts not shown: narrow from/to)`] : []),
    'This split is an estimate from the rhythm of the sound level, in slices of 2 s: speech over music is usually read as speech, and a very rhythmic voice can pass for music. Check what matters with the excerpt.',
    `Spectrogram (time left to right, pitch bottom to top, brighter = louder): ${h.spectrogram}. Voices show as banded harmonics in the low half, music as steady horizontal lines, beats as vertical streaks.`,
    h.excerpt ? `Excerpt for transcription: ${h.excerpt} (WAV 16 kHz mono, in the workspace folder). Transcribe it with your own tools: Vaultimate does not.` : 'Pass excerpt:true to also get this span as a WAV 16 kHz mono file for your own transcription.',
  ].join('\n');
}
