/** `vaultimate studio` : le Studio de montage en ligne de commande, à la ffmpeg, sans IA ni MCP à charger.
 *
 *    vaultimate studio -ss 5 -t 12 -vf "grade=cinema,motion=zoom-avant" -i rush/a.mp4 -t 8 -i rush/b.mp4 \
 *      -af volume=0.3 -i sons/musique.wav -captions mots.json -captions_mode karaoke -platform tiktok -view 2 -name Essai
 *
 *  Comme ffmpeg, les options d'une entrée se placent AVANT son `-i`. Le film est construit par les mêmes outils que ceux des IA
 *  (video_edit, video_captions, video_reframe…) : la ligne de commande est une autre porte d'entrée, pas un autre moteur.
 *  Le CLI n'exporte jamais (l'export reste à l'humain) : il construit, contrôle et montre une image ou une planche.
 *
 *  Autres formes :
 *    vaultimate studio list [mot]                 les outils du Studio, une ligne chacun
 *    vaultimate studio help <outil>               ce que fait un outil et ses réglages
 *    vaultimate studio <outil> [clé=valeur ...]   appel direct ; valeur JSON si elle y ressemble, `@fichier` lit un fichier
 *
 *  Pur, sauf `runStudio` qui parle à l'application. */
import { readFileSync } from 'node:fs';

export type Json = Record<string, unknown>;
export interface Step { tool: string; args: Json; /** vrai : cette étape crée le film, son identifiant sert aux suivantes */ makes?: boolean }
export class UsageError extends Error {}

const VIDEO_EXT = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
const AUDIO_EXT = /\.(mp3|wav|flac)$/i;
const IMAGE_EXT = /\.(png|jpe?g)$/i;
export const FILM_ID = '$film';

/* ---------- lecture de la ligne ---------- */

export interface Input { path: string; ss?: number; t?: number; vf: string; af: string; mute: boolean; at?: number }
export interface Film {
  inputs: Input[]; name: string; format: string; captions?: string; captionsMode: string; captionsStyle?: string; captionsPer?: number;
  platform?: string; duck: boolean; loudness?: number; beat?: { bpm: number; first: number }; view?: number; sheet?: number; check: boolean;
}

const VALUE_OPTIONS = new Set(['-i', '-ss', '-t', '-to', '-vf', '-af', '-at', '-name', '-format', '-captions', '-captions_mode', '-captions_style', '-captions_per', '-platform', '-loudness', '-beat', '-view', '-sheet']);
const FLAG_OPTIONS = new Set(['-an', '-duck', '-check', '-y']);

function seconds(text: string, option: string): number {
  const m = /^(?:(\d+):)?(?:(\d+):)?(\d+(?:[.,]\d+)?)$/.exec(text.trim());
  if (!m) throw new UsageError(`${option} attend des secondes (12, 12.5) ou HH:MM:SS, pas « ${text} ».`);
  const parts = text.trim().split(':').map((p) => Number(p.replace(',', '.')));
  return parts.reduce((total, p) => total * 60 + p, 0);
}
function number(text: string, option: string): number {
  const n = Number(text.replace(',', '.'));
  if (!Number.isFinite(n)) throw new UsageError(`${option} attend un nombre, pas « ${text} ».`);
  return n;
}

