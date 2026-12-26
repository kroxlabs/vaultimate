/** Mesures d'un montage vidéo : des chiffres sur le rythme et sur les textes, jamais une impression. Pur.
 *  Lot 2 : ce qui se mesure sans décoder la vidéo (durées, coupes, vitesse de lecture, taille et contraste des textes,
 *  textes qui se chevauchent, sons qui dépassent). L'image d'un instant et le son viendront avec ffmpeg. */
import { hlWord, plainText } from './videoCaptions';
import { contrastRatio } from './posterMeasure';
import { ofTrack, total, type Block, type Video } from './video';

export interface ShotM { tag: string; start: number; dur: number }
export interface TextM { tag: string; text: string; start: number; end: number; chars: number; cps: number; sizePx: number; sizePct: number; contrast: number | null; over: string }
export interface VideoMeasures {
  duration: number;
  shots: { count: number; list: ShotM[]; minS: number | null; maxS: number | null; avgS: number | null; cutsPer10s: number };
  texts: TextM[]; overlaps: { a: string; b: string; from: number; to: number }[]; soundPastEnd: string[]; unknownMedia: string[];
}
const r2 = (n: number): number => Math.round(n * 100) / 100;
const hexOk = (s: string): boolean => /^#[0-9a-fA-F]{6}$/.test(s);
const tagOf = (b: Block): string => (b.tag ? `#${b.tag}` : `(${b.track} ${b.id})`);

/** Fond sous un texte : sa propre pastille, sinon le fond uni du plan (sans média) qui couvre tout le texte ; sinon inconnu. */
function under(v: Video, t: Block): { color: string; label: string } | null {
  if (hexOk(t.bg)) return { color: t.bg, label: `${t.bg} (its own box)` };
  const end = t.start + t.dur;
  const shots = ofTrack(v, 'video').filter((s) => s.start < end - 1e-6 && s.start + s.dur > t.start + 1e-6);
  if (!shots.length) return { color: '#000000', label: '#000000 (empty frame, black)' };
  const fills = new Set(shots.map((s) => (!s.src && hexOk(s.fill) ? s.fill.toLowerCase() : '')));
  return fills.size === 1 && [...fills][0] ? { color: [...fills][0], label: `${[...fills][0]} (solid shot)` } : null;
}

export function measureVideo(v: Video): VideoMeasures {
  const shots = ofTrack(v, 'video'), dur = total(v);
  const ds = shots.map((s) => s.dur);
  const texts: TextM[] = ofTrack(v, 'texte').filter((b) => b.text.trim()).sort((a, b) => a.start - b.start).map((b) => {
    const u = under(v, b), chars = [...(hlWord(b.text) || b.text).replace(/\s+/g, ' ').trim()].length, px = b.size * Math.min(v.w, v.h);
    return { tag: tagOf(b), text: plainText(b.text).slice(0, 40), start: b.start, end: r2(b.start + b.dur), chars, cps: r2(chars / b.dur), sizePx: Math.round(px), sizePct: r2(b.size * 100), contrast: u && hexOk(b.color) ? r2(contrastRatio(b.color, u.color)) : null, over: u?.label ?? 'unknown (a media shot is behind)' };
  });
  const overlaps: VideoMeasures['overlaps'] = [];
  const raw = ofTrack(v, 'texte').filter((b) => b.text.trim());
  for (let i = 0; i < raw.length; i++) for (let j = i + 1; j < raw.length; j++) {
    const a = raw[i], b = raw[j], from = Math.max(a.start, b.start), to = Math.min(a.start + a.dur, b.start + b.dur);
    // Deux textes visibles en même temps à moins d'une hauteur de ligne l'un de l'autre se recouvrent.
    const gap = Math.abs(a.y - b.y) * v.h, need = ((a.size + b.size) / 2) * Math.min(v.w, v.h) * 1.2;
    if (to - from > 0.05 && gap < need) overlaps.push({ a: tagOf(a), b: tagOf(b), from: r2(from), to: r2(to) });
  }
  return {
    duration: dur,
    shots: { count: shots.length, list: shots.map((s) => ({ tag: tagOf(s), start: s.start, dur: s.dur })), minS: ds.length ? Math.min(...ds) : null, maxS: ds.length ? Math.max(...ds) : null, avgS: ds.length ? r2(ds.reduce((a, b) => a + b, 0) / ds.length) : null, cutsPer10s: dur > 0 && shots.length > 1 ? r2(((shots.length - 1) / dur) * 10) : 0 },
    texts, overlaps,
    soundPastEnd: ofTrack(v, 'son').filter((b) => b.src && b.start >= dur - 1e-6 && dur > 0).map(tagOf),
    unknownMedia: [],
  };
}

export function videoMeasuresText(m: VideoMeasures, v: Video): string {
  const s = m.shots;
  const head = `Measures for "${v.name}" ${v.w}x${v.h}, ${m.duration}s (numbers, no opinion):`;
  const shots = `SHOTS: ${s.count}${s.count ? `; shortest ${s.minS}s, longest ${s.maxS}s, average ${s.avgS}s; ${s.cutsPer10s} cut(s) per 10 s` : ''}`;
  const texts = m.texts.map((t) => `${t.tag} "${t.text}" ${t.start}s-${t.end}s: ${t.chars} chars = ${t.cps} chars/s; size ${t.sizePx}px = ${t.sizePct}% of the short side; contrast ${t.contrast === null ? 'unknown' : `${t.contrast}:1`} on ${t.over}`);
  const ov = m.overlaps.map((o) => `${o.a} / ${o.b}: visible together ${o.from}s-${o.to}s at nearly the same height`);
  return [head, shots, 'TEXTS', ...(texts.length ? texts : ['(no text)']), 'TEXTS COLLIDING', ...(ov.length ? ov : ['none']), ...(m.soundPastEnd.length ? [`SOUNDS STARTING AFTER THE END (never heard): ${m.soundPastEnd.join(', ')}`] : [])].join('\n');
}
