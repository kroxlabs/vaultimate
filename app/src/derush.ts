/** Dérush : de ce que ffmpeg mesure et de la transcription que l'IA fournit, la liste de ce qu'on retire, chaque coupe avec sa raison.
 *  Pur : ni disque ni écran. Les mesures viennent de `derush.rs`, les coupes sont appliquées par `video_edit` (annulable, versionné). */

export interface Span { from: number; to: number }
/** Une phrase de la transcription, en secondes de la source. */
export interface Seg { start: number; end: number; text: string }
export type Why = 'début' | 'fin' | 'silence' | 'gel' | 'reprise' | 'hésitation' | 'bruit';
export interface Removed extends Span { why: Why; note: string }
export interface Opts {
  /** `face` : on retire silences, reprises et hésitations. `screen` : on ne retire que ce qui est silencieux ET figé à l'image. */
  mode: 'face' | 'screen';
  /** Un silence plus court est gardé (respiration). */
  maxPause: number;
  /** Marge gardée avant la reprise de la parole et après sa fin : les mots ne sont jamais rognés. */
  padIn: number; padOut: number;
  /** Un morceau gardé plus court que ça, entre deux coupes, est du bruit : on le retire aussi. */
  minKeep: number;
  silences: boolean; retakes: boolean; fillers: boolean;
  /** Quelle prise garder parmi plusieurs de la même phrase : `last` (la dernière, d'origine) ou `best` (la plus complète et la plus nette à l'oreille du texte). */
  pick: 'last' | 'best';
}
export const DEFAULTS: Opts = { mode: 'face', maxPause: 0.5, padIn: 0.08, padOut: 0.15, minKeep: 0.5, silences: true, retakes: true, fillers: true, pick: 'last' };
export interface Plan { duration: number; removed: Removed[]; keep: Span[]; saved: number }

const r2 = (n: number): number => Math.round(n * 100) / 100;
const len = (s: Span): number => s.to - s.from;
const MIN_CUT = 0.15;

const norm = (t: string): string[] => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s']/g, ' ').split(/\s+/).filter(Boolean);
const FILLER = /^(e+u+h+|h?e+u+h*|h?u?m+|hmm+|mmh+|uh+|um+|er+)$/;
export const isFiller = (w: string): boolean => FILLER.test(norm(w).join(''));

/** Deux phrases disent-elles la même chose (reprise) ? Mots en commun, ou début de phrase répété puis repris. */
export function sameSentence(a: string, b: string): boolean {
  const x = norm(a), y = norm(b);
  if (x.length < 2 || y.length < 2) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 2 && short.every((w, i) => long[i] === w) && x.length < y.length) return true; // faux départ : « Alors je » puis « Alors je vais… »
  if (x.length < 3 || y.length < 3) return false;
  const sx = new Set(x), sy = new Set(y);
  const inter = [...sx].filter((w) => sy.has(w)).length;
  return inter / (sx.size + sy.size - inter) >= 0.6;
}

function intersect(a: Span[], b: Span[]): Span[] {
  const out: Span[] = [];
  for (const x of a) for (const y of b) { const f = Math.max(x.from, y.from), t = Math.min(x.to, y.to); if (t - f > 0) out.push({ from: f, to: t }); }
  return out;
}

/** Calcule ce qu'on retire. `silences` et `freezes` viennent de ffmpeg, `segs` et `words` de la transcription (facultatives). */
/** Note d'une prise d'après son texte : complète (autant de mots que la plus longue), peu d'hésitations, peu de trous au milieu. Rend l'indice de la meilleure ; à égalité la plus tardive. */
export function bestTake(takes: { seg: Seg; words: Seg[] }[]): number {
  const most = Math.max(1, ...takes.map((t) => t.words.length || t.seg.text.trim().split(/\s+/).length));
  const score = (t: { seg: Seg; words: Seg[] }): number => {
    const n = t.words.length || t.seg.text.trim().split(/\s+/).length;
    const fill = t.words.filter((w) => isFiller(w.text)).length;
    const holes = t.words.filter((w, k) => k > 0 && w.start - t.words[k - 1]!.end > 0.6).length;
    return (n / most) * 10 - fill * 2 - holes * 1.5;
  };
  let best = 0, top = -Infinity;
  takes.forEach((t, i) => { const s = score(t); if (s >= top - 1e-9) { top = s; best = i; } });
  return best;
}

