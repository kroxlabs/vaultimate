// Cohérence des outils : `app/tools.json` doit contenir chaque outil de `app/plugin-tools/*.json` à l'identique,
// et chaque outil de VIDEO_TOOLS (app/src/video.ts) doit y être défini. `node scripts/coherence.mjs`.
import { readFileSync as rf, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Toujours depuis la racine du dépôt, d'où qu'on le lance.
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const readFileSync = (p, enc) => rf(join(root, p), enc);
const ls = (p) => readdirSync(join(root, p));

const tools = JSON.parse(readFileSync('app/tools.json', 'utf8')), byName = new Map(tools.map((t) => [t.name, t]));
const bad = [];
for (const f of ls('app/plugin-tools').filter((x) => x.endsWith('.json')).sort()) {
  for (const t of JSON.parse(readFileSync(`app/plugin-tools/${f}`, 'utf8'))) {
    const b = byName.get(t.name);
    if (!b) bad.push(`${f}: « ${t.name} » manque dans tools.json (node app/merge-tools.mjs le ajoute, mais relit le diff)`);
    else if (JSON.stringify(b) !== JSON.stringify(t)) bad.push(`${f}: « ${t.name} » diffère de tools.json`);
  }
}
const names = tools.map((t) => t.name), dup = names.filter((n, i) => names.indexOf(n) !== i);
for (const d of new Set(dup)) bad.push(`tools.json: « ${d} » défini deux fois`);
const src = readFileSync('app/src/video.ts', 'utf8'), m = src.match(/export const VIDEO_TOOLS = \[([^\]]*)\]/);
if (!m) bad.push('video.ts: VIDEO_TOOLS introuvable');
else {
  const fromSpread = [];
  for (const imp of m[1].matchAll(/\.\.\.(\w+)/g)) {
    const file = { ATELIER_TOOLS: 'atelier', RESEARCH_TOOLS: 'recherche', RENDU_TOOLS: 'rendus', PHOTO_TOOLS: 'photo', QUALITY_TOOLS: 'quality', REFRAME_TOOLS: 'reframe' }[imp[1]];
    if (!file) continue;
    try { const t = readFileSync(`app/src/${file}.ts`, 'utf8').match(new RegExp(`${imp[1]} = \\[([^\\]]*)\\]`)); if (t) fromSpread.push(...[...t[1].matchAll(/'([^']+)'/g)].map((x) => x[1])); } catch { /* fichier absent */ }
  }
  for (const n of [...fromSpread, ...[...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])]) if (!byName.has(n)) bad.push(`VIDEO_TOOLS: « ${n} » n'a pas de définition dans tools.json`);
}
console.log(bad.length ? bad.map((b) => `✘ ${b}`).join('\n') : `ok : ${tools.length} outils, aucun écart`);
process.exit(bad.length ? 1 : 0);
