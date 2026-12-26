/** `vaultimate doctor` : ce qui marche, ce qui manque, et quoi faire. Les vérifications sont données par `DoctorDeps` (testables). */
import type { Conn, Link } from './client';
import type { Ping } from './launch';
import type { Theme } from './ui';

export type Level = 'ok' | 'warn' | 'fail';
export interface Check { level: Level; label: string; detail: string; hint?: string }

export interface DoctorDeps {
  version: string;
  node: string;
  tty: { stdin: boolean; stdout: boolean; columns: number; truecolor: boolean; color: boolean };
  /** Le fichier de découverte tel que l'application l'a écrit (ou une erreur). */
  link: () => (Link & { pid?: number; version?: string });
  ping: (l: Link) => Promise<Ping>;
  alive: (pid: number) => boolean;
  appPath: () => string;
  /** Les connexions IA et le nombre d'outils vus par l'application. */
  app: (l: Link) => Promise<{ conns: Conn[]; tools: number }>;
  /** Le programme d'un compte (« claude », « codex ») : sa version, ou null s'il manque. */
  bin: (name: string) => Promise<string | null>;
}

export async function diagnose(d: DoctorDeps): Promise<Check[]> {
  const out: Check[] = [];
  const add = (level: Level, label: string, detail: string, hint?: string): void => { out.push({ level, label, detail, hint }); };
  add('ok', 'CLI', `vaultimate ${d.version} · Node ${d.node}`);
  const t = d.tty;
  if (!t.stdin || !t.stdout) add('warn', 'Terminal', 'entrée ou sortie redirigée : pas de zone de saisie interactive', 'Lance `vaultimate` directement dans un terminal.');
  else add(t.color ? 'ok' : 'warn', 'Terminal', `${t.columns} colonnes · ${t.truecolor ? 'couleurs 24 bits' : t.color ? '256 couleurs' : 'sans couleur'}`, t.color ? undefined : 'NO_COLOR ou un terminal limité coupe les couleurs.');

  let link: (Link & { pid?: number; version?: string }) | null = null;
  try { link = d.link(); add('ok', 'Fichier de connexion', `port ${link.port}${link.version ? ` · application ${link.version}` : ''}`); }
  catch (e) { add('fail', 'Fichier de connexion', e instanceof Error ? e.message : String(e), 'Lance l\'application Vaultimate (le CLI peut aussi la lancer seul).'); }
  const path = d.appPath();
  add(path ? 'ok' : 'warn', 'Programme de l\'application', path || 'introuvable', path ? undefined : 'Indique son chemin dans VAULTIMATE_APP pour que le CLI puisse la lancer.');
  if (!link) return out;

  if (link.pid && !d.alive(link.pid)) add('fail', 'Application', `le processus ${link.pid} n'existe plus (fichier de connexion périmé)`, 'Relance l\'application, ou tape `vaultimate`.');
  const ping = await d.ping(link);
  const pings: Record<Ping, [Level, string, string?]> = {
    ok: ['ok', 'répond'], absent: ['fail', 'ne répond pas', 'Relance l\'application.'], refuse: ['fail', 'connexion refusée', 'Relance l\'application.'],
    jeton: ['fail', 'jeton refusé', 'Le jeton a changé : relance l\'application.'], coupe: ['fail', 'serveur MCP coupé', 'Allume-le dans Connexions MCP.'],
  };
  const [pl, pd, ph] = pings[ping];
  add(pl, 'Serveur MCP', pd, ph);
  if (link.version && link.version !== d.version && d.version !== 'dev') add('warn', 'Versions', `CLI ${d.version}, application ${link.version}`, 'Mets les deux à jour : un CLI plus récent que l\'application peut manquer de routes.');
  if (ping !== 'ok') return out;

  let conns: Conn[] = [];
  try {
    const r = await d.app(link);
    conns = r.conns;
    add(r.tools ? 'ok' : 'warn', 'Outils', `${r.tools} outil${r.tools > 1 ? 's' : ''} disponibles`);
    add(conns.length ? 'ok' : 'fail', 'Connexions IA', conns.length ? conns.map((c) => c.name).join(', ') : 'aucune', conns.length ? undefined : 'Ajoute une clé dans l\'application (Connexions IA) ou connecte un compte Claude Code / Codex.');
  } catch (e) { add('fail', 'Application', e instanceof Error ? e.message : String(e), 'Mets l\'application à jour.'); }
  // Un compte déclaré dans l'application suffit : elle retrouve elle-même son programme, même hors du PATH du terminal.
  for (const [name, provider] of [['claude', 'claude-code'], ['codex', 'codex']] as const) {
    if (conns.some((c) => c.kind === 'account' && c.provider === provider)) { add('ok', `Compte ${name}`, 'connecté dans l\'application'); continue; }
    const v = await d.bin(name).catch(() => null);
    add(v ? 'ok' : 'warn', `Compte ${name}`, v ? `programme trouvé (${v}), pas encore connecté dans l'application` : 'non connecté', v ? undefined : name === 'claude' ? 'Installe Claude Code pour discuter avec ton compte Claude.' : 'Installe Codex pour discuter avec ton compte Codex.');
  }
  return out;
}

/** Le rapport en texte : ✓ en menthe, ! et ✗ en ambre, le conseil en dessous. */
export function formatDoctor(t: Theme, checks: Check[]): string {
  const w = Math.max(...checks.map((c) => c.label.length)) + 2;
  const mark: Record<Level, string> = { ok: t.mint('✓'), warn: t.amber('!'), fail: t.amber('✗') };
  const lines = checks.flatMap((c) => [`${mark[c.level]} ${t.ink(c.label.padEnd(w))}${c.level === 'ok' ? t.soft(c.detail) : t.amber(c.detail)}`, ...(c.hint ? [`  ${' '.repeat(w)}${t.faint('⎿')} ${t.mute(c.hint)}`] : [])]);
  const bad = checks.filter((c) => c.level === 'fail').length; const warn = checks.filter((c) => c.level === 'warn').length;
  return [...lines, '', bad ? t.amber(`${bad} problème${bad > 1 ? 's' : ''} à régler${warn ? `, ${warn} remarque${warn > 1 ? 's' : ''}` : ''}.`) : warn ? t.soft(`Tout marche. ${warn} remarque${warn > 1 ? 's' : ''}.`) : t.mint('Tout est en ordre.')].join('\n');
}
export const exitCode = (checks: Check[]): number => (checks.some((c) => c.level === 'fail') ? 1 : 0);
