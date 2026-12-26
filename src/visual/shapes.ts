/** Formes en nuage de points, produites par le code (aucun modèle externe). Repère : hauteur de -1 à 1. */

export type ShapeId = 'body' | 'brain' | 'galaxy' | 'matrix' | 'topics' | 'table' | 'waves';
export const SHAPES: ShapeId[] = ['body', 'brain', 'galaxy', 'matrix', 'topics', 'table', 'waves'];

/** Cadre des vues sur le temps, partagé entre le placement, le décor et les légendes. */
export const TABLE = { left: -1.05, width: 2.3, top: 0.8, height: 1.6, months: 12, rows: 10 };
export const WAVES = { left: -1.1, width: 2.3, floor: -0.3, rise: 0.4, depth: 2, rows: 8 };
/** Points à garder dans le cadre en plus des notes : légendes des vues sur le temps, colonne sous le cerveau. */
export const FRAME: Partial<Record<ShapeId, V3[]>> = {
  table: [[-1.55, 0.96, 0], [1.3, -0.86, 0]],
  waves: [[-1.5, -0.45, -1], [-1.5, -0.45, 1.15], [1.28, 0.3, -1], [1.28, -0.45, 1.15]],
  brain: [[0, -1.18, -0.56]],
};

/** Formes proposées : le réseau (par défaut) et les quatre formes à décor. */
export type ViewShape = 'network' | ShapeId;
export const VIEW_SHAPES: ViewShape[] = ['network', ...SHAPES];

export type V3 = [number, number, number];
type Sampler = (rnd: () => number) => V3;
interface Part { weight: number; sample: Sampler }

const TAU = Math.PI * 2;

export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function sphereDir(r: () => number): V3 {
  const u = r() * 2 - 1;
  const a = r() * TAU;
  const q = Math.sqrt(1 - u * u);
  return [q * Math.cos(a), u, q * Math.sin(a)];
}

/** Surface d'un membre : segment entouré d'un rayon variable. */
function limb(a: V3, b: V3, ra: number, rb: number): Sampler {
  return (r) => {
    const t = r();
    const p = lerp3(a, b, t);
    const ang = r() * TAU;
    const rad = (ra + (rb - ra) * t) * (1 + 0.12 * Math.sin(t * Math.PI));
    return [p[0] + Math.cos(ang) * rad, p[1], p[2] + Math.sin(ang) * rad];
  };
}

function ball(c: V3, rx: number, ry: number, rz: number): Sampler {
  return (r) => {
    const d = sphereDir(r);
    return [c[0] + d[0] * rx, c[1] + d[1] * ry, c[2] + d[2] * rz];
  };
}

/** Profil du torse : hauteur, demi-largeur, demi-profondeur. Partagé avec le placement des notes. */
export const TORSO: V3[] = [[0.68, 0.043, 0.043], [0.61, 0.07, 0.055], [0.565, 0.2, 0.082], [0.46, 0.17, 0.105], [0.3, 0.125, 0.082], [0.17, 0.112, 0.075], [0.06, 0.15, 0.09], [-0.03, 0.145, 0.085]];

export interface Limb { id: 'upperArm' | 'foreArm' | 'hand' | 'thigh' | 'shin' | 'foot'; a: V3; b: V3; ra: number; rb: number; weight: number }

/** Segments des membres d'un côté (s = -1 ou 1) : extrémités et rayons. */
export function limbs(s: -1 | 1): Limb[] {
  const shoulder: V3 = [0.205 * s, 0.545, 0];
  const elbow: V3 = [0.285 * s, 0.25, -0.005];
  const wrist: V3 = [0.345 * s, -0.025, 0.02];
  const hip: V3 = [0.092 * s, 0.03, 0];
  const knee: V3 = [0.112 * s, -0.44, 0.008];
  const ankle: V3 = [0.12 * s, -0.885, -0.01];
  return [
    { id: 'upperArm', a: shoulder, b: elbow, ra: 0.052, rb: 0.037, weight: 3.4 },
    { id: 'foreArm', a: elbow, b: wrist, ra: 0.038, rb: 0.021, weight: 2.8 },
    { id: 'hand', a: wrist, b: [wrist[0] + 0.03 * s, -0.13, 0.04], ra: 0.027, rb: 0.014, weight: 0.9 },
    { id: 'thigh', a: hip, b: knee, ra: 0.083, rb: 0.047, weight: 5.4 },
    { id: 'shin', a: knee, b: ankle, ra: 0.05, rb: 0.025, weight: 4 },
    { id: 'foot', a: ankle, b: [0.13 * s, -0.955, 0.09], ra: 0.027, rb: 0.016, weight: 0.8 },
  ];
}

