// Construit le CLI `vaultimate` en un seul fichier (app/cli/dist/vaultimate.mjs), sans dépendance.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const version = JSON.parse(readFileSync('app/package.json', 'utf8')).version;
await build({
  entryPoints: ['app/cli/main.ts'], outfile: 'app/cli/dist/vaultimate.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node20',
  charset: 'utf8', logLevel: 'error', define: { CLI_VERSION: JSON.stringify(version) },
});
console.log('CLI construit : app/cli/dist/vaultimate.mjs');
