/**
 * Contrat commun des modifications du vault. Les modules « soins » et « préparation IA »
 * ne touchent jamais au vault : ils proposent des changements, appliqués et annulés par le journal.
 * Aucune dépendance à Obsidian.
 */
import { OrganId } from './analyze';

interface ChangeBase {
  /** Identifiant stable et unique dans un plan. */
  id: string;
  /** Phrase courte montrée à l'utilisateur. */
  title: string;
  /** Pourquoi ce changement est proposé. */
  reason: string;
  organ: OrganId;
  /** Coché par défaut dans l'aperçu. Les changements discutables sont à false. */
  recommended: boolean;
  /** Changements indissociables : on les applique tous ou aucun. */
  group?: string;
  /**
   * Ensemble cohérent qui peut s'étendre sur plusieurs journaux (configuration d'un vault) : si une de ses
   * étapes ne peut pas être annulée, l'annulation garde tout l'ensemble. Contrairement à `group`,
   * il ne contraint pas le découpage en lots.
   */
  unit?: string;
}

/** Crée un fichier. Échoue si le fichier existe : rien n'est jamais écrasé. */
export interface CreateFile extends ChangeBase { kind: 'create'; path: string; content: string }
/** Modifie un fichier existant, seulement si son contenu est encore exactement `before`. */
export interface ModifyFile extends ChangeBase { kind: 'modify'; path: string; before: string; after: string }
/** Déplace un fichier sans réécrire les liens : les réécritures nécessaires sont des `modify` explicites. */
export interface MoveFile extends ChangeBase {
  kind: 'move'; from: string; to: string;
  /** Fichier de tout type (binaire compris) : vérifié par taille et empreinte de ses octets, jamais lu comme texte. */
  raw?: boolean;
  /** Empreinte vue à l'aperçu (déplacement `raw`) : si elle a changé, rien n'est écrit. */
  expect?: string;
}
/**
 * Met un fichier texte à la corbeille, seulement si son contenu est encore exactement `before`.
 * Le journal garde ce texte : l'annulation recrée le fichier, même si la corbeille a été vidée.
 */
export interface TrashFile extends ChangeBase { kind: 'trash'; path: string; before: string }

export type Change = CreateFile | ModifyFile | MoveFile | TrashFile;

/** Accès au vault, fourni par Obsidian dans le plugin et par une mémoire dans les tests. */
/**
 * Le fichier n'est plus dans l'état attendu (modification concurrente, destination prise, encodage) :
 * l'opération est refusée et **rien n'a été écrit**.
 */
export class StaleError extends Error {
  constructor(path: string) {
    super(`stale: ${path}`);
    this.name = 'StaleError';
  }
}

export interface VaultIO {
  /** Texte du fichier, sans la marque d'ordre des octets (BOM) initiale, ou null s'il n'existe pas. */
  read(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  /** Crée le fichier et les dossiers manquants. Échoue si le fichier existe. */
  create(path: string, content: string): Promise<void>;
  /**
   * Le fichier peut-il être réécrit sans perte ? Faux si ses octets ne sont pas exactement l'encodage
   * UTF-8 (BOM compris) du texte lu : Latin-1, UTF-16…
   */
  rewritable(path: string): Promise<boolean>;
  /** Le nom réel du fichier survivrait-il à un déplacement ? (Obsidian normalise les noms qu'il écrit.) */
  movable(path: string): Promise<boolean>;
  /**
   * Remplace le contenu d'un fichier existant en gardant son BOM tel quel.
   * Lève `StaleError` sans rien écrire si le contenu n'est plus `expected` ou n'est pas de l'UTF-8.
   */
  write(path: string, content: string, expected: string): Promise<void>;
  /** Déplace en créant les dossiers manquants. Échoue si la destination existe. Ne réécrit aucun lien. */
  /** Le contenu est revérifié contre `expected` juste avant le renommage. */
  move(from: string, to: string, expected: string): Promise<void>;
  /** Met à la corbeille. Réservé à l'annulation d'un fichier créé par le plugin et resté intact. */
  /** Le contenu est revérifié contre `expected` juste avant la mise à la corbeille. */
  trash(path: string, expected: string): Promise<void>;
  /** « taille:SHA-256 » des octets du fichier, ou null s'il n'existe pas. */
  fingerprint(path: string): Promise<string | null>;
  /** Comme `move`, pour tout fichier : l'empreinte est revérifiée juste avant le renommage. */
  moveRaw(from: string, to: string, fingerprint: string): Promise<void>;
  /** Retire un dossier seulement s'il est réellement vide (fichiers cachés compris). Faux sinon. */
  pruneFolder(path: string): Promise<boolean>;
}
