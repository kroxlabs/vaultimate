// Compile l'interface web du Harness : le moteur de /src/core tourne tel quel dans la fenêtre.
import { build, transform } from 'esbuild';
import { cpSync, mkdirSync, rmSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('public', 'dist', { recursive: true });
copyFileSync('src/index.html', 'dist/index.html');
const minify = !process.argv.includes('--dev');
// La feuille de style est compressée comme le script ; en mode développement elle reste lisible.
writeFileSync('dist/style.css', minify ? (await transform(readFileSync('src/style.css', 'utf8'), { loader: 'css', minify })).code : readFileSync('src/style.css'));
const web = { bundle: true, platform: 'browser', target: 'es2022', outdir: 'dist', logLevel: 'error', minify,
  define: { VAULTIMATE_DEV_UNLOCK: 'false', VAULTIMATE_BETA: 'false', VAULTIMATE_BETA_BUILT: '0', VAULTIMATE_BETA_EXPIRES: '0', HARNESS_VERSION: JSON.stringify(pkg.version), HARNESS_BUILT: String(Date.now()) },
};
// L'interface : un fichier de démarrage, et les vues 3D en morceaux chargés à la demande (three.js pèse un tiers de l'application).
await build({ ...web, entryPoints: { main: 'src/main.ts' }, format: 'esm', splitting: true, chunkNames: 'chunks/[name]-[hash]' });
// Le script de travail est lancé par `new Worker('worker.js')` : un script classique, d'un seul tenant.
await build({ ...web, entryPoints: { worker: 'src/worker.ts' }, format: 'iife' });
// Le script de suivi « En direct » : compilé depuis les mêmes sources que les tests, puis inclus dans l'application.
await build({
  entryPoints: ['../src/connector/script.ts'], outfile: 'dist/connector.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node18',
  charset: 'utf8', logLevel: 'error', banner: { js: '// vaultimate-connector (Vaultimate, K by Krox Labs)' },
});
console.log('interface compilée dans dist/');
