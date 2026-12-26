// Tout vérifier d'une commande : types, interface, tests Node, tests Rust. `npm run tout` ; `--rapide` saute Rust ; `--audit` ajoute les audits de dépendances (réseau).
// Chaque étape est chronométrée ; le script s'arrête à la première qui échoue (sauf `--tout` qui les passe toutes).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2), fast = args.includes('--rapide'), all = args.includes('--tout'), audit = args.includes('--audit');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const steps = [
  { name: 'Outils (cohérence)', cwd: '.', cmd: process.execPath, args: ['scripts/coherence.mjs'] },
  { name: 'Filtres ffmpeg', cwd: '.', cmd: process.execPath, args: ['scripts/ffmpeg-filtres.mjs'], summary: /^(INDISPENSABLES.*)$/gm },
  { name: 'Export H.264', cwd: '.', cmd: process.execPath, args: ['scripts/test-h264.mjs'], summary: /^(Le Studio choisirait.*)$/gm },
  { name: 'Types (app)', cwd: 'app', cmd: npx, args: ['tsc', '--noEmit', '-p', 'tsconfig.json'] },
  { name: 'Interface (build)', cwd: 'app', cmd: process.execPath, args: ['build.mjs'] },
  { name: 'Tests Node', cwd: '.', cmd: process.execPath, args: ['scripts/test.mjs'], summary: /^# (tests|pass|fail) .*$/gm },
  ...(audit ? [{ name: 'Audit npm', cwd: 'app', cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['audit', '--omit=dev', '--audit-level=high'], summary: /^(found \d+ vulnerabilities|\d+ \w+ severity.*)$/gm }, ...(existsSync('app/src-tauri/Cargo.toml') ? [{ name: 'Audit Rust', cwd: 'app/src-tauri', cmd: 'cargo', args: ['audit'], summary: /^.*vulnerabilit.*$/gm }] : [])] : []),
  ...(fast || !existsSync('app/src-tauri/Cargo.toml') ? [] : [{ name: 'Tests Rust', cwd: 'app/src-tauri', cmd: 'cargo', args: ['test', '--lib'], summary: /^test result: .*$/gm }]),
];
const rows = []; let failed = false;
for (const s of steps) {
  if (failed && !all) { rows.push([s.name, 'sautée', '']); continue; }
  const t0 = Date.now();
  const r = spawnSync(s.cmd, s.args, { cwd: s.cwd, encoding: 'utf8', shell: process.platform === 'win32' && s.cmd.endsWith('.cmd'), maxBuffer: 1 << 28 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const ok = r.status === 0;
  if (!ok) console.log(out.split('\n').filter((l) => /^not ok|error|FAILED|panicked/i.test(l)).slice(0, 30).join('\n'));
  const note = s.summary ? (out.match(s.summary) ?? []).join(' · ') : '';
  rows.push([s.name, ok ? 'ok' : 'ÉCHEC', `${((Date.now() - t0) / 1000).toFixed(1)} s${note ? ` — ${note}` : ''}`]);
  if (!ok) failed = true;
}
console.log('\n' + rows.map(([a, b, c]) => `${b === 'ok' ? '✔' : b === 'sautée' ? '·' : '✘'} ${a.padEnd(20)} ${b.padEnd(7)} ${c}`).join('\n'));
process.exit(failed ? 1 : 0);
