// Dit ce que contient VRAIMENT un installeur Windows de Vaultimate : `node scripts/verifier-installeur.mjs [dossier]`.
// - Sans argument : lit le script NSIS que Tauri a généré pour la dernière compilation (app/src-tauri/target/release/nsis/x64/installer.nsi),
//   c'est la liste exacte des fichiers que l'installeur déposera, sans exécuter l'installeur.
// - Avec un dossier (programme déjà installé, ou dossier de compilation) : vérifie les fichiers présents puis lance ffmpeg pour contrôler sa licence et ses filtres.
// Code de sortie 1 si un composant obligatoire manque.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const RELEASE = 'app/src-tauri/target/release';
/** Fichiers attendus, par composant. `pattern` est cherché dans le nom de fichier (insensible à la casse). */
export const COMPONENTS = [
  { name: 'Application', required: true, patterns: [/(^|[\\/])vaultimate(-harness)?\.exe$/i, /MAINBINARYSRCPATH/] },
  { name: 'Commande vaultimate', required: true, patterns: [/(^|[\\/])vaultimate\.exe$/i] },
  { name: 'Licence de Vaultimate', required: true, patterns: [/licences[\\/]LICENSE\.txt$/i] },
  { name: 'Licences des crates Rust', required: true, patterns: [/RUST-CRATES\.txt$/i] },
  { name: 'Licence de Node.js', required: true, patterns: [/NODE-LICENSE\.txt$/i] },
  { name: 'ffmpeg', required: true, patterns: [/(^|[\\/])ffmpeg(-[\w.-]+)?\.exe$/i] },
  { name: 'ffprobe', required: true, patterns: [/(^|[\\/])ffprobe(-[\w.-]+)?\.exe$/i] },
  { name: 'Licences de ffmpeg', required: true, patterns: [/ffmpeg-licence/i] },
  { name: 'Tesseract', required: false, patterns: [/tesseract[\\/]tesseract\.exe$/i] },
  { name: 'Tesseract : anglais', required: false, patterns: [/tessdata[\\/]eng\.traineddata$/i] },
  { name: 'Tesseract : français', required: false, patterns: [/tessdata[\\/]fra\.traineddata$/i] },
  { name: 'Licences de Tesseract', required: false, patterns: [/tesseract-licences/i] },
  { name: 'Transcription (whisper)', required: false, patterns: [/whisper[\\/]whisper-cli\.exe$/i] },
  { name: 'Modèle de transcription', required: false, patterns: [/ggml-[\w.-]+\.bin$/i] },
  { name: 'Détecteur de voix', required: false, patterns: [/whisper-vad-speech-segments\.exe$/i] },
  { name: 'Modèle du détecteur de voix', required: false, patterns: [/silero-vad\.bin$/i] },
  { name: 'Licences de whisper', required: false, patterns: [/whisper-licences/i] },
];

/** Bibliothèques GPL ou LGPL que l'ancien Tesseract d'MSYS2 apportait sans leurs sources : elles ne doivent plus être livrées. */
export const refused = (paths) => paths.filter((p) => /(^|[\\/])(libjbig|libidn2|libunistring|libiconv|libintl|libgomp|libcurl)[\w.-]*\.dll$/i.test(p));

/** Chemins déposés par un script NSIS : lignes `File "chemin"` ou `File /a "/oname=cible" "chemin"`. */
export function filesOfNsis(script) {
  const paths = [];
  for (const line of script.split('\n')) {
    if (!/^\s*File\b/i.test(line)) continue;
    for (const quoted of line.matchAll(/"([^"]+)"/g)) paths.push(quoted[1].replace(/^\/oname=/i, ''));
  }
  return paths;
}

function listFolder(root, base = '') {
  return readdirSync(join(root, base)).flatMap((entry) => {
    const relative = base ? join(base, entry) : entry;
    return statSync(join(root, relative)).isDirectory() ? listFolder(root, relative) : [relative];
  });
}

/** Pour chaque composant, les fichiers trouvés ; `ok` si le composant est là. */
export function inspect(paths) {
  return COMPONENTS.map((c) => ({ ...c, found: paths.filter((p) => c.patterns.some((re) => re.test(p))) })).map((c) => ({ ...c, ok: c.found.length > 0 }));
}

