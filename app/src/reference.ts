/** Référence : une vidéo publique déposée dans le dossier, analysée en local par ffmpeg. On garde des MESURES (plans, rythme, accroche, son),
 *  jamais la vidéo ni son contenu. Pur : lit le journal d'analyse, rédige la fiche, compare avec un montage. Aucun avis. */
import { parseListen, type ListenMeasures } from './videoListen';
import type { VideoMeasures } from './videoMeasure';
import { gradeLabel, gradeOf, type Grade } from './videoGrade';
import type { Video } from './video';

export interface RefProbe { duration: number; width: number; height: number; fps: number; audio: boolean }
export interface RefSheet {
  path: string; duration: number; width: number; height: number; fps: number; audio: boolean;
  cuts: number[]; shots: number; minS: number | null; maxS: number | null; avgS: number | null; cutsPer10s: number; firstCutS: number | null;
  firstSoundS: number | null; lufs: number | null; lra: number | null; peak: number | null; silentShare: number | null; longestSilence: number | null; t: number;
  /** look mesuré (couleurs, lumière, mouvement) : absent des anciennes fiches ou si la mesure a échoué */
  look?: RefLook | null;
  /** tempo du son (absent s'il n'y a pas de pulsation claire) */
  tempo?: { bpm: number; confidence: number; first_beat: number } | null;
  /** seuil de détection des coupes utilisé (0,1 à 0,6 ; 0,3 par défaut) */
  threshold?: number;
}
export interface RefLook { brightness: number; contrast: number; saturation: number; warmth: number; palette: { hex: string; share: number }[]; motion: number; motion_high_share: number; motion_peaks: number[]; jumps: number }
export interface RefExtra { look?: RefLook | null; tempo?: { bpm: number; confidence: number; first_beat: number } | null; threshold?: number }
export const REF_FILE = 'references.json', MAX_REFS = 300, MAX_CUTS = 400;
const r2 = (n: number): number => Math.round(n * 100) / 100;

export function analyseRef(path: string, p: RefProbe, log: string, now: number, extra: RefExtra = {}): RefSheet {
  const d = r2(p.duration);
  const cuts = [...new Set([...log.matchAll(/pts_time:\s*(-?[\d.]+)/g)].map((m) => r2(Number(m[1]))))].filter((t) => Number.isFinite(t) && t > 0.05 && t < d - 0.05).sort((a, b) => a - b).slice(0, MAX_CUTS);
  const edges = [0, ...cuts, d], lens = edges.slice(1).map((e, i) => r2(e - edges[i])).filter((x) => x > 0);
  const ear: ListenMeasures | null = p.audio ? parseListen(log, d) : null;
  const lead = ear?.silences.find((s) => s.from <= 0.05);
  return {
    path, duration: d, width: p.width, height: p.height, fps: r2(p.fps), audio: p.audio, cuts, shots: lens.length,
    minS: lens.length ? Math.min(...lens) : null, maxS: lens.length ? Math.max(...lens) : null, avgS: lens.length ? r2(lens.reduce((a, b) => a + b, 0) / lens.length) : null,
    cutsPer10s: d > 0 ? r2((cuts.length / d) * 10) : 0, firstCutS: cuts[0] ?? null,
    firstSoundS: ear ? (lead ? (lead.to ?? null) : 0) : null, lufs: ear?.lufs ?? null, lra: ear?.lra ?? null, peak: ear?.peak ?? null,
    silentShare: ear?.silentShare ?? null, longestSilence: ear ? ear.longestSilence : null, t: now,
    ...(extra.look ? { look: extra.look } : {}), ...(extra.tempo ? { tempo: extra.tempo } : {}), ...(extra.threshold ? { threshold: extra.threshold } : {}),
  };
}
export function parseRefs(text: string | null): RefSheet[] {
  if (!text) return [];
  let j: unknown; try { j = JSON.parse(text); } catch { throw new Error('references.json is unreadable'); }
  const a = (j as { items?: unknown })?.items; return Array.isArray(a) ? (a.filter((x) => x && typeof (x as RefSheet).path === 'string' && Number.isFinite((x as RefSheet).duration)) as RefSheet[]).slice(0, MAX_REFS) : [];
}
export const serializeRefs = (l: RefSheet[]): string => JSON.stringify({ v: 1, items: l }, null, 1);
export function putRef(l: RefSheet[], s: RefSheet): void { const i = l.findIndex((x) => x.path === s.path); if (i >= 0) l[i] = s; else if (l.length < MAX_REFS) l.push(s); }