/** Contrôle d'un plan avant de couper : une coupe qui tombe dans un mot, ou un retrait qui contient de la parole, est signalé. */
export function verifyPlan(plan: Plan, words: Seg[]): string[] {
  const out: string[] = [];
  for (const r of plan.removed) {
    if (r.why === 'hésitation' || r.why === 'reprise') continue; // ces retraits visent des mots exprès
    const spoken = words.filter((w) => !isFiller(w.text) && Math.min(w.end, r.to) - Math.max(w.start, r.from) > 0.08);
    if (spoken.length) out.push(`${clock(r.from)}–${clock(r.to)} (${r.why}) would remove spoken word(s): ${spoken.slice(0, 4).map((w) => `« ${w.text.trim()} »`).join(' ')}. Keep it: lower the silence threshold (noise_db) or raise max_pause.`);
  }
  const edges = plan.removed.flatMap((r) => [r.from, r.to]);
  for (const t of edges) {
    const w = words.find((x) => t > x.start + 0.04 && t < x.end - 0.04);
    if (w) out.push(`a cut at ${clock(t)} falls inside « ${w.text.trim()} » (${clock(w.start)}–${clock(w.end)}): the word would be clipped.`);
  }
  return [...new Set(out)];
}

export function planDerush(duration: number, silences: Span[], freezes: Span[], segs: Seg[], words: Seg[], opts: Partial<Opts> = {}): Plan {
  const o: Opts = { ...DEFAULTS, ...opts };
  const raw: Removed[] = [];
  // Silences : la zone retirée laisse `padOut` après la fin de la parole et `padIn` avant sa reprise.
  const quiet = !o.silences ? [] : o.mode === 'screen' && freezes.length ? intersect(silences, freezes) : silences;
  for (const s of quiet) {
    if (len(s) < o.maxPause) continue;
    const why: Why = o.mode === 'screen' ? 'gel' : s.from < 0.05 ? 'début' : s.to > duration - 0.05 ? 'fin' : 'silence';
    const from = why === 'début' ? 0 : s.from + o.padOut, to = why === 'fin' ? duration : s.to - o.padIn;
    if (to - from >= MIN_CUT) raw.push({ from, to, why, note: `${why === 'début' ? 'silence au début' : why === 'fin' ? 'silence à la fin' : why === 'gel' ? 'écran immobile et silence' : 'silence'} de ${r2(len(s))} s` });
  }
  if (o.mode === 'face') {
    if (o.retakes) {
      const ss = [...segs].filter((s) => s.end > s.start && s.text.trim()).sort((a, b) => a.start - b.start);
      const seen = new Set<number>();
      for (let i = 0; i < ss.length; i++) {
        if (seen.has(i)) continue;
        // Les prises d'une même phrase : la première, puis celles qui la répètent parmi les 3 répliques suivantes.
        const takes = [i];
        for (let j = i + 1; j < Math.min(ss.length, takes[takes.length - 1]! + 4); j++) if (sameSentence(ss[i].text, ss[j].text)) takes.push(j);
        if (takes.length < 2) continue;
        takes.forEach((t) => seen.add(t));
        const keep = o.pick === 'best' ? bestTake(takes.map((t) => ({ seg: ss[t]!, words: words.filter((w) => w.start >= ss[t]!.start - 0.05 && w.end <= ss[t]!.end + 0.05) }))) : takes.length - 1;
        takes.forEach((t, n) => {
          if (n === keep) return;
          const next = ss[t + 1], to = (next && next.start > ss[t]!.start ? next.start : ss[t]!.end + o.padOut) - o.padIn;
          if (to - ss[t]!.start >= MIN_CUT) raw.push({ from: ss[t]!.start, to, why: 'reprise', note: `reprise de « ${ss[t]!.text.trim().slice(0, 40)} » : ${o.pick === 'best' ? 'la meilleure prise est gardée' : 'la dernière prise est gardée'}` });
        });
      }
    }
    if (o.fillers) for (const w of words) if (isFiller(w.text) && w.end - w.start >= 0.12 && w.end - w.start <= 1.5) raw.push({ from: Math.max(0, w.start - 0.02), to: w.end + 0.02, why: 'hésitation', note: `« ${w.text.trim()} » retiré` });
  }
  return finish(duration, raw, o);
}

