/**
 * Sauvegarde avant application : les fichiers qui vont être modifiés ou déplacés sont copiés dans
 * `.vaultimate/backups/<horodatage>/` (chemin relatif conservé), puis une application ne commence qu'une fois
 * la copie écrite. Le dossier est caché : Obsidian ne l'indexe pas, et le diagnostic comme les soins l'ignorent.
 * Restauration : `restoreBackup`. Purge : `purgeBackups` ne supprime que des dossiers de sauvegarde reconnus
 * (descriptif valide), les plus anciens, jamais celui qui vient d'être créé. Aucune dépendance à Obsidian.
 */
import { Change, StaleError, VaultIO } from './changes';

export const BACKUP_ROOT = '.vaultimate/backups';
const MANIFEST = '.manifest.json';
/** Extensions copiées comme du texte, même pour un déplacement « raw ». */
const TEXT = /\.(md|markdown|txt|canvas|base)$/i;

/** Sous-ensemble de `DataAdapter` d'Obsidian (le même que celui du journal). */
export interface BackupDisk {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
}

/** Ce chemin est-il dans le dossier des sauvegardes ? Jamais analysé, jamais soigné. */
export const inBackups = (path: string): boolean => {
  const key = path.replace(/^\/+/, '').toLowerCase();
  return key === BACKUP_ROOT || key.startsWith(`${BACKUP_ROOT}/`);
};