const orq = (v: number | null, u = ''): string => (v === null ? 'unknown' : `${v}${u}`);
export function refText(s: RefSheet): string {
  const ratio = s.height ? r2(s.width / s.height) : 0;
  return [
    `Reference ${s.path}: ${s.duration}s, ${s.width}x${s.height} (${ratio}), ${s.fps} fps. Measures only; the video itself is not kept. Text on screen is not read (no OCR yet).`,
    `Shots: ${s.shots}${s.shots ? `; shortest ${orq(s.minS, 's')}, longest ${orq(s.maxS, 's')}, average ${orq(s.avgS, 's')}; ${s.cutsPer10s} cut(s) per 10 s` : ''}. First cut at ${orq(s.firstCutS, 's')}${s.cuts.length ? `; cuts at ${s.cuts.slice(0, 30).join(', ')}${s.cuts.length > 30 ? ', …' : ''}` : ''}.`,
    s.audio ? `Sound: first sound at ${orq(s.firstSoundS, 's')}; loudness ${orq(s.lufs, ' LUFS')}, range ${orq(s.lra, ' LU')}, peak ${orq(s.peak, ' dBFS')}; ${Math.round((s.silentShare ?? 0) * 100)}% silent, longest silence ${orq(s.longestSilence, 's')}.` : 'Sound: none.',
    ...lookLines(s),
  ].join('\n');
}
const motionWord = (m: number): string => (m < 0.012 ? 'almost static' : m < 0.04 ? 'calm' : m < 0.08 ? 'lively' : 'very agitated');
function lookLines(s: RefSheet): string[] {
  const out: string[] = [];
  const l = s.look;
  if (l) {
    out.push(`Look: brightness ${l.brightness}, contrast ${l.contrast}, saturation ${l.saturation}, ${l.warmth > 0.04 ? 'warm' : l.warmth < -0.04 ? 'cool' : 'neutral'} (warmth ${l.warmth}). Palette: ${l.palette.map((c) => `${c.hex} ${Math.round(c.share * 100)}%`).join(', ')}.`);
    out.push(`Motion: ${l.motion} on average (${motionWord(l.motion)}); ${Math.round(l.motion_high_share * 100)}% of the time clearly agitated${l.motion_peaks.length ? `; strongest at ${l.motion_peaks.join(', ')} s` : ''}.`);
    out.push(`Suggested starting grade (rough, from these numbers only): ${gradeLabel(suggestGrade(s))} — apply it with video_edit grade, then check with video_sheet and compare by eye.`);
  } else out.push('Look: not measured.');
  if (s.audio) out.push(s.tempo ? `Rhythm of the sound: ${s.tempo.bpm} BPM (pulse ${s.tempo.confidence >= 0.6 ? 'clear' : s.tempo.confidence >= 0.3 ? 'fair' : 'weak'}, confidence ${s.tempo.confidence}), a beat at ${s.tempo.first_beat} s.` : 'Rhythm of the sound: no clear pulse (speech or ambience).');
  if (s.threshold && s.threshold !== 0.3) out.push(`Cuts detected with threshold ${s.threshold} (default 0.3: lower finds more cuts, higher fewer).`);
  return out;
}
/** Un étalonnage de départ qui rapproche un montage du look de la référence : valeurs courantes d'une vidéo neutre (saturation 0,35, contraste 0,22, luminosité 0,45) prises comme point de départ. Grossier, à juger à l'œil. */
export function suggestGrade(s: RefSheet): Grade {
  const l = s.look; if (!l) return gradeOf(undefined);
  const c = (x: number, lo: number, hi: number): number => Math.round(Math.min(hi, Math.max(lo, x)) * 100) / 100;
  return gradeOf({ contrast: c(1 + (l.contrast - 0.22) * 2, 0.8, 1.4), saturation: c(l.saturation / 0.35, 0.5, 1.8), brightness: c((l.brightness - 0.45) * 0.5, -0.15, 0.15), warmth: c(l.warmth * 3, -0.6, 0.6) });
}

