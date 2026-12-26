/**
 * Journal des changements : application et annulation.
 * Le journal est écrit à l'avance (`persist` avant chaque écriture) : après un arrêt brutal,
 * `undo` sur le journal relu remet les choses en place. Rien de modifié entre-temps n'est écrasé.
 */
import { Change, StaleError, VaultIO } from './changes';

export type StepState =
  /** Jamais tenté : le vault n'a pas été touché. */
  | 'pending'
  /** Écriture annoncée, peut-être faite. */
  | 'doing'
  | 'done'
  /** Annulation annoncée, peut-être faite. */
  | 'undoing'
  | 'undone'
  /** Considéré comme toujours appliqué : l'annulation a été refusée. Une nouvelle tentative reste possible. */
  | 'conflict';

export interface JournalStep {
  change: Change;
  state: StepState;
  /** Déplacement : contenu de la note (ou empreinte des octets si `raw`) au moment de l'application. */
  content?: string;
  /** Corbeille : le fichier commençait par une marque d'ordre des octets, à remettre à l'annulation. */
  bom?: true;
}

const BOM = '\ufeff';

/** Le fichier compte-t-il exactement les trois octets de plus d'un BOM ? (empreinte « taille:… ») */
async function startsWithBom(io: VaultIO, path: string, text: string): Promise<boolean> {
  const size = Number(((await io.fingerprint(path)) ?? '').split(':')[0]);
  return size === new TextEncoder().encode(text).length + 3;
}

export interface JournalEntry {
  version: 1;
  id: string;
  status: 'applying' | 'applied' | 'rolled-back' | 'undoing' | 'undone' | 'partial';
  steps: JournalStep[];
}

export type ConflictReason = 'modified' | 'missing' | 'occupied' | 'group' | 'error';

export interface Conflict {
  /** Identifiant du changement. */
  id: string;
  path: string;
  reason: ConflictReason;
}

export interface UndoResult { undone: string[]; conflicts: Conflict[] }

export type Persist = (entry: JournalEntry) => void | Promise<void>;

export interface ApplyOptions { persist?: Persist; id?: string }

export type ApplyErrorCode =
  /** Sélection refusée : identifiant inconnu ou en double, groupe incomplet, chemin invalide. Rien n'est écrit. */
  | 'invalid'
  /** Le vault ne correspond plus à l'aperçu. Rien n'est écrit. */
  | 'precheck'
  /** Un fichier à modifier n'est pas de l'UTF-8 fidèle. Rien n'est écrit. */
  | 'encoding'
  /** Un déplacement changerait le nom réel du fichier. Rien n'est écrit. */
  | 'rename'
  /** Échec en cours de route : retour arrière tenté (voir `entry.status` et `conflicts`). */
  | 'failed';

export class ApplyError extends Error {
  readonly code: ApplyErrorCode;
  readonly changeId: string;
  readonly entry: JournalEntry | null;
  readonly conflicts: Conflict[];
  readonly reason: unknown;

  constructor(code: ApplyErrorCode, changeId: string, entry: JournalEntry | null = null, conflicts: Conflict[] = [], reason?: unknown) {
    super(`apply:${code}:${changeId}`);
    this.name = 'ApplyError';
    this.code = code;
    this.changeId = changeId;
    this.entry = entry;
    this.conflicts = conflicts;
    this.reason = reason;
  }
}

const pathOf = (change: Change): string => (change.kind === 'move' ? change.from : change.path);
const pathsOf = (change: Change): string[] => (change.kind === 'move' ? [change.from, change.to] : [change.path]);

const validPath = (path: string): boolean =>
  !!path && !path.includes('\\') && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** Lecture du vault, tel qu'il est ou tel qu'il serait après des opérations simulées. */
type View = Pick<VaultIO, 'read' | 'exists' | 'fingerprint'>;

/** Fichier simulé : un texte écrit, ou les octets d'un fichier réel déplacé. */
type Virtual = { text: string } | { real: string };