export const HEAD: { center: V3; rx: number; ry: number; rz: number } = { center: [0, 0.8, 0], rx: 0.095, ry: 0.125, rz: 0.105 };

/** La silhouette seule, sans intérieur ni repère. */
function bodyParts(): Part[] {
  const parts: Part[] = [{ weight: 4, sample: ball(HEAD.center, HEAD.rx, HEAD.ry, HEAD.rz) }];
  for (const s of [-1, 1] as const) for (const l of limbs(s)) parts.push({ weight: l.weight, sample: limb(l.a, l.b, l.ra, l.rb) });
  // Torse : ellipses interpolées selon la hauteur.
  parts.push({ weight: 15, sample: (r) => {
    const s = r() * (TORSO.length - 1);
    const i = Math.min(TORSO.length - 2, Math.floor(s));
    const p = lerp3(TORSO[i], TORSO[i + 1], s - i);
    const a = r() * TAU;
    return [Math.cos(a) * p[1], p[0], Math.sin(a) * p[2]];
  } });
  return parts;
}

/** Dimensions du cerveau, partagées avec le placement des notes. */
export const BRAIN = { rx: 0.56, ry: 0.52, rz: 0.74, gap: 0.035 };

/**
 * Surface d'un hémisphère vue comme une déformation d'ellipsoïde. L'axe z pointe vers le front.
 * Lobe temporal descendu, dessous aplati, front plus étroit que l'arrière.
 */
export function brainSurface(dx: number, dy: number, dz: number, side: -1 | 1, depth = 1): V3 {
  const flatten = dy < 0 ? 0.62 : 1;
  const narrow = 1 - 0.14 * Math.max(0, dz) ** 2;
  const temporal = Math.exp(-((dz - 0.25) ** 2) * 5 - ((dy + 0.5) ** 2) * 9);
  const sylvian = 1 - 0.13 * Math.exp(-((dy + 0.2 - dz * 0.28) ** 2) * 110) * Math.max(0, 1 - Math.abs(dz - 0.1));
  const x = side * (BRAIN.gap + Math.abs(dx) * (BRAIN.rx + 0.07 * temporal) * narrow * sylvian);
  const y = dy * BRAIN.ry * flatten - 0.16 * temporal;
  const z = dz * BRAIN.rz * (1 + 0.04 * dy);
  return [x * depth, y * depth, z * depth];
}

/** Circonvolutions : des sillons sinueux et nets, laissés vides entre deux crêtes denses. */
const folds = (d: V3, side: number): number => {
  const wx = d[0] * 5.2 + 1.5 * Math.sin(d[1] * 4.1 + d[2] * 2.3 + side);
  const wy = d[1] * 5.6 + 1.5 * Math.sin(d[2] * 4.7 + d[0] * 2.9);
  const wz = d[2] * 5.0 + 1.5 * Math.sin(d[0] * 3.7 + d[1] * 3.1 - side);
  // Surface gyroïde : ses lignes de niveau zéro dessinent un réseau de sillons continus.
  return Math.abs(Math.sin(wx) * Math.cos(wy) + Math.sin(wy) * Math.cos(wz) + Math.sin(wz) * Math.cos(wx));
};

function hemisphere(side: -1 | 1): Sampler {
  return (r) => {
    let d: V3 = [1, 0, 0];
    let ridge = 0;
    for (let tries = 0; tries < 24; tries++) {
      d = sphereDir(r);
      d[0] = Math.abs(d[0]);
      ridge = Math.min(1, folds(d, side) / 0.7);
      if (r() < 0.004 + ridge ** 5) break;
    }
    return brainSurface(d[0], d[1], d[2], side, 0.945 + 0.065 * ridge);
  };
}

/** Le cerveau seul : deux hémisphères et le cervelet strié. */
function brainParts(): Part[] {
  return [
    { weight: 45, sample: hemisphere(-1) },
    { weight: 45, sample: hemisphere(1) },
    { weight: 12, sample: (r) => {
      const d = sphereDir(r);
      const stripe = Math.floor((d[1] * 0.5 + 0.5) * 13 + r() * 0.28);
      const y = (stripe / 13) * 2 - 1;
      const q = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y)));
      const a = Math.atan2(d[2], d[0]);
      const lobe = 1 - 0.16 * Math.exp(-(Math.cos(a) ** 2) * 40);
      return [Math.cos(a) * q * 0.36 * lobe, -0.37 + y * 0.15, -0.46 + Math.sin(a) * q * 0.25 * lobe];
    } },
    // Le tronc, puis les vertèbres.
    { weight: 7, sample: (r) => { const t = r(); const a = r() * TAU; const k = 0.11 - t * 0.06; return [Math.cos(a) * k, -0.3 - t * 0.3, -0.12 - t * 0.17 + Math.sin(a) * k]; } },
    { weight: 6, sample: (r) => { const i = Math.floor(r() * 6); const a = r() * TAU; const k = 0.062 - i * 0.004; return [Math.cos(a) * k, -0.62 - i * 0.052 + (r() - 0.5) * 0.016, -0.3 - i * 0.022 + Math.sin(a) * k]; } },
  ];
}