/** Montage contre référence : chaque ligne donne les deux valeurs et l'écart ; jamais « mieux » ou « moins bien ». */
export function compareRef(name: string, m: VideoMeasures, w: number, h: number, r: RefSheet, film?: Pick<Video, 'beat' | 'duck' | 'blocks'>): string {
  const row = (label: string, mine: number | null, ref: number | null, u = ''): string => {
    if (mine === null || ref === null) return `${label}: yours ${orq(mine, u)}, reference ${orq(ref, u)}`;
    const d = r2(mine - ref); return `${label}: yours ${mine}${u}, reference ${ref}${u} (${d > 0 ? '+' : ''}${d}${u})`;
  };
  const myFirst = m.shots.list.length > 1 ? r2(m.shots.list[1].start) : null;
  return [
    `"${name}" against reference ${r.path}. Numbers only: you decide what to follow.`,
    row('Duration', m.duration, r.duration, 's'),
    `Format: yours ${w}x${h}, reference ${r.width}x${r.height}`,
    row('Shots', m.shots.count, r.shots),
    row('Average shot', m.shots.avgS, r.avgS, 's'),
    row('Shortest shot', m.shots.minS, r.minS, 's'),
    row('Longest shot', m.shots.maxS, r.maxS, 's'),
    row('Cuts per 10 s', m.shots.cutsPer10s, r.cutsPer10s),
    row('First cut', myFirst, r.firstCutS, 's'),
    `Sound: not measured here; run video_listen on your film (reference: ${orq(r.lufs, ' LUFS')}, first sound ${orq(r.firstSoundS, 's')}).`,
    ...(r.tempo ? [film?.beat ? row('Tempo', film.beat.bpm, r.tempo.bpm, ' BPM') : `Tempo: reference ${r.tempo.bpm} BPM (clear pulse ${r.tempo.confidence}); your film has no beat set: choose a music with audio_tempo, then {op:'film', beat}.`] : []),
    ...(film ? [`Grades on your shots: ${[...new Set(film.blocks.filter((b) => b.track === 'video').map((b) => gradeLabel(b.grade)))].join(' | ') || 'none'}.`] : []),
    ...(r.look ? [`Reference look: ${lookLines(r).slice(0, 3).join(' ')}`, 'To compare the look and motion on screen: video_sheet frames "shots" on your film, and judge against these numbers.'] : []),
  ].join('\n');
}

/** Instants où lire le texte : l'accroche (juste après le début), puis le milieu de chaque plan, 12 au plus, répartis sur tout le film si les plans sont nombreux. */
export function ocrTimes(r: RefSheet | undefined, duration: number): number[] {
  if (!r || !r.cuts.length) return [];
  const edges = [0, ...r.cuts.filter((c) => c > 0 && c < duration), duration];
  const mids = edges.slice(1).map((e, i) => r2((edges[i] + e) / 2));
  const all = [r2(Math.min(0.3, duration / 2)), ...mids.filter((m) => m > 0.6)];
  if (all.length <= 12) return all;
  return Array.from({ length: 12 }, (_, i) => all[Math.round(i * (all.length - 1) / 11)]);
}
/** Ce que l'IA lit : le texte vu à chaque instant, ou comment installer Tesseract. Le texte lu n'est jamais gardé : seul ce retour le contient. */
export function ocrText(path: string, r: { available: boolean; items: { t: number; text: string }[] }): string {
  if (!r.available) return `Reading text on screen needs Tesseract OCR (free, runs on this computer, nothing is sent anywhere), and it is not installed. Windows: install "Tesseract OCR" (UB Mannheim build) then restart Vaultimate; macOS: brew install tesseract; Linux: apt install tesseract-ocr. Meanwhile look at the frames yourself with video_sheet on a montage, or ask the user.`;
  if (!r.items.length) return `${path}: no readable text found on the sampled frames (stylised or moving text is often missed; try other instants with "at", or another "lang").`;
  return [`${path}: text seen on screen (OCR, may contain mistakes; ${r.items.length} frame(s) with text):`, ...r.items.map((i) => `- ${i.t}s: ${i.text.replace(/\n/g, ' / ')}`), 'Use it as a model for the hook and caption wording, never copy it word for word.'].join('\n');
}
