/** Fiche d'un outil : ce qu'il donne aux IA, sur quel espace, ce qui demande un humain.
 *  Les droits, le journal et la liste des outils la lisent. Pur : sans import ni DOM. */
export interface Capability { id: string; label: string; tools: string[] }
export interface ToolSpace { kind: 'none' | 'part' | 'own'; visibility: 'internal' | 'visible' }
export interface ToolCard {
  id: string; label: string; about: string;
  space: ToolSpace;
  /** Outils donnés aux IA, rangés selon le droit qu'ils demandent. */
  read: string[]; propose: string[]; write: string[];
  /** Outils sans trace au journal de l'outil (ils portent sur l'espace ouvert, pas sur le travail de l'outil). */
  unlogged: string[];
  needsHuman: string[];
  /** Capacités qu'il sait faire, et celles qu'il demande à d'autres. */
  capabilities: Capability[]; asks: string[];
  screens: string[];
}

export const STUDIO: ToolCard = {
  id: 'studio', label: 'Studio montage', about: 'Vidéos, affiches, éléments et contenus',
  // Interne : la structure du dossier doit rester fixe, l'application la crée et la protège.
  space: { kind: 'own', visibility: 'internal' },
  read: ['media_quality', 'media_sync', 'model_check', 'production_chain', 'storyboard_read', 'studio_check', 'studio_install_check', 'rush_check', 'video_transcribe', 'voice_list', 'video_platform_check', 'character_list', 'da_list', 'addon_list', 'consignes_read', 'motion_guide', 'motion_compare', 'video_list', 'video_read', 'video_measures', 'video_check', 'video_view', 'video_listen', 'video_sheet', 'video_sources', 'video_compare', 'video_deliver', 'audio_tempo', 'audio_inspect', 'reference_text', 'reference_list', 'reference_look', 'poster_list', 'poster_read', 'poster_view', 'poster_diff', 'poster_measures', 'poster_check', 'marker_list', 'element_list', 'element_read', 'element_export', 'template_list', 'template_render', 'content_list', 'style_report', 'publish_read', 'campaign_list', 'marketing_inbox', 'marketing_report'],
  propose: ['video_library', 'storyboard_set', 'addon_propose', 'da_save', 'consignes_set', 'video_edit', 'video_from_script', 'video_cover', 'character_talk', 'video_derush', 'video_reframe', 'video_captions', 'video_version', 'video_variant', 'sfx_make', 'reference_analyse', 'reference_add', 'reference_style', 'poster_propose', 'marker_reply', 'publish_prepare', 'content_add', 'content_ideas_request'],
  write: ['photo_animate', 'photo_parallax', 'photo_cutout', 'model_import', 'render_job', 'research', 'idea_bank', 'character', 'model_pick', 'tool_run', 'media_source', 'element_save', 'element_import', 'template_save', 'content_update', 'content_metrics', 'content_link', 'campaign_set'],
  unlogged: ['element_list', 'element_read', 'element_export', 'element_save', 'element_import', 'template_list', 'template_render', 'template_save', 'content_list', 'content_add', 'content_update', 'content_metrics', 'content_link', 'content_ideas_request', 'campaign_list', 'campaign_set', 'marketing_inbox', 'marketing_report', 'style_report', 'publish_prepare', 'publish_read'],
  needsHuman: ['Exporter un film ou une affiche', 'Publier', 'Installer un outil'],
  capabilities: [
    { id: 'montage', label: 'Monter un film', tools: ['video_library', 'video_edit', 'video_derush', 'video_captions', 'video_version', 'video_variant', 'sfx_make', 'media_source'] },
    { id: 'recadrage', label: 'Recadrer un plan large', tools: ['video_reframe'] },
    { id: 'photos', label: 'Animer des photos', tools: ['photo_animate', 'photo_parallax', 'photo_cutout', 'media_quality', 'media_sync'] },
    { id: 'modeles3d', label: 'Recevoir et contrôler un modèle 3D', tools: ['model_check', 'model_import'] },
    { id: 'rendus', label: 'Encadrer les rendus payants', tools: ['render_job'] },
    { id: 'recherche', label: 'Ranger la recherche', tools: ['research'] },
    { id: 'methode', label: 'Suivre la méthode', tools: ['production_chain', 'storyboard_set', 'storyboard_read', 'model_pick', 'idea_bank', 'character'] },
    { id: 'relecture', label: 'Relire un film', tools: ['video_view', 'video_sheet', 'video_listen', 'video_check', 'video_measures', 'marker_reply'] },
    { id: 'affiche', label: 'Créer une affiche', tools: ['poster_propose', 'poster_view', 'poster_check'] },
    { id: 'contenus', label: 'Préparer les contenus', tools: ['content_add', 'content_update', 'publish_prepare'] },
  ],
  asks: ['script', 'voix-off'],
  screens: ['plug:marketing', 'planche', 'video', 'affiche', 'references', 'outils', 'elements'],
};

export const CARDS: ToolCard[] = [STUDIO];
export const toolsOf = (c: ToolCard): string[] => [...c.read, ...c.propose, ...c.write];
export const cardOfTool = (name: string): ToolCard | undefined => CARDS.find((c) => toolsOf(c).includes(name));
export const loggedTools = (c: ToolCard): string[] => toolsOf(c).filter((t) => !c.unlogged.includes(t));
