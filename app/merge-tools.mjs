// Fusionne app/plugin-tools/*.json (tableaux de définitions d'outils MCP) dans app/tools.json, sans doublon (le nom fait foi).
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const base = JSON.parse(readFileSync('tools.json', 'utf8'));
const byName = new Map(base.map((t) => [t.name, t]));
for (const f of readdirSync('plugin-tools').filter((x) => x.endsWith('.json')).sort()) {
  for (const t of JSON.parse(readFileSync(`plugin-tools/${f}`, 'utf8'))) { if (!t.name || !t.inputSchema) throw new Error(`${f}: outil invalide`); byName.set(t.name, t); }
}
const out = [...byName.values()];
writeFileSync('tools.json', JSON.stringify(out, null, 1) + '\n');
console.log(`${out.length} outils dans tools.json`);