/** Version inscrite dans un programme Windows (ressource « ProductVersion »), vide si elle est absente. */
export function versionOf(bytes) {
  const key = Buffer.from('ProductVersion\0', 'utf16le');
  for (let i = bytes.indexOf(key); i >= 0; i = bytes.indexOf(key, i + 1)) {
    const v = /^\0*(\d[\d.]*)/.exec(bytes.subarray(i + key.length, i + key.length + 48).toString('utf16le')); if (v) return v[1];
  }
  return '';
}

function checkFfmpeg(exe) {
  const run = (args) => spawnSync(exe, args, { encoding: 'utf8' });
  const version = run(['-hide_banner', '-version']);
  if (version.status !== 0) return [`ffmpeg ne démarre pas : ${version.error?.message ?? version.stderr}`];
  const problems = [];
  const configuration = version.stdout.split('\n').find((l) => l.startsWith('configuration:')) ?? '';
  console.log(`  ${version.stdout.split('\n')[0]}`);
  if (/--enable-(nonfree|libx264|libx265)\b/.test(configuration)) problems.push('ffmpeg est compilé avec nonfree ou x264 : interdit dans un installeur diffusé');
  const encoders = run(['-hide_banner', '-encoders']).stdout;
  if (!/\bh264_mf\b|\blibx264\b/.test(encoders)) problems.push('ni h264_mf ni libx264 : aucun export H.264 sur un PC sans carte compatible');
  const filters = spawnSync(process.execPath, ['scripts/ffmpeg-filtres.mjs', exe], { encoding: 'utf8' });
  if (filters.status !== 0) problems.push('des filtres indispensables manquent (voir scripts/ffmpeg-filtres.mjs)');
  return problems;
}

function main() {
  const folder = process.argv[2];
  const script = join(RELEASE, 'nsis/x64/installer.nsi');
  let paths;
  if (folder) {
    if (!existsSync(folder)) { console.error(`Dossier introuvable : ${folder}`); process.exit(1); }
    paths = listFolder(folder);
    console.log(`Dossier ${folder} : ${paths.length} fichiers`);
  } else {
    if (!existsSync(script)) { console.error(`Aucune compilation NSIS trouvée (${script}). Compilez avec : npm run build -- --bundles nsis --config src-tauri/tauri.installateur.conf.json`); process.exit(1); }
    paths = filesOfNsis(readFileSync(script, 'utf8'));
    const setup = existsSync(join(RELEASE, 'bundle/nsis')) ? readdirSync(join(RELEASE, 'bundle/nsis')).find((f) => f.endsWith('.exe')) : null;
    console.log(`Installeur : ${setup ? `${setup} (${(statSync(join(RELEASE, 'bundle/nsis', setup)).size / 1048576).toFixed(1)} Mo)` : 'non trouvé'}\nScript : ${script} (${paths.length} fichiers déposés)`);
  }
  let failed = false;
  for (const c of inspect(paths)) {
    const mark = c.ok ? 'ok     ' : c.required ? 'MANQUE ' : 'absent ';
    console.log(`  ${mark}${c.name}${c.ok ? ` — ${c.found.slice(0, 2).join(', ')}` : ''}`);
    if (!c.ok && c.required) failed = true;
  }
  for (const p of refused(paths)) { console.log(`  REFUSÉ  ${p} : bibliothèque sans ses sources (docs/LICENCES-COMPOSANTS.md)`); failed = true; }
  // Une compilation ratée laisse l'ancien programme en place : l'installeur porterait le nouveau numéro avec l'ancien contenu.
  if (!folder) {
    const want = JSON.parse(readFileSync('app/package.json', 'utf8')).version, got = versionOf(readFileSync(join(RELEASE, 'vaultimate-harness.exe')));
    console.log(`  ${got === want ? 'ok     ' : 'REFUSÉ '}Version du programme : ${got || 'inconnue'} (attendue : ${want})`);
    if (got !== want) failed = true;
  }
  const ffmpegPath = folder && inspect(paths).find((c) => c.name === 'ffmpeg')?.found[0];
  if (ffmpegPath) {
    console.log('\nContrôle de ffmpeg livré :');
    for (const problem of checkFfmpeg(join(folder, ffmpegPath))) { console.log(`  PROBLÈME ${problem}`); failed = true; }
  }
  console.log(failed ? '\nÉCHEC : cet installeur ne contient pas tout ce qu\'il faut.' : '\nOK : tous les composants obligatoires sont là.');
  process.exit(failed ? 1 : 0);
}

if (process.argv[1]?.endsWith('verifier-installeur.mjs')) main();
