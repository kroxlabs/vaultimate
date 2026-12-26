/** Méthodes prêtes à l'emploi et bibliothèque de blocs. Tout se modifie après coup. Pur : des données. */
import type { Kind } from './plugins/rapports';

export interface Block { id: string; label: string; kind: Kind; icon: string; about: string; note: string }
/** Peu de blocs, des mots de tous les jours. L'icône vient de BLOCK_ICONS. */
export const BLOCKS: Block[] = [
  { id: 'chercher', label: 'Chercher', kind: 'data', icon: 'chercher', about: 'Lire tes notes, trouver des informations', note: '' },
  { id: 'preparer', label: 'Préparer', kind: 'step', icon: 'preparer', about: 'Faire un plan avant de commencer', note: '' },
  { id: 'creer', label: 'Créer', kind: 'step', icon: 'creer', about: 'Écrire, dessiner, construire', note: '' },
  { id: 'verifier', label: 'Vérifier', kind: 'step', icon: 'verifier', about: 'Relire, contrôler, corriger', note: '' },
  { id: 'choix', label: 'Choix', kind: 'decision', icon: 'choix', about: 'Le travail prend un chemin ou un autre', note: '' },
  { id: 'accord', label: 'Ton accord', kind: 'approval', icon: 'accord', about: 'L’IA s’arrête et attend ta réponse', note: '' },
  { id: 'envoyer', label: 'Envoyer', kind: 'external', icon: 'envoyer', about: 'Publier, envoyer, livrer', note: '' },
  { id: 'attention', label: 'Attention', kind: 'risk', icon: 'attention', about: 'Un point à surveiller', note: '' },
  { id: 'resultat', label: 'Résultat', kind: 'done', icon: 'resultat', about: 'Ce que tu obtiens à la fin', note: '' },
];
export const BLOCK_ICONS: Record<string, string> = {
  chercher: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>', preparer: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  creer: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>', verifier: '<path d="M9 12l2 2 4-5"/><circle cx="12" cy="12" r="9"/>',
  choix: '<path d="M12 4v5M12 9c0 5-6 4-6 10M12 9c0 5 6 4 6 10"/>', accord: '<path d="M8 12V6a1.500 1.500 0 0 1 3 0v5V4.500a1.500 1.500 0 0 1 3 0V11V6a1.500 1.500 0 0 1 3 0v8a6 6 0 0 1-6 6c-3 0-4.500-1.500-6-4l-1.500-3a1.500 1.500 0 0 1 2.500-1.500z"/>',
  envoyer: '<path d="M4 12l16-8-6 16-3-7z"/>', attention: '<path d="M12 4l9 16H3zM12 10v4M12 17h.01"/>', resultat: '<path d="M6 21V4h11l-2 4 2 4H6"/>', etape: '<rect x="5" y="5" width="14" height="14" rx="3"/>',
};
/** L'icône d'une étape : celle du bloc de même type ; une étape simple prend celle que son nom suggère. */
export function iconOf(kind: Kind, label: string): string {
  if (kind !== 'step') return BLOCKS.find((b) => b.kind === kind)?.icon ?? 'etape';
  const s = label.toLowerCase();
  if (/v[ée]rif|relire|contr[ôo]l|test|corrig/.test(s)) return 'verifier';
  if (/pr[ée]par|plan|cadr|organis|lister|objectif/.test(s)) return 'preparer';
  if (/cherch|lire|trouv|[ée]tudi|comprend/.test(s)) return 'chercher';
  return /cr[ée]|[ée]cri|r[ée]dig|dessin|mont|construi|fai/.test(s) ? 'creer' : 'etape';
}

