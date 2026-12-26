/** Personnages 2D dessinés par code (aucune image livrée, aucune licence) : une petite bibliothèque, des poses, des expressions, une bouche qui suit la voix.
 *  Le dessin se fait sur un canevas de 540 × 960 ; les fonctions de choix (bouche, personnage, décor) sont pures et testées. */
export const CANVAS_W = 540;
export const CANVAS_H = 960;
export const CLIP_FPS = 15;

export type Pose = 'debout' | 'bras-leves' | 'penche';
export type Expression = 'neutre' | 'content' | 'triste' | 'surpris' | 'colere';
export type HairStyle = 'court' | 'long' | 'chauve' | 'boucles';
export interface CharacterSpec { id: string; name: string; skin: string; hair: string; hairStyle: HairStyle; shirt: string; glasses?: boolean }

export const POSES: Pose[] = ['debout', 'bras-leves', 'penche'];
export const EXPRESSIONS: Expression[] = ['neutre', 'content', 'triste', 'surpris', 'colere'];

export const PRESETS: CharacterSpec[] = [
  { id: 'lea', name: 'Léa', skin: '#f1c9a5', hair: '#5b3a29', hairStyle: 'long', shirt: '#e4572e' },
  { id: 'max', name: 'Max', skin: '#c68c5f', hair: '#1f1a17', hairStyle: 'court', shirt: '#2e86ab', glasses: true },
  { id: 'nour', name: 'Nour', skin: '#8d5a3b', hair: '#101010', hairStyle: 'boucles', shirt: '#f2b134' },
  { id: 'sam', name: 'Sam', skin: '#ffdbb8', hair: '#d9a441', hairStyle: 'court', shirt: '#5fa35f' },
  { id: 'pap', name: 'Papi', skin: '#e8b998', hair: '#d8d8d8', hairStyle: 'chauve', shirt: '#7b5ea7', glasses: true },
  { id: 'zoe', name: 'Zoé', skin: '#a56a46', hair: '#7a1f3d', hairStyle: 'long', shirt: '#3dbfa3' },
];
export const presetOf = (id: string): CharacterSpec | undefined => PRESETS.find((p) => p.id === id.toLowerCase() || p.name.toLowerCase() === id.toLowerCase());
/** Un personnage par nom de locuteur : un préréglage connu s'il porte ce nom, sinon le suivant de la liste ; le même nom donne toujours le même personnage. */
export function assignCharacters(names: string[]): Map<string, CharacterSpec> {
  const out = new Map<string, CharacterSpec>(), taken = new Set<string>();
  for (const n of names) { const p = presetOf(n); if (p && !out.has(n)) { out.set(n, p); taken.add(p.id); } }
  let next = 0;
  for (const n of names) {
    if (out.has(n)) continue;
    while (taken.has(PRESETS[next % PRESETS.length]!.id) && taken.size < PRESETS.length) next++;
    const p = PRESETS[next % PRESETS.length]!; out.set(n, { ...p, name: n }); taken.add(p.id); next++;
  }
  return out;
}

export interface Backdrop { id: string; label: string; top: string; bottom: string; floor?: string }
export const BACKDROPS: Backdrop[] = [
  { id: 'chambre', label: 'Chambre', top: '#f6e7d8', bottom: '#e8cdb4', floor: '#b88a64' },
  { id: 'rue', label: 'Rue', top: '#9ed0f2', bottom: '#d8e6ee', floor: '#6b6f78' },
  { id: 'ciel', label: 'Ciel', top: '#5ab0ee', bottom: '#d9f0ff' },
  { id: 'bureau', label: 'Bureau', top: '#dfe6ec', bottom: '#c3ced8', floor: '#8a7a68' },
  { id: 'nuit', label: 'Nuit', top: '#0e1a3a', bottom: '#2a3f7a', floor: '#1b2238' },
];
export const backdropOf = (id: string): Backdrop | undefined => BACKDROPS.find((b) => b.id === id);

/** Bouche selon le volume de la voix (0 à 1) : fermée, petite, moyenne ou grande, avec un seuil de bruit. */
export type Mouth = 0 | 1 | 2 | 3;
const MOUTH_STEPS = [0.12, 0.35, 0.65];
export const mouthLevel = (volume: number): Mouth => (volume < MOUTH_STEPS[0]! ? 0 : volume < MOUTH_STEPS[1]! ? 1 : volume < MOUTH_STEPS[2]! ? 2 : 3);
/** Un clignement environ toutes les 3,2 s, sur deux images. */
export const isBlinking = (frame: number, fps = CLIP_FPS): boolean => { const period = Math.round(3.2 * fps); return frame % period < 2 && frame >= period - 1; };
/** Nombre d'images d'un clip pour une voix de `volumes.length` images, plus une courte fin muette. */
export const clipFrames = (volumes: number[], tail = 4): number => Math.max(1, volumes.length + tail);

export interface DrawState { pose: Pose; expression: Expression; mouth: Mouth; blink: boolean; frame: number }

