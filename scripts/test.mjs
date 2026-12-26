// Compile et lance tous les tests de test/*.test.ts.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { connectorPlugin } from './connector-plugin.mjs';

rmSync('dist/test', { recursive: true, force: true });
const entries = readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`);
await build({ entryPoints: entries, outdir: 'dist/test', bundle: true, platform: 'node', format: 'esm', external: ['esbuild'], outExtension: { '.js': '.mjs' }, define: { VAULTIMATE_DEV_UNLOCK: 'false', VAULTIMATE_BETA: 'false', VAULTIMATE_BETA_BUILT: '0', VAULTIMATE_BETA_EXPIRES: '0' }, loader: { '.woff2': 'dataurl' }, logLevel: 'warning', plugins: [connectorPlugin] });
const files = readdirSync('dist/test').filter((f) => f.endsWith('.mjs')).map((f) => `dist/test/${f}`);
process.exit(spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' }).status ?? 1);
