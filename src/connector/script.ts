/**
 * Connecteur « En direct » : lancé par un hook de Claude Code, il lit l'événement sur son entrée et ajoute
 * une ligne au journal du vault. Il ne doit jamais gêner l'agent : il n'écrit rien sur sa sortie, finit
 * toujours en code 0, avale toute erreur et s'arrête de lui-même après quelques secondes.
 * Aucun réseau, aucune dépendance. Le journal est toujours à côté de ce script : rien d'autre n'est écrit.
 */
import { appendFileSync, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardAnswer } from '../core/agent/guard';
import { buildEvents, OtelEvent, sessionKey, usageEvent } from '../core/direct/otel';
import { buildRecord, RecordContext } from '../core/direct/record';
import { lockContext, privacyOf } from './lockContext';

const MAX_INPUT = 24_000_000;
const MAX_LOG = 1_000_000;
const WATCHDOG_MS = 4000;
const STALE_LOCK_MS = 10_000;
/** Au-delà, la session n'est plus notée (une ligne le dit). */
const MAX_SESSION_FILE = 2_000_000;
/** Fichiers de session gardés : les plus anciens partent au début d'une nouvelle session. */
const MAX_SESSIONS = 40;
/** Fin du transcript lue pour les jetons de la dernière réponse. */
const TRANSCRIPT_TAIL = 262_144;

const quit = (): never => process.exit(0);
process.on('uncaughtException', quit);
process.on('unhandledRejection', quit);
// Claude Code n'applique pas le délai d'un hook asynchrone : le script se limite lui-même.
setTimeout(quit, WATCHDOG_MS);

/** Taille du fichier ordinaire, -1 s'il n'existe pas ; autre chose (lien, dossier) arrête tout. */
function sizeOf(file: string): number {
  let info;
  try {
    info = lstatSync(file);
  } catch {
    return -1;
  }
  return info.isFile() ? info.size : quit();
}

/** Au-delà de la taille prévue, le journal devient l'ancien (qui est remplacé). Un seul processus à la fois. */
function rotate(log: string, old: string): void {
  const lock = `${log}.lock`;
  try {
    mkdirSync(lock);
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) rmdirSync(lock);
    } catch {
      // Un autre processus s'en occupe.
    }
    return;
  }
  try {
    // Relue sous le verrou : un autre processus a pu faire la rotation entre-temps.
    if (sizeOf(log) >= MAX_LOG) {
      sizeOf(old);
      renameSync(log, old);
    }
  } finally {
    rmdirSync(lock);
  }
}

/** La fin d'un fichier ordinaire, ou null. Seuls des nombres en sont tirés (`usageFromTranscript`). */
function tail(file: unknown): string | null {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.jsonl$/.test(file)) return null;
  try {
    if (!lstatSync(file).isFile()) return null;
    const fd = openSync(file, 'r');
    try {
      const size = fstatSync(fd).size;
      const length = Math.min(size, TRANSCRIPT_TAIL);
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, size - length);
      return buffer.toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** Retire les fichiers de session les plus anciens au-delà de la limite. Seuls nos noms sont touchés. */
function prune(dir: string): void {
  const ours = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /^[A-Za-z0-9]{1,16}\.jsonl$/.test(e.name))
    .map((e) => ({ name: e.name, at: statSync(path.join(dir, e.name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const old of ours.slice(MAX_SESSIONS)) unlinkSync(path.join(dir, old.name));
}

/** Un fichier par session dans `.vaultimate/sessions`, au format d'événements commun (aligné OpenTelemetry). */
function writeSession(folder: string, input: Record<string, unknown>, ctx: RecordContext): void {
  const vault = path.dirname(folder);
  let wouldDeny: 'write' | 'read' | null = null;
  // Suivi de tout l'ordinateur (dossier personnel) : il n'y a pas de vault, donc pas de verrou à consulter.
  if (input.hook_event_name === 'PreToolUse' && path.relative(vault, homedir()) !== '') {
    const base = lockContext(vault);
    const write = guardAnswer(input, base, '');
    const read = write ? null : guardAnswer(input, base, '', privacyOf(vault));
    wouldDeny = write ? 'write' : read ? 'read' : null;
  }
  const events: OtelEvent[] = buildEvents(input, ctx, wouldDeny);
  if (input.hook_event_name === 'Stop') {
    const usage = usageEvent(input, ctx, tail(input.transcript_path));
    if (usage) events.push(usage);
  }
  if (!events.length) return;
  const dir = path.join(folder, 'sessions');
  const found = info(dir);
  if (!found) mkdirSync(dir);
  else if (!found.isDirectory()) return;
  if (input.hook_event_name === 'SessionStart') {
    try {
      prune(dir);
    } catch {
      // Réessayé à la prochaine session.
    }
  }
  const file = path.join(dir, `${sessionKey(input)}.jsonl`);
  const size = sizeOf(file);
  if (size >= MAX_SESSION_FILE) return;
  appendFileSync(file, events.map((e) => `${JSON.stringify(e)}\n`).join(''), { encoding: 'utf8', flag: 'a' });
}

function info(file: string) {
  try {
    return lstatSync(file);
  } catch {
    return null;
  }
}

function write(raw: string): void {
  const folder = path.dirname(fileURLToPath(import.meta.url));
  if (path.basename(folder) !== '.vaultimate' || !lstatSync(folder).isDirectory()) return;
  const input = JSON.parse(raw) as Record<string, unknown>;
  const ctx: RecordContext = { vault: path.dirname(folder), project: process.env.CLAUDE_PROJECT_DIR ?? '', home: homedir(), path, now: Date.now(), agent: process.argv.includes('codex') ? 'codex' : undefined };
  try {
    writeSession(folder, input, ctx);
  } catch {
    // Le journal live est écrit quand même.
  }
  // Le journal live appartient à un vault : le suivi de tout l'ordinateur n'écrit que les sessions.
  if (path.relative(ctx.vault, ctx.home) === '') return;
  const record = buildRecord(input, ctx);
  if (!record) return;
  const log = path.join(folder, 'direct.jsonl');
  if (sizeOf(log) >= MAX_LOG) {
    try {
      rotate(log, path.join(folder, 'direct.1.jsonl'));
    } catch {
      // La ligne est écrite quand même ; la rotation sera retentée.
    }
  }
  sizeOf(log);
  // Une seule écriture en mode ajout par ligne : deux hooks simultanés ne se mélangent pas.
  appendFileSync(log, `${JSON.stringify(record)}\n`, { encoding: 'utf8', flag: 'a' });
}

if (process.argv.includes('--vaultimate-direct')) {
  const chunks: Buffer[] = [];
  let size = 0;
  process.stdin.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_INPUT) quit();
    chunks.push(chunk);
  });
  process.stdin.on('error', quit);
  process.stdin.on('end', () => {
    try {
      write(Buffer.concat(chunks).toString('utf8'));
    } catch {
      // Rien ne doit remonter à l'agent.
    }
    quit();
  });
}