/** Lit les options à la manière de ffmpeg : celles d'une entrée (`-ss -t -vf -af -an -at`) s'appliquent au prochain `-i`. */
export function parseFilm(argv: string[]): Film {
  const film: Film = { inputs: [], name: 'Montage', format: 'vertical', captionsMode: 'karaoke', duck: false, check: false };
  let pending: Omit<Input, 'path'> = { vf: '', af: '', mute: false };
  for (let i = 0; i < argv.length; i++) {
    const option = argv[i]!;
    if (!option.startsWith('-')) throw new UsageError(`Argument inattendu « ${option} » : une entrée se donne avec -i ${option}.`);
    const flag = FLAG_OPTIONS.has(option);
    if (!flag && !VALUE_OPTIONS.has(option)) throw new UsageError(`Option inconnue « ${option} ». Voir : vaultimate studio help`);
    const value = flag ? '' : argv[++i];
    if (!flag && (value === undefined || (value.startsWith('-') && !/^-\d/.test(value)))) throw new UsageError(`${option} attend une valeur.`);
    const v = value ?? '';
    switch (option) {
      case '-i': film.inputs.push({ path: v.replace(/\\/g, '/'), ...pending }); pending = { vf: '', af: '', mute: false }; break;
      case '-ss': pending.ss = seconds(v, option); break;
      case '-t': pending.t = seconds(v, option); break;
      case '-to': pending.t = seconds(v, option) - (pending.ss ?? 0); break;
      case '-vf': pending.vf = v; break;
      case '-af': pending.af = v; break;
      case '-an': pending.mute = true; break;
      case '-at': pending.at = seconds(v, option); break;
      case '-name': film.name = v; break;
      case '-format': film.format = v; break;
      case '-captions': film.captions = v; break;
      case '-captions_mode': film.captionsMode = v; break;
      case '-captions_style': film.captionsStyle = v; break;
      case '-captions_per': film.captionsPer = number(v, option); break;
      case '-platform': film.platform = v; break;
      case '-duck': film.duck = true; break;
      case '-loudness': film.loudness = number(v, option); break;
      case '-beat': { const [bpm, first] = v.split(':'); film.beat = { bpm: number(bpm ?? '', option), first: first ? seconds(first, option) : 0 }; break; }
      case '-view': film.view = seconds(v, option); break;
      case '-sheet': film.sheet = number(v, option); break;
      case '-check': film.check = true; break;
      default: break; // -y : accepté, sans effet (aucun fichier n'est écrasé)
    }
  }
  if (pending.vf || pending.af || pending.ss !== undefined || pending.t !== undefined) throw new UsageError('Des options d\'entrée (-ss -t -vf -af) sont données après le dernier -i : place-les AVANT leur -i, comme avec ffmpeg.');
  if (!film.inputs.length) throw new UsageError('Il faut au moins une entrée : -i rush/clip.mp4');
  return film;
}

/* ---------- filtres : « nom=valeur:valeur,nom=... » ---------- */

export interface Filter { name: string; args: string[] }
/** Coupe une chaîne de filtres sur les virgules, sans toucher à celles des guillemets. */
export function parseFilters(chain: string): Filter[] {
  const out: Filter[] = [];
  for (const raw of chain.split(',').map((s) => s.trim()).filter(Boolean)) {
    const eq = raw.indexOf('=');
    const name = (eq < 0 ? raw : raw.slice(0, eq)).trim().toLowerCase();
    out.push({ name, args: eq < 0 ? [] : raw.slice(eq + 1).split(':').map((a) => a.trim()) });
  }
  return out;
}

const GRADE_KEYS = ['brightness', 'contrast', 'saturation', 'gamma', 'warmth', 'vignette', 'grain', 'sharpen'];

/** Les points d'une courbe `0/0:0.5/0.62:1/1`. */
export function parseCurve(args: string[]): [number, number][] {
  return args.map((a) => {
    const [x, y] = a.split('/');
    const point: [number, number] = [Number(x), Number(y)];
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) throw new UsageError(`curve : « ${a} » n'est pas un point entrée/sortie (0.5/0.62).`);
    return point;
  });
}

interface BlockFields { fields: Json; reframe: boolean; voice: boolean }

