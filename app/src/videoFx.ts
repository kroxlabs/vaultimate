/** Effets sur le rythme : le film connaît son tempo (`film.beat`), chaque plan choisit ses effets. Pur. */
export const FX = [['pulse', 'Pulsation : léger zoom à chaque temps'], ['flash', 'Flash : éclair de lumière à chaque temps'], ['shake', 'Secousse : tremblement à chaque temps']] as const;
export interface Beat { bpm: number; first: number; every: number }
export const fxNames = (): string[] => FX.map(([id]) => id);
export function cleanFx(v: unknown): string[] {
  const list = typeof v === 'string' ? [v] : Array.isArray(v) ? v : [];
  return [...new Set(list.filter((x): x is string => typeof x === 'string' && fxNames().includes(x)))].slice(0, 3);
}
export const badFx = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  const list = typeof v === 'string' ? [v] : Array.isArray(v) ? v : null;
  if (!list) return 'fx must be a list of effect names';
  const bad = list.find((x) => typeof x !== 'string' || (x !== '' && !fxNames().includes(x)));
  return bad === undefined ? null : `unknown effect "${String(bad)}". Library: ${fxNames().join(', ')} (several allowed, [] for none). They follow the film's beat: first set it with {op:'film', beat:{bpm, first}} (values from audio_tempo)`;
};
/** Le tempo du film : bpm 40 à 220, `first` = un instant de film où tombe un temps fort, `every` = un effet tous les 1, 2, 4 ou 8 temps. */
export function parseBeat(v: unknown): Beat | string {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return 'beat must be {bpm, first, every?}';
  const bpm = Number(o.bpm), first = Number(o.first ?? 0), every = o.every === undefined ? 1 : Number(o.every);
  if (!(bpm >= 40 && bpm <= 220)) return 'beat.bpm must be between 40 and 220';
  if (!(first >= 0 && first < 3600)) return 'beat.first must be a film time in seconds ≥ 0';
  if (![1, 2, 4, 8].includes(every)) return 'beat.every must be 1, 2, 4 or 8';
  return { bpm: Math.round(bpm * 100) / 100, first: Math.round(first * 1000) / 1000, every };
}

/** Temps forts du film : `first` + un multiple de la période, jamais avant 0. */
export const beatPeriod = (b: Beat): number => (60 / b.bpm) * b.every;
/** Le temps fort le plus proche d'un instant du film (arrondi au millième). */
export function nearestBeat(t: number, b: Beat): number {
  const p = beatPeriod(b), k = Math.max(0, Math.round((t - b.first) / p));
  return Math.round((b.first + k * p) * 1000) / 1000;
}
