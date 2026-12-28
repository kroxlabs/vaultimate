/** Navigation par environnements : une barre latérale d'environnements, une barre horizontale de vues propres à l'environnement. Pur. */
export type View = 'jour' | 'ateliers' | 'memoire' | 'vosoutils' | 'conflits' | 'avancement' | 'frise' | 'apercu' | 'plugins' | 'code' | 'diagrammes' | 'video' | 'planche' | 'affiche' | 'references' | 'journal' | 'outils' | 'lecteur' | 'galerie' | 'accueil' | 'structure' | 'scenes' | 'types' | 'permissions' | 'ia' | 'equipe' | 'storeia' | 'espaces' | 'general' | 'univers' | 'command' | 'galaxie' | 'agent' | 'missions' | 'activite' | 'analyse' | 'flux' | 'faits' | 'contexte' | 'notes' | 'connecteurs' | 'guide' | 'rapport' | 'fichiers' | 'git' | 'env' | 'taches' | 'travaux' | 'agents' | 'etat' | 'objectif' | 'opflux' | 'visu' | 'templates' | 'elements' | 'montage' | 'soustitres' | 'claims' | 'worktrees' | 'idedash' | 'spec' | 'features' | `plug:${string}`;
export interface NavSpace { id: string; label: string }
/** `hidden` : pas d'onglet. `sub` : sous-vue d'un autre onglet, choisie dans la petite barre du dessous. */
export interface EnvView { view: View; label: string; hidden?: boolean; sub?: View; /** Derrière « Plus ». */ more?: boolean }
export interface Env { id: string; label: string; icon: string; about: string; views: EnvView[]; side?: 'right' }

/** Pictos : tracés SVG 24×24, trait seul. */
export const ICONS: Record<string, string> = {
  back: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
  accueil: '<path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"/>',
  general: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  vault: '<path d="M4 7l8-4 8 4v10l-8 4-8-4z"/><path d="M4 7l8 4 8-4M12 11v10"/>',
  methodes: '<rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="14" y="14" width="7" height="6" rx="1.5"/><path d="M10 7h4a3 3 0 0 1 3 3v4M7 10v7h7"/>',
  projet: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M9 4v16M15 4v16M3 10h18"/>',
  ide: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  studio: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 9h18M7 5l2 4M12 5l2 4M17 5l2 4M10 13l5 3-5 3z"/>',
  schema: '<rect x="3" y="3" width="7" height="6"/><rect x="14" y="15" width="7" height="6"/><rect x="14" y="3" width="7" height="6"/><path d="M10 6h4M6.5 9v9h7.5M17.5 9v6"/>',
  aide: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17v.5"/>',
  store: '<path d="M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9h16M10 20v-6h4v6"/>',
  reglages: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  direct: '<circle cx="12" cy="12" r="2.5"/><path d="M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10M4 4a11 11 0 0 0 0 16M20 4a11 11 0 0 1 0 16"/>',
  agents: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5a6 6 0 0 1 3 5.500"/>',
  collapse: '<path d="M15 5l-7 7 7 7"/>', expand: '<path d="M9 5l7 7-7 7"/>', space: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>', menu: '<path d="M4 6h16M4 12h16M4 18h16"/>', panel: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>', arrow: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
};
/** Un seul jeu de traits : 16 px, trait 1,5, bouts arrondis (style Lucide). Les grandes tailles (cartes) restent telles quelles. */
export const icon = (id: string, size = 16): string => { const px = size >= 24 ? size : 16; return `<svg class="ic" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[id] ?? ''}</svg>`; };

