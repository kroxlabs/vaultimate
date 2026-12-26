/** Version, rapport de test sans contenu de notes, guide testeur. Pur. */
declare const HARNESS_VERSION: string;
declare const HARNESS_BUILT: number;
export const version = typeof HARNESS_VERSION === 'string' ? HARNESS_VERSION : 'dev';
export const built = typeof HARNESS_BUILT === 'number' ? HARNESS_BUILT : 0;

export interface ReportData {
  version: string; now: number; agent: string; demo: boolean;
  notes: number; facts: number; entities: number; conflicts: number; folders: number;
  buildMs: number; worker: boolean; mcp: { enabled: boolean; port: number; calls: number; errors: number };
  sessions: number; agentEvents: number; proposals: { approved: number; refused: number; stale: number; pending: number }; corrections: number;
  errors: string[]; checks: Record<string, boolean>; comment: string; folderNames?: string[];
  /** Diagnostic de l'interface : aucun contenu, seulement des états. */
  diag?: { webgl: boolean; csp: number; theme: string; simple: boolean; viewport: string; plugins: string[]; agents: { name: string; level: string; denied: number }[]; recentFailed: string[]; selftest?: string[]; fps?: number; ratio?: number };
}
/** Rapport à coller dans un message : des nombres et des états, jamais le texte des notes ni leurs noms. */
export function reportText(r: ReportData): string {
  const ok = Object.entries(r.checks).map(([k, v]) => `  [${v ? 'x' : ' '}] ${k}`).join('\n');
  return [
    `Vaultimate ${r.version} · rapport de test`,
    `Date : ${new Date(r.now).toISOString()}`,
    `Système : ${r.agent}`,
    `Vault : ${r.demo ? 'démonstration' : 'réel'} · ${r.notes} notes · ${r.facts} valeurs · ${r.entities} choses · ${r.conflicts} conflits · ${r.folders} dossiers`,
    `Calcul des faits : ${r.buildMs} ms ${r.worker ? '(hors fenêtre)' : '(dans la fenêtre)'}`,
    `MCP : ${r.mcp.enabled ? 'actif' : 'coupé'}${r.mcp.port ? ` port ${r.mcp.port}` : ''} · ${r.mcp.calls} appels · ${r.mcp.errors} en erreur`,
    `Agent : ${r.sessions} sessions · ${r.agentEvents} événements`,
    `Propositions : ${r.proposals.approved} acceptées · ${r.proposals.refused} refusées · ${r.proposals.stale} périmées · ${r.proposals.pending} en attente · ${r.corrections} corrections à la main`,
    ...(r.folderNames?.length ? [`Dossiers : ${r.folderNames.join(', ')}`] : []),
    ...(r.diag ? [`Interface : WebGL ${r.diag.webgl ? 'oui' : 'NON'} · violations CSP ${r.diag.csp} · thème ${r.diag.theme} · mode ${r.diag.simple ? 'simple' : 'complet'} · fenêtre ${r.diag.viewport}${r.diag.fps ? ` · 3D ${r.diag.fps} fps (résolution ×${r.diag.ratio})` : ''}`, `Plugins : ${r.diag.plugins.join(', ') || '—'}`, `Agents : ${r.diag.agents.map((a) => `${a.name} (${a.level}${a.denied ? `, ${a.denied} refus` : ''})`).join(', ') || 'aucun'}`, `Derniers appels en erreur : ${r.diag.recentFailed.join(', ') || 'aucun'}`, ...(r.diag.selftest ? [`Autotest MCP :`, ...r.diag.selftest.map((x) => `  ${x}`)] : [])] : []),
    `Parcours :`, ok,
    `Erreurs (${r.errors.length}) :`, ...(r.errors.length ? r.errors.slice(0, 10).map((e) => `  - ${e.slice(0, 240)}`) : ['  aucune']),
    `Remarque : ${r.comment.trim() || '—'}`,
    `(Aucun contenu de note ni chemin de fichier dans ce rapport.)`,
  ].join('\n');
}

export const STEPS: { id: string; title: string; how: string }[] = [
  { id: 'install', title: 'Installer et lancer', how: 'Lance le setup (ou l\'exe portable). Windows peut afficher « SmartScreen » : l\'app n\'est pas encore signée. Clique « Informations complémentaires » puis « Exécuter quand même ».' },
  { id: 'demo', title: 'Essayer la démonstration', how: 'Accueil → « Vault de démonstration ». Parcours Command, Galaxie, Faits. Tu dois voir un conflit sur « Nord » (134 kg contre 143 kg).' },
  { id: 'open', title: 'Ouvrir ton vrai vault', how: 'Accueil → « Ouvrir un vault… », choisis le dossier de ton vault Obsidian. Rien n\'est écrit à l\'ouverture. Note si le temps de lecture te paraît long.' },
  { id: 'proof', title: 'Vérifier 5 valeurs avec leur preuve', how: 'Onglet Faits : prends 5 choses que tu connais. Clique la preuve de chaque valeur : la ligne de la note doit être la bonne. Note toute valeur fausse ou manquante dans la remarque.' },
  { id: 'conflict', title: 'Trancher un conflit (si tu en as)', how: 'Faits → un conflit → « Garder celle-ci ». Lis l\'aperçu avant/après, applique, puis annule depuis « Corrections ». La note doit revenir comme avant.' },
  { id: 'watch', title: 'Modifier une note depuis Obsidian', how: 'Change une valeur dans une note pendant que l\'app est ouverte : les faits doivent se mettre à jour d\'eux-mêmes en quelques secondes.' },
  { id: 'mcp', title: 'Brancher Claude Code', how: 'Outils › Connexions → « Copier la commande », colle-la dans un terminal, puis demande à Claude Code : « Que vois-tu dans Vaultimate ? ». Les appels doivent apparaître dans le journal.' },
  { id: 'propose', title: 'Accepter ou refuser une proposition', how: 'Demande à Claude Code de corriger une valeur via propose_edit. La proposition apparaît sur l’accueil : refuses-en une, acceptes-en une, vérifie la note.' },
  { id: 'report', title: 'Envoyer le rapport', how: 'Outils → Rapport : coche ce qui a marché, ajoute une remarque, « Copier le rapport » ou « Enregistrer en fichier », puis envoie-le (texte). Aucun contenu de note n\'y figure.' },
];

export function guideProgress(done: Record<string, boolean>): { done: number; total: number } {
  return { done: STEPS.filter((s) => done[s.id]).length, total: STEPS.length };
}
