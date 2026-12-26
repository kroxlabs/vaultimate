/**
 * Le dossier des exports : visible dans le vault, donc synchronisé avec lui. Rien de ce qu'il contient n'entre
 * dans le diagnostic, la 3D, la recherche de l'agent ou le ménage. Les noms de fichiers ne portent aucune
 * donnée du vault : seulement le type de contenu, le format et la date du jour.
 */
export const EXPORT_DIR = 'Vaultimate-exports';

export const inExports = (path: string): boolean => {
  const key = path.toLowerCase();
  return key === EXPORT_DIR.toLowerCase() || key.startsWith(`${EXPORT_DIR.toLowerCase()}/`);
};

export type ExportKind = 'image' | 'card' | 'compare' | 'spin' | 'compareVideo' | 'growth';
export type FormatId = 'vertical' | 'square' | 'horizontal';
export type Extension = 'png' | 'mp4' | 'webm';

/** Mots fixes des noms de fichiers. */
const WORDS: Record<ExportKind, string> = {
  image: '3d', card: 'health', compare: 'before-after', spin: '3d-video', compareVideo: 'before-after-video', growth: 'growth',
};
const SIZES: Record<FormatId, string> = { vertical: '9x16', square: '1x1', horizontal: '16x9' };

export function exportName(kind: ExportKind, format: FormatId, date: string, ext: Extension, copy = 1): string {
  // La date est la seule valeur variable : tout autre texte est écarté.
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '0000-00-00';
  return `vaultimate-${WORDS[kind]}-${SIZES[format]}-${day}${copy > 1 ? `-${copy}` : ''}.${ext}`;
}

/** Ce que l'enregistrement demande à l'adaptateur du vault. */
export interface ExportDisk {
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
}

const MAX_COPIES = 999;

/** Écrit toujours un fichier neuf : un nom pris reçoit un numéro. Rien n'est jamais remplacé. */
export async function saveExport(
  disk: ExportDisk, kind: ExportKind, format: FormatId, date: string, ext: Extension, data: ArrayBuffer,
): Promise<string> {
  if (!(await disk.exists(EXPORT_DIR))) {
    try {
      await disk.mkdir(EXPORT_DIR);
    } catch (error) {
      if (!(await disk.exists(EXPORT_DIR))) throw error;
    }
  }
  for (let copy = 1; copy <= MAX_COPIES; copy++) {
    const path = `${EXPORT_DIR}/${exportName(kind, format, date, ext, copy)}`;
    if (await disk.exists(path)) continue;
    await disk.writeBinary(path, data);
    return path;
  }
  throw new Error('too many exports');
}
