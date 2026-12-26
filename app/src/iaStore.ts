/** Store IA : des modèles d'IA à faire tourner sur son propre PC, rangés par spécialisation, et les outils qui les rendent performants.
 *  À part du Store des modules : ici rien n'est un module de Vaultimate, et rien n'est téléchargé sans analyse du PC d'abord.
 *  Chaque chiffre vient de la page officielle du projet (lue le jour de CHECKED) ou, quand elle n'en donne pas, est marqué « estimation » ;
 *  une taille que la page ne donne pas reste vide plutôt qu'inventée. Les chiffres varient d'un PC à l'autre : les verdicts sont prudents. */

export interface Gpu { name: string; vram_gb: number | null; vendor: string }
export interface Hardware { os: string; cpu: string; cores: number; ram_gb: number; disk_free_gb: number; disk_path: string; gpus: Gpu[] }

export type Cat = 'texte' | 'video' | 'image' | 'voix' | 'son' | '3d';
export const CATS: { id: Cat; label: string; about: string }[] = [
  { id: 'texte', label: 'Texte et code', about: 'Discuter, rédiger, résumer, programmer.' },
  { id: 'video', label: 'Vidéo', about: 'Créer des plans à partir d\'un texte ou d\'une image.' },
  { id: 'image', label: 'Image', about: 'Créer ou retoucher des images.' },
  { id: 'voix', label: 'Voix et écoute', about: 'Faire parler un texte, transcrire un enregistrement.' },
  { id: 'son', label: 'Musique', about: 'Composer des morceaux avec ou sans voix.' },
  { id: '3d', label: '3D', about: 'Créer des objets 3D utilisables dans le Studio.' },
];
export type Via = 'colibri' | 'comfyui' | 'direct';
export const VIA_LABEL: Record<Via, string> = { colibri: 'Colibri', comfyui: 'ComfyUI', direct: 'le projet lui-même' };

export interface ModelDef {
  id: string; label: string; cat: Cat; about: string; use: string;
  /** place sur le disque une fois téléchargé ; vide quand la page officielle ne la donne pas */
  disk_gb: number | null;
  /** « ram » : tourne dans la mémoire du PC. « gpu » : veut une carte graphique, avec repli possible. */
  need: 'ram' | 'gpu';
  /** need « ram » : mémoire minimale, et mémoire où il tourne à l'aise ; gpu_ok : mémoire de carte où il tient dessus */
  ram_min_gb?: number; ram_ok_gb?: number; vram_ok_gb?: number;
  /** need « gpu » : mémoire de carte minimale (avec déchargement vers la mémoire du PC) et confortable */
  gpu_min_gb?: number; gpu_ok_gb?: number;
  /** need « gpu » : mémoire du PC exigée en plus */
  sys_ram_gb?: number;
  /** need « gpu » : tourne aussi au processeur seul avec cette mémoire, plus lentement */
  cpu_ram_gb?: number;
  /** phrase du verdict « tient, mais » quand seule la carte minimale est atteinte */
  partial?: string;
  /** vitesse relevée par les auteurs, sur leur matériel */
  speed: string;
  via: Via; id_via?: string; url: string; license: string;
  basis: 'documentation' | 'estimation';
  /** point de licence à connaître avant d'installer */
  warn?: string; experimental?: boolean;
}
export interface ToolDef { id: string; label: string; about: string; why: string; url: string; license: string; kind: 'moteur' | 'serveur' | 'interface'; note?: string }

