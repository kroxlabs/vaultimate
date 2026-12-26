import test from 'node:test';
import assert from 'node:assert/strict';
import { appCandidates, ensureApp, type LaunchDeps, type Ping } from '../app/cli/launch';
import { AppError, type Conn, type Link } from '../app/cli/client';
import { diagnose, exitCode, formatDoctor, type DoctorDeps } from '../app/cli/doctor';
import { parseArgs } from '../app/cli/repl';
import { makeTheme } from '../app/cli/ui';

const L: Link = { port: 47821, token: 'x', agent: 'cli' };

function launcher(script: { pings: Ping[]; linkOk?: boolean[]; exe?: string; alivePid?: boolean; pid?: number }) {
  const calls: string[] = []; let t = 0; let n = 0; let k = 0;
  const d: LaunchDeps = {
    link: () => { const ok = script.linkOk ? script.linkOk[Math.min(k++, script.linkOk.length - 1)] : true; if (!ok) throw new AppError('absent'); return script.pid ? { ...L, pid: script.pid } : L; },
    ping: async () => script.pings[Math.min(n++, script.pings.length - 1)],
    exists: (p) => p === script.exe, spawn: (p, a) => { calls.push(`spawn ${p} ${a.join(' ')}`); },
    sleep: async (ms) => { t += ms; calls.push('sleep'); }, now: () => t, candidates: ['C:\\x\\vaultimate-harness.exe', 'C:\\y\\vaultimate-harness.exe'], alive: () => !!script.alivePid,
  };
  return { d, calls };
}

test('l\'application répond : rien à lancer', async () => {
  const { d, calls } = launcher({ pings: ['ok'] });
  const r = await ensureApp(d, { launch: true });
  assert.equal(r.started, false); assert.deepEqual(calls, []);
});

test('l\'application est éteinte : le CLI la lance en mode moteur (--hidden) puis attend qu\'elle réponde', async () => {
  const { d, calls } = launcher({ pings: ['absent', 'ok'], linkOk: [false, false, true], exe: 'C:\\y\\vaultimate-harness.exe' });
  const said: string[] = [];
  const r = await ensureApp(d, { launch: true, say: (s) => said.push(s) });
  assert.equal(r.started, true); assert.equal(r.path, 'C:\\y\\vaultimate-harness.exe');
  assert.equal(calls.filter((c) => c.startsWith('spawn')).length, 1); assert.equal(calls[0], 'spawn C:\\y\\vaultimate-harness.exe --hidden');
  assert.deepEqual(said, ['Lancement de Vaultimate…']);
});

test('l\'application existe encore mais répond mal : on attend, on n\'en lance pas une seconde', async () => {
  const { d, calls } = launcher({ pings: ['absent', 'absent', 'ok'], pid: 4242, alivePid: true, exe: 'C:\\x\\vaultimate-harness.exe' });
  const said: string[] = [];
  const r = await ensureApp(d, { launch: true, say: (s) => said.push(s) });
  assert.equal(calls.some((c) => c.startsWith('spawn')), false); assert.equal(r.started, false); assert.deepEqual(said, ['Vaultimate démarre…']);
  const off = launcher({ pings: ['absent'], pid: 4242, alivePid: true, exe: 'C:\\x\\vaultimate-harness.exe' });
  await assert.rejects(ensureApp(off.d, { launch: false, waitMs: 800 }), /lancé mais ne répond pas/);
  assert.equal(off.calls.some((c) => c.startsWith('spawn')), false);
});

test('un fichier de connexion périmé (l\'application est morte) ne trompe pas : on relance', async () => {
  const { d, calls } = launcher({ pings: ['absent', 'ok'], exe: 'C:\\x\\vaultimate-harness.exe' });
  const r = await ensureApp(d, { launch: true });
  assert.equal(r.started, true); assert.ok(calls.some((c) => c.startsWith('spawn')));
});

test('refus du lancement, programme introuvable, jeton changé, serveur coupé, application qui ne répond jamais', async () => {
  await assert.rejects(ensureApp(launcher({ pings: ['absent'], exe: 'C:\\x\\vaultimate-harness.exe' }).d, { launch: false }), /n'est pas lancé : ouvre l'application/);
  await assert.rejects(ensureApp(launcher({ pings: ['absent'] }).d, { launch: true }), /introuvable.*VAULTIMATE_APP/);
  await assert.rejects(ensureApp(launcher({ pings: ['jeton'] }).d, { launch: true }), /Jeton refusé/);
  await assert.rejects(ensureApp(launcher({ pings: ['coupe'] }).d, { launch: true }), /serveur MCP.*coupé/);
  const slow = launcher({ pings: ['absent'], exe: 'C:\\x\\vaultimate-harness.exe' });
  await assert.rejects(ensureApp(slow.d, { launch: true, waitMs: 2000 }), /lancé mais ne répond pas/);
  assert.equal(slow.calls.filter((c) => c === 'sleep').length, 5, 'attend 400 ms par tour jusqu\'à 2 s');
  const bad = launcher({ pings: ['absent'], exe: 'C:\\x\\vaultimate-harness.exe' }); bad.d.spawn = () => { throw new Error('accès refusé'); };
  await assert.rejects(ensureApp(bad.d, { launch: true }), /Impossible de lancer.*accès refusé/);
});

