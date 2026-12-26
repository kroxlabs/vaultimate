/** Studio : plan de vidéo, scènes (titres, motion design), bibliothèque d'animations, préréglages d'export, plan de rendu. Pur, sans DOM. */
import { duration, type Cut } from './montage';
import type { SubTrack } from './subs';

export const MEDIA_EXT = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
export const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
export const AUDIO_EXT = /\.(mp3|wav|flac|m4a|aac|ogg)$/i;
export const mediaKind = (p: string): 'video' | 'image' | 'audio' | null => (MEDIA_EXT.test(p) ? 'video' : IMAGE_EXT.test(p) ? 'image' : AUDIO_EXT.test(p) ? 'audio' : null);
export interface Probe { duration: number; width: number; height: number; fps: number; video: boolean; audio: boolean; vcodec: string; size: number }

/* ---------- animations ---------- */
export type AnimId = 'none' | 'fade' | 'slide-up' | 'slide-down' | 'slide-left' | 'slide-right' | 'pop' | 'typewriter';
export interface AnimDef { id: AnimId; label: string; about: string; render: boolean; out: boolean }
export const ANIMS: AnimDef[] = [
  { id: 'none', label: 'Aucune', about: 'Apparaît et disparaît net.', render: true, out: true },
  { id: 'fade', label: 'Fondu', about: 'Opacité de 0 à 100 %.', render: true, out: true },
  { id: 'slide-up', label: 'Montée', about: 'Monte de 60 px en fondu.', render: true, out: true },
  { id: 'slide-down', label: 'Descente', about: 'Descend de 60 px en fondu.', render: true, out: true },
  { id: 'slide-left', label: 'Entrée par la droite', about: 'Glisse de 120 px vers la gauche.', render: true, out: true },
  { id: 'slide-right', label: 'Entrée par la gauche', about: 'Glisse de 120 px vers la droite.', render: true, out: true },
  { id: 'pop', label: 'Pop', about: 'Grandit de 60 % à 100 %. Rendu final : fondu seulement.', render: false, out: true },
  { id: 'typewriter', label: 'Machine à écrire', about: 'Lettre par lettre (texte). Rendu final : fondu seulement.', render: false, out: false },
];
export const animLabel = (id: string): string => ANIMS.find((a) => a.id === id)?.label ?? id;
const isAnim = (v: unknown): v is AnimId => typeof v === 'string' && ANIMS.some((a) => a.id === v);