/** Décor de la galaxie : deux grands bras et de la poussière. Les étoiles qui comptent sont les notes. */
function galaxyParts(): Part[] {
  const arm = (turn: number): Sampler => (r) => {
    const t = r();
    const k = 0.08 + t * 1.45;
    const a = turn + t * 4.4 + (r() - 0.5) * (0.5 - t * 0.2);
    return [Math.cos(a) * k, (r() - 0.5) * 0.04, Math.sin(a) * k];
  };
  return [
    { weight: 14, sample: arm(0) },
    { weight: 14, sample: arm(Math.PI) },
    { weight: 10, sample: (r) => { const a = r() * TAU; const k = Math.sqrt(r()) * 1.55; return [Math.cos(a) * k, (r() - 0.5) * 0.06, Math.sin(a) * k]; } },
    { weight: 3, sample: (r) => { const d = sphereDir(r); const k = 1.1 + r() * 0.9; return [d[0] * k, d[1] * k * 0.7, d[2] * k]; } },
  ];
}

/** Décor du tableau : les séparations des mois. */
function tableParts(): Part[] {
  return [{ weight: 1, sample: (r) => [TABLE.left + (Math.round(r() * TABLE.months) / TABLE.months) * TABLE.width, TABLE.top - r() * TABLE.height, -0.01] }];
}

/** Décor des vagues : un sol, une ligne par dossier et un repère par mois. */
function wavesParts(): Part[] {
  return [
    { weight: 3, sample: (r) => [WAVES.left + r() * WAVES.width, WAVES.floor, (Math.round(r() * (WAVES.rows - 1)) / (WAVES.rows - 1) - 0.5) * WAVES.depth] },
    { weight: 1, sample: (r) => [WAVES.left + (Math.round(r() * 12) / 12) * WAVES.width, WAVES.floor, (r() - 0.5) * WAVES.depth] },
  ];
}

/** Décor des données : un sol quadrillé. Les colonnes sont faites des notes. */
function matrixParts(): Part[] {
  const grid = (step: number): Sampler => (r) => {
    const line = (Math.round(r() * step) / step - 0.5) * 1.7;
    const along = (r() - 0.5) * 1.7;
    return r() < 0.5 ? [line, -0.54, along] : [along, -0.54, line];
  };
  return [
    { weight: 20, sample: grid(8) },
    { weight: 24, sample: grid(24) },
  ];
}

/** Demi-largeur de chaque forme, utilisée pour le cadrage sur écran étroit. */
/** Décor des sujets : une coquille légère. Les thèmes sont faits des notes. */
function topicsParts(): Part[] {
  return [{ weight: 1, sample: (r) => { const d = sphereDir(r); return [d[0] * 1.02, d[1] * 1.02, d[2] * 1.02]; } }];
}

export const HALF_WIDTH: Record<ShapeId, number> = { body: 0.4, brain: 0.82, galaxy: 1.3, matrix: 0.95, topics: 1, table: 1.4, waves: 1.35 };

/** Positions des particules de décor (trois valeurs par particule). */
export function buildCloud(id: ShapeId, count: number): Float32Array {
  const parts = { body: bodyParts, brain: brainParts, galaxy: galaxyParts, matrix: matrixParts, topics: topicsParts, table: tableParts, waves: wavesParts }[id]();
  const total = parts.reduce((sum, p) => sum + p.weight, 0);
  const rnd = random({ body: 11, brain: 23, galaxy: 37, matrix: 53, topics: 71, table: 83, waves: 97 }[id]);
  const positions = new Float32Array(count * 3);
  let part = 0;
  let edge = (parts[0].weight / total) * count;
  for (let i = 0; i < count; i++) {
    while (i >= edge && part < parts.length - 1) edge += (parts[++part].weight / total) * count;
    positions.set(parts[part].sample(rnd), i * 3);
  }
  // Mélange des index : pendant une transition, les particules se croisent au lieu de glisser par blocs.
  const mix = random(99);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(mix() * (i + 1));
    for (let k = 0; k < 3; k++) {
      const t = positions[i * 3 + k];
      positions[i * 3 + k] = positions[j * 3 + k];
      positions[j * 3 + k] = t;
    }
  }
  return positions;
}
