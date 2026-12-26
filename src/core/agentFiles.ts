/** Les consignes pour l'IA : vérifier que ce qu'elles importent existe vraiment. */
import { importText } from './prepare/block';

/** Fichiers « .md » importés par « @ » mais absents du vault. Les chemins hors du vault ne sont pas jugés. */
export function missingImports(content: string, paths: Iterable<string>): string[] {
  const known = new Set([...paths].map((p) => p.toLowerCase()));
  const missing = new Set<string>();
  for (const match of importText(content).matchAll(/(?:^|\s)@(?:\.\/)?([^\s@]+?\.md)(?![\w/-])/gim)) {
    const target = match[1];
    if (!/^([~/]|\.\.|[a-z]:)/i.test(target) && !known.has(target.toLowerCase())) missing.add(target);
  }
  return [...missing];
}
