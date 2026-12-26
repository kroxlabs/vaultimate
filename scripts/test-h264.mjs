// Teste l'export H.264 du Studio avec un vrai ffmpeg : `node scripts/test-h264.mjs [chemin du ffmpeg] [--exiger=h264_mf]`.
// Pour chaque encodeur H.264 connu du Studio (même liste et même ordre que `ENCODERS` dans studio.rs), encode 2 s de vertical 1080x1920 avec son,
// puis relit le fichier avec ffprobe : codec, taille, format de pixels, durée, son AAC.
// Code de sortie 1 si l'encodeur que le Studio choisirait échoue, ou si celui exigé par --exiger échoue ou manque.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

export const ENCODERS = ['libx264', 'h264_videotoolbox', 'h264_mf', 'h264_nvenc', 'h264_qsv', 'libopenh264'];
const WIDTH = 1080, HEIGHT = 1920, SECONDS = 2, BITRATE = '8M';

const args = process.argv.slice(2);
const required = args.find((a) => a.startsWith('--exiger='))?.slice('--exiger='.length);
const pathArg = args.find((a) => !a.startsWith('--'));
const isWindows = process.platform === 'win32';

/** Dossier des binaires livrés (VAULTIMATE_BIN_DIR), sinon le PATH : comme le Studio. */
function programPath(name) {
  const file = isWindows ? `${name}.exe` : name;
  const fromDir = process.env.VAULTIMATE_BIN_DIR ? join(process.env.VAULTIMATE_BIN_DIR, file) : '';
  return fromDir && existsSync(fromDir) ? fromDir : name;
}

const ffmpeg = pathArg || programPath('ffmpeg');
const ffprobe = pathArg && existsSync(pathArg) && pathArg.toLowerCase().includes('ffmpeg')
  ? join(dirname(pathArg), isWindows ? 'ffprobe.exe' : 'ffprobe')
  : programPath('ffprobe');

function run(program, programArgs) {
  return spawnSync(program, programArgs, { encoding: 'utf8', maxBuffer: 1 << 26 });
}

function availableEncoders() {
  const listing = run(ffmpeg, ['-hide_banner', '-encoders']);
  if (listing.error || listing.status !== 0) {
    console.error(`ffmpeg introuvable ou illisible (${ffmpeg}) : ${listing.error?.message ?? listing.stderr}`);
    process.exit(1);
  }
  const names = new Set(listing.stdout.split('\n').map((line) => line.trim().split(/\s+/)[1]).filter(Boolean));
  return ENCODERS.filter((name) => names.has(name));
}

/** Mêmes réglages que `pick_encoder` : x264 en crf, NVENC en cq, les autres au débit. */
function encoderArgs(name) {
  if (name === 'libx264') return ['libx264', '-preset', 'veryfast', '-crf', '22'];
  if (name === 'h264_nvenc') return ['h264_nvenc', '-cq', '22', '-b:v', '0'];
  return [name, '-b:v', BITRATE];
}

function probeSummary(file) {
  const out = run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,pix_fmt:format=duration', '-of', 'json', file]);
  if (out.status !== 0) throw new Error(`ffprobe n'a pas pu lire le fichier : ${out.stderr.trim()}`);
  const info = JSON.parse(out.stdout);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const audio = info.streams.find((s) => s.codec_type === 'audio');
  return { video, audio, duration: Number(info.format.duration) };
}

/** Renvoie la liste des problèmes constatés dans le fichier produit (vide si tout va bien). */
function problemsOf({ video, audio, duration }) {
  const problems = [];
  if (!video) return ['aucune piste vidéo'];
  if (video.codec_name !== 'h264') problems.push(`codec vidéo ${video.codec_name} au lieu de h264`);
  if (video.width !== WIDTH || video.height !== HEIGHT) problems.push(`taille ${video.width}x${video.height} au lieu de ${WIDTH}x${HEIGHT}`);
  if (video.pix_fmt !== 'yuv420p') problems.push(`pixels ${video.pix_fmt} au lieu de yuv420p (illisible sur de nombreux téléphones)`);
  if (!audio) problems.push('aucune piste son');
  else if (audio.codec_name !== 'aac') problems.push(`son ${audio.codec_name} au lieu de aac`);
  if (!(Math.abs(duration - SECONDS) < 0.3)) problems.push(`durée ${duration.toFixed(2)} s au lieu de ${SECONDS} s`);
  return problems;
}

function encodeWith(name, folder) {
  const file = join(folder, `${name}.mp4`);
  const result = run(ffmpeg, [
    '-hide_banner', '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=${WIDTH}x${HEIGHT}:rate=30:duration=${SECONDS}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${SECONDS}`,
    '-vf', 'format=yuv420p', '-c:v', ...encoderArgs(name),
    '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', file,
  ]);
  if (result.status !== 0 || !existsSync(file)) return { name, problems: [`ffmpeg a échoué : ${result.stderr.trim().split('\n').slice(-3).join(' | ')}`], bytes: 0 };
  try {
    return { name, problems: problemsOf(probeSummary(file)), bytes: statSync(file).size };
  } catch (error) {
    return { name, problems: [error.message], bytes: 0 };
  }
}

const present = availableEncoders();
console.log(`${ffmpeg}\n${run(ffmpeg, ['-hide_banner', '-version']).stdout.split('\n')[0]}`);
console.log(`Encodeurs H.264 présents : ${present.join(', ') || 'aucun'}\n`);

if (present.length === 0) {
  console.error('ÉCHEC : aucun encodeur H.264 — le Studio ne pourrait rien exporter.');
  process.exit(1);
}

const folder = mkdtempSync(join(tmpdir(), 'vaultimate-h264-'));
const results = present.map((name) => encodeWith(name, folder));
rmSync(folder, { recursive: true, force: true });

for (const { name, problems, bytes } of results) {
  console.log(problems.length ? `  ÉCHEC  ${name.padEnd(18)} ${problems.join(' ; ')}` : `  ok     ${name.padEnd(18)} ${(bytes / 1024).toFixed(0)} Ko`);
}

const chosen = results[0]; // le Studio prend le premier présent de la liste
console.log(`\nLe Studio choisirait : ${chosen.name}`);
let failed = chosen.problems.length > 0;
if (required) {
  const wanted = results.find((r) => r.name === required);
  if (!wanted) { console.error(`ÉCHEC : l'encodeur exigé ${required} est absent de ce ffmpeg.`); failed = true; }
  else if (wanted.problems.length) failed = true;
}
if (isWindows && !present.includes('h264_mf') && !present.includes('libx264')) console.warn('Attention : ni h264_mf ni libx264 : un PC Windows sans carte compatible n\'aurait pas d\'export.');
process.exit(failed ? 1 : 0);