function overlay(io: VaultIO) {
  const virtual = new Map<string, Virtual | null>();
  const at = (path: string): Virtual | null => (virtual.has(path) ? (virtual.get(path) as Virtual | null) : { real: path });
  return {
    set: (path: string, content: string | null) => { virtual.set(path, content === null ? null : { text: content }); },
    rename: (from: string, to: string) => {
      virtual.set(to, at(from));
      virtual.set(from, null);
    },
    read: async (path: string) => {
      const found = at(path);
      return !found ? null : 'text' in found ? found.text : io.read(found.real);
    },
    exists: async (path: string) => (virtual.has(path) ? virtual.get(path) !== null : io.exists(path)),
    fingerprint: async (path: string) => {
      const found = at(path);
      return !found || 'text' in found ? null : io.fingerprint(found.real);
    },
  };
}

/** Ce qui identifie le fichier d'un déplacement : son texte, ou l'empreinte de ses octets. */
const identity = (change: Change, view: View, path: string): Promise<string | null> =>
  change.kind === 'move' && change.raw ? view.fingerprint(path) : view.read(path);

/** La condition pour appliquer un changement est-elle remplie ? */
async function applicable(change: Change, view: View): Promise<boolean> {
  if (change.kind === 'create') return !(await view.exists(change.path));
  if (change.kind === 'modify' || change.kind === 'trash') return (await view.read(change.path)) === change.before;
  const there = change.raw ? await view.exists(change.from) : (await view.read(change.from)) !== null;
  if (there && change.expect !== undefined && (await view.fingerprint(change.from)) !== change.expect) return false;
  return there && !(await view.exists(change.to));
}

/** `moved` : contenu de la note déplacée, relevé à l'application. */
async function write(change: Change, io: VaultIO, moved = ''): Promise<void> {
  if (change.kind === 'create') await io.create(change.path, change.content);
  else if (change.kind === 'modify') await io.write(change.path, change.after, change.before);
  else if (change.kind === 'trash') await io.trash(change.path, change.before);
  else if (change.raw) await io.moveRaw(change.from, change.to, moved);
  else await io.move(change.from, change.to, moved);
}

async function backward({ change, content = '', bom }: JournalStep, io: VaultIO): Promise<void> {
  if (change.kind === 'create') await io.trash(change.path, change.content);
  else if (change.kind === 'modify') await io.write(change.path, change.before, change.after);
  else if (change.kind === 'trash') await io.create(change.path, bom ? BOM + change.before : change.before);
  else if (change.raw) await io.moveRaw(change.to, change.from, content);
  else await io.move(change.to, change.from, content);
}

function select(changes: Change[], selectedIds: Iterable<string>): Change[] {
  const selected = new Set(selectedIds);
  const seen = new Set<string>();
  for (const change of changes) {
    if (seen.has(change.id)) throw new ApplyError('invalid', change.id);
    seen.add(change.id);
  }
  for (const id of selected) if (!seen.has(id)) throw new ApplyError('invalid', id);
  const chosen = changes.filter((c) => selected.has(c.id));
  const groups = new Set(chosen.map((c) => c.group).filter(Boolean));
  for (const change of changes) {
    if (change.group && groups.has(change.group) && !selected.has(change.id)) throw new ApplyError('invalid', change.id);
  }
  for (const change of chosen) if (!pathsOf(change).every(validPath)) throw new ApplyError('invalid', change.id);
  return chosen;
}

/**
 * Vérifie toute une sélection sans rien écrire et la rend dans l'ordre du plan.
 * Sert aussi à contrôler un gros lot en entier avant de le découper en plusieurs journaux.
 */
