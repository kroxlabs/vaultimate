// Construit `vaultimate.exe` : le CLI et un Node dans un seul programme (Node « single executable application »), sans rien à installer.
// Le fichier est placé là où Tauri attend un programme annexe : app/src-tauri/binaries/vaultimate-<triplet>[.exe]
// Usage : node scripts/build-cli-exe.mjs [dossier de sortie]
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const fail = (m) => { console.error(m); process.exit(1); };
const run = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts }); if (r.status !== 0) fail(`Échec : ${cmd} ${args.join(' ')}`); };

const host = /^host: (.+)$/m.exec(spawnSync('rustc', ['-vV'], { encoding: 'utf8' }).stdout ?? '')?.[1];
if (!host) fail('rustc est introuvable : il donne le nom du triplet que Tauri attend dans le nom du fichier.');
const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
const outDir = process.argv[2] ?? join('app', 'src-tauri', 'binaries');
const work = join('app', 'cli', 'dist', 'exe');
rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true }); mkdirSync(outDir, { recursive: true });

const version = JSON.parse(readFileSync('app/package.json', 'utf8')).version;
// Le format CommonJS est celui que Node accepte pour un programme intégré.
await build({ entryPoints: ['app/cli/main.ts'], outfile: join(work, 'vaultimate.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', charset: 'utf8', logLevel: 'error', define: { CLI_VERSION: JSON.stringify(version) } });
writeFileSync(join(work, 'sea-config.json'), JSON.stringify({ main: join(work, 'vaultimate.cjs'), output: join(work, 'vaultimate.blob'), disableExperimentalSEAWarning: true }));
run(process.execPath, ['--experimental-sea-config', join(work, 'sea-config.json')]);

const out = join(outDir, `vaultimate-${host}${win ? '.exe' : ''}`);
copyFileSync(process.execPath, out);
const postject = createRequire(import.meta.url).resolve('postject/dist/cli.js');
// macOS : la signature de Node doit être retirée avant l'injection, puis refaite, sinon le programme est tué au lancement.
if (mac) run('codesign', ['--remove-signature', out]);
run(process.execPath, [postject, out, 'NODE_SEA_BLOB', join(work, 'vaultimate.blob'), '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', ...(mac ? ['--macho-segment-name', 'NODE_SEA'] : [])]);
if (mac) run('codesign', ['--sign', '-', out]);
const check = spawnSync(out, ['--version'], { encoding: 'utf8' });
if (check.status !== 0 || !check.stdout.includes(version)) fail(`Le programme construit ne répond pas comme prévu : ${check.stdout}${check.stderr}`);
console.log(`CLI autonome : ${out} (${check.stdout.trim()})`);
