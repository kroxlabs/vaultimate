/** Vault unifié : plusieurs espaces (cloud ou locaux) vus comme un seul vault. Les chemins prennent le nom de l'espace comme premier dossier. Pur. */
export const UNI = '∗uni';
export const UNI_LABEL = 'Vault unifié';
export interface Member { id: string; label: string; files: Map<string, string> }

/** Un nom unique par espace (deux espaces homonymes deviennent « Notes » et « Notes (2) »). */
export function labelsOf(members: { id: string; label: string }[]): Map<string, string> {
  const out = new Map<string, string>(); const seen = new Map<string, number>();
  for (const m of members) {
    const base = m.label.replace(/[\\/]/g, '-').trim() || 'espace'; const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
    out.set(m.id, n === 1 ? base : `${base} (${n})`);
  }
  return out;
}
export const uniPath = (label: string, rel: string): string => `${label}/${rel}`;
/** Retrouve l'espace et le chemin d'origine d'un chemin du vault unifié. */
export function splitUni(path: string, labels: Map<string, string>): { id: string; rel: string } | null {
  let best: { id: string; rel: string } | null = null; let len = -1;
  for (const [id, label] of labels) if (path.startsWith(label + '/') && label.length > len) { best = { id, rel: path.slice(label.length + 1) }; len = label.length; }
  return best && best.rel ? best : null;
}
export function mergeFiles(members: Member[], labels: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of members) { const l = labels.get(m.id) ?? m.label; for (const [p, t] of m.files) out.set(uniPath(l, p), t); }
  return out;
}
