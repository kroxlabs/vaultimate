/** Les noms que la propriété « agent » d'une tâche peut porter. */

/** Valeur écrite quand une tâche n'est pas pour Claude. */
export const NOT_FOR_CLAUDE = 'human';
export const CLAUDE = 'claude';
export const forClaude = (agent: string): boolean => !agent || agent.toLowerCase().startsWith(CLAUDE);

/**
 * Propriété posée par l'interface de Vaultimate sur une tâche créée par l'utilisateur (« Demander à l'IA »).
 * Le moteur refuse à l'agent de la créer, de la changer ou de la retirer par une demande ; seule une écriture
 * directe dans les fichiers, que Vaultimate ne peut pas empêcher seul, pourrait la forger.
 */
export const ORIGIN_PROP = 'vaultimate-origin';
export const ORIGIN_INTERFACE = 'interface';