export const CHECKED = '2026-12-16';
const TERRITOIRE = 'Licence non valable dans l\'Union européenne, au Royaume-Uni et en Corée du Sud : à ne pas utiliser depuis ces pays.';
export const MODELS: ModelDef[] = [
  // — Texte et code (via Colibri : chiffres de son README)
  { id: 'bonsai-4b', label: 'Bonsai-2-4B', cat: 'texte', use: 'Réponses courtes, résumés, tri de notes', need: 'ram',
    about: 'Un tout petit modèle : il tient sur presque tous les PC et répond vite. Bon pour les tâches simples, moins pour raisonner longtemps.',
    disk_gb: 1.2, ram_min_gb: 3, ram_ok_gb: 4, speed: 'environ 35 à 39 mots par seconde au processeur seul, 110 avec Vulkan, 180 avec une carte NVIDIA',
    via: 'colibri', id_via: 'bonsai-4b', url: 'https://github.com/JustVugg/colibri', license: 'Voir la page du modèle', basis: 'documentation' },
  { id: 'qwen36-35b', label: 'Qwen3.6-35B-A3B', cat: 'texte', use: 'Rédaction, code léger, analyse de documents', need: 'ram',
    about: 'Un modèle de taille moyenne, nettement plus capable que le petit. Il n\'active qu\'une petite partie de ses réglages à chaque mot, ce qui le rend rapide pour sa taille.',
    disk_gb: 23, ram_min_gb: 10, ram_ok_gb: 20, vram_ok_gb: 8, speed: 'environ 6 mots par seconde au processeur seul, 30 avec une carte NVIDIA de 8 Go',
    via: 'colibri', id_via: 'qwen36-35b', url: 'https://github.com/JustVugg/colibri', license: 'Voir la page du modèle', basis: 'documentation' },
  { id: 'glm-5.2', label: 'GLM-5.2 (744 milliards)', cat: 'texte', use: 'Essai de très gros modèle, sans attente raisonnable', need: 'ram',
    about: 'Un modèle géant, lu depuis le disque pendant qu\'il répond. Il tourne sur un PC modeste mais très lentement : à réserver à la curiosité, pas au travail.',
    disk_gb: 429, ram_min_gb: 25, ram_ok_gb: 128, speed: 'environ 1,8 mot par seconde sur un PC de 128 Go de mémoire',
    via: 'colibri', id_via: 'glm-5.2', url: 'https://github.com/JustVugg/colibri', license: 'MIT', basis: 'documentation', experimental: true },
  // — Vidéo (via ComfyUI)
  { id: 'wan22-ti2v-5b', label: 'Wan2.2 TI2V-5B', cat: 'video', use: 'Vidéo à partir d\'un texte ou d\'une image, 720p à 24 images par seconde', need: 'gpu',
    about: 'Le plus léger des Wan2.2 : un seul modèle pour « texte vers vidéo » et « image vers vidéo ». Les auteurs visent une carte grand public de type RTX 4090 ; ComfyUI indique qu\'il peut tenir sur 8 Go en déchargeant une partie vers la mémoire du PC.',
    disk_gb: null, gpu_min_gb: 8, gpu_ok_gb: 24, partial: 'Tient grâce au déchargement vers la mémoire du PC : chaque plan prend beaucoup plus de temps.',
    speed: '5 secondes en 720p en moins de 9 minutes sur une carte grand public (annoncé par les auteurs)',
    via: 'comfyui', url: 'https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B', license: 'Apache 2.0', basis: 'documentation' },
  { id: 'wan22-t2v-a14b', label: 'Wan2.2 T2V-A14B', cat: 'video', use: 'Texte vers vidéo, meilleure qualité', need: 'gpu',
    about: 'La grande version « texte vers vidéo » : deux experts de 14 milliards qui se relaient. Il faut une version compressée (GGUF) pour qu\'il tienne sur une carte grand public.',
    disk_gb: null, gpu_min_gb: 8, gpu_ok_gb: 16, partial: 'Seule la version la plus compressée (environ 8 Go) tient : qualité en retrait et déchargement vers la mémoire du PC.',
    speed: 'non relevée par une source fiable',
    via: 'comfyui', url: 'https://huggingface.co/QuantStack/Wan2.2-T2V-A14B-GGUF', license: 'Apache 2.0', basis: 'documentation' },
  { id: 'wan22-i2v-a14b', label: 'Wan2.2 I2V-A14B', cat: 'video', use: 'Faire bouger une image, meilleure qualité', need: 'gpu',
    about: 'La grande version « image vers vidéo » : on part d\'une image (une affiche, un visuel de marque) et on obtient un plan animé. Mêmes besoins que la version texte.',
    disk_gb: null, gpu_min_gb: 8, gpu_ok_gb: 16, partial: 'Seule la version la plus compressée (environ 8 Go) tient : qualité en retrait et déchargement vers la mémoire du PC.',
    speed: 'non relevée par une source fiable',
    via: 'comfyui', url: 'https://huggingface.co/QuantStack/Wan2.2-I2V-A14B-GGUF', license: 'Apache 2.0', basis: 'documentation' },
  { id: 'hunyuanvideo-15', label: 'HunyuanVideo 1.5', cat: 'video', use: 'Vidéo réaliste, 8,3 milliards de paramètres', need: 'gpu',
    about: 'Un modèle de vidéo de Tencent, plus léger que le HunyuanVideo d\'origine. Il demande au moins 14 Go de carte avec la compression FP8 et le déchargement.',
    disk_gb: null, gpu_min_gb: 14, gpu_ok_gb: 24, partial: 'Tient avec la compression FP8 et le déchargement vers la mémoire du PC : lent.',
    speed: 'non relevée par une source fiable', warn: 'Un guide tiers indique que sa licence exclut l\'Union européenne, le Royaume-Uni et la Corée du Sud : à vérifier sur la page du modèle avant de l\'utiliser.',
    via: 'comfyui', url: 'https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5', license: 'Licence de l\'éditeur (pas libre)', basis: 'estimation' },
  { id: 'ltx-2', label: 'LTX-2', cat: 'video', use: 'Vidéo avec son synchronisé', need: 'gpu',
    about: 'Un modèle de vidéo qui produit aussi le son (voix, bruitages) en une seule passe. Il demande une carte de 16 Go et beaucoup de mémoire dans le PC.',
    disk_gb: null, gpu_min_gb: 16, gpu_ok_gb: 16, sys_ram_gb: 64, speed: 'non relevée par une source fiable',
    warn: 'Les besoins varient d\'une version à l\'autre (certaines sources parlent de 32 Go) : vérifie la page de la version choisie.',
    via: 'comfyui', url: 'https://ltx.io/blog/open-video-model-vram-requirements', license: 'Voir la page du modèle', basis: 'estimation' },
  // — Image
  { id: 'flux2-klein-4b', label: 'FLUX.2 [klein] 4B', cat: 'image', use: 'Images de qualité à partir d\'un texte, rapide', need: 'gpu',
    about: 'Le petit FLUX.2 : il tient sur une carte RTX 3090 ou 4070 et au-dessus. Sa grande sœur de 9 milliards de paramètres a une licence non commerciale : elle n\'est pas proposée ici.',
    disk_gb: null, gpu_min_gb: 13, gpu_ok_gb: 13, speed: 'non relevée par une source fiable',
    via: 'comfyui', url: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B', license: 'Apache 2.0', basis: 'documentation' },
  // — Voix et écoute
  { id: 'kokoro-82m', label: 'Kokoro-82M', cat: 'voix', use: 'Lire un texte à voix haute (voix off, essais de narration)', need: 'ram',
    about: 'Une voix de synthèse très petite, de bonne qualité, qui tourne sans carte graphique : 8 langues et 54 voix d\'après la page du modèle.',
    disk_gb: 0.35, ram_min_gb: 1, ram_ok_gb: 4, speed: 'rapide au processeur seul (estimation)',
    via: 'direct', url: 'https://huggingface.co/hexgrad/Kokoro-82M', license: 'Apache 2.0', basis: 'estimation' },
  { id: 'whisper-small', label: 'Whisper small', cat: 'voix', use: 'Transcrire un enregistrement, sous-titrer', need: 'gpu',
    about: 'La transcription d\'OpenAI, en version légère : correcte sur une voix claire, elle tourne même sans carte graphique.',
    disk_gb: null, gpu_min_gb: 2, gpu_ok_gb: 2, cpu_ram_gb: 2, speed: 'environ 4 fois plus rapide que le grand modèle (carte A100)',
    via: 'direct', url: 'https://github.com/openai/whisper', license: 'MIT', basis: 'documentation' },
  { id: 'whisper-turbo', label: 'Whisper turbo', cat: 'voix', use: 'Transcrire avec la meilleure précision pour sa vitesse', need: 'gpu',
    about: 'La version rapide du grand Whisper : presque aussi précise, environ 8 fois plus rapide. À préférer si le PC a une carte graphique de 6 Go.',
    disk_gb: null, gpu_min_gb: 6, gpu_ok_gb: 6, cpu_ram_gb: 6, speed: 'environ 8 fois plus rapide que le grand modèle (carte A100)',
    via: 'direct', url: 'https://github.com/openai/whisper', license: 'MIT', basis: 'documentation' },
  // — Musique
  { id: 'ace-step', label: 'ACE-Step', cat: 'son', use: 'Composer un morceau à partir de styles et de paroles', need: 'gpu',
    about: 'Un modèle de musique : on décrit un style et des paroles, il produit un morceau instrumental ou chanté, et sait aussi reprendre une partie ou changer des paroles.',
    disk_gb: null, gpu_min_gb: 8, gpu_ok_gb: 8, speed: '1 minute de musique en 4,7 s avec une RTX 3090, 26 s avec un MacBook M2 Max',
    via: 'direct', url: 'https://github.com/ace-step/ACE-Step', license: 'Apache 2.0', basis: 'documentation' },
  // — 3D
  { id: 'hunyuan3d-21', label: 'Hunyuan3D 2.1', cat: '3d', use: 'Objet 3D à partir d\'une image, avec ses textures', need: 'gpu',
    about: 'Crée un modèle 3D depuis une photo ou un visuel. Il faut 10 Go de carte pour la forme seule, 21 Go pour les textures seules et 29 Go pour les deux.',
    disk_gb: null, gpu_min_gb: 10, gpu_ok_gb: 29, partial: 'La forme seule tient (10 Go) ; les textures ou les deux ensemble demandent plus de mémoire de carte.',
    speed: 'non relevée par une source fiable', warn: TERRITOIRE + ' Au-delà d\'un million d\'utilisateurs mensuels, une licence séparée est exigée.',
    via: 'direct', url: 'https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1', license: 'Licence communautaire Tencent (pas libre)', basis: 'documentation' },
];
export const TOOLS: ToolDef[] = [
  { id: 'colibri', label: 'Colibri', kind: 'moteur', url: 'https://github.com/JustVugg/colibri', license: 'Apache 2.0',
    about: 'Un moteur qui fait tourner de gros modèles de texte sur un PC ordinaire en lisant ce qui ne tient pas en mémoire depuis le disque. Il analyse le PC, choisit la carte graphique (NVIDIA, AMD, Apple) ou le processeur, et propose un serveur local compatible avec les IA habituelles.',
    why: 'C\'est lui qui installe et règle les modèles de texte de ce Store.', note: 'Projet jeune (plateforme de recherche) : à suivre de près.' },
  { id: 'comfyui', label: 'ComfyUI', kind: 'interface', url: 'https://github.com/comfyanonymous/ComfyUI', license: 'GPL-3.0',
    about: 'Une interface par blocs pour faire tourner des modèles d\'images et de vidéos en local. Sa documentation fournit des montages prêts pour Wan2.2, et des extensions lisent les modèles compressés (GGUF).',
    why: 'C\'est lui qui fait tourner les modèles de vidéo et d\'image de ce Store.' },
  { id: 'ollama', label: 'Ollama', kind: 'serveur', url: 'https://ollama.com', license: 'MIT',
    about: 'Un programme simple pour télécharger et lancer des modèles de texte en local, avec un serveur sur ce PC (adresse 127.0.0.1:11434).',
    why: 'Le plus simple si tu as déjà un modèle qui te convient.' },
  { id: 'llamacpp', label: 'llama.cpp', kind: 'moteur', url: 'https://github.com/ggml-org/llama.cpp', license: 'MIT',
    about: 'Le moteur de référence pour faire tourner des modèles au format GGUF sur processeur et carte graphique, avec un serveur compatible OpenAI (llama-server).',
    why: 'La base sur laquelle s\'appuient beaucoup d\'autres outils.' },
];

export type Level = 'bien' | 'juste' | 'non';
export type Engine = 'cuda' | 'vulkan' | 'metal' | 'cpu';
export interface Verdict { level: Level; why: string; engine: Engine }
/** Marge de place gardée sur le disque en plus du modèle (fichiers temporaires, reprise de téléchargement). */
export const DISK_MARGIN_GB = 3;
const fmt = (n: number): string => String(Math.round(n * 10) / 10).replace('.', ',');

/** Le moteur qui tirera le meilleur de ce PC. Une carte Intel ordinaire ne vaut pas qu'on s'y fie : le processeur reste le choix sûr. */
export function engineFor(hw: Hardware): Engine {
  if (hw.gpus.some((g) => g.vendor === 'apple')) return 'metal';
  if (hw.gpus.some((g) => g.vendor === 'nvidia')) return 'cuda';
  if (hw.gpus.some((g) => g.vendor === 'amd')) return 'vulkan';
  return 'cpu';
}
const ENGINE_LABEL: Record<Engine, string> = { cuda: 'carte NVIDIA (CUDA)', vulkan: 'carte graphique (Vulkan)', metal: 'puce Apple (Metal)', cpu: 'processeur seul' };
export const engineLabel = (e: Engine): string => ENGINE_LABEL[e];

/** Mémoire de carte utilisable : la plus grande lue ; sur une puce Apple, la mémoire est partagée avec le PC. `null` : une carte est là mais sa mémoire n'a pas pu être lue. */
function vramOf(hw: Hardware): number | null {
  if (hw.gpus.some((g) => g.vendor === 'apple')) return hw.ram_gb;
  if (!hw.gpus.length) return 0;
  const known = hw.gpus.map((g) => g.vram_gb).filter((v): v is number => v !== null);
  return known.length ? Math.max(...known) : null;
}

/** Peut-on installer ce modèle ici ? Trois réponses : à l'aise, tient mais lent, ne tient pas (avec la raison). */
export function judge(m: ModelDef, hw: Hardware): Verdict {
  const engine = engineFor(hw), size = m.disk_gb, need = (size ?? 0) + DISK_MARGIN_GB;
  if (hw.ram_gb <= 0 || hw.disk_free_gb <= 0) return { level: 'non', why: 'Ce PC n\'a pas pu être analysé : réessaie.', engine };
  if (size !== null && hw.disk_free_gb < need) return { level: 'non', why: `Pas assez de place sur le disque : ${fmt(hw.disk_free_gb)} Go libres, ${fmt(need)} Go nécessaires (modèle ${fmt(size)} Go + ${DISK_MARGIN_GB} Go de marge).`, engine };
  const sizeNote = size === null ? ` La taille du téléchargement n'est pas annoncée par le projet : vérifie la place libre (${fmt(hw.disk_free_gb)} Go) avant de commencer.` : '';
  if (m.need === 'ram') {
    const min = m.ram_min_gb ?? 0, ok = m.ram_ok_gb ?? min;
    if (hw.ram_gb < min) return { level: 'non', why: `Pas assez de mémoire : ${fmt(hw.ram_gb)} Go, ${fmt(min)} Go au minimum.`, engine };
    const vram = vramOf(hw) ?? 0;
    if (hw.ram_gb >= ok || (m.vram_ok_gb !== undefined && vram >= m.vram_ok_gb && engine !== 'cpu')) {
      return { level: 'bien', why: (hw.ram_gb >= ok ? `Tient à l'aise : ${fmt(hw.ram_gb)} Go de mémoire (${fmt(ok)} Go suffisent).` : `Tient sur la carte graphique (${fmt(vram)} Go).`) + sizeNote, engine };
    }
    return { level: 'juste', why: `Tient, mais lent : ${fmt(hw.ram_gb)} Go de mémoire, ${fmt(ok)} Go pour être à l'aise. Ferme les autres applications pendant l'usage.` + sizeNote, engine };
  }
  const min = m.gpu_min_gb ?? 0, ok = m.gpu_ok_gb ?? min;
  if (m.sys_ram_gb !== undefined && hw.ram_gb < m.sys_ram_gb) return { level: 'non', why: `Pas assez de mémoire dans le PC : ${fmt(hw.ram_gb)} Go, ${fmt(m.sys_ram_gb)} Go demandés en plus de la carte.`, engine };
  const vram = vramOf(hw);
  if (vram === null) return { level: 'juste', why: `Une carte graphique est là mais sa mémoire n'a pas pu être lue : il en faut ${fmt(min)} Go au minimum (${fmt(ok)} Go à l'aise). Vérifie-la avant d'installer.` + sizeNote, engine };
  if (vram >= ok) return { level: 'bien', why: `Tient sur la carte graphique : ${fmt(vram)} Go, ${fmt(ok)} Go suffisent.` + sizeNote, engine };
  if (vram >= min) return { level: 'juste', why: (m.partial ?? 'Tient, mais lent : une partie du modèle passe par la mémoire du PC.') + ` Carte : ${fmt(vram)} Go, ${fmt(ok)} Go pour être à l'aise.` + sizeNote, engine };
  if (m.cpu_ram_gb !== undefined && hw.ram_gb >= m.cpu_ram_gb) return { level: 'juste', why: `Pas de carte assez grande (${fmt(vram)} Go) : il tournera au processeur seul, bien plus lentement.` + sizeNote, engine };
  return { level: 'non', why: vram === 0 ? `Il faut une carte graphique d'au moins ${fmt(min)} Go : aucune carte dédiée n'est détectée sur ce PC.` : `Carte graphique trop juste : ${fmt(vram)} Go, ${fmt(min)} Go au minimum.`, engine };
}
export const LEVEL_LABEL: Record<Level, string> = { bien: 'Tient bien', juste: 'Tient, mais lent', non: 'Ne tient pas' };

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export type Scan = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; hw: Hardware };