/* ---------- scènes ---------- */
export type LayerType = 'text' | 'rect' | 'image';
export interface Layer {
  id: string; type: LayerType; name: string; x: number; y: number; w: number; h: number; t0: number; t1: number;
  text: string; font: string; size: number; weight: number; color: string; align: 'left' | 'center' | 'right'; fill: string; radius: number; opacity: number; src: string; fit: 'contain' | 'cover' | 'stretch';
  in: AnimId; out: AnimId; animDur: number;
}
export interface Scene { id: string; name: string; w: number; h: number; start: number; dur: number; bg: string; layers: Layer[]; by: string; status: 'proposé' | 'validé'; inRender: boolean }
export interface StudioPlan { template: string; sections: { id: string; label: string; target: number }[] }
export const FONTS = ['Space Grotesk', 'Arial', 'Verdana', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Impact', 'Segoe UI', 'Comic Sans MS'];

const HUMAN = 'Vous';
const n = (v: unknown, lo: number, hi: number, d: number): number => { const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN; return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const s = (v: unknown, max: number, d = ''): string => (typeof v === 'string' ? v.slice(0, max) : d);
const color = (v: unknown, d: string): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
let seq = 0;
const uid = (p: string, now: number): string => `${p}${now.toString(36)}${(seq++).toString(36)}`;

export function newLayer(type: LayerType, now: number, over: Partial<Layer> = {}): Layer {
  const base: Layer = { id: uid('l', now), type, name: type === 'text' ? 'Texte' : type === 'image' ? 'Image' : 'Forme', x: 160, y: 140, w: type === 'text' ? 640 : type === 'image' ? 480 : 400, h: type === 'text' ? 120 : type === 'image' ? 270 : 80, t0: 0, t1: 5, text: type === 'text' ? 'Ton titre' : '', font: 'Space Grotesk', size: 72, weight: 700, color: '#ffffff', align: 'left', fill: '#000000', radius: 0, opacity: 1, src: '', fit: 'contain', in: 'fade', out: 'fade', animDur: 0.5 };
  return cleanLayer({ ...base, ...over }, now);
}
export function cleanLayer(r: Partial<Layer> & Record<string, unknown>, now: number): Layer {
  const t: LayerType = r.type === 'rect' ? 'rect' : r.type === 'image' ? 'image' : 'text';
  const t0 = n(r.t0, 0, 3600, 0);
  return {
    id: s(r.id, 40) || uid('l', now), type: t, name: s(r.name, 60, t === 'text' ? 'Texte' : t === 'image' ? 'Image' : 'Forme'), x: n(r.x, -4000, 8000, 0), y: n(r.y, -4000, 8000, 0), w: n(r.w, 4, 8000, 400), h: n(r.h, 4, 8000, 100),
    t0, t1: Math.max(t0 + 0.1, n(r.t1, 0.1, 3600, t0 + 5)), text: s(r.text, 2000), font: s(r.font, 60, 'Space Grotesk').replace(/[;{}"'<>]/g, ''), size: n(r.size, 6, 600, 64), weight: [300, 400, 500, 600, 700, 800, 900].includes(Number(r.weight)) ? Number(r.weight) : 700,
    color: color(r.color, '#ffffff'), align: r.align === 'center' || r.align === 'right' ? r.align : 'left', fill: color(r.fill, '#000000'), radius: n(r.radius, 0, 500, 0), opacity: n(r.opacity, 0, 1, 1), src: s(r.src, 200).replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter((p) => p && p !== '..').join('/'), fit: r.fit === 'cover' || r.fit === 'stretch' ? r.fit : 'contain',
    in: isAnim(r.in) ? r.in : 'fade', out: isAnim(r.out) && ANIMS.find((a) => a.id === r.out)?.out ? r.out : 'fade', animDur: n(r.animDur, 0, 5, 0.5),
  };
}
export function newScene(name: string, by: string, now: number, over: Partial<Scene> = {}): Scene {
  return { id: uid('s', now), name: s(name, 80, 'Scène'), w: 1920, h: 1080, start: 0, dur: 5, bg: '#00000000', layers: [], by, status: by === HUMAN ? 'validé' : 'proposé', inRender: true, ...over };
}
const cleanBg = (v: unknown): string => (typeof v === 'string' && /^(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8})$/.test(v) ? v : '#00000000');
export function parseScenes(text: string | null): Scene[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as unknown; if (!Array.isArray(raw)) return [];
    const out: Scene[] = [];
    for (const r of raw as Record<string, unknown>[]) {
      if (!r || typeof r.id !== 'string') continue;
      out.push({ id: r.id.slice(0, 40), name: s(r.name, 80, 'Scène'), w: n(r.w, 64, 4096, 1920), h: n(r.h, 64, 4096, 1080), start: n(r.start, 0, 86400, 0), dur: n(r.dur, 0.1, 3600, 5), bg: cleanBg(r.bg), by: s(r.by, 40, HUMAN), status: r.status === 'proposé' ? 'proposé' : 'validé', inRender: r.inRender !== false,
        layers: (Array.isArray(r.layers) ? r.layers : []).slice(0, 60).filter((l): l is Record<string, unknown> => !!l && typeof l === 'object').map((l) => cleanLayer(l as Partial<Layer> & Record<string, unknown>, 0)) });
      if (out.length >= 100) break;
    }
    return out;
  } catch { return []; }
}
export const serializeScenes = (x: Scene[]): string => JSON.stringify(x, null, 1);

/** État d'un calque à l'instant t de la scène : opacité, décalage, échelle, part de texte visible. null : hors de sa durée. */
export interface Pose { alpha: number; dx: number; dy: number; scale: number; chars: number }
export function poseAt(l: Layer, t: number): Pose | null {
  if (t < l.t0 || t > l.t1) return null;
  const p: Pose = { alpha: l.opacity, dx: 0, dy: 0, scale: 1, chars: 1 };
  const d = Math.max(0.001, l.animDur), tin = Math.min(1, (t - l.t0) / d), tout = Math.min(1, (l.t1 - t) / d);
  const ease = (x: number): number => 1 - (1 - x) * (1 - x);
  if (l.in !== 'none' && tin < 1) {
    const k = ease(tin);
    if (l.in === 'typewriter') p.chars = tin; else p.alpha *= k;
    if (l.in === 'slide-up') p.dy += 60 * (1 - k); if (l.in === 'slide-down') p.dy -= 60 * (1 - k);
    if (l.in === 'slide-left') p.dx += 120 * (1 - k); if (l.in === 'slide-right') p.dx -= 120 * (1 - k);
    if (l.in === 'pop') p.scale = 0.6 + 0.4 * k;
  }
  if (l.out !== 'none' && tout < 1) {
    const k = ease(tout); p.alpha *= k;
    if (l.out === 'slide-up') p.dy -= 60 * (1 - k); if (l.out === 'slide-down') p.dy += 60 * (1 - k);
    if (l.out === 'slide-left') p.dx -= 120 * (1 - k); if (l.out === 'slide-right') p.dx += 120 * (1 - k);
    if (l.out === 'pop') p.scale *= 0.6 + 0.4 * k;
  }
  return p;
}

/* ---------- modèles de scène ---------- */
export interface SceneTemplate { id: string; label: string; about: string; build: (now: number) => Scene }
const L = (type: LayerType, now: number, o: Partial<Layer>): Layer => newLayer(type, now, o);
export const SCENE_TEMPLATES: SceneTemplate[] = [
  { id: 'carton-titre', label: 'Carton titre', about: 'Titre centré avec sous-titre, fond noir.', build: (now) => newScene('Carton titre', HUMAN, now, { dur: 4, bg: '#000000', layers: [
    L('text', now, { name: 'Titre', text: 'TITRE DE LA VIDÉO', x: 160, y: 400, w: 1600, h: 160, size: 120, align: 'center', in: 'slide-up', out: 'fade', t1: 4 }),
    L('text', now, { name: 'Sous-titre', text: 'Sous-titre', x: 160, y: 580, w: 1600, h: 70, size: 44, weight: 400, align: 'center', color: '#bbbbbb', in: 'fade', t0: 0.4, t1: 4 })] }) },
  { id: 'bandeau-nom', label: 'Bandeau nom', about: 'Nom et fonction en bas à gauche, sur fond plein.', build: (now) => newScene('Bandeau nom', HUMAN, now, { dur: 5, layers: [
    L('rect', now, { name: 'Fond', x: 100, y: 840, w: 760, h: 150, fill: '#000000', opacity: 0.85, in: 'slide-right', out: 'slide-right', t1: 5 }),
    L('text', now, { name: 'Nom', text: 'Prénom Nom', x: 130, y: 855, w: 700, h: 70, size: 56, in: 'slide-right', out: 'fade', t1: 5 }),
    L('text', now, { name: 'Fonction', text: 'Fonction', x: 130, y: 925, w: 700, h: 50, size: 34, weight: 400, color: '#cccccc', in: 'fade', t0: 0.3, t1: 5 })] }) },
  { id: 'sous-titre', label: 'Sous-titre incrusté', about: 'Ligne de sous-titre en bas, fond translucide.', build: (now) => newScene('Sous-titre', HUMAN, now, { dur: 3, layers: [
    L('rect', now, { name: 'Fond', x: 260, y: 900, w: 1400, h: 100, fill: '#000000', opacity: 0.6, in: 'fade', out: 'fade', t1: 3, animDur: 0.2 }),
    L('text', now, { name: 'Texte', text: 'Ton sous-titre ici', x: 260, y: 915, w: 1400, h: 70, size: 48, weight: 500, align: 'center', in: 'fade', out: 'fade', t1: 3, animDur: 0.2 })] }) },
  { id: 'fin', label: 'Écran de fin', about: 'Appel à l’action centré, fond noir.', build: (now) => newScene('Écran de fin', HUMAN, now, { dur: 6, bg: '#000000', layers: [
    L('text', now, { name: 'Message', text: 'Merci d’avoir regardé', x: 160, y: 380, w: 1600, h: 140, size: 100, align: 'center', in: 'pop', out: 'fade', t1: 6 }),
    L('text', now, { name: 'Appel', text: 'Abonne-toi', x: 160, y: 560, w: 1600, h: 80, size: 52, weight: 400, align: 'center', color: '#ff7a1a', in: 'slide-up', t0: 0.6, t1: 6 })] }) },
];

/* ---------- plan de vidéo ---------- */
export interface StructTemplate { id: string; label: string; about: string; sections: { label: string; target: number }[] }
export const STRUCTS: StructTemplate[] = [
  { id: 'youtube', label: 'YouTube 8 min', about: 'Accroche, intro, trois parties, conclusion.', sections: [{ label: 'Accroche', target: 20 }, { label: 'Intro', target: 40 }, { label: 'Partie 1', target: 120 }, { label: 'Partie 2', target: 120 }, { label: 'Partie 3', target: 120 }, { label: 'Conclusion', target: 60 }] },
  { id: 'short', label: 'Vertical 30 s', about: 'Short, Reels, TikTok : hook, développement, chute.', sections: [{ label: 'Hook', target: 3 }, { label: 'Développement', target: 22 }, { label: 'Chute', target: 5 }] },
  { id: 'tuto', label: 'Tutoriel 5 min', about: 'Intro, étapes, récapitulatif.', sections: [{ label: 'Intro', target: 30 }, { label: 'Étape 1', target: 80 }, { label: 'Étape 2', target: 80 }, { label: 'Étape 3', target: 80 }, { label: 'Récap', target: 30 }] },
  { id: 'reportage', label: 'Reportage 3 min', about: 'Contexte, témoignages, conclusion.', sections: [{ label: 'Contexte', target: 40 }, { label: 'Témoignages', target: 100 }, { label: 'Conclusion', target: 40 }] },
];
export function planFrom(id: string, now: number): StudioPlan | null {
  const t = STRUCTS.find((x) => x.id === id); if (!t) return null;
  return { template: t.id, sections: t.sections.map((x, i) => ({ id: uid('p', now) + i, label: x.label, target: x.target })) };
}
export function parsePlan(text: string | null): StudioPlan | null {
  if (!text) return null;
  try { const r = JSON.parse(text) as Record<string, unknown>; if (!r || !Array.isArray(r.sections)) return null;
    return { template: s(r.template, 40), sections: (r.sections as Record<string, unknown>[]).slice(0, 40).filter((x) => x && typeof x.id === 'string' && typeof x.label === 'string').map((x) => ({ id: String(x.id).slice(0, 40), label: s(x.label, 60), target: n(x.target, 0, 86400, 0) })) };
  } catch { return null; }
}
/** Pour chaque section : durée visée, durée montée, écart. Les plans sans section sont comptés à part. */
export function planStats(plan: StudioPlan | null, cuts: Cut[]): { rows: { id: string; label: string; target: number; actual: number; n: number; state: 'vide' | 'court' | 'ok' | 'long' }[]; loose: number } {
  const sections = plan?.sections ?? [];
  const known = new Set(sections.map((x) => x.id));
  const rows = sections.map((sec) => {
    const mine = cuts.filter((c) => c.section === sec.id); const actual = mine.reduce((a, c) => a + effDuration(c), 0);
    const state = !mine.length ? 'vide' : sec.target <= 0 ? 'ok' : actual < sec.target * 0.8 ? 'court' : actual > sec.target * 1.2 ? 'long' : 'ok';
    return { id: sec.id, label: sec.label, target: sec.target, actual, n: mine.length, state: state as 'vide' | 'court' | 'ok' | 'long' };
  });
  return { rows, loose: cuts.filter((c) => !c.section || !known.has(c.section)).length };
}
export const effDuration = (c: Cut): number => (c.image ? duration(c) : duration(c) / (c.speed && c.speed > 0 ? c.speed : 1));

/* ---------- export ---------- */
export interface ExportPreset { id: string; label: string; w: number; h: number; fps: number; crf: number; about: string }
export const EXPORTS: ExportPreset[] = [
  { id: 'yt1080', label: 'YouTube 1080p', w: 1920, h: 1080, fps: 30, crf: 20, about: '16:9, 30 i/s, qualité élevée' },
  { id: 'vertical', label: 'Vertical 9:16', w: 1080, h: 1920, fps: 30, crf: 22, about: 'Shorts, Reels, TikTok' },
  { id: 'tiktok', label: 'TikTok', w: 1080, h: 1920, fps: 30, crf: 21, about: '9:16 ; garde les textes hors des bandes haut et bas' },
  { id: 'shorts', label: 'YouTube Shorts', w: 1080, h: 1920, fps: 30, crf: 21, about: '9:16, 3 min au plus' },
  { id: 'reels', label: 'Instagram Reels', w: 1080, h: 1920, fps: 30, crf: 21, about: '9:16 ; la zone du bas est grande' },
  { id: 'carre', label: 'Carré 1:1', w: 1080, h: 1080, fps: 30, crf: 22, about: 'Feed' },
  { id: 'apercu', label: 'Aperçu rapide 540p', w: 960, h: 540, fps: 25, crf: 30, about: 'Pour relire vite' },
];
export const BG = '__bg__';
export interface RenderOverlay { sceneId: string; layerId: string; x: number; y: number; w: number; h: number; start: number; end: number; fade_in: number; fade_out: number; dx: number; dy: number; approx: boolean }
/** Le plan de rendu, sans les images des calques (le DOM les dessine). Les scènes sont ajustées à la taille d'export. */
export function renderPlan(cuts: Cut[], scenes: Scene[], probes: Map<string, Probe>, p: ExportPreset, tracks: SubTrack[] = []): { clips: { src: string; start: number; end: number; speed: number; volume: number; audio: boolean; image: boolean }[]; overlays: RenderOverlay[]; subs: { id: string; lines: { start: number; end: number; text: string }[] }[]; total: number; warnings: string[] } | string {
  const ok = cuts.filter((c) => c.status === 'validé');
  if (!ok.length) return 'Aucune coupe validée : valide au moins un plan.';
  const warnings: string[] = [];
  const clips = ok.map((c) => { const pr = probes.get(c.src); const image = mediaKind(c.src) === 'image'; if (mediaKind(c.src) === 'audio') warnings.push(`${c.src} : audio seul, ignoré.`); return { src: c.src, start: c.start, end: c.end, speed: c.speed ?? 1, volume: c.volume ?? 1, audio: !!pr?.audio, image }; }).filter((c) => mediaKind(c.src) !== 'audio');
  if (!clips.length) return 'Aucun plan vidéo ou image à rendre.';
  const total = clips.reduce((a, c) => a + (c.image ? c.end - c.start : (c.end - c.start) / c.speed), 0);
  const overlays: RenderOverlay[] = [];
  for (const sc of scenes.filter((x) => x.inRender && x.status === 'validé')) {
    const k = p.w / sc.w;
    if (sc.bg !== '#00000000' && sc.start < total) overlays.push({ sceneId: sc.id, layerId: BG, x: 0, y: 0, w: p.w, h: p.h, start: sc.start, end: Math.min(total, sc.start + sc.dur), fade_in: 0.2, fade_out: 0.2, dx: 0, dy: 0, approx: false });
    for (const l of sc.layers) {
      const a = sc.start + l.t0, b = Math.min(total, sc.start + Math.min(l.t1, sc.dur)); if (b <= a || a >= total) continue;
      const inn = l.in === 'none' ? 0 : l.animDur, out = l.out === 'none' ? 0 : l.animDur;
      let dx = 0, dy = 0; const gap = (v: number): number => Math.round(v * k);
      if (l.in === 'slide-up') dy = gap(60); if (l.in === 'slide-down') dy = -gap(60); if (l.in === 'slide-left') dx = gap(120); if (l.in === 'slide-right') dx = -gap(120);
      const approx = l.in === 'pop' || l.in === 'typewriter' || l.out === 'pop' || l.out === 'slide-up' || l.out === 'slide-down' || l.out === 'slide-left' || l.out === 'slide-right';
      overlays.push({ sceneId: sc.id, layerId: l.id, x: Math.round(l.x * k), y: Math.round(l.y * k), w: Math.max(2, Math.round(l.w * k)), h: Math.max(2, Math.round(l.h * k)), start: a, end: b, fade_in: inn, fade_out: out, dx, dy, approx });
    }
  }
  if (overlays.some((o) => o.approx)) warnings.push('Certaines animations sont approchées au rendu (fondu à la place de pop, machine à écrire et sorties glissées).');
  if (overlays.length > 50) return 'Trop de calques pour un rendu (50 max).';
  const subs = tracks.filter((t) => t.inRender && t.status === 'validé' && t.lines.length).slice(0, 3).map((t) => ({ id: t.id, lines: [...t.lines].sort((a, b) => a.t0 - b.t0).filter((l) => l.t0 < total).map((l) => ({ start: l.t0, end: Math.min(l.t1, total), text: l.text })).filter((l) => l.end > l.start) }));
  if (tracks.some((t) => t.inRender && t.status === 'validé' && t.lines.some((l) => l.t0 >= total))) warnings.push('Des sous-titres commencent après la fin de la vidéo : ils sont ignorés.');
  return { clips, overlays, subs, total, warnings };
}
export const safeName = (v: string): string => v.trim().replace(/[^A-Za-z0-9._ -]+/g, '').replace(/^[. -]+/, '').slice(0, 50) || 'montage';

/* ---------- ce que voit l'agent ---------- */
const tc = (v: number): string => { const m = Math.floor(v / 60), r = v - m * 60; return `${m}:${r.toFixed(1).padStart(4, '0')}`; };
export const sceneText = (sc: Scene): string => [`${sc.id} [${sc.status}] "${sc.name}" ${sc.w}x${sc.h} start ${tc(sc.start)} for ${tc(sc.dur)}s bg ${sc.bg}${sc.inRender ? '' : ' (not in render)'} by ${sc.by}`, ...sc.layers.map((l) => `  - ${l.id} ${l.type} "${l.name}" at ${Math.round(l.x)},${Math.round(l.y)} ${Math.round(l.w)}x${Math.round(l.h)} t ${l.t0}-${l.t1}s in ${l.in} out ${l.out} (${l.animDur}s)${l.type === 'text' ? ` font ${l.font} ${l.size}px/${l.weight} ${l.color} ${l.align} text ${JSON.stringify(l.text.slice(0, 300))}` : l.type === 'image' ? ` image ${l.src || '(none)'} fit ${l.fit}` : ` fill ${l.fill} radius ${l.radius}`} opacity ${l.opacity}`)].join('\n');
export interface Overview { tracks?: SubTrack[]; tools: { ffmpeg: string | null; ffprobe: boolean } | null; media: { path: string; size: number; probe?: Probe }[]; cuts: Cut[]; plan: StudioPlan | null; scenes: Scene[]; renders: string[]; scripts: string[]; truncated: boolean }
export function studioOverview(o: Overview): string {
  const out: string[] = [];
  out.push(`STUDIO. ffmpeg: ${o.tools?.ffmpeg ?? (o.tools ? 'NOT INSTALLED' : 'unknown')}${o.tools && !o.tools.ffprobe ? ' (no ffprobe: durations unknown)' : ''}`);
  out.push(`MEDIA (${o.media.length}${o.truncated ? ', list truncated' : ''}):`);
  for (const m of o.media.slice(0, 120)) { const p = m.probe; out.push(`- ${m.path}  ${p ? `${p.video ? `${p.width}x${p.height} ${p.fps}fps ${p.vcodec} ` : ''}${p.audio ? 'audio ' : 'no-audio '}${tc(p.duration)}` : 'not probed'}  ${(m.size / 1e6).toFixed(1)} MB`); }
  if (o.media.length > 120) out.push(`(${o.media.length - 120} more)`);
  const ok = o.cuts.filter((c) => c.status === 'validé');
  out.push(`TIMELINE (${o.cuts.length} cuts, ${ok.length} validated, ${tc(ok.reduce((a, c) => a + effDuration(c), 0))} total):`);
  for (const c of o.cuts.slice(0, 80)) out.push(`- ${c.id} [${c.status}] ${c.src} ${tc(c.start)}-${tc(c.end)}${c.speed ? ` x${c.speed}` : ''}${c.volume !== undefined ? ` vol ${c.volume}` : ''}${c.section ? ` section ${o.plan?.sections.find((x) => x.id === c.section)?.label ?? c.section}` : ''}${c.label ? ` "${c.label}"` : ''}`);
  if (o.plan) { const st = planStats(o.plan, o.cuts); out.push(`PLAN (${STRUCTS.find((x) => x.id === o.plan?.template)?.label ?? 'custom'}):`); for (const r of st.rows) out.push(`- ${r.label}: target ${tc(r.target)}, edited ${tc(r.actual)} (${r.n} cuts) ${r.state}`); if (st.loose) out.push(`- ${st.loose} cut(s) without section`); }
  out.push(`SCENES (${o.scenes.length}):`); for (const sc of o.scenes.slice(0, 40)) out.push(sceneText(sc));
  for (const t of o.tracks ?? []) out.push(`SUBTITLES [${t.status}] ${t.id} "${t.name}": ${t.lines.length} line(s)${t.lines.length ? ` from ${t.lines[0].t0}s to ${t.lines[t.lines.length - 1].t1}s` : ''}${t.source ? `, from ${t.source}` : ''}${t.inRender ? '' : ' (not in render)'}`);
  out.push(`RENDERS: ${o.renders.length ? o.renders.join(', ') : 'none'}`);
  out.push(`SCRIPTS AND NOTES: ${o.scripts.length ? o.scripts.slice(0, 40).join(', ') : 'none found'}`);
  out.push('Read notes with read_note, propose cuts with montage_propose, propose scenes with scene_propose. The user validates; only the user renders.');
  return out.join('\n');
}
export function sceneTool(sc: Scene[], tool: string, a: Record<string, unknown>, client: string, now: number): { text: string; isError: boolean; dirty: boolean } {
  const who = (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
  if (tool === 'scene_list') return { text: sc.length ? sc.map(sceneText).join('\n') : 'No scene.', isError: false, dirty: false };
  if (tool === 'scene_read') { const x = sc.find((q) => q.id === String(a.id ?? '')); return x ? { text: sceneText(x), isError: false, dirty: false } : { text: 'unknown scene id', isError: true, dirty: false }; }
  if (tool === 'scene_propose') {
    if (sc.length >= 100) return { text: 'Too many scenes.', isError: true, dirty: false };
    const layers = (Array.isArray(a.layers) ? a.layers : []).slice(0, 40).filter((l): l is Record<string, unknown> => !!l && typeof l === 'object');
    if (!layers.length) return { text: 'layers must be a non-empty list of {type: "text"|"rect", text?, x, y, w, h, t0, t1, ...}.', isError: true, dirty: false };
    const w = n(a.w, 64, 4096, 1920), h = n(a.h, 64, 4096, 1080);
    const scene = newScene(typeof a.name === 'string' ? a.name : 'Scène', who, now, { w, h, start: n(a.start, 0, 86400, 0), dur: n(a.dur, 0.1, 3600, 5), bg: cleanBg(a.bg), layers: layers.map((l) => cleanLayer(l as Partial<Layer> & Record<string, unknown>, now)) });
    scene.status = 'proposé'; sc.push(scene);
    return { text: `Scene ${scene.id} proposed with ${scene.layers.length} layer(s). The user previews, edits and validates it; only validated scenes are rendered.`, isError: false, dirty: true };
  }
  return { text: `unknown tool: ${tool}`, isError: true, dirty: false };
}
export const STUDIO_TOOLS = ['studio_overview', 'scene_list', 'scene_read', 'scene_propose', 'subtitle_list', 'subtitle_propose'];
