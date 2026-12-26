/** Les dépendances réelles (fichiers, processus, réseau) du lancement et du diagnostic. Seul fichier du CLI qui lance des programmes. */
import { execFile, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { appCandidates, type LaunchDeps, type Ping } from './launch';
import { readLink, App, type Link } from './client';
import type { DoctorDeps } from './doctor';

export async function pingApp(l: Link, f: typeof fetch = fetch): Promise<Ping> {
  try {
    const res = await f(`http://127.0.0.1:${l.port}/mcp?agent=${encodeURIComponent(l.agent)}`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${l.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'vaultimate-cli', version: '1' } } }),
      signal: AbortSignal.timeout(2000),
    });
    return res.status === 401 ? 'jeton' : res.status === 503 ? 'coupe' : res.ok ? 'ok' : 'refuse';
  } catch { return 'absent'; }
}

export const aliveProcess = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === 'EPERM'; } };

export const launchDeps = (env: Record<string, string | undefined> = process.env): LaunchDeps => ({
  link: () => readLink(),
  ping: (l) => pingApp(l),
  exists: (p) => existsSync(p),
  spawn: (path, args) => { const c = spawn(path, args, { detached: true, stdio: 'ignore', windowsHide: false }); c.on('error', () => {}); c.unref(); },
  sleep: (ms) => new Promise((r) => { setTimeout(r, ms); }),
  now: Date.now,
  candidates: appCandidates(env, process.execPath, process.platform),
  alive: aliveProcess,
});

const binVersion = (name: string): Promise<string | null> => new Promise((resolve) => {
  execFile(name, ['--version'], { timeout: 4000, windowsHide: true, shell: process.platform === 'win32' }, (err, out) => resolve(err ? null : String(out).trim().split('\n')[0].slice(0, 60) || 'ok'));
});

export const doctorDeps = (version: string, theme: { color: boolean; truecolor: boolean }): DoctorDeps => {
  const ld = launchDeps();
  return {
    version, node: process.versions.node,
    tty: { stdin: !!process.stdin.isTTY, stdout: !!process.stdout.isTTY, columns: process.stdout.columns ?? 80, truecolor: theme.truecolor, color: theme.color },
    link: () => readLink(), ping: (l) => pingApp(l), alive: aliveProcess,
    appPath: () => ld.candidates.find((c) => ld.exists(c)) ?? '',
    app: async (l) => { const a = new App(l); const [tools, conns] = await Promise.all([a.tools(), a.connections()]); return { conns, tools: tools.length }; },
    bin: binVersion,
  };
};

/** L'éditeur de l'utilisateur ($VISUAL, $EDITOR, sinon le bloc-notes ou nano) sur un fichier temporaire. Les touches du CLI sont rendues le temps de l'édition. */
export async function editInEditor(initial: string, keys: { stop: () => void; start: () => void }, env: Record<string, string | undefined> = process.env): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'vaultimate-'));
  const file = join(dir, 'contexte.md');
  try {
    writeFileSync(file, initial, 'utf8');
    const cmd = (env.VISUAL || env.EDITOR || (process.platform === 'win32' ? 'notepad' : 'nano')).trim();
    const [exe, ...rest] = cmd.match(/"[^"]+"|\S+/g)!.map((x) => x.replace(/^"|"$/g, ''));
    keys.stop();
    try {
      const t0 = Date.now();
      const r = spawnSync(exe, [...rest, file], { stdio: 'inherit', shell: process.platform === 'win32' });
      if (r.error) throw r.error;
      // Certains éditeurs (le nouveau Bloc-notes de Windows 11) rendent la main aussitôt : on attend alors la confirmation de l'utilisateur.
      if (Date.now() - t0 < 1500) {
        process.stdout.write('\nÉditeur ouvert. Enregistre le fichier, puis appuie sur Entrée ici pour appliquer…');
        await new Promise<void>((resolve) => { process.stdin.resume(); process.stdin.once('data', () => { process.stdin.pause(); resolve(); }); });
        process.stdout.write('\n');
      }
    } finally { keys.start(); }
    return readFileSync(file, 'utf8');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