function finish(duration: number, raw: Removed[], o: Opts): Plan {
  const merge = (list: Removed[]): Removed[] => {
    const sorted = list.map((r) => ({ ...r, from: Math.max(0, r.from), to: Math.min(duration, r.to) })).filter((r) => r.to > r.from).sort((a, b) => a.from - b.from);
    const out: Removed[] = [];
    for (const r of sorted) {
      const last = out[out.length - 1];
      if (last && r.from <= last.to + 0.05) { last.to = Math.max(last.to, r.to); if (!last.note.includes(r.note)) last.note += `; ${r.note}`; if (r.why === 'reprise') last.why = 'reprise'; }
      else out.push({ ...r });
    }
    return out.filter((r) => len(r) >= MIN_CUT);
  };
  let removed = merge(raw);
  // Un petit morceau gardé entre deux coupes (clic, souffle) : on le retire aussi.
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i + 1 < removed.length; i++) {
      const gap = removed[i + 1].from - removed[i].to;
      if (gap < o.minKeep) { removed.splice(i, 2, { from: removed[i].from, to: removed[i + 1].to, why: removed[i].why, note: `${removed[i].note}; ${removed[i + 1].note}; ${r2(gap)} s de bruit entre les deux` }); changed = true; break; }
    }
  }
  removed = removed.map((r) => ({ ...r, from: r2(r.from), to: r2(r.to) }));
  const keep: Span[] = []; let at = 0;
  for (const r of removed) { if (r.from - at > 0.01) keep.push({ from: r2(at), to: r.from }); at = r.to; }
  if (duration - at > 0.01) keep.push({ from: r2(at), to: r2(duration) });
  return { duration: r2(duration), removed, keep, saved: r2(removed.reduce((a, r) => a + len(r), 0)) };
}

/** Où se trouve, dans le film, un instant de la source lu par ce plan : `null` hors du plan. */
export interface Placed { start: number; from: number; dur: number; speed: number }
export const filmTime = (b: Placed, t: number): number => r2(b.start + (t - b.from) / b.speed);

/** Les coupes à envoyer à `video_edit`, de la fin vers le début (chaque coupe laisse intactes les positions qui la précèdent). */
export function derushOps(b: Placed, plan: Plan): { op: 'cut'; from: number; to: number }[] {
  const lo = b.from, hi = b.from + b.dur * b.speed;
  const ops: { op: 'cut'; from: number; to: number }[] = [];
  for (const r of plan.removed) {
    const a = Math.max(r.from, lo), z = Math.min(r.to, hi);
    if (z - a < MIN_CUT) continue;
    ops.push({ op: 'cut', from: filmTime(b, a), to: filmTime(b, z) });
  }
  return ops.sort((x, y) => y.from - x.from);
}

const clock = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
/** Compte rendu pour l'IA et pour l'humain : ce qui est retiré, et pourquoi, avec de quoi restaurer. */
export function derushText(src: string, plan: Plan, applied: boolean, notes: string[] = [], checks: string[] = []): string {
  const pct = plan.duration > 0 ? Math.round((plan.saved / plan.duration) * 100) : 0;
  const lines = [`${applied ? 'Derush done' : 'Derush plan (nothing changed yet)'} on ${src}: ${plan.removed.length} cut(s), ${plan.saved}s removed of ${plan.duration}s (${pct}%), ${r2(plan.duration - plan.saved)}s kept.`];
  const by = new Map<Why, number>();
  for (const r of plan.removed) by.set(r.why, (by.get(r.why) ?? 0) + len(r));
  if (by.size) lines.push(`By reason: ${[...by].map(([w, s]) => `${w} ${r2(s)}s`).join(', ')}.`);
  lines.push(...plan.removed.slice(0, 40).map((r, i) => `${i + 1}. ${clock(r.from)}–${clock(r.to)} (${r2(len(r))}s) ${r.why}: ${r.note}`));
  if (plan.removed.length > 40) lines.push(`… ${plan.removed.length - 40} more.`);
  if (applied) lines.push('Every cut can be undone: the film was versioned before (video_version) and the human can undo in the editor. Each cut is listed in the editor with its reason; put one back with video_derush {id, restore:[numbers]} (restore:[] lists them).');
  if (checks.length) lines.push(`CHECK (${checks.length} problem(s), look before keeping):`, ...checks.slice(0, 20).map((c) => `- ${c}`));
  else if (plan.removed.length) lines.push('Check: no cut falls inside a word of the transcript you gave.');
  lines.push(...notes);
  return lines.join('\n');
}
