/** La liste des commandes : une seule source pour l'aide, le menu qui s'ouvre quand on tape « / » et la complétion. */
export interface CmdInfo { name: string; alias?: string[]; arg?: string; desc: string }

export const COMMANDS: CmdInfo[] = [
  { name: 'aide', alias: ['help', '?'], desc: 'afficher l\'aide et les commandes' },
  { name: 'status', alias: ['statut'], desc: 'ta configuration : version, connexion, modèle, application' },
  { name: 'modele', alias: ['model', 'modèle'], arg: '[nom[:modèle]]', desc: 'choisir la connexion et le modèle (l\'historique est gardé)' },
  { name: 'contexte', alias: ['context'], arg: '[epingler|retirer|…]', desc: 'le contexte du modèle : le voir, l\'éditer, épingler des notes (epingler, liberer, retirer, consigne, texte, editer)' },
  { name: 'compact', alias: ['compacter', 'resume'], arg: '[sujet]', desc: 'résumer la conversation pour libérer la mémoire du modèle' },
  { name: 'notes', alias: ['graphe'], desc: 'le graphe des notes dans le contexte (lues, épinglées, liens)' },
  { name: 'usage', alias: ['cout', 'limites'], desc: 'jetons, cache, mémoire du modèle, coût et limites du compte' },
  { name: 'reflexion', alias: ['réflexion', 'thinking'], arg: '[court|complet|masque]', desc: 'montrer la réflexion du modèle (quand il en a une)' },
  { name: 'skills', alias: ['skill'], arg: '[nom] [demande]', desc: 'les skills (communs à tous les modèles) ; /skill nom les applique' },
  { name: 'mods', alias: ['mod'], arg: '[installer|retirer|…]', desc: 'les mods installés : commandes, skills, couleurs (installer, retirer, activer, nouveau)' },
  { name: 'agents', desc: 'qui est connecté, qui travaille, travaux et sessions en cours' },
  { name: 'direct', desc: 'contexte et agents en direct (Échap pour revenir)' },
  { name: 'outils', arg: '[famille on|off]', desc: 'choisir les familles d\'outils données au modèle' },
  { name: 'jobs', arg: '[id]', desc: 'les travaux confiés entre IA' },
  { name: 'messages', arg: '[n]', desc: 'lire les messages entre toi et les agents' },
  { name: 'dire', arg: '[@agent] texte', desc: 'écrire à un agent (ou @agent texte, directement)' },
  { name: 'propositions', desc: 'les modifications de notes en attente de toi' },
  { name: 'revue', alias: ['review', 'relire'], desc: 'trancher les propositions une à une, avec le diff (flèches, Entrée)' },
  { name: 'preuves', alias: ['preuve', 'proof'], arg: '[n]', desc: 'les faits vus avec leur preuve ; un numéro ouvre la ligne source' },
  { name: 'accepter', arg: 'id', desc: 'accepter une proposition' },
  { name: 'refuser', arg: 'id', desc: 'refuser une proposition' },
  { name: 'sessions', desc: 'les sessions Claude Code / Codex suivies' },
  { name: 'session', arg: 'id [n]', desc: 'les derniers événements d\'une session' },
  { name: 'suivre', arg: 'id', desc: 'suivre une session en direct (Échap pour arrêter)' },
  { name: 'conversations', desc: 'tes conversations enregistrées' },
  { name: 'reprendre', alias: ['resume'], arg: '[id]', desc: 'reprendre une conversation (la dernière sans id)' },
  { name: 'nouveau', alias: ['clear', 'new', 'effacer'], desc: 'repartir d\'une conversation vide' },
  { name: 'quitter', alias: ['exit', 'quit', 'q'], desc: 'quitter Vaultimate' },
];

/** Les commandes qui commencent par ce qui est tapé (nom ou alias), dans l'ordre de la liste. `typed` : sans le « / ». */
/** Les commandes ajoutées par les mods et les skills : dans le menu après celles du CLI. */
let extra: CmdInfo[] = [];
export const registerExtra = (list: CmdInfo[]): void => { extra = list; };
/** Un nom pris par une commande du CLI (jamais masqué par un mod ou un skill). */
export const builtin = (name: string): boolean => COMMANDS.some((c) => c.name === name || (c.alias ?? []).includes(name));
export const builtinNames = (): Set<string> => new Set(COMMANDS.flatMap((c) => [c.name, ...(c.alias ?? [])]));

export function matching(typed: string): CmdInfo[] {
  const t = typed.toLowerCase();
  return [...COMMANDS, ...extra].filter((c) => c.name.startsWith(t) || (c.alias ?? []).some((a) => a.startsWith(t)));
}

/** Le texte de /aide, fabriqué depuis la liste. */
export function helpSource(): string {
  const left = COMMANDS.map((c) => `/${c.name}${c.arg ? ` ${c.arg}` : ''}`);
  const w = Math.max(...left.map((l) => l.length)) + 2;
  return ['Commandes', ...COMMANDS.map((c, i) => `  ${left[i].padEnd(w)}${c.desc}`), '', 'Tape / pour ouvrir le menu, ? pour les raccourcis. Échap interrompt une réponse.'].join('\n');
}
