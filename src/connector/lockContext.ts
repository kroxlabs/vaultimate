/**
 * Le contexte réel du verrou (disque, liens, règles de confidentialité), partagé par le script du verrou et
 * par le connecteur (qui note ce que le verrou répondrait). Lecture seule, aucun réseau.
 */
import { closeSync, lstatSync, openSync, readFileSync, readlinkSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { GuardContext, Privacy } from '../core/agent/guard';
import { cleanRules } from '../core/agent/permission';

/** Copie des réglages écrite par le plugin (même chemin que `AGENT_STATE_PATH`, sans charger tout le module). */
const STATE_FILE = '.vaultimate/agent.json';
/** Assez pour un bloc de propriétés : la propriété `ai` est en tête de note. */
const HEAD_BYTES = 65_536;

export function lockContext(vault: string): Omit<GuardContext, 'cwd'> & { cwd: string } {
  return {
    vault, cwd: process.cwd(), home: homedir(), platform: process.platform, path,
    kind: (p) => {
      try {
        return lstatSync(p).isSymbolicLink() ? 'link' : 'other';
      } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes((error as { code?: string }).code ?? '')) return null;
        throw error;
      }
    },
    readlink: (p) => readlinkSync(p),
    realpath: (p) => realpathSync.native(p),
  };
}

/** Les règles de dossiers et la lecture du début d'une note, pour le verrou de lecture. Jamais de lien suivi. */
export function privacyOf(vault: string): Privacy {
  let rules: Privacy['rules'] = [];
  try {
    const file = path.join(vault, STATE_FILE);
    const info = lstatSync(file);
    if (info.isFile() && info.size < 1_000_000) rules = cleanRules((JSON.parse(readFileSync(file, 'utf8')) as { ai?: unknown }).ai);
  } catch {
    // Sans copie des réglages : seules les notes marquées comptent.
  }
  return {
    rules,
    head: (relative) => {
      try {
        const full = path.join(vault, ...relative.split('/'));
        if (!lstatSync(full).isFile()) return null;
        const fd = openSync(full, 'r');
        try {
          const buffer = Buffer.alloc(HEAD_BYTES);
          const read = readSync(fd, buffer, 0, HEAD_BYTES, 0);
          return buffer.subarray(0, read).toString('utf8');
        } finally {
          closeSync(fd);
        }
      } catch {
        return null;
      }
    },
  };
}
