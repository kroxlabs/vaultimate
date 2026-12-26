/** Étalonnage d'un plan : réglages numériques (jamais de texte libre envoyé au moteur) et bibliothèque de looks. Pur. */
export interface Grade { name: string; brightness: number; contrast: number; saturation: number; gamma: number; warmth: number; vignette: number; grain: number; sharpen: number; /** stabilisation de la source (0 à 1) */ stabilize: number; /** flou de mouvement par mélange d'images (0 à 1) */ mblur: number; /** ralenti lissé : images intermédiaires calculées quand le plan est ralenti (0 ou plus : actif) */ smooth: number; /** courbe de tons : points [entrée, sortie] de 0 à 1 */ curve?: [number, number][] }
export const NEUTRAL: Grade = { name: '', brightness: 0, contrast: 1, saturation: 1, gamma: 1, warmth: 0, vignette: 0, grain: 0, sharpen: 0, stabilize: 0, mblur: 0, smooth: 0 };
const g = (name: string, o: Partial<Grade>): Grade => ({ ...NEUTRAL, name, ...o });
export const GRADES: Grade[] = [
  g('neutre', {}),
  g('chaud', { warmth: 0.35, contrast: 1.05, saturation: 1.1 }),
  g('froid', { warmth: -0.35, contrast: 1.05 }),
  g('cinema', { contrast: 1.15, saturation: 0.9, warmth: 0.15, vignette: 0.35, grain: 0.15 }),
  g('vif', { contrast: 1.12, saturation: 1.45, sharpen: 0.3 }),
  g('delave', { contrast: 0.9, saturation: 0.65, brightness: 0.04, grain: 0.1 }),
  g('noir-blanc', { saturation: 0, contrast: 1.2, grain: 0.15, vignette: 0.25 }),
  g('contraste', { contrast: 1.3, saturation: 1.1, gamma: 0.95 }),
  g('doux', { contrast: 0.92, saturation: 1.05, brightness: 0.03, vignette: 0.15 }),
  g('tiktok', { contrast: 1.1, saturation: 1.25, sharpen: 0.35, brightness: 0.02 }),
];
const RANGES: Record<Exclude<keyof Grade, 'name' | 'curve'>, [number, number]> = { brightness: [-0.4, 0.4], contrast: [0.5, 1.8], saturation: [0, 2.5], gamma: [0.6, 1.6], warmth: [-1, 1], vignette: [0, 1], grain: [0, 1], sharpen: [0, 1], stabilize: [0, 1], mblur: [0, 1], smooth: [0, 1] };
const clamp = (v: unknown, [lo, hi]: [number, number], d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 100) / 100 : d);
/** Le réglage tel qu'envoyé au rendu : les réglages ajoutés après coup (stabilisation, flou, ralenti lissé) n'y figurent que s'ils servent, pour qu'un film d'avant se rende octet pour octet comme avant. */
export const forRender = (x: Grade): Partial<Grade> => { const o: Partial<Grade> = { ...x }; for (const k of ['stabilize', 'mblur', 'smooth'] as const) if (!o[k]) delete o[k]; if (!o.curve) delete o.curve; return o; };
export const isNeutral = (x: Grade): boolean => !x.curve && (Object.keys(RANGES) as (keyof typeof RANGES)[]).every((k) => x[k] === NEUTRAL[k]);
/** Courbe de tons : 2 à 9 points [entrée, sortie] entre 0 et 1, rangés par entrée ; sinon rien (une courbe droite, ou des entrées confondues, ne change rien). */
export function cleanCurve(v: unknown): [number, number][] | undefined {
  if (!Array.isArray(v) || v.length < 2 || v.length > 9) return undefined;
  const pts: [number, number][] = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number' || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return undefined;
    pts.push([Math.round(Math.min(1, Math.max(0, p[0])) * 1000) / 1000, Math.round(Math.min(1, Math.max(0, p[1])) * 1000) / 1000]);
  }
  pts.sort((a, b) => a[0] - b[0]);
  if (pts.some((p, i) => i > 0 && p[0] - pts[i - 1]![0] < 0.005) || pts.every((p) => Math.abs(p[0] - p[1]) < 0.0005)) return undefined;
  return pts;
}

/** Un look de la bibliothèque (nom) ou des réglages {brightness, contrast, saturation, gamma, warmth, vignette, grain, sharpen} ; le reste de la bibliothèque est complété par les valeurs neutres. */
export function gradeOf(v: unknown): Grade {
  if (typeof v === 'string') return { ...(GRADES.find((x) => x.name === v) ?? NEUTRAL) };
  if (!v || typeof v !== 'object') return { ...NEUTRAL };
  const o = v as Record<string, unknown>;
  const ref = typeof o.preset === 'string' ? o.preset : o.name; // `name` : un réglage déjà enregistré qui repasse par ici
  const base = typeof ref === 'string' ? GRADES.find((x) => x.name === ref) : undefined;
  const b = base ?? NEUTRAL, out: Grade = { ...NEUTRAL, name: '' };
  for (const k of Object.keys(RANGES) as (keyof typeof RANGES)[]) out[k] = clamp(o[k], RANGES[k], b[k]);
  const same = base && (Object.keys(RANGES) as (keyof typeof RANGES)[]).every((k) => out[k] === base[k]);
  const curve = cleanCurve(o.curve);
  if (curve) out.curve = curve;
  out.name = same && !curve ? base.name : isNeutral(out) ? '' : 'perso';
  return out;
}
export function badGrade(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') return GRADES.some((x) => x.name === v) ? null : `unknown grade "${v}". Library: ${GRADES.map((x) => x.name).join(', ')}; or your own settings {brightness -0.4..0.4, contrast 0.5..1.8, saturation 0..2.5, gamma 0.6..1.6, warmth -1..1, vignette 0..1, grain 0..1, sharpen 0..1, stabilize 0..1 (steadies a shaky shot, crops a little), mblur 0..1 (motion blur on camera moves), smooth 0..1 (smooth slow motion: computes in-between frames on a slowed shot, slow to render)} (optionally with "preset" as a base)`;
  if (typeof v !== 'object') return 'grade must be a name or an object of settings';
  const p = (v as Record<string, unknown>).preset;
  return p !== undefined && !GRADES.some((x) => x.name === p) ? `unknown preset "${String(p)}"` : null;
}
export function gradeLabel(x: Grade): string {
  if (isNeutral(x)) return 'none';
  if (x.name && x.name !== 'perso') return x.name;
  const entries: [string, unknown][] = (Object.keys(RANGES) as (keyof typeof RANGES)[]).filter((k) => x[k] !== NEUTRAL[k]).map((k) => [k, x[k]]);
  if (x.curve) entries.push(['curve', x.curve]);
  return JSON.stringify(Object.fromEntries(entries));
}
