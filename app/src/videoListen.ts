/** `video_listen` : l'oreille de l'IA. Partie pure : lit le journal d'analyse de ffmpeg (silences, niveau sonore EBU R128)
 *  et le met en chiffres. Aucun avis : « inconnu » quand ffmpeg n'a rien donné. */
import { total, type Video } from './video';

export interface Silence { from: number; to: number | null }
export interface ListenMeasures { silences: Silence[]; lufs: number | null; lra: number | null; peak: number | null; longestSilence: number; silentShare: number | null }

const num = (s: string | undefined): number | null => { if (s === undefined) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const r2 = (n: number): number => Math.round(n * 100) / 100;

/** `log` : les lignes utiles du journal ffmpeg (silence_start / silence_end, I:, LRA:, Peak:). */
export function parseListen(log: string, duration: number): ListenMeasures {
  const silences: Silence[] = [];
  let lufs: number | null = null, lra: number | null = null, peak: number | null = null;
  for (const line of log.split(/\r?\n/)) {
    const st = /silence_start:\s*(-?[\d.]+)/.exec(line); if (st) { const a = num(st[1]); if (a !== null) silences.push({ from: Math.max(0, r2(a)), to: null }); continue; }
    const en = /silence_end:\s*(-?[\d.]+)/.exec(line); if (en) { const b = num(en[1]); const open = [...silences].reverse().find((s) => s.to === null); if (b !== null && open) open.to = r2(b); continue; }
    const i = /^\s*I:\s*(-?[\d.]+|-inf)\s*LUFS/.exec(line); if (i) { lufs = num(i[1]); continue; }
    const l = /^\s*LRA:\s*(-?[\d.]+)\s*LU/.exec(line); if (l) { lra = num(l[1]); continue; }
    const p = /^\s*Peak:\s*(-?[\d.]+|-inf)\s*dBFS/.exec(line); if (p) { peak = num(p[1]); continue; }
  }
  for (const s of silences) if (s.to === null && duration > 0) s.to = r2(duration);
  const len = (s: Silence): number => (s.to === null ? 0 : Math.max(0, s.to - s.from));
  const longestSilence = silences.reduce((m, s) => Math.max(m, len(s)), 0);
  const silentShare = duration > 0 ? r2(silences.reduce((a, s) => a + len(s), 0) / duration) : null;
  return { silences, lufs, lra, peak, longestSilence: r2(longestSilence), silentShare };
}

/** Texte pour l'agent : chiffres, silences datés, et rappel de ce que montre la courbe. */
export function listenText(v: Video, m: ListenMeasures, file?: string): string {
  const d = total(v);
  const out = [`Sound of "${v.name}" (${d}s), analysed by ffmpeg on the mix the export would produce. Numbers only, no opinion.`];
  out.push(m.lufs === null ? 'Integrated loudness: unknown (no sound, or too short to measure).' : `Integrated loudness ${m.lufs} LUFS (social platforms are usually normalised around -14; speech-only around -16 to -19), loudness range ${m.lra ?? '?'} LU, true-peak-ish peak ${m.peak ?? '?'} dBFS (above -1 risks clipping).`);
  out.push(m.silences.length ? `Silences (below -40 dB for 0.3 s or more): ${m.silences.map((s) => `${s.from}s→${s.to ?? '?'}s`).join(', ')}. Longest ${m.longestSilence}s; ${Math.round((m.silentShare ?? 0) * 100)}% of the film is silent.` : 'No silence of 0.3 s or more.');
  if (file) out.push(`The level curve over the whole film is the image (blue = loudness over time, left = start, right = ${d}s); also saved as ${file} in the vault.`);
  return out.join('\n');
}