/** À gauche, les outils. À droite (side: 'right'), tout ce qui concerne les IA. */
export const ENVS: Env[] = [
  { id: 'maison', label: 'Vaultimate', icon: 'general', about: 'Ce qui t’attend, et tous les outils', views: [ { view: 'accueil', label: 'Accueil' }, { view: 'ateliers', label: 'Outils et réglages' } ] },
  { id: 'general', label: 'Projets', icon: 'space', about: 'Tes dossiers ouverts', views: [
    { view: 'espaces', label: 'Mes projets' }, { view: 'univers', label: 'Vue 3D' }, { view: 'features', label: 'Fonctionnalités', more: true }, { view: 'general', label: 'Chiffres', more: true } ] },
  { id: 'vault', label: 'Notes', icon: 'vault', about: 'Tes notes, leurs faits et leurs preuves', views: [
    { view: 'notes', label: 'Lire' }, { view: 'faits', label: 'Faits', sub: 'notes' }, { view: 'contexte', label: 'Ce que reçoit l\'IA', sub: 'notes' }, { view: 'conflits', label: 'Contradictions' }, { view: 'galaxie', label: 'Vue 3D' }, { view: 'command', label: 'Chiffres', more: true }, { view: 'analyse', label: 'Analyse', more: true }, { view: 'types', label: 'Types', hidden: true } ] },
  { id: 'projet', label: 'Projet', icon: 'projet', about: 'Tâches et planning', views: [
    { view: 'jour', label: 'Ma journée' }, { view: 'taches', label: 'Tâches' }, { view: 'avancement', label: 'Avancement' }, { view: 'frise', label: 'Frise' } ] },
  { id: 'methodes', label: 'Méthodes', icon: 'methodes', about: 'Comment tes IA travaillent, bloc par bloc', views: [] },
  { id: 'ide', label: 'Code', icon: 'ide', about: 'Le code, les branches, le travail des IA', views: [ { view: 'code', label: 'Fichiers et IA' }, { view: 'git', label: 'Dépôt git' }, { view: 'apercu', label: 'Vue d’ensemble', more: true }, { view: 'worktrees', label: 'Copies des IA', hidden: true }, { view: 'claims', label: 'Fichiers réservés', more: true }, { view: 'env', label: 'Variables', more: true } ] },
  { id: 'studio', label: 'Studio', icon: 'studio', about: 'Contenus, vidéos et affiches', views: [
    { view: 'video', label: 'Mes vidéos' }, { view: 'planche', label: 'Planche' }, { view: 'affiche', label: 'Affiche' }, { view: 'references', label: 'Références' }, { view: 'outils', label: 'Outils' }, { view: 'elements', label: 'Éléments', more: true } ] },
  { id: 'schema', label: 'Schémas', icon: 'schema', about: 'Base de données, classes, fonctionnel', views: [
    { view: 'diagrammes', label: 'Mes schémas' }, { view: 'galerie', label: 'Cartes' }, { view: 'etat', label: 'État actuel', more: true }, { view: 'opflux', label: 'Flux opérationnels', more: true } ] },
  { id: 'store', label: 'Modules', icon: 'store', about: 'Ajouter ou retirer un atelier', views: [ { view: 'plugins', label: 'Modules' } ] },
  { id: 'aide', label: 'Réglages', icon: 'reglages', about: 'Aide et autorisations', views: [
    { view: 'guide', label: 'Aide' }, { view: 'permissions', label: 'Autorisations' }, { view: 'rapport', label: 'Envoyer un retour', hidden: true } ] },
  { id: 'ia-direct', side: 'right', label: 'Activité', icon: 'direct', about: 'Ce que font les IA, et ce qu’elles se disent', views: [
    { view: 'flux', label: 'En direct' }, { view: 'ia', label: 'Vue 3D' }, { view: 'agents', label: 'Échanges', more: true }, { view: 'activite', label: 'Chiffres', more: true } ] },
  { id: 'ia-memoire', side: 'right', label: 'Mémoire', icon: 'vault', about: 'Ce que toutes tes IA savent de toi et de tes projets', views: [ { view: 'memoire', label: 'Mémoire' } ] },
  { id: 'ia-rapports', side: 'right', label: 'Rapports', icon: 'file', about: 'Comptes rendus des IA et décisions', views: [] },
  { id: 'ia-agents', side: 'right', label: 'Équipe', icon: 'agents', about: 'Les IA et sur quoi elles travaillent', views: [
    { view: 'travaux', label: 'Plans et travaux' }, { view: 'agent', label: 'Agent', more: true }, { view: 'missions', label: 'Missions', more: true } ] },
  { id: 'ia-reglages', side: 'right', label: 'Tes IA', icon: 'reglages', about: 'Ajouter une IA, droits, affectation, réveil', views: [
    { view: 'equipe', label: 'Mes IA' }, { view: 'connecteurs', label: 'Connexions' }, { view: 'vosoutils', label: 'Tes outils' } ] },
  { id: 'ia-store', side: 'right', label: 'IA sur ce PC', icon: 'store', about: 'Des IA qui tournent sur ce PC, et les outils pour les rendre performantes', views: [ { view: 'storeia', label: 'IA sur ce PC' } ] },
];
export const NO_SPACE: View[] = ['ateliers', 'command', 'conflits', 'equipe', 'memoire', 'vosoutils', 'storeia', 'travaux', 'plugins', 'accueil', 'espaces', 'connecteurs', 'guide', 'rapport'];
export const needsSpace = (v: View): boolean => !NO_SPACE.includes(v);
export const LABELS = Object.fromEntries(ENVS.flatMap((e) => e.views.map((v) => [v.view, v.label]))) as Record<View, string>;
export const envOf = (view: View): Env => ENVS.find((e) => e.views.some((v) => v.view === view)) ?? (ENVS.find((e) => e.id === 'general') as Env);

/** Ajoute la vue d'un plugin dans l'environnement voulu (appelé au démarrage pour chaque plugin enregistré). */
export function addPluginView(envId: string, pluginId: string, label: string): void {
  const e = ENVS.find((x) => x.id === envId) ?? (ENVS.find((x) => x.id === 'general') as Env); const view = `plug:${pluginId}` as View;
  // Le Studio s'ouvre sur « Mes vidéos » ; les contenus viennent juste après.
  if (!e.views.some((v) => v.view === view)) { if (envId === 'studio') e.views.splice(1, 0, { view, label }); else e.views.push({ view, label }); }
  (LABELS as Record<string, string>)[view] = label;
}

/** Les vues secondaires attendent derrière « Plus ». La vue courante reste toujours visible. */
export function shownViews(e: Env, current: string, all: boolean): { shown: EnvView[]; hidden: number } {
  const list = e.views.filter((v) => !v.sub && (!v.hidden || v.view === current)), keep = list.filter((v) => all || !v.more || v.view === current);
  // Les vues de base gardent toujours leur place ; les autres s'ajoutent à la suite, sans rien décaler.
  const late = (v: EnvView): boolean => !!v.more || !!v.hidden, shown = [...keep.filter((v) => !late(v)), ...keep.filter(late)];
  return { shown, hidden: list.length - shown.length };
}
