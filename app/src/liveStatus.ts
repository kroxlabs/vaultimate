/** « Suivre l'IA » : ce qu'elle fait, en mots simples, et le choix de la suivre à l'écran. Pur (sauf la mémoire du choix). */
export interface Live { by: string; tool: string; at: number; done: boolean }
export const LIVE_TEXT: Record<string, string> = {
  video_list: 'regarde les vidéos', video_library: 'range les vidéos', video_read: 'lit le montage', video_edit: 'construit le montage', video_captions: 'écrit les sous-titres',
  video_view: 'regarde le rendu', video_sheet: 'vérifie les images', video_listen: 'écoute le son', video_measures: 'mesure le montage', video_check: 'vérifie le montage',
  audio_tempo: 'cherche le rythme', motion_guide: 'relit un guide de motion design', motion_compare: 'compare deux mouvements', storyboard_set: 'remplit la planche', storyboard_read: 'relit la planche', character_list: 'liste les personnages', character_talk: 'fait parler un personnage', video_from_script: 'monte un film à partir du script', video_transcribe: 'transcrit la parole en local', voice_say: 'fait une voix off locale', voice_list: 'liste les voix installées', music_make: 'compose une musique de fond', rush_check: 'contrôle un rush', rush_proxy: 'prépare un proxy léger', video_platform_check: 'vérifie le film pour le réseau visé', video_cover: 'compose une couverture', studio_install_check: 'lance l\u2019auto-test du Studio', attachment_read: 'lit un fichier joint', model_check: 'contrôle le modèle 3D', model_import: 'range un modèle 3D dans le Studio', sfx_make: 'fabrique un bruitage', reference_text: 'lit le texte d’une image', audio_inspect: 'analyse le son', video_derush: 'dérushe le plan', production_chain: 'relit la chaîne de production', model_pick: 'choisit un modèle', idea_bank: 'range une idée', character: 'tient une fiche personnage', research: 'range une recherche', render_job: 'prépare un rendu payant', photo_animate: 'anime des photos', photo_parallax: 'superpose des couches en parallaxe', photo_cutout: 'détoure une image', media_quality: 'mesure la qualité d’un média', media_sync: 'cale deux prises par le son', video_reframe: 'recadre un plan',
  video_sources: 'cherche ses sources', media_source: 'note la source d’un média', reference_analyse: 'étudie une référence', reference_add: 'range une référence', reference_list: 'lit les références', reference_look: 'regarde une référence', reference_style: 'écrit un style', video_compare: 'compare deux films',
  video_variant: 'prépare une variante', video_version: 'gère les versions', marker_list: 'lit tes remarques', marker_reply: 'répond à tes remarques',
};
const STALE = 90_000;
export function liveLine(l: Live | null, now: number): string {
  if (!l || now - l.at > STALE) return '';
  const what = LIVE_TEXT[l.tool] ?? 'travaille';
  return l.done ? `${l.by} : dernière action, ${what}.` : `${l.by} ${what}…`;
}
export const followKey = 'vh-follow';
export const readFollow = (): boolean => { try { return localStorage.getItem(followKey) !== '0'; } catch { return true; } };
export const writeFollow = (on: boolean): void => { try { localStorage.setItem(followKey, on ? '1' : '0'); } catch { /* stockage plein ou interdit */ } };
