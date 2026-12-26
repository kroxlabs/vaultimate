/** Import d'un script structuré (écrit par l'IA) en projet de montage : une scène = un plan avec ses répliques en texte à l'écran et, si on la donne, sa voix off.
 *  Pur : la voix off locale et la création du film sont faites par l'éditeur. */
import { addBlock, fromModel, type Video } from './video';

export interface ScriptLine { who?: string; text: string; dur?: number; /** fichier son de la réplique (sons/voix/…) */ voice?: string; /** clip vidéo du personnage qui dit la réplique (voix comprise) */ clip?: string; expression?: string; pose?: string }
export interface ScriptScene { title?: string; dur?: number; /** image ou vidéo de fond (chemin du Studio) */ src?: string; fill?: string; /** décor des personnages (chambre, rue, ciel, bureau, nuit) */ decor?: string; lines: ScriptLine[]; /** musique de la scène (chemin du Studio) */ music?: string }
export interface Script { title: string; format?: string; hook?: string; scenes: ScriptScene[]; music?: string; /** vrai : l'éditeur fait dire chaque réplique par la voix locale */ voice?: boolean; voiceName?: string; language?: string; /** vrai : chaque réplique est jouée par un personnage 2D dont la bouche suit la voix (implique voice) */ characters?: boolean }

export const MAX_SCENES = 30;
export const MAX_LINES = 40;
const MIN_LINE = 1.5;
const MAX_LINE = 8;
const WORDS_PER_SECOND = 2.5;
const HOOK_SECONDS = 3;
const SPEAKER_COLORS = ['#ffffff', '#ffd54a', '#7fd6ff', '#ff9ec7', '#b6f28a', '#ffb070'];

const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : undefined);
const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
/** Durée d'une réplique à l'écran quand elle n'est pas donnée : le temps de la lire. */
export const readingTime = (text: string): number => Math.min(MAX_LINE, Math.max(MIN_LINE, Math.round((text.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND) * 10) / 10));

/** Lit l'objet reçu de l'IA ; renvoie le script propre, ou la phrase qui dit précisément ce qui ne va pas. */
export function parseScript(raw: Record<string, unknown>): Script | string {
  const scenesIn = raw.scenes;
  if (!Array.isArray(scenesIn) || !scenesIn.length) return 'scenes is required: a list of {title?, dur?, src?|fill?, lines:[{who?, text, dur?, voice?}]}';
  if (scenesIn.length > MAX_SCENES) return `at most ${MAX_SCENES} scenes per script: split the story into several films`;
  const scenes: ScriptScene[] = [];
  for (const [i, s] of scenesIn.entries()) {
    const o = (s ?? {}) as Record<string, unknown>, linesIn = o.lines;
    if (!Array.isArray(linesIn) || !linesIn.length) return `scene ${i + 1}: lines is required (at least one {text})`;
    if (linesIn.length > MAX_LINES) return `scene ${i + 1}: at most ${MAX_LINES} lines`;
    const lines: ScriptLine[] = [];
    for (const [j, l] of linesIn.entries()) {
      const lo = (typeof l === 'string' ? { text: l } : (l ?? {})) as Record<string, unknown>, text = str(lo.text);
      if (!text) return `scene ${i + 1}, line ${j + 1}: text is required`;
      lines.push({ text: text.slice(0, 300), ...(str(lo.who) ? { who: str(lo.who).slice(0, 30) } : {}), ...(num(lo.dur) ? { dur: Math.min(30, num(lo.dur)!) } : {}), ...(str(lo.voice) ? { voice: str(lo.voice) } : {}), ...(str(lo.expression) ? { expression: str(lo.expression) } : {}), ...(str(lo.pose) ? { pose: str(lo.pose) } : {}) });
    }
    scenes.push({ lines, ...(str(o.title) ? { title: str(o.title).slice(0, 40) } : {}), ...(num(o.dur) ? { dur: Math.min(120, num(o.dur)!) } : {}), ...(str(o.src) ? { src: str(o.src) } : {}), ...(str(o.fill) ? { fill: str(o.fill) } : {}), ...(str(o.decor) ? { decor: str(o.decor) } : {}), ...(str(o.music) ? { music: str(o.music) } : {}) });
  }
  return { title: str(raw.title).slice(0, 80) || 'Histoire', scenes, ...(str(raw.format) ? { format: str(raw.format) } : {}), ...(str(raw.hook) ? { hook: str(raw.hook).slice(0, 200) } : {}), ...(str(raw.music) ? { music: str(raw.music) } : {}), ...(raw.voice === true || raw.characters === true ? { voice: true } : {}), ...(raw.characters === true ? { characters: true } : {}), ...(str(raw.voiceName) ? { voiceName: str(raw.voiceName) } : {}), ...(str(raw.language) ? { language: str(raw.language) } : {}) };
}

/** Le film : un plan de fond par scène, les répliques l'une après l'autre en texte (couleur par personnage), les voix off calées sur chaque réplique, la musique sous tout le film. */
export function scriptToVideo(script: Script): Video {
  const v = fromModel('vide', script.title, script.format ?? 'vertical');
  const colors = new Map<string, string>();
  const colorOf = (who: string | undefined): string => { if (!who) return SPEAKER_COLORS[0]!; if (!colors.has(who)) colors.set(who, SPEAKER_COLORS[(colors.size + 1) % SPEAKER_COLORS.length]!); return colors.get(who)!; };
  let at = 0;
  if (script.hook) {
    addBlock(v, { track: 'video', tag: 'accroche-fond', dur: HOOK_SECONDS, fill: '#0a0a0a' });
    addBlock(v, { track: 'texte', tag: 'accroche', start: 0, dur: HOOK_SECONDS, text: script.hook, style: 'accroche' });
    at = HOOK_SECONDS;
  }
  script.scenes.forEach((scene, i) => {
    const lengths = scene.lines.map((l) => l.dur ?? readingTime(l.text));
    const dur = Math.round(Math.max(scene.dur ?? 0, lengths.reduce((a, b) => a + b, 0)) * 100) / 100;
    const played = scene.lines.every((l) => l.clip);
    if (!played) addBlock(v, { track: 'video', tag: `scene-${i + 1}`, dur, ...(scene.src ? { src: scene.src, fit: 'cover' } : { fill: scene.fill ?? (i % 2 ? '#171717' : '#0a0a0a') }), ...(i || script.hook ? { transition: 'fade' } : {}) });
    let lineAt = at;
    scene.lines.forEach((line, j) => {
      const d = lengths[j]!;
      if (line.clip) addBlock(v, { track: 'video', tag: `s${i + 1}-l${j + 1}-clip`, src: line.clip, dur: d, fit: 'cover', ...(i || j || script.hook ? { transition: 'fade' } : {}) });
      addBlock(v, { track: 'texte', tag: `s${i + 1}-l${j + 1}`, start: lineAt, dur: d, text: line.who ? `${line.who} : ${line.text}` : line.text, style: 'soustitre', color: colorOf(line.who) });
      if (line.voice && !line.clip) addBlock(v, { track: 'son', tag: `voix-s${i + 1}-l${j + 1}`, src: line.voice, start: lineAt, dur: d });
      lineAt += d;
    });
    if (scene.music) addBlock(v, { track: 'son', tag: `musique-s${i + 1}`, src: scene.music, start: at, dur, volume: 0.35 });
    at += dur;
  });
  if (script.music) addBlock(v, { track: 'son', tag: 'musique', src: script.music, start: 0, dur: Math.round(at * 100) / 100, volume: 0.35 });
  v.duck = true;
  return v;
}
