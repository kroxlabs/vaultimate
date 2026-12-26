// Compile et lance seulement les tests donnés : `node scripts/test-one.mjs test/cliCore.test.ts`.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { connectorPlugin } from './connector-plugin.mjs';

const files = process.argv.slice(2);
if (!files.length) { console.error('Donnez au moins un fichier de test.'); process.exit(2); }
rmSync('dist/test-one', { recursive: true, force: true });
await build({ entryPoints: files, outdir: 'dist/test-one', bundle: true, platform: 'node', format: 'esm', external: ['esbuild'], outExtension: { '.js': '.mjs' }, define: { VAULTIMATE_DEV_UNLOCK: 'false', VAULTIMATE_BETA: 'false', VAULTIMATE_BETA_BUILT: '0', VAULTIMATE_BETA_EXPIRES: '0' }, loader: { '.woff2': 'dataurl' }, logLevel: 'warning', plugins: [connectorPlugin] });
const out = files.map((f) => `dist/test-one/${f.split('/').pop().replace(/\.ts$/, '.mjs')}`);
process.exit(spawnSync(process.execPath, ['--test', ...out], { stdio: 'inherit' }).status ?? 1);