/** Horodatage de dossier, en UTC et sans « : » (illégal sous Windows) : AAAAMMJJ-HHMMSS. */
export function backupStamp(at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}-${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}`;
}

export interface BackupFile {
  path: string;
  /** Ce que l'application va faire de ce fichier. */
  kinds: ('modify' | 'move' | 'trash')[];
  /** Destination d'un déplacement. */
  to?: string;
  /** Le fichier commençait par une marque d'ordre des octets (BOM), à remettre. */
  bom?: true;
}

export interface Manifest {
  version: 1;
  id: string;
  at: number;
  files: BackupFile[];
  /** Fichiers qui changent mais n'ont pas pu être copiés comme texte (déplacement d'un fichier de tout type). */
  unsaved: string[];
  /**
   * Présent seulement sur une copie de sécurité faite juste avant une restauration (`of` : sauvegarde restaurée).
   * Champ facultatif : les anciens descriptifs, sans lui, restent lus tels quels.
   */
  beforeRestore?: { of: string };
}

/** Chemins existants que ces changements vont toucher, avec ce qui leur arrive. Les créations n'y sont pas. */
export function touchedFiles(changes: Change[]): { path: string; kinds: BackupFile['kinds']; to?: string; raw?: true }[] {
  const found = new Map<string, { path: string; kinds: BackupFile['kinds']; to?: string; raw?: true }>();
  for (const change of changes) {
    if (change.kind === 'create') continue;
    const path = change.kind === 'move' ? change.from : change.path;
    const entry = found.get(path) ?? { path, kinds: [] };
    if (!entry.kinds.includes(change.kind)) entry.kinds.push(change.kind);
    if (change.kind === 'move') {
      entry.to = change.to;
      if (change.raw) entry.raw = true;
    }
    found.set(path, entry);
  }
  return [...found.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

async function ensureFolder(disk: BackupDisk, folder: string): Promise<void> {
  const parts = folder.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const current = parts.slice(0, i).join('/');
    if (await disk.exists(current)) continue;
    try {
      await disk.mkdir(current);
    } catch (error) {
      if (!(await disk.exists(current))) throw error;
    }
  }
}

async function put(disk: BackupDisk, path: string, data: string): Promise<void> {
  await ensureFolder(disk, path.split('/').slice(0, -1).join('/'));
  await disk.write(path, data);
}

/** Les octets du fichier ont-ils exactement trois octets de plus que son texte (un BOM) ? */
async function startsWithBom(io: VaultIO, path: string, text: string): Promise<boolean> {
  const size = Number(((await io.fingerprint(path)) ?? '').split(':')[0]);
  return size === new TextEncoder().encode(text).length + 3;
}

/** Nom de dossier libre pour une nouvelle sauvegarde à cette date (suffixe -2, -3… en cas de collision). */
async function freshId(disk: BackupDisk, at: number): Promise<string> {
  let id = backupStamp(at);
  for (let n = 2; await disk.exists(`${BACKUP_ROOT}/${id}`); n++) id = `${backupStamp(at)}-${n}`;
  return id;
}

export interface BackupResult {
  /** Nom du dossier de sauvegarde. */
  id: string;
  folder: string;
  /** Chemins copiés. */
  saved: string[];
  /** Chemins qui vont changer sans avoir été copiés. */
  unsaved: string[];
}

/**
 * Copie ce que les changements vont modifier, déplacer ou mettre à la corbeille. Ne copie que cela : ni les
 * créations, ni les notes qui ne bougent pas. Rend null s'il n'y a rien à copier. Lève une erreur si une copie
 * échoue : l'appelant n'applique alors rien.
 */
export async function backupBefore(changes: Change[], io: VaultIO, disk: BackupDisk, at: number): Promise<BackupResult | null> {
  const touched = touchedFiles(changes);
  if (!touched.length) return null;
  const id = await freshId(disk, at);
  const folder = `${BACKUP_ROOT}/${id}`;
  const files: BackupFile[] = [];
  const unsaved: string[] = [];
  for (const item of touched) {
    // Un fichier de tout type ne se copie pas comme texte (le journal le suit par empreinte), sauf une note
    // dont les octets sont de l'UTF-8 fidèle : les soins déplacent leurs notes comme des fichiers « raw ».
    const text = (item.raw && !TEXT.test(item.path)) || (item.raw && !(await io.rewritable(item.path))) ? null : await io.read(item.path);
    if (text === null) {
      unsaved.push(item.path);
      continue;
    }
    const bom = await startsWithBom(io, item.path, text);
    await put(disk, `${folder}/${item.path}`, text);
    files.push({ path: item.path, kinds: item.kinds, ...(item.to ? { to: item.to } : {}), ...(bom ? { bom: true as const } : {}) });
  }
  // Le descriptif vient en dernier : un dossier sans lui est une copie inachevée, jamais proposée.
  const manifest: Manifest = { version: 1, id, at, files, unsaved };
  await put(disk, `${folder}/${MANIFEST}`, JSON.stringify(manifest));
  return { id, folder, saved: files.map((f) => f.path), unsaved };
}

const isManifest = (value: unknown): value is Manifest => {
  const m = value as Manifest | null;
  return !!m && m.version === 1 && typeof m.id === 'string' && typeof m.at === 'number' && Array.isArray(m.files)
    && m.files.every((f) => !!f && typeof f.path === 'string' && Array.isArray(f.kinds));
};

/** Sauvegardes complètes, la plus récente d'abord. */
export async function listBackups(disk: BackupDisk): Promise<Manifest[]> {
  if (!(await disk.exists(BACKUP_ROOT))) return [];
  const found: Manifest[] = [];
  for (const dir of (await disk.list(BACKUP_ROOT)).folders) {
    const id = dir.slice(dir.lastIndexOf('/') + 1);
    try {
      const manifest = JSON.parse(await disk.read(`${BACKUP_ROOT}/${id}/${MANIFEST}`)) as unknown;
      if (isManifest(manifest) && manifest.id === id) found.push(manifest);
    } catch {
      // Sans descriptif lisible : copie inachevée, ignorée.
    }
  }
  return found.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
}

/**
 * Un chemin du descriptif est-il sûr à relire ? Relatif, sans « .. » ni « . », sans antislash ni caractère de
 * contrôle, et hors du dossier des sauvegardes : un descriptif retouché ne doit pas écrire ailleurs dans le vault.
 */
export const safeBackupPath = (path: string): boolean =>
  // eslint-disable-next-line no-control-regex
  !!path && !path.startsWith('/') && !path.endsWith('/') && !/[\\\x00-\x1f\x7f]/.test(path) && !inBackups(path)
  && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

async function readManifest(id: string, disk: BackupDisk): Promise<Manifest> {
  if (id.includes('/') || id.includes('..') || id.includes('\\')) throw new Error('invalid backup id');
  const manifest = JSON.parse(await disk.read(`${BACKUP_ROOT}/${id}/${MANIFEST}`)) as unknown;
  if (!isManifest(manifest) || manifest.id !== id) throw new Error('unreadable backup');
  return manifest;
}

export type RestoreReason =
  /** Le fichier est déjà tel qu'il était. */
  | 'same'
  /** Le fichier a été déplacé puis changé depuis : le remettre créerait un doublon. */
  | 'moved-and-changed'
  /** Le fichier a changé pendant la restauration, ou n'est pas de l'UTF-8 fidèle. */
  | 'modified'
  /** La copie est illisible ou la remise a échoué. */
  | 'error';

export interface RestoreResult {
  restored: string[];
  /** Fichiers laissés tels quels, avec la raison. */
  left: { path: string; reason: RestoreReason }[];
}

/**
 * Remet les fichiers d'une sauvegarde à leur place d'origine, avec leur texte d'avant. Un fichier qui a
 * été déplacé est ramené à son chemin (s'il n'a pas changé depuis) ; un fichier modifié est réécrit.
 * Aucune suppression, aucun écrasement à l'aveugle : le texte actuel est relu et revérifié avant d'écrire.
 * `only` : ne restaurer que ces chemins.
 */
export async function restoreBackup(id: string, io: VaultIO, disk: BackupDisk, only?: string[]): Promise<RestoreResult> {
  const folder = `${BACKUP_ROOT}/${id}`;
  const manifest = await readManifest(id, disk);
  const wanted = only ? new Set(only) : null;
  const result: RestoreResult = { restored: [], left: [] };
  const leave = (path: string, reason: RestoreReason) => result.left.push({ path, reason });
  for (const file of manifest.files) {
    if (wanted && !wanted.has(file.path)) continue;
    if (!safeBackupPath(file.path) || (file.to !== undefined && !safeBackupPath(file.to))) {
      leave(file.path, 'error');
      continue;
    }
    try {
      const saved = await disk.read(`${folder}/${file.path}`);
      const current = await io.read(file.path);
      if (current === saved) {
        leave(file.path, 'same');
      } else if (current !== null) {
        await io.write(file.path, saved, current);
        result.restored.push(file.path);
      } else if (file.to && (await io.read(file.to)) !== null) {
        // Déplacé : on le ramène seulement s'il est resté identique, sinon il y aurait deux notes du même nom.
        const moved = (await io.read(file.to)) as string;
        if (moved !== saved) {
          leave(file.path, 'moved-and-changed');
        } else if (await io.exists(file.path)) {
          leave(file.path, 'error');
        } else {
          await io.move(file.to, file.path, moved);
          result.restored.push(file.path);
        }
      } else {
        await io.create(file.path, file.bom ? `﻿${saved}` : saved);
        result.restored.push(file.path);
      }
    } catch (error) {
      leave(file.path, error instanceof StaleError ? 'modified' : 'error');
    }
  }
  return result;
}

/** Nombre de sauvegardes gardées : 10 par défaut, réglable de 1 à 100. */
export const DEFAULT_KEEP_BACKUPS = 10;
export const MIN_KEEP_BACKUPS = 1;
export const MAX_KEEP_BACKUPS = 100;

/** Nombre réellement utilisé : entier entre les bornes, valeur par défaut sinon. */
export function effectiveKeep(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_KEEP_BACKUPS, Math.max(MIN_KEEP_BACKUPS, Math.floor(value)))
    : DEFAULT_KEEP_BACKUPS;
}

/** Sous-ensemble de `DataAdapter` nécessaire à la purge. */
export interface PurgeDisk extends BackupDisk {
  rmdir(path: string, recursive: boolean): Promise<void>;
}

export interface PurgeResult {
  /** Sauvegardes supprimées (nom du dossier). */
  removed: string[];
  /** Sauvegardes qu'on a voulu supprimer sans y parvenir : laissées en place. */
  failed: string[];
}

/**
 * Garde les `keep` sauvegardes les plus récentes et supprime les autres. Ne touche qu'aux dossiers de
 * `.vaultimate/backups` dont le descriptif est valide et porte le nom du dossier : un dossier sans descriptif
 * (copie en cours, ou dossier étranger) n'est jamais supprimé. `current` (la sauvegarde qu'on vient de créer, et
 * celle qu'on restaure) n'est jamais supprimée, même si elle paraît ancienne. Ne lève jamais d'erreur : une purge ratée ne doit pas
 * empêcher d'appliquer.
 */
export async function purgeBackups(disk: PurgeDisk, keep: number, current?: string | string[]): Promise<PurgeResult> {
  const result: PurgeResult = { removed: [], failed: [] };
  const limit = effectiveKeep(keep);
  let list: Manifest[];
  try {
    list = await listBackups(disk);
  } catch {
    return result;
  }
  const kept = new Set(list.slice(0, limit).map((m) => m.id));
  for (const id of Array.isArray(current) ? current : current ? [current] : []) kept.add(id);
  for (const manifest of list) {
    if (kept.has(manifest.id)) continue;
    if (manifest.id.includes('/') || manifest.id.includes('..') || manifest.id.includes('\\')) continue;
    try {
      await disk.rmdir(`${BACKUP_ROOT}/${manifest.id}`, true);
      result.removed.push(manifest.id);
    } catch {
      result.failed.push(manifest.id);
    }
  }
  return result;
}

/** Sauvegarde avant application, puis purge des plus anciennes si (et seulement si) la copie a réussi. */
export async function backupAndPurge(
  changes: Change[], io: VaultIO, disk: PurgeDisk, at: number, keep: number,
): Promise<(BackupResult & { purged: string[] }) | null> {
  const made = await backupBefore(changes, io, disk, at);
  if (!made) return null;
  const purge = await purgeBackups(disk, keep, made.id);
  return { ...made, purged: purge.removed };
}

/** Résultat d'une restauration avec copie de sécurité. */
export interface RestoreOutcome extends RestoreResult {
  /** Copie de l'état d'avant, faite avant d'écrire ; null s'il n'y avait aucune note à écraser. */
  safety?: { id: string; at: number; saved: string[] } | null;
  /** Sauvegardes supprimées par la purge qui a suivi. */
  purged?: string[];
}

/** La copie de sécurité n'a pas pu être écrite : rien n'a été restauré. */
export class SafetyCopyError extends Error {
  constructor(public cause: unknown) {
    super('safety copy failed');
  }
}

/**
 * Restauration avec copie de sécurité : avant d'écrire, l'état ACTUEL des seules notes qui vont être écrasées
 * est copié dans `.vaultimate/backups/<horodatage>/` (descriptif marqué `beforeRestore`), pour pouvoir annuler en
 * restaurant cette copie. Si la copie échoue (`SafetyCopyError`), rien n'est restauré. Une note absente (supprimée)
 * n'a rien à copier ; une note qui sera ramenée d'un déplacement est copiée à sa place actuelle (la restaurer
 * la redéplace). La purge vient après la restauration et ne supprime jamais la copie créée ni la sauvegarde restaurée.
 */
export async function restoreWithSafety(
  id: string, io: VaultIO, disk: PurgeDisk, at: number, keep: number, only?: string[],
): Promise<RestoreOutcome> {
  const manifest = await readManifest(id, disk);
  let safety: RestoreOutcome['safety'] = null;
  try {
    safety = await safetyCopy(manifest, io, disk, at, only);
  } catch (error) {
    throw new SafetyCopyError(error);
  }
  const result = await restoreBackup(id, io, disk, only);
  const purge = await purgeBackups(disk, keep, safety ? [safety.id, id] : [id]);
  return { ...result, safety, purged: purge.removed };
}

/** Copie l'état actuel des notes que `restoreBackup` va écrire (mêmes cas que lui). Rend null si aucune. */
async function safetyCopy(
  manifest: Manifest, io: VaultIO, disk: BackupDisk, at: number, only?: string[],
): Promise<NonNullable<RestoreOutcome['safety']> | null> {
  const wanted = only ? new Set(only) : null;
  const source = `${BACKUP_ROOT}/${manifest.id}`;
  const planned: { path: string; text: string; bom: boolean; entry: BackupFile }[] = [];
  for (const file of manifest.files) {
    if (wanted && !wanted.has(file.path)) continue;
    if (!safeBackupPath(file.path) || (file.to !== undefined && !safeBackupPath(file.to))) continue;
    let saved: string;
    try {
      saved = await disk.read(`${source}/${file.path}`);
    } catch {
      continue; // copie illisible : la restauration la laissera de toute façon (« impossible à restaurer »).
    }
    const current = await io.read(file.path);
    if (current !== null) {
      // Réécrite par la restauration, sauf si identique ou impossible à réécrire.
      if (current === saved || !(await io.rewritable(file.path))) continue;
      const bom = await startsWithBom(io, file.path, current);
      planned.push({ path: file.path, text: current, bom, entry: { path: file.path, kinds: ['modify'] } });
    } else if (file.to) {
      const moved = await io.read(file.to);
      if (moved === null || moved !== saved || (await io.exists(file.path))) continue;
      const bom = await startsWithBom(io, file.to, moved);
      // Annuler = remettre la note à l'endroit d'où la restauration l'aura retirée.
      planned.push({ path: file.to, text: moved, bom, entry: { path: file.to, kinds: ['move'], to: file.path } });
    }
  }
  if (!planned.length) return null;
  const id = await freshId(disk, at);
  const folder = `${BACKUP_ROOT}/${id}`;
  const files: BackupFile[] = [];
  for (const item of planned) {
    await put(disk, `${folder}/${item.path}`, item.text);
    files.push({ ...item.entry, ...(item.bom ? { bom: true as const } : {}) });
  }
  const copy: Manifest = { version: 1, id, at, files, unsaved: [], beforeRestore: { of: manifest.id } };
  await put(disk, `${folder}/${MANIFEST}`, JSON.stringify(copy));
  return { id, at, saved: files.map((f) => f.path) };
}