export async function precheck(changes: Change[], io: VaultIO, selectedIds: Iterable<string>): Promise<Change[]> {
  const chosen = select(changes, selectedIds);
  const view = overlay(io);
  for (const change of chosen) {
    if (!(await applicable(change, view))) throw new ApplyError('precheck', change.id);
    // Encodage et nom réel se jugent sur le disque, avant la première écriture.
    const onDisk = change.kind === 'move' && change.raw ? await io.exists(change.from)
      : change.kind !== 'create' && (await io.read(pathOf(change))) !== null;
    if (change.kind !== 'create' && onDisk) {
      // La corbeille aussi : son annulation réécrit le texte gardé par le journal.
      if (change.kind !== 'move' && !(await io.rewritable(change.path))) throw new ApplyError('encoding', change.id);
      if (change.kind === 'move' && !(await io.movable(change.from))) throw new ApplyError('rename', change.id);
    }
    if (change.kind === 'create') view.set(change.path, change.content);
    else if (change.kind === 'modify') view.set(change.path, change.after);
    else if (change.kind === 'trash') view.set(change.path, null);
    else view.rename(change.from, change.to);
  }
  return chosen;
}

export async function applyChanges(
  changes: Change[],
  io: VaultIO,
  selectedIds: Iterable<string>,
  options: ApplyOptions = {},
): Promise<JournalEntry> {
  // Tout le lot est vérifié avant la première écriture.
  const chosen = await precheck(changes, io, selectedIds);

  const entry: JournalEntry = {
    version: 1,
    id: options.id ?? `journal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    status: 'applying',
    steps: chosen.map((change) => ({ change: { ...change }, state: 'pending' })),
  };
  const persist = async () => { await options.persist?.(entry); };
  let current = '';
  try {
    for (const step of entry.steps) {
      const { change } = step;
      current = change.id;
      if (change.kind === 'move') {
        const content = await identity(change, io, change.from);
        if (content === null) throw new Error('missing');
        step.content = content;
      }
      // Relevé avant l'écriture, et enregistré avec elle : une reprise après arrêt le connaît aussi.
      if (change.kind === 'trash' && (await startsWithBom(io, change.path, change.before))) step.bom = true;
      step.state = 'doing';
      await persist();
      // Seconde vérification, au plus près de l'écriture.
      const unchanged = (await applicable(change, io)) &&
        (change.kind !== 'move' || (await identity(change, io, change.from)) === step.content);
      if (!unchanged) {
        // Rien n'a été écrit pour cette étape : elle ne doit pas être « annulée ».
        step.state = 'pending';
        throw new Error('changed');
      }
      try {
        await write(change, io, step.content);
      } catch (error) {
        // Écriture refusée : le vault n'a pas été touché, il n'y a rien à « annuler » ici.
        if (error instanceof StaleError) step.state = 'pending';
        throw error;
      }
      step.state = 'done';
    }
    entry.status = 'applied';
    await persist();
    return entry;
  } catch (error) {
    // Le retour arrière continue même si le journal ne peut plus être enregistré.
    const safePersist = async () => {
      try { await persist(); } catch { /* le dernier journal enregistré reste rejouable */ }
    };
    const result = await revert(entry, io, safePersist);
    entry.status = result.conflicts.length ? 'partial' : 'rolled-back';
    await safePersist();
    throw new ApplyError('failed', current, entry, result.conflicts, error);
  }
}

type Action =
  /** Une écriture est nécessaire. */
  | { type: 'write' }
  /** L'état d'origine est déjà là. */
  | { type: 'none' }
  | { type: 'conflict'; reason: ConflictReason };

const conflict = (reason: ConflictReason): Action => ({ type: 'conflict', reason });

/** Que faut-il faire pour annuler cette étape, d'après l'état réel des fichiers ? */
async function inspect(step: JournalStep, view: View): Promise<Action> {
  const { change } = step;
  if (change.kind === 'create') {
    const content = await view.read(change.path);
    if (content === null) return (await view.exists(change.path)) ? conflict('occupied') : { type: 'none' };
    return content === change.content ? { type: 'write' } : conflict('modified');
  }
  if (change.kind === 'modify') {
    const content = await view.read(change.path);
    if (content === change.before) return { type: 'none' };
    if (content === null) return conflict('missing');
    return content === change.after ? { type: 'write' } : conflict('modified');
  }
  if (change.kind === 'trash') {
    const content = await view.read(change.path);
    if (content === change.before) return { type: 'none' };
    if (content !== null) return conflict('modified');
    return (await view.exists(change.path)) ? conflict('occupied') : { type: 'write' };
  }
  const from = await identity(change, view, change.from);
  const to = await identity(change, view, change.to);
  if (from !== null) {
    // La note est à sa place d'origine : rien à déplacer.
    if (to === null || (step.state === 'doing' && from === step.content)) return { type: 'none' };
    return conflict('occupied');
  }
  if (to === null) return conflict('missing');
  if (to !== step.content) return conflict('modified');
  return (await view.exists(change.from)) ? conflict('occupied') : { type: 'write' };
}

/** Rejoue une étape annulée, pour garder un groupe cohérent. Sans jamais rien écraser. */
async function replay(step: JournalStep, io: VaultIO): Promise<boolean> {
  const { change } = step;
  if (!(await applicable(change, io))) return false;
  if (change.kind === 'move' && (await identity(change, io, change.from)) !== step.content) return false;
  await write(change, io, step.content);
  return true;
}

const isApplied = (step: JournalStep) => step.state !== 'pending' && step.state !== 'undone';

/** Applique à la vue simulée ce que l'annulation d'une étape ferait. */
function rewind(change: Change, view: ReturnType<typeof overlay>): void {
  if (change.kind === 'create') view.set(change.path, null);
  else if (change.kind === 'modify' || change.kind === 'trash') view.set(change.path, change.before);
  else view.rename(change.to, change.from);
}

/**
 * Répétition à blanc de l'annulation de plusieurs journaux (le dernier d'abord) : les ensembles (`unit`)
 * dont une étape ne peut pas être annulée sont retenus en entier. Rien n'est écrit.
 */
export async function heldUnits(entries: JournalEntry[], io: VaultIO): Promise<Map<string, Conflict>> {
  const held = new Map<string, Conflict>();
  const steps = entries.flatMap((entry) => entry.steps).reverse();
  for (let again = true; again;) {
    again = false;
    const view = overlay(io);
    for (const step of steps) {
      const { change } = step;
      if (!isApplied(step) || (change.unit && held.has(change.unit))) continue;
      const action = await inspect(step, view);
      if (action.type === 'write') rewind(change, view);
      else if (action.type === 'conflict' && change.unit) {
        held.set(change.unit, { id: change.id, path: pathOf(change), reason: action.reason });
        again = true;
        break;
      }
    }
  }
  return held;
}

/** Annule un groupe (ou un changement seul) en entier ; sinon n'y touche pas. */
async function revertUnit(steps: JournalStep[], io: VaultIO, persist: () => Promise<void>): Promise<Conflict[]> {
  const reversed = [...steps].reverse();
  const report = (kept: JournalStep[], culprit: JournalStep, reason: ConflictReason): Conflict[] =>
    kept.map((step) => ({ id: step.change.id, path: pathOf(step.change), reason: step === culprit ? reason : 'group' }));

  // Répétition à blanc sur tout le groupe.
  const view = overlay(io);
  for (const step of reversed) {
    const action = await inspect(step, view);
    if (action.type === 'conflict') {
      for (const s of steps) s.state = 'conflict';
      return report(steps, step, action.reason);
    }
    if (action.type === 'write') rewind(step.change, view);
  }

  const written: JournalStep[] = [];
  for (const step of reversed) {
    const previous = step.state;
    let reason: ConflictReason = 'error';
    const check = async (target: JournalStep) => {
      const action = await inspect(target, io);
      if (action.type === 'conflict') {
        reason = action.reason;
        throw new Error(action.reason);
      }
      return action;
    };
    try {
      if ((await check(step)).type === 'write') {
        // L'intention est enregistrée avant l'écriture, puis l'état est revérifié.
        step.state = 'undoing';
        await persist();
        if ((await check({ ...step, state: previous })).type === 'write') {
          written.push(step);
          await backward(step, io);
        }
      }
      step.state = 'undone';
    } catch (error) {
      if (error instanceof StaleError) {
        // Refus sans écriture : cette étape n'est pas à rejouer.
        if (written[written.length - 1] === step) written.pop();
        reason = 'modified';
      }
      // Une écriture a pu aboutir malgré l'erreur : `replay` n'agit que depuis l'état annulé exact.
      for (const done of [...written].reverse()) {
        try { await persist(); } catch { /* la cohérence du groupe passe avant le journal */ }
        try {
          if (await replay(done, io)) done.state = 'done';
        } catch { /* signalé par le conflit ci-dessous */ }
      }
      const kept = steps.filter((s) => s.state !== 'undone');
      for (const s of kept) s.state = 'conflict';
      return report(kept, step, reason);
    }
  }
  return [];
}

async function revert(
  entry: JournalEntry, io: VaultIO, persist: () => Promise<void>, hold: Map<string, Conflict> = new Map(),
): Promise<UndoResult> {
  // Ensembles retenus en entier : leurs étapes restent appliquées et sont signalées.
  const kept: Conflict[] = [];
  for (const step of entry.steps) {
    const culprit = step.change.unit ? hold.get(step.change.unit) : undefined;
    if (!culprit || !isApplied(step)) continue;
    step.state = 'conflict';
    kept.push({ id: step.change.id, path: pathOf(step.change), reason: culprit.id === step.change.id ? culprit.reason : 'group' });
  }
  // Unités d'annulation, dans l'ordre inverse : un changement seul ou un groupe entier.
  let remaining: JournalStep[][] = [];
  const groups = new Map<string, JournalStep[]>();
  for (const step of [...entry.steps].reverse()) {
    if (!isApplied(step) || (step.change.unit && hold.has(step.change.unit))) continue;
    const group = step.change.group;
    const unit = group ? groups.get(group) : undefined;
    if (unit) unit.unshift(step);
    else {
      const created = [step];
      if (group) groups.set(group, created);
      remaining.push(created);
    }
  }

  const undone: string[] = [];
  let conflicts: Conflict[] = [];
  let progress = true;
  // De nouveaux passages tant qu'un blocage a pu se lever.
  while (progress && remaining.length) {
    progress = false;
    conflicts = [];
    const blocked: JournalStep[][] = [];
    for (const unit of remaining) {
      const steps = unit.filter(isApplied);
      let found: Conflict[];
      try {
        found = await revertUnit(steps, io, persist);
      } catch {
        // Lecture impossible : le reste de l'annulation continue.
        for (const step of steps.filter(isApplied)) step.state = 'conflict';
        found = steps.filter(isApplied).map((s) => ({ id: s.change.id, path: pathOf(s.change), reason: 'error' as const }));
      }
      const reverted = [...steps].reverse().filter((s) => s.state === 'undone').map((s) => s.change.id);
      if (reverted.length) progress = true;
      undone.push(...reverted);
      if (found.length) {
        conflicts.push(...found);
        blocked.push(unit);
      }
    }
    remaining = blocked.filter((unit) => unit.some(isApplied));
  }
  return { undone, conflicts: [...kept, ...conflicts] };
}

/** Annule un journal, complet ou interrompu. Met à jour `entry` au fil de l'eau. */
export async function undo(
  entry: JournalEntry, io: VaultIO, options: { persist?: Persist; hold?: Map<string, Conflict> } = {},
): Promise<UndoResult> {
  if (entry.version !== 1 || !entry.steps.every((s) => pathsOf(s.change).every(validPath))) {
    throw new Error('undo:invalid-journal');
  }
  const persist = async () => { await options.persist?.(entry); };
  entry.status = 'undoing';
  const result = await revert(entry, io, persist, options.hold);
  entry.status = result.conflicts.length ? 'partial' : 'undone';
  await persist();
  return result;
}
