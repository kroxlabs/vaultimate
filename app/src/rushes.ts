/** Dépôt des rushes : constats rendus par `studio_import*` et `studio_rush_finish`, mis en phrases pour l'écran. */
export interface RushAssessment { kind: string; duration: number; width: number; height: number; warnings: string[]; long: boolean }
export interface RushReport { name: string; rel: string | null; assessment: RushAssessment | null; size: number; thumbnail: string | null; error: string | null }

/** Taille d'un morceau envoyé : assez gros pour aller vite, assez petit pour ne jamais charger un film entier en mémoire. */
export const CHUNK_BYTES = 8 * 1024 * 1024;

/** Les positions de départ et la longueur de chaque morceau d'un fichier de `size` octets (au moins un morceau, même vide). */
export function chunkRanges(size: number, chunk = CHUNK_BYTES): { start: number; end: number }[] {
  if (size <= 0) return [{ start: 0, end: 0 }];
  const ranges: { start: number; end: number }[] = [];
  for (let start = 0; start < size; start += chunk) ranges.push({ start, end: Math.min(size, start + chunk) });
  return ranges;
}

export interface RushSummary { imported: number; failed: number; message: string; details: string[]; proxyAdvised: string[] }

/** Une phrase pour la bulle, puis une ligne par avertissement ou refus (avec le nom du fichier). */
export function summarizeRushes(reports: RushReport[]): RushSummary {
  const ok = reports.filter((r) => r.rel && !r.error), bad = reports.filter((r) => r.error);
  const plural = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`;
  const details = [
    ...bad.map((r) => `${r.name} : ${r.error}`),
    ...ok.flatMap((r) => (r.assessment?.warnings ?? []).map((w) => `${r.name} : ${w}`)),
  ];
  const proxyAdvised = ok.filter((r) => r.assessment?.long && r.assessment.kind === 'video').map((r) => r.rel as string);
  const head = ok.length ? `${plural(ok.length, 'fichier importé', 'fichiers importés')} dans le Studio` : 'Rien n\u2019a été importé';
  const tail = bad.length ? ` · ${plural(bad.length, 'refusé', 'refusés')}` : '';
  return { imported: ok.length, failed: bad.length, message: `${head}${tail}.`, details, proxyAdvised };
}
