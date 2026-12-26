/**
 * Noms conventionnels reconnus dans les huit langues de l'interface. Les motifs restent stricts :
 * « Archivos » (fichiers, en espagnol) ou « Modelos mentais » ne doivent pas être pris pour une convention.
 */
import { hubMatcher } from './care/hubNames';

/** Note d'index ou d'accueil. */
const ENTRY = /^(index|_index|accueil|home|readme|sommaire|moc|tableau de bord|índice|indice|inicio|início|startseite|inhaltsverzeichnis|索引|目录|首页|主页|目次|ホーム|インデックス)$/iu;

/** Nom laissé par défaut, avec son numéro éventuel. */
const UNNAMED = /^(untitled|sans titre|nouvelle note|new note|sans nom|sin título|unbenannt|senza titolo|sem título|未命名|无标题|無題|無題のファイル)( \d+)?$/iu;

const ARCHIVE = /^(\d+\s*[-_.)]?\s*)?(archives?|archiv|archivo|archivio|arquivo|归档|アーカイブ)$/iu;

/** Français et anglais : n'importe où dans le nom du dossier. */
const TEMPLATE_ANYWHERE = /(templates?|mod[èe]les?|gabarits?)/iu;
/** Autres langues : le nom entier, numéro ou symboles de tri mis à part. */
const TEMPLATE_WHOLE = /^[^\p{L}]*(vorlagen|plantillas|modelli|modelos|模板|テンプレート)[^\p{L}]*$/iu;

const nfc = (text: string): string => text.normalize('NFC');

const DEFAULT_MATCHER = hubMatcher();

/** Préfixe de tri (« 00 - »). */
const SORT_PREFIX = /^\d+\s*[-_.)]\s*/;
export const isEntryName = (name: string): boolean => ENTRY.test(nfc(name).replace(SORT_PREFIX, ''));
/** Note de règles du vault. */
export const isRulesName = (name: string): boolean =>
  /(^|\s)(r[èe]gles|rules|regeln|reglas|regole|regras|规则|ルール)(\s|$)/iu.test(nfc(name));
/** Note pivot : numérotée en tête avec des zéros, ou note de règles. Elle reste à sa place. */
export const isPivotNote = (name: string): boolean => /^0+\s*[-_.)]/.test(name) || isRulesName(name);

/**
 * Note à ne jamais déplacer, renommer ni modifier automatiquement : entrée, pivot ou note dont le nom contient
 * un mot-clé de hub (réglable, voir `care/hubNames.ts`) ; le numéro de tri n'est pas exigé.
 * `matches` : comparateur déjà compilé (`hubMatcher`), sinon la liste par défaut.
 */
export const isHubNote = (name: string, matches: (name: string) => boolean = DEFAULT_MATCHER): boolean =>
  isEntryName(name) || isPivotNote(name) || matches(nfc(name));
export const isDefaultName = (name: string): boolean => UNNAMED.test(nfc(name));
export const isArchiveFolder = (segment: string): boolean => ARCHIVE.test(nfc(segment));
/** `segment` : un seul niveau de chemin. */
export const isTemplateFolder = (segment: string): boolean =>
  TEMPLATE_ANYWHERE.test(nfc(segment)) || TEMPLATE_WHOLE.test(nfc(segment));