/** Ce qu'une chaîne de filtres demande à un bloc. Un filtre inconnu est une erreur : l'IA doit savoir que rien n'a été fait. */
export function applyFilters(chain: string, kind: 'video' | 'son'): BlockFields {
  const fields: Json = {}; let reframe = false, voice = false; const grade: Json = {};
  const unknown = (f: Filter): never => { throw new UsageError(`Filtre « ${f.name} » inconnu pour ${kind === 'video' ? '-vf' : '-af'}. ${kind === 'video' ? 'Connus : grade, curve, lut, motion, transition, speed, fit, crop, fx, reframe, tag.' : 'Connus : volume, clean, voice, tag.'}`); };
  for (const f of parseFilters(chain)) {
    const first = f.args[0] ?? '';
    if (f.name === 'tag') { if (!first) throw new UsageError('tag attend un nom (tag=voix).'); fields.tag = first; continue; }
    if (kind === 'son') {
      if (f.name === 'volume') fields.volume = number(first, 'volume');
      else if (f.name === 'clean') fields.clean = number(first, 'clean');
      else if (f.name === 'voice') voice = true;
      else unknown(f);
      continue;
    }
    switch (f.name) {
      case 'grade':
        for (const a of f.args) {
          const [k, v] = a.includes('=') ? a.split('=') : ['preset', a];
          if (k === 'preset') grade.preset = v; else if (GRADE_KEYS.includes(k!)) grade[k!] = number(v ?? '', `grade ${k}`); else throw new UsageError(`grade : réglage « ${k} » inconnu (${['preset', ...GRADE_KEYS].join(', ')}).`);
        }
        break;
      case 'curve': grade.curve = parseCurve(f.args); break;
      case 'lut': fields.lut = first.replace(/\\/g, '/'); if (f.args[1]) fields.lutmix = number(f.args[1], 'lut'); break;
      case 'motion': fields.motion = first; break;
      case 'transition': fields.transition = { name: first, ...(f.args[1] ? { dur: number(f.args[1], 'transition') } : {}) }; break;
      case 'speed': fields.speed = number(first, 'speed'); break;
      case 'fit': fields.fit = first; break;
      case 'crop': { const c = f.args.map((a) => number(a, 'crop')); if (c.length !== 4) throw new UsageError('crop attend 4 parts de l\'image : crop=x:y:w:h (0 à 1).'); fields.crop = { x: c[0], y: c[1], w: c[2], h: c[3] }; break; }
      case 'fx': fields.fx = first.split('+').filter(Boolean); break;
      case 'reframe': reframe = true; break;
      default: unknown(f);
    }
  }
  if (Object.keys(grade).length) fields.grade = grade;
  return { fields, reframe, voice };
}

/* ---------- le film ---------- */

/** `durations` donne la durée d'un fichier du Studio (null : inconnue). Rend les étapes, ou une erreur d'usage. */
export async function buildFilm(film: Film, durationOf: (path: string) => Promise<number | null>, words?: unknown): Promise<Step[]> {
  const operations: Json[] = []; const reframes: string[] = []; let voiceTag = '';
  let videoCount = 0, soundCount = 0, filmLength = 0;
  const lengthOf = async (input: Input): Promise<number> => {
    if (input.t !== undefined) return input.t;
    const whole = await durationOf(input.path);
    if (whole === null) throw new UsageError(`Durée de « ${input.path} » inconnue : ajoute -t SECONDES avant son -i.`);
    return Math.max(0.1, whole - (input.ss ?? 0));
  };
  const sounds: { input: Input; n: number }[] = [];
  for (const input of film.inputs) {
    if (VIDEO_EXT.test(input.path) || IMAGE_EXT.test(input.path)) {
      const n = ++videoCount, built = applyFilters(input.vf, 'video'), image = IMAGE_EXT.test(input.path);
      const speed = typeof built.fields.speed === 'number' ? built.fields.speed : 1;
      const dur = image ? (input.t ?? 3) : (await lengthOf(input)) / speed;
      filmLength += dur;
      const tag = typeof built.fields.tag === 'string' ? built.fields.tag : `v${n}`;
      operations.push({ op: 'add', track: 'video', src: input.path, tag, dur: Math.round(dur * 100) / 100, fit: 'cover', ...(input.ss ? { from: input.ss } : {}), ...built.fields });
      if (built.reframe) reframes.push(tag);
      if (input.mute) operations.push({ op: 'update', tag, set: { volume: 0 } });
    } else if (AUDIO_EXT.test(input.path)) sounds.push({ input, n: ++soundCount });
    else throw new UsageError(`Type de fichier non pris en charge : « ${input.path} » (vidéo, image, son).`);
  }
  for (const { input, n } of sounds) {
    const built = applyFilters(input.af, 'son');
    const dur = input.t ?? Math.max(0.1, ((await durationOf(input.path)) ?? filmLength) - (input.ss ?? 0));
    const tag = typeof built.fields.tag === 'string' ? built.fields.tag : `a${n}`;
    if (built.voice) voiceTag = tag;
    operations.push({ op: 'add', track: 'son', src: input.path, tag, start: input.at ?? 0, dur: Math.round(Math.min(dur, filmLength || dur) * 100) / 100, ...(input.ss ? { from: input.ss } : {}), ...built.fields });
  }
  const steps: Step[] = [{ tool: 'video_edit', makes: true, args: { name: film.name, model: 'vide', format: film.format, operations } }];
  if (words !== undefined) steps.push({ tool: 'video_captions', args: { id: FILM_ID, words, mode: film.captionsMode, ...(film.captionsStyle ? { style: film.captionsStyle } : {}), ...(film.captionsPer ? { per: film.captionsPer } : {}) } });
  for (const tag of reframes) steps.push({ tool: 'video_reframe', args: { id: FILM_ID, tag, apply: true } });
  const filmOp: Json = { op: 'film' };
  if (voiceTag) filmOp.ducking = { voice: voiceTag }; else if (film.duck) filmOp.duck = true;
  if (film.loudness !== undefined) filmOp.loudness = film.loudness;
  if (film.beat) filmOp.beat = film.beat;
  if (Object.keys(filmOp).length > 1) steps.push({ tool: 'video_edit', args: { id: FILM_ID, operations: [filmOp] } });
  if (film.platform) steps.push({ tool: 'video_platform_check', args: { id: FILM_ID, platform: film.platform } });
  if (film.check) steps.push({ tool: 'video_check', args: { id: FILM_ID } });
  if (film.view !== undefined) steps.push({ tool: 'video_view', args: { id: FILM_ID, t: film.view } });
  if (film.sheet !== undefined) steps.push({ tool: 'video_sheet', args: { id: FILM_ID, n: film.sheet } });
  return steps;
}

