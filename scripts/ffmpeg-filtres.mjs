// Dit ce que le ffmpeg du Studio sait faire. `node scripts/ffmpeg-filtres.mjs [chemin du ffmpeg]`.
// Sans chemin : celui de VAULTIMATE_BIN_DIR, sinon celui du PATH (le Studio retombe sur le PATH quand rien n'est livré).
// Code de sortie 1 seulement si un filtre INDISPENSABLE manque ; les filtres SOUHAITÉS ne font qu'avertir.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const dirBin = process.env.VAULTIMATE_BIN_DIR ? join(process.env.VAULTIMATE_BIN_DIR, exe) : '';
const ff = process.argv[2] || (dirBin && existsSync(dirBin) ? dirBin : 'ffmpeg');

// Ce que le Studio utilise déjà.
export const REQUIRED = ['xfade', 'sidechaincompress', 'loudnorm', 'ebur128', 'silencedetect', 'freezedetect', 'volumedetect', 'eq', 'colorbalance', 'showwavespic', 'showspectrumpic', 'zoompan', 'overlay', 'scale', 'tile'];
// Ce que l'audit propose d'ajouter, avec ce qu'il permet. `vidstab` est exclu exprès : libvidstab est sous GPL, incompatible avec une build LGPL (utiliser `deshake`).
export const WANTED = {
  scdet: 'changements de plan', blurdetect: 'plans flous', cropdetect: 'bandes noires', deshake: 'stabilisation (sans GPL)',
  minterpolate: 'interpolation d\'images', tmix: 'flou de mouvement par mélange d\'images', lut3d: 'looks par fichier .cube',
  arnndn: 'débruitage de la voix', afftdn: 'débruitage du bruit de fond', acompressor: 'compression de la voix', equalizer: 'égalisation de la voix',
  perspective: 'parallaxe et inclinaison d\'une photo', rotate: 'rotation', crop: 'recadrage animé', gblur: 'flou d\'arrière-plan', unsharp: 'netteté',
  colorkey: 'détourage par couleur', chromakey: 'incrustation fond vert', alphamerge: 'masque de transparence', blend: 'fusion de calques',
};
const r = spawnSync(ff, ['-hide_banner', '-filters'], { encoding: 'utf8' });
if (r.error || r.status !== 0) { console.error(`ffmpeg introuvable ou illisible (${ff}) : ${r.error?.message ?? r.stderr}`); process.exit(1); }
const have = new Set(r.stdout.split('\n').map((l) => l.trim().split(/\s+/)[1]).filter(Boolean));
const v = spawnSync(ff, ['-hide_banner', '-version'], { encoding: 'utf8' }).stdout.split('\n')[0];
console.log(`${ff}\n${v}\n`);
const miss = REQUIRED.filter((f) => !have.has(f));
console.log(`INDISPENSABLES : ${REQUIRED.length - miss.length}/${REQUIRED.length}${miss.length ? ` — MANQUE : ${miss.join(', ')}` : ''}`);
for (const [f, why] of Object.entries(WANTED)) console.log(`${have.has(f) ? '  ok     ' : '  MANQUE '}${f.padEnd(13)} ${why}`);
if (have.has('vidstabdetect')) console.log('\nNote : libvidstab est présent ici mais il est GPL : ne pas s\'en servir dans une build livrée.');
process.exit(miss.length ? 1 : 0);