function backdrop(ctx: CanvasRenderingContext2D, b: Backdrop): void {
  const g = ctx.createLinearGradient(0, 0, 0, CANVAS_H); g.addColorStop(0, b.top); g.addColorStop(1, b.bottom);
  ctx.fillStyle = g; ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  if (b.floor) { ctx.fillStyle = b.floor; ctx.fillRect(0, CANVAS_H * 0.78, CANVAS_W, CANVAS_H * 0.22); }
  if (b.id === 'nuit') { ctx.fillStyle = '#fff'; for (let i = 0; i < 30; i++) ctx.fillRect((i * 97) % CANVAS_W, (i * 53) % (CANVAS_H * 0.5), 3, 3); }
  if (b.id === 'ciel') { ctx.fillStyle = 'rgba(255,255,255,0.85)'; for (const [x, y] of [[110, 180], [380, 300], [200, 520]] as const) { ctx.beginPath(); ctx.ellipse(x, y, 70, 28, 0, 0, Math.PI * 2); ctx.ellipse(x + 40, y - 14, 50, 26, 0, 0, Math.PI * 2); ctx.fill(); } }
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, width: number, color: string): void {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

/** Le personnage entier, centré dans le bas du cadre. `breath` fait respirer le corps très légèrement. */
export function drawCharacter(ctx: CanvasRenderingContext2D, c: CharacterSpec, s: DrawState): void {
  const cx = CANVAS_W / 2, breath = Math.sin(s.frame / 5) * 3, lean = s.pose === 'penche' ? 18 : 0;
  const headY = 430 + breath, headR = 105, bodyTop = headY + headR - 8;
  // jambes et corps
  line(ctx, cx - 40, bodyTop + 250, cx - 46, 790, 26, '#33384a'); line(ctx, cx + 40, bodyTop + 250, cx + 46, 790, 26, '#33384a');
  ctx.fillStyle = c.shirt; ctx.beginPath(); ctx.roundRect(cx - 90 + lean, bodyTop, 180, 270, 46); ctx.fill();
  // bras
  const armUp = s.pose === 'bras-leves';
  line(ctx, cx - 86 + lean, bodyTop + 40, cx - (armUp ? 150 : 120), armUp ? bodyTop - 90 : bodyTop + 190, 30, c.shirt);
  line(ctx, cx + 86 + lean, bodyTop + 40, cx + (armUp ? 150 : 120), armUp ? bodyTop - 90 : bodyTop + 190, 30, c.shirt);
  ctx.fillStyle = c.skin; for (const sign of [-1, 1]) { ctx.beginPath(); ctx.arc(cx + sign * (armUp ? 150 : 120) + lean, armUp ? bodyTop - 98 : bodyTop + 198, 22, 0, Math.PI * 2); ctx.fill(); }
  // cou et tête
  ctx.fillStyle = c.skin; ctx.fillRect(cx - 24 + lean, headY + headR - 30, 48, 50);
  const hx = cx + lean;
  if (c.hairStyle === 'long') { ctx.fillStyle = c.hair; ctx.beginPath(); ctx.roundRect(hx - headR - 12, headY - headR + 6, (headR + 12) * 2, headR * 2 + 80, 70); ctx.fill(); }
  ctx.fillStyle = c.skin; ctx.beginPath(); ctx.ellipse(hx, headY, headR, headR * 1.08, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = c.hair;
  if (c.hairStyle === 'court' || c.hairStyle === 'long') { ctx.beginPath(); ctx.ellipse(hx, headY - headR * 0.55, headR * 1.02, headR * 0.62, 0, Math.PI, 0); ctx.fill(); }
  if (c.hairStyle === 'boucles') for (let i = -3; i <= 3; i++) { ctx.beginPath(); ctx.arc(hx + i * 30, headY - headR * 0.85 + Math.abs(i) * 8, 36, 0, Math.PI * 2); ctx.fill(); }
  // yeux et sourcils
  const eyeY = headY - 12;
  for (const sign of [-1, 1]) {
    const ex = hx + sign * 42;
    ctx.fillStyle = '#fff'; if (!s.blink) { ctx.beginPath(); ctx.ellipse(ex, eyeY, 17, s.expression === 'surpris' ? 22 : 16, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(ex, eyeY + 2, 8, 0, Math.PI * 2); ctx.fill(); }
    else line(ctx, ex - 16, eyeY + 2, ex + 16, eyeY + 2, 5, '#222');
    const tilt = s.expression === 'colere' ? sign * 10 : s.expression === 'triste' ? -sign * 10 : 0, lift = s.expression === 'surpris' ? -14 : 0;
    line(ctx, ex - 20, eyeY - 34 + lift + tilt, ex + 20, eyeY - 34 + lift - tilt, 7, c.hair === '#d8d8d8' ? '#999' : c.hair);
  }
  if (c.glasses) { ctx.strokeStyle = '#222'; ctx.lineWidth = 5; for (const sign of [-1, 1]) { ctx.beginPath(); ctx.arc(hx + sign * 42, eyeY, 26, 0, Math.PI * 2); ctx.stroke(); } line(ctx, hx - 16, eyeY, hx + 16, eyeY, 5, '#222'); }
  // bouche : ouverte selon la voix, sinon courbe de l'expression
  const my = headY + 52;
  if (s.mouth > 0) { ctx.fillStyle = '#7a1f2b'; ctx.beginPath(); ctx.ellipse(hx, my, 22 + s.mouth * 5, 5 + s.mouth * 9, 0, 0, Math.PI * 2); ctx.fill(); }
  else {
    ctx.strokeStyle = '#7a1f2b'; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath();
    const bend = s.expression === 'content' ? 16 : s.expression === 'triste' ? -14 : s.expression === 'surpris' ? 0 : 0;
    ctx.moveTo(hx - 30, my); ctx.quadraticCurveTo(hx, my + bend, hx + 30, my); ctx.stroke();
  }
}

/** Une image du clip : décor puis personnage. */
export function drawFrame(ctx: CanvasRenderingContext2D, c: CharacterSpec, b: Backdrop, s: DrawState): void { backdrop(ctx, b); drawCharacter(ctx, c, s); }
