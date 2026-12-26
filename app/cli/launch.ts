/** Lancer l'application Vaultimate quand elle est éteinte, et vérifier qu'elle répond. Tout ce qui touche au système (fichiers, processus, horloge)
 *  est donné par `LaunchDeps`, donc testable sans rien lancer. */
import { join } from 'node:path';
import { AppError, type Link } from './client';

export type Ping = 'ok' | 'absent' | 'refuse' | 'jeton' | 'coupe';

/** Où chercher le programme de l'application : à côté du CLI (même installation), puis les dossiers habituels, puis VAULTIMATE_APP. */
export function appCandidates(env: Record<string, string | undefined>, execPath: string, platform: string): string[] {
  const names = platform === 'win32' ? ['vaultimate-harness.exe', 'Vaultimate.exe'] : ['vaultimate-harness', 'Vaultimate'];
  const sep = platform === 'win32' ? '\\' : '/';
  const dir = execPath.includes(sep) ? execPath.slice(0, execPath.lastIndexOf(sep)) : '';
  const homes = [env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Vaultimate'), env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'Vaultimate'), env.ProgramFiles && join(env.ProgramFiles, 'Vaultimate')].filter((x): x is string => !!x);
  const out: string[] = [];
  if (env.VAULTIMATE_APP) out.push(env.VAULTIMATE_APP);
  for (const d of [dir, ...homes]) if (d) for (const n of names) out.push(`${d}${sep}${n}`);
  return [...new Set(out)];
}

export interface LaunchDeps {
  /** Lit le fichier de découverte (lève AppError s'il manque). */
  link: () => Link;
  ping: (l: Link) => Promise<Ping>;
  exists: (path: string) => boolean;
  /** Lance le programme détaché, sans fenêtre de console ; lève si impossible. */
  spawn: (path: string, args: string[]) => void;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  candidates: string[];
  /** Le processus existe-t-il ? (pour ne pas lancer une seconde instance d'une application lente à répondre) */
  alive: (pid: number) => boolean;
}

export interface Ready { link: Link; /** L'application a été lancée par le CLI. */ started: boolean; path: string }

/** Rend un lien qui répond. Si l'application est éteinte, la lance en mode moteur (`--hidden`) et attend qu'elle réponde. */
export async function ensureApp(d: LaunchDeps, o: { launch: boolean; waitMs?: number; say?: (s: string) => void }): Promise<Ready> {
  const tryLink = async (): Promise<{ link: Link; ping: Ping } | null> => { try { const link = d.link(); return { link, ping: await d.ping(link) }; } catch { return null; } };
  const first = await tryLink();
  if (first?.ping === 'ok') return { link: first.link, started: false, path: '' };
  if (first?.ping === 'jeton') throw new AppError('Jeton refusé : le jeton a changé. Relance l\'application Vaultimate.');
  if (first?.ping === 'coupe') throw new AppError('Le serveur MCP de Vaultimate est coupé : allume-le dans Connexions MCP.');
  // Le processus du fichier de connexion existe encore : l'application démarre ou est occupée. On attend, sans en lancer une seconde.
  const running = !!first?.link.pid && d.alive(first.link.pid);
  if (running) o.say?.('Vaultimate démarre…');
  if (!o.launch && !running) throw new AppError('Vaultimate n\'est pas lancé : ouvre l\'application (elle peut rester en mode moteur, fenêtre fermée).');
  const path = running ? '' : d.candidates.find((c) => d.exists(c));
  if (!path && !running) throw new AppError('Vaultimate n\'est pas lancé et son programme est introuvable. Ouvre l\'application, ou indique son chemin dans VAULTIMATE_APP. `vaultimate doctor` détaille.');
  if (!running && path) {
    o.say?.('Lancement de Vaultimate…');
    try { d.spawn(path, ['--hidden']); } catch (e) { throw new AppError(`Impossible de lancer Vaultimate (${path}) : ${e instanceof Error ? e.message : String(e)}`); }
  }
  const end = d.now() + (o.waitMs ?? 25000);
  while (d.now() < end) {
    await d.sleep(400);
    const t = await tryLink();
    if (t?.ping === 'ok') return { link: t.link, started: !running, path: path ?? '' };
  }
  throw new AppError('Vaultimate a été lancé mais ne répond pas. Il demande peut-être un déverrouillage : ouvre la fenêtre, puis relance `vaultimate`.');
}
