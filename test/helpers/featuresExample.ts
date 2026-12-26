/** Arbre d'exemple pour les tests des fonctionnalités. */
import { addNode, type FNode, type FStatus } from '../../app/src/features';
export function exampleFeatures(): FNode {
  const r: FNode = { id: 'produit', title: 'Vaultimate', note: '', children: [] };
  const tree: [string, string, [string, FStatus][]][] = [
    ['Vault et moteur de faits', 'vault-et-moteur-de-faits', [['Extraction des faits', 'fait'], ['Contradictions', 'fait'], ['Cache persistant', 'a-faire']]],
    ['Studio montage', 'studio-montage', [['Montage et coupes', 'fait'], ['Sous-titres', 'partiel']]],
    ['Sécurité', 'securite', [['CSP stricte', 'partiel'], ['Liens symboliques', 'fait']]],
  ];
  for (const [title, id, kids] of tree) { addNode(r, '', title); for (const [t, s] of kids) addNode(r, id, t, s); }
  return r;
}
