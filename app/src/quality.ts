/** Rapport de qualité d'un média (lot 6) : ce que `studio_quality_scan` (ffmpeg) a mesuré, dit en mots pour l'IA. Pur. */
export const QUALITY_TOOLS = ['media_quality', 'media_sync'];
export interface QualityScan { duration: number; width: number; height: number; scenes: [number, number][]; blur: number | null; bars: { w: number; h: number; x: number; y: number } | null }

/** `film` : taille du film où le média sera posé (pour dire s'il est agrandi). */
export function qualityText(path: string, q: QualityScan, film?: { w: number; h: number }, isImage = false): string {
  const out: string[] = [`${path}: ${q.width}x${q.height}${isImage ? ' (picture)' : `, ${q.duration}s`}.`];
  if (film) {
    const k = Math.max(film.w / q.width, film.h / q.height);
    out.push(k > 1.5 ? `Too small for the ${film.w}x${film.h} film: it would be enlarged ${k.toFixed(1)}x and look soft. Use a larger file, or keep it small on screen.` : k > 1.05 ? `Slightly enlarged (${k.toFixed(2)}x) in a ${film.w}x${film.h} film: acceptable.` : `Large enough for the ${film.w}x${film.h} film.`);
  }
  if (q.bars) out.push(`BLACK BARS: the useful picture is ${q.bars.w}x${q.bars.h} at ${q.bars.x},${q.bars.y}. Use fit "cover", or crop it (video_edit update {set:{crop}}), or the bars will show.`);
  if (q.blur !== null) out.push(`Blur ${q.blur} (mean width of the edges in pixels: higher = softer; compare shots of the same camera to choose the sharpest, no absolute threshold is claimed).`);
  if (!isImage) out.push(q.scenes.length ? `${q.scenes.length} cut(s) inside the file (score = strength): ${q.scenes.slice(0, 40).map(([t, s]) => `${t}s (${s})`).join(', ')}. A long rush with cuts is several shots: split it there (video_edit split).` : 'No cut inside: one continuous shot.');
  return out.join('\n');
}

export interface SyncScan { offset: number; confidence: number; ratio: number; seconds: number }
/** Synchronisation de deux prises par le son : dit le décalage, la confiance, et comment poser la deuxième sur la première. */
export function syncText(a: string, b: string, r: SyncScan): string {
  const lines = [`${b} against ${a}: the same sound is ${Math.abs(r.offset)}s ${r.offset >= 0 ? 'later in' : 'earlier in'} ${a} than in ${b} (offset ${r.offset}s, confidence ${r.confidence}, peak ratio ${r.ratio}, first ${r.seconds}s compared).`];
  if (r.confidence < 0.4) lines.push('LOW confidence: the two files share little sound (different rooms, no common voice or clap). Do not trust this offset: clap or sync by eye with video_view.');
  else if (r.ratio < 1.15) lines.push('AMBIGUOUS: another offset is almost as good (repetitive sound). Check one cut with video_listen before trusting it.');
  else lines.push('Reliable.');
  lines.push(r.offset >= 0 ? `To line them up: ${b} starts ${r.offset}s AFTER ${a} (it began recording later): on the timeline put ${b} ${r.offset}s later than ${a}, or cut the first ${r.offset}s off ${a} (from = ${r.offset}).` : `To line them up: ${a} starts ${Math.abs(r.offset)}s AFTER ${b}: put ${a} ${Math.abs(r.offset)}s later than ${b}, or cut the first ${Math.abs(r.offset)}s off ${b} (from = ${Math.abs(r.offset)}).`);
  return lines.join('\n');
}