function pcCard(s: Scan): string {
  if (s.state === 'loading') return '<section class="ias-pc"><b>Analyse de ce PC…</b><span>Mémoire, disque, processeur et carte graphique. Rien n\'est installé ni écrit.</span></section>';
  if (s.state === 'error') return `<section class="ias-pc"><b>Analyse impossible</b><span>${esc(s.message)}</span><button class="btn" data-ias="scan">Réessayer</button></section>`;
  const h = s.hw, gpu = h.gpus.length ? h.gpus.map((g) => `${esc(g.name)}${g.vram_gb ? ` (${fmt(g.vram_gb)} Go)` : ''}`).join(', ') : 'aucune carte dédiée détectée';
  return `<section class="ias-pc"><div class="ias-pc-h"><b>Ton PC</b><button class="btn" data-ias="scan">Analyser à nouveau</button></div>
    <dl><div><dt>Mémoire</dt><dd>${fmt(h.ram_gb)} Go</dd></div><div><dt>Place libre</dt><dd>${fmt(h.disk_free_gb)} Go</dd></div><div><dt>Processeur</dt><dd>${esc(h.cpu)} · ${h.cores} cœurs</dd></div><div><dt>Carte graphique</dt><dd>${gpu}</dd></div><div><dt>Moteur conseillé</dt><dd>${engineLabel(engineFor(h))}</dd></div></dl></section>`;
}
function modelCard(m: ModelDef, s: Scan): string {
  const v = s.state === 'ok' ? judge(m, s.hw) : null;
  const badge = v ? `<span class="ias-v ias-${v.level}">${LEVEL_LABEL[v.level]}</span>` : '<span class="ias-v">Analyse en cours</span>';
  const no = !v || v.level === 'non';
  const need = m.need === 'ram'
    ? `mémoire : ${fmt(m.ram_min_gb ?? 0)} Go minimum, ${fmt(m.ram_ok_gb ?? 0)} Go à l'aise`
    : `carte graphique : ${fmt(m.gpu_min_gb ?? 0)} Go minimum${m.gpu_ok_gb && m.gpu_ok_gb !== m.gpu_min_gb ? `, ${fmt(m.gpu_ok_gb)} Go à l'aise` : ''}${m.sys_ram_gb ? ` · mémoire du PC : ${fmt(m.sys_ram_gb)} Go` : ''}`;
  return `<article class="plg ias-m${v ? ` ias-${v.level}` : ''}" data-cat="${m.cat}"><div class="plg-h"><div><b>${esc(m.label)}</b><span>${esc(m.use)}</span></div></div>
    ${badge}<p>${esc(m.about)}</p>${v ? `<p class="ias-why">${esc(v.why)}</p>` : ''}${m.warn ? `<p class="ias-warn">⚠ ${esc(m.warn)}</p>` : ''}
    <small>Disque : ${m.disk_gb === null ? 'taille non annoncée' : `${fmt(m.disk_gb)} Go`} · ${need}${m.experimental ? ' · expérimental' : ''}</small>
    <small>Vitesse : ${esc(m.speed)}. Elle varie selon le PC.</small>
    <small>Licence : ${esc(m.license)} · s'installe avec ${esc(VIA_LABEL[m.via])} · chiffres : ${m.basis === 'documentation' ? 'page officielle' : 'estimation'} · <a href="${esc(m.url)}" target="_blank" rel="noopener">fiche</a></small>
    <button class="btn fill" data-ias="install" data-id="${esc(m.id)}" disabled title="${no ? 'Ce PC ne peut pas le faire tourner' : 'L\'installation guidée n\'est pas encore disponible'}">${no ? 'Installer' : 'Installer · bientôt'}</button></article>`;
}
function toolCard(t: ToolDef): string {
  const kind = t.kind === 'moteur' ? 'Moteur' : t.kind === 'interface' ? 'Interface' : 'Serveur local';
  return `<article class="plg"><div class="plg-h"><div><b>${esc(t.label)}</b><span>${kind} · licence ${esc(t.license)}</span></div></div>
    <p>${esc(t.about)}</p><p class="ias-why">${esc(t.why)}</p>${t.note ? `<small>${esc(t.note)}</small>` : ''}
    <a class="btn" href="${esc(t.url)}" target="_blank" rel="noopener">Page du projet</a></article>`;
}
/** Tout l'écran du Store IA. `cat` : la spécialisation affichée, ou « tout ». */
export function iaStoreHtml(s: Scan, cat: Cat | 'tout' = 'tout'): string {
  const chip = (id: string, label: string, n: number): string => `<button class="ias-chip${cat === id ? ' on' : ''}" data-ias="cat" data-id="${id}" aria-pressed="${cat === id}">${esc(label)} <i>${n}</i></button>`;
  const chips = `<div class="ias-chips">${chip('tout', 'Tout', MODELS.length)}${CATS.map((c) => chip(c.id, c.label, MODELS.filter((m) => m.cat === c.id).length)).join('')}</div>`;
  const shown = CATS.filter((c) => cat === 'tout' || c.id === cat);
  const sections = shown.map((c) => `<div class="cap">${esc(c.label)} · ${esc(c.about)}</div><div class="plgs">${MODELS.filter((m) => m.cat === c.id).map((m) => modelCard(m, s)).join('')}</div>`).join('');
  return `<div class="cmd"><div class="fhead"><div><div class="cap">Des IA qui tournent sur ton PC · rien ne part sur Internet quand tu les utilises</div><div class="h1" style="font-size:34px">IA sur ce PC</div></div></div>
    ${pcCard(s)}
    <div class="cap">Modèles par spécialisation</div>${chips}${sections}
    <div class="cap">Outils pour avoir des IA locales performantes</div><div class="plgs">${TOOLS.map(toolCard).join('')}</div>
    <small class="ias-src">Chiffres relevés sur les pages officielles des projets le ${CHECKED} ; les vitesses dépendent du matériel de chacun. Une taille absente n'est pas annoncée par le projet.</small></div>`;
}