test('où chercher le programme : à côté du CLI d\'abord, VAULTIMATE_APP en tête', () => {
  const c = appCandidates({ LOCALAPPDATA: 'C:\\Users\\m\\AppData\\Local', VAULTIMATE_APP: 'D:\\v\\app.exe' }, 'C:\\Users\\m\\AppData\\Local\\Vaultimate\\vaultimate.exe', 'win32');
  assert.equal(c[0], 'D:\\v\\app.exe'); assert.equal(c[1], 'C:\\Users\\m\\AppData\\Local\\Vaultimate\\vaultimate-harness.exe');
  assert.equal(new Set(c).size, c.length, 'sans doublon');
  assert.deepEqual(appCandidates({}, '/usr/bin/vaultimate', 'linux').slice(0, 2), ['/usr/bin/vaultimate-harness', '/usr/bin/Vaultimate']);
});

const conn = (name: string, kind: string, provider: string): Conn => ({ name, kind, provider, url: '', model: '', hasKey: kind === 'api' });
function doctor(over: Partial<DoctorDeps> = {}): DoctorDeps {
  return {
    version: '0.0.70', node: '22.20.0', tty: { stdin: true, stdout: true, columns: 120, truecolor: true, color: true },
    link: () => ({ ...L, pid: 4242, version: '0.0.70' }), ping: async () => 'ok', alive: () => true, appPath: () => 'C:\\x\\vaultimate-harness.exe',
    app: async () => ({ conns: [conn('claude', 'account', 'claude-code'), conn('codex', 'account', 'codex')], tools: 134 }), bin: async () => null, ...over,
  };
}

test('doctor : tout va bien', async () => {
  const c = await diagnose(doctor());
  assert.ok(c.every((x) => x.level === 'ok'), JSON.stringify(c.filter((x) => x.level !== 'ok')));
  assert.equal(exitCode(c), 0); assert.match(formatDoctor(makeTheme(false, false), c), /Tout est en ordre\./);
});

test('doctor : application éteinte, fichier périmé, jeton, serveur coupé, versions, aucune connexion, compte non connecté', async () => {
  const off = await diagnose(doctor({ link: () => { throw new AppError('Vaultimate n\'est pas lancé'); } }));
  assert.equal(off.find((c) => c.label === 'Fichier de connexion')!.level, 'fail'); assert.equal(exitCode(off), 1);
  const dead = await diagnose(doctor({ alive: () => false, ping: async () => 'absent' }));
  assert.match(dead.map((c) => c.detail).join('\n'), /processus 4242 n'existe plus/); assert.ok(dead.some((c) => c.label === 'Serveur MCP' && c.level === 'fail'));
  assert.equal(dead.some((c) => c.label === 'Outils'), false, 'pas de test des outils si le serveur ne répond pas');
  assert.match((await diagnose(doctor({ ping: async () => 'jeton' }))).find((c) => c.label === 'Serveur MCP')!.detail, /jeton refusé/);
  assert.match((await diagnose(doctor({ ping: async () => 'coupe' }))).find((c) => c.label === 'Serveur MCP')!.hint!, /Connexions MCP/);
  assert.equal((await diagnose(doctor({ link: () => ({ ...L, version: '0.0.60' }) }))).find((c) => c.label === 'Versions')!.level, 'warn');
  const none = await diagnose(doctor({ app: async () => ({ conns: [], tools: 134 }), bin: async (n) => (n === 'claude' ? '2.1' : null) }));
  assert.equal(none.find((c) => c.label === 'Connexions IA')!.level, 'fail');
  assert.match(none.find((c) => c.label === 'Compte claude')!.detail, /pas encore connecté/); assert.equal(none.find((c) => c.label === 'Compte codex')!.level, 'warn');
  const broken = await diagnose(doctor({ app: async () => { throw new Error('HTTP 404'); } }));
  assert.match(broken.find((c) => c.label === 'Application')!.detail, /404/);
});

test('doctor : terminal redirigé ou sans couleur, et rapport lisible', async () => {
  const piped = await diagnose(doctor({ tty: { stdin: false, stdout: false, columns: 80, truecolor: false, color: false } }));
  assert.equal(piped.find((c) => c.label === 'Terminal')!.level, 'warn');
  const txt = formatDoctor(makeTheme(false, false), await diagnose(doctor({ ping: async () => 'jeton' })));
  assert.match(txt, /^✓ CLI +vaultimate 0\.0\.70/); assert.match(txt, /✗ Serveur MCP +jeton refusé\n +⎿ Le jeton a changé/); assert.match(txt, /1 problème à régler/);
});

test('la commande « doctor » et l\'option --sans-lancement', () => {
  assert.equal(parseArgs(['doctor']).doctor, true); assert.equal(parseArgs(['doctor', 'x']).doctor, false); assert.equal(parseArgs(['doctor', 'x']).prompt, 'doctor x');
  assert.equal(parseArgs(['--sans-lancement']).noLaunch, true); assert.equal(parseArgs([]).noLaunch, false);
});