type TNode = { id: string; label: string; kind: Kind; note?: string };
export interface Template { id: string; title: string; when: string; nodes: TNode[]; edges: [string, string, string?][] }
const chain = (...ids: string[]): [string, string][] => ids.slice(1).map((id, i) => [ids[i], id]);
export const TEMPLATES: Template[] = [
  { id: 'demande', title: 'Réaliser une demande de bout en bout', when: 'Pour tout travail un peu long', nodes: [
    { id: 'comprendre', label: 'Comprendre la demande', kind: 'data', note: 'Relire les notes utiles et dire en une phrase ce qui est attendu.' }, { id: 'plan', label: 'Préparer le plan', kind: 'step', note: 'Trois à six étapes, avec ce qui pourrait bloquer.' },
    { id: 'accord', label: 'Valider le plan', kind: 'approval' }, { id: 'faire', label: 'Faire le travail', kind: 'step' }, { id: 'verifier', label: 'Vérifier le résultat', kind: 'step', note: 'Comparer à la demande de départ. Dire ce qui n’a pas été vérifié.' },
    { id: 'bon', label: 'Tout est bon ?', kind: 'decision' }, { id: 'fini', label: 'Travail livré', kind: 'done' } ],
    edges: [...chain('comprendre', 'plan', 'accord', 'faire', 'verifier', 'bon'), ['bon', 'fini', 'oui'], ['bon', 'faire', 'non']] },
  { id: 'contenu', title: 'Créer un contenu et le publier', when: 'Un article, une publication, une lettre', nodes: [
    { id: 'sujet', label: 'Trouver trois sujets', kind: 'data', note: 'Partir de ce que demandent les clients.' }, { id: 'choix', label: 'Choisir le sujet', kind: 'approval' }, { id: 'ecrire', label: 'Écrire le contenu', kind: 'step', note: 'Phrases courtes. Aucun chiffre sans source.' },
    { id: 'relire', label: 'Relire et corriger', kind: 'step' }, { id: 'accord', label: 'Valider avant publication', kind: 'approval' }, { id: 'publier', label: 'Publier', kind: 'external' }, { id: 'suivre', label: 'Noter les résultats', kind: 'done' } ],
    edges: chain('sujet', 'choix', 'ecrire', 'relire', 'accord', 'publier', 'suivre') },
  { id: 'video', title: 'Faire une vidéo courte', when: 'Une vidéo verticale de moins d’une minute', nodes: [
    { id: 'objectif', label: 'Fixer l’objectif', kind: 'step', note: 'Une seule idée, un seul public.' }, { id: 'refs', label: 'Étudier des références', kind: 'data' }, { id: 'accroches', label: 'Écrire trois accroches', kind: 'step' }, { id: 'script', label: 'Valider l’accroche et le script', kind: 'approval' },
    { id: 'montage', label: 'Monter la vidéo', kind: 'step' }, { id: 'controle', label: 'Vérifier l’image, le son et les textes', kind: 'step' }, { id: 'accord', label: 'Valider la vidéo', kind: 'approval' }, { id: 'export', label: 'Vidéo prête', kind: 'done' } ],
    edges: [['objectif', 'accroches'], ['refs', 'accroches'], ...chain('accroches', 'script', 'montage', 'controle', 'accord', 'export')] },
  { id: 'site', title: 'Créer ou refaire un site', when: 'Une vitrine ou une page', nodes: [
    { id: 'besoin', label: 'Noter le besoin du client', kind: 'data' }, { id: 'plan', label: 'Préparer les pages et les textes', kind: 'step' }, { id: 'maquette', label: 'Créer une première version', kind: 'step' }, { id: 'avis', label: 'Valider la première version', kind: 'approval' },
    { id: 'finir', label: 'Terminer le site', kind: 'step' }, { id: 'tests', label: 'Vérifier sur téléphone et ordinateur', kind: 'step' }, { id: 'accord', label: 'Autoriser la mise en ligne', kind: 'approval' }, { id: 'ligne', label: 'Mettre en ligne', kind: 'external' }, { id: 'fin', label: 'Site livré', kind: 'done' } ],
    edges: chain('besoin', 'plan', 'maquette', 'avis', 'finir', 'tests', 'accord', 'ligne', 'fin') },
  { id: 'semaine', title: 'Organiser ma semaine', when: 'Le dimanche soir ou le lundi matin', nodes: [
    { id: 'bilan', label: 'Relire la semaine passée', kind: 'data' }, { id: 'reste', label: 'Lister ce qui reste à faire', kind: 'step' }, { id: 'priorites', label: 'Choisir trois priorités', kind: 'approval' }, { id: 'creneaux', label: 'Placer les créneaux', kind: 'step', note: 'Un créneau par sujet, avec une heure de début et de fin.' }, { id: 'pret', label: 'Semaine prête', kind: 'done' } ],
    edges: chain('bilan', 'reste', 'priorites', 'creneaux', 'pret') },
];