/* ---------- appel direct : « outil clé=valeur » ---------- */

/** Une valeur de ligne de commande : JSON quand elle y ressemble (nombre, booléen, liste, objet), `@fichier` pour lire un fichier, sinon du texte. */
export function parseValue(raw: string, read: (file: string) => string = (f) => readFileSync(f, 'utf8')): unknown {
  if (raw.startsWith('@')) {
    const text = read(raw.slice(1));
    try { return JSON.parse(text); } catch { return text; }
  }
  if (/^(true|false|null|-?\d+(\.\d+)?|\[.*\]|\{.*\})$/s.test(raw)) { try { return JSON.parse(raw); } catch { return raw; } }
  return raw;
}
export function parseCall(argv: string[], read?: (file: string) => string): { tool: string; args: Json } {
  const [tool, ...rest] = argv;
  if (!tool) throw new UsageError('Quel outil ? (vaultimate studio list)');
  const args: Json = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    if (token === '--json') { Object.assign(args, JSON.parse(rest[++i] ?? '{}') as Json); continue; }
    const named = token.startsWith('--') ? token.slice(2) : token;
    const eq = named.indexOf('=');
    if (eq > 0) { args[named.slice(0, eq)] = parseValue(named.slice(eq + 1), read); continue; }
    if (token.startsWith('--') && rest[i + 1] !== undefined) { args[named] = parseValue(rest[++i]!, read); continue; }
    throw new UsageError(`« ${token} » : écris clé=valeur (ou --clé valeur, ou --json '{...}').`);
  }
  return { tool, args };
}

export const STUDIO_USAGE = `vaultimate studio : le Studio de montage en ligne de commande

  vaultimate studio [options d'entrée] -i FICHIER [...] [options du film]
    entrée   -ss DÉBUT  -t DURÉE  -to FIN  -vf "filtres"  -af "filtres"  -an  -at INSTANT (son)   (avant le -i, comme ffmpeg)
    -vf      grade=cinema | grade=contrast=1.1:saturation=1.2 | curve=0/0:0.5/0.62:1/1 | lut=look.cube[:0.8] | motion=zoom-avant
             transition=fade:0.4 | speed=1.5 | fit=cover | crop=x:y:w:h | fx=pulse+flash | reframe | tag=nom
    -af      volume=0.3 | clean=0.5 | voice (la musique baisse sous cette piste) | tag=nom
    film     -name NOM  -format vertical|paysage|carre|portrait  -captions mots.json  -captions_mode karaoke|phrase|mot
             -captions_style STYLE  -captions_per N  -duck  -loudness -14  -beat BPM[:PREMIER]
             -platform tiktok|shorts|reels  -check  -view INSTANT  -sheet N
  vaultimate studio list [mot]               les outils du Studio
  vaultimate studio help OUTIL               un outil et ses réglages
  vaultimate studio OUTIL clé=valeur ...     appel direct (valeur JSON si elle y ressemble, @fichier lit un fichier)

Le CLI construit et contrôle le film ; il n'exporte pas (l'export reste à l'humain). Les fichiers sont ceux du dossier du Studio.`;
