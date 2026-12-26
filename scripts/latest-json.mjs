// Fabrique latest.json, le fichier que l'application lit pour savoir si une version plus récente existe (format statique de Tauri).
//   node scripts/latest-json.mjs <proprietaire/depot> <installeur.exe> [notes.md] > latest.json
// À joindre à la publication GitHub avec l'installeur. Le fichier <installeur.exe>.sig doit être à côté : il vient de la compilation signée.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

export function latestJson({ repo, version, file, signature, notes = '', date = new Date() }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Dépôt attendu sous la forme proprietaire/depot.');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Version attendue sous la forme 1.2.3.');
  if (!signature.trim()) throw new Error('Signature vide : la version doit être compilée avec la clé de signature.');
  // Un espace dans un nom de fichier devient un point sur GitHub.
  const name = encodeURIComponent(basename(file).replace(/ /g, '.'));
  return {
    version, notes, pub_date: date.toISOString(),
    platforms: { 'windows-x86_64': { signature: signature.trim(), url: `https://github.com/${repo}/releases/download/v${version}/${name}` } },
  };
}

if (process.argv[1]?.endsWith('latest-json.mjs')) {
  const [repo, file, notes] = process.argv.slice(2);
  if (!repo || !file) { console.error('usage : node scripts/latest-json.mjs <proprietaire/depot> <installeur.exe> [notes.md]'); process.exit(1); }
  const { version } = JSON.parse(readFileSync(new URL('../app/package.json', import.meta.url), 'utf8'));
  console.log(JSON.stringify(latestJson({ repo, version, file, signature: readFileSync(`${file}.sig`, 'utf8'), notes: notes ? readFileSync(notes, 'utf8') : '' }), null, 2));
}
