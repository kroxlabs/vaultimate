/** Écran Vidéo : un seul écran (bibliothèque, aperçu, réglages, pistes). L'élément est gardé d'un rendu à l'autre. */
import { t as say } from './i18n';
import { readStore } from './disk';
import { toast } from './toast';
import { BACKDROPS, CANVAS_H, CANVAS_W, CLIP_FPS, EXPRESSIONS, POSES, PRESETS, assignCharacters, backdropOf, clipFrames, drawFrame, isBlinking, mouthLevel, presetOf, type CharacterSpec, type Expression, type Pose } from './charArt';
import { drawCover, platformOf, platformText } from './platforms';
import { parseScript, scriptToVideo, type Script } from './scriptImport';
import { chunkRanges, summarizeRushes, type RushReport } from './rushes';
import { compareFilms, comparisonText, listVersions, saveVersion, versionLine, type Version } from './videoVersions';
import { loadFilms, saveFilms, storeIO } from './videoStore';
import { AUDIO_RULES, checkVideo, videoCheckText, videoRules } from './videoCheck';
import { listenText, parseListen } from './videoListen';
import { measureVideo } from './videoMeasure';
import { frameCaption, planFrame } from './videoView';
import { planSheet, sheetCaption } from './videoSheet';
import { familyOf, familyText, makeVariant } from './videoVariant';
import { makeSnap, type Snap } from './editLink';
import { REF_FILE, analyseRef, compareRef, ocrText, ocrTimes, parseRefs, putRef, refText, serializeRefs, type RefLook, type RefProbe, type RefSheet } from './reference';
import { REFS_FILE, addRef, findRef, libraryText, parseLibrary, removeRef, saveStyle, serializeLibrary } from './refs';
import { PROV_FILE, parseSources, serializeSources, setSource, sourceLines, sourcesText, type Source, type SourceLine } from './mediaSource';
import { askOrigins } from './declareDialog';
import type { BriefLike } from './posterCheck';
import { motionText, type MotionCompared } from './motionCompare';
import { hearText, type Heard } from './audioHear';
import { humanSaid, spentText, waitingJobs, type Rendus } from './rendus';
import { REFRAME_TOOLS, planReframe, reframeOps, reframeText, window as reframeWindow } from './reframe';
import { QUALITY_TOOLS, qualityText, syncText, type QualityScan, type SyncScan } from './quality';
import { PHOTO_TOOLS, type CutoutDone, type ModelImported, cutoutText, modelImportText, parseCutout, parseLayers, parseModelImport, parallaxOps, parsePhotos, planPhotos } from './photo';
import { RENDUS_FILE, RENDU_TOOLS, generatedMark, parseRendus, renduTool, serializeRendus } from './rendus';
import { RESEARCH_FILE, RESEARCH_TOOLS, parseResearch, researchTool, serializeResearch } from './recherche';
import { ATELIER_FILE, ATELIER_TOOLS, atelierTool, parseAtelier, serializeAtelier } from './atelier';
import { derushOps, derushText, isFiller, planDerush, verifyPlan, type Plan, type Seg } from './derush';
import { mediaFolders, type MediaInfo } from './mediaList';
import { addFolder, applyChanges, blankLibrary, changeText, filmLines, findFilm, isLast, lastDropped, LIBRARY_FILE, LIBRARY_TOOL, libraryTool as filmLibraryTool, parseLibrary as parseFilmLibrary, restoreLibrary, serializeLibrary as serializeFilmLibrary, snapshotLibrary, type Change, type Library, type Undo } from './filmLibrary';
import { FilmHome } from './filmHomeCtl';
import { cutLines, cutsHtml, cutsOf, restoreCut } from './cuts';
import { draftsFor, filmNameOf, fitFor, formatFor, type DroppedMedia } from './depot';
import { plainText } from './videoCaptions';
import { filmWords, sentences, type TranscriptResult, type TranscriptWord } from './transcript';
import { filmThumb } from './filmThumb';
import { shortHash, type ToolMeta } from './studioJournal';
import { findMark, markersText } from './studioMarks';
import { parseTempo, SFX_HELP, SFX_KINDS, tempoText } from './tempo';
import { isBanned, refusal, setBans } from './bans';
import { activeDa, bansOf, daList } from './da';
import { gestureHtml, gestureText, type Gesture } from './gesture';
import { liveLine, readFollow, writeFollow, type Live } from './liveStatus';
import { cssFamily, ease, elementDefaults, enterOf, findElement, library as elementLibrary, type SonSpec, type TexteSpec, type VerreSpec } from './elements';
import { clearSeqs, drawBlock, drawCaptionBand, drawText, drawWordSprites, loadStudioFonts, setPic, setSeq } from './videoDraw';
import { wordAnimOf } from './textAnim';
import { mountElements } from './elementStage';
import { frameCount, isStill, layerRect, seqKey } from './scene3d';
import { beatFxAt, gradeSvg, grainAlpha, VIGNETTE_FROM, vignetteAlpha } from './videoPreview';
import { ANIM_FPS } from './textAnim';
import type { Rig } from './scene3dView';
import { inspectModel, modelReportText } from './modelCheck';
import { canvasPngBytes, pool } from './canvasPng';
import { addBlock, addMark, elementWarnings, ANIMS, ANIM_S, zoomScale, cleanTag, cutRange, freeTag, fromModel, fromTemplate, keepRange, kindOf, MODELS, motionAt, motionKeys, motionName, MOTIONS, ofTrack, parseTemplates, pasteBlock, reflow, removeBlock, renderSpec, reorder, slideshow, splitBlock, STYLES, total, toTemplate, TRANSITIONS, VFORMATS, videoTool, type Anim, type Block, type Drawn, type Mark, type Template, type Track, type Video, REF_TOOLS } from './video';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
interface Media { path: string; size: number }
interface Doc { /** où chaque film est rangé ; `locked` : fichier abîmé, rien ne sera écrit par-dessus */ library: Library; locked?: boolean; /** ce qu'une IA vient de ranger */ filed: { by: string; undo: Undo } | null; /** journal des rendus payants (lu à l'ouverture de l'onglet Rendus) */ rendus?: Rendus | null; /** vrai quand le dossier du Studio est lu (films, médias) */ ready?: boolean; root: string; disk: boolean; sources: Source[] | null; refs: RefSheet[] | null; videos: Video[]; versions: Version[]; versionsOf: string; saved: Map<string, string>; timer?: ReturnType<typeof setTimeout>; writing: Promise<void>; sel: string; block: string; t: number; undo: string[]; redo: string[]; loading: Promise<void> | null; media: Media[]; mediaInfo?: MediaInfo; ai: Gesture | null; error: string; templates: Template[]; range: { a: number; b: number } | null; mark: string; picked: string[] | null }

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const svg = (d: string): string => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  play: svg('<path d="M7 4l13 8-13 8z"/>'), pause: svg('<path d="M8 5v14M16 5v14"/>'),
  cut: svg('<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.5L20 18M8.5 16.5L20 6"/>'),
  split: svg('<path d="M12 3v18M4 8h4v8H4zM16 8h4v8h-4z"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11"/><path d="M5 15H4V4h11v1"/>'),
  paste: svg('<path d="M9 4h6v4H9zM8 6H5v15h14V6h-3"/>'),
  dup: svg('<rect x="4" y="4" width="12" height="12"/><path d="M20 8v12H8M10 7v6M7 10h6"/>'),
  trash: svg('<path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13"/>'),
  undo: svg('<path d="M9 7L4 12l5 5M4 12h10a6 6 0 016 6"/>'), redo: svg('<path d="M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6"/>'),
};
const TRACKS: [Track, string][] = [['texte', 'Texte'], ['video', 'Vidéo'], ['son', 'Son']];
const SWATCHES = ['#ffffff', '#0a0a0a', '#ffd43b', '#ff7a1a', '#e5484d', '#2f9e44', '#2563eb', '#f4f1ea'];
const clock = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const POP_S = 0.3;
/** Réglages du son du film, en mots simples (ce sont les mêmes que `video_edit {op:'film'}`). */
export const LOUD_CHOICES = [['', 'Tel quel'], ['-14', 'Réseaux sociaux (conseillé)'], ['-16', 'Un peu plus doux'], ['-23', 'Très doux']] as const;
export const DEPTH_CHOICES = [['5', 'Un peu'], ['9', 'Normal'], ['15', 'Beaucoup']] as const;
export function soundPanel(v: Video): string {
  const sounds = ofTrack(v, 'son'), dk = v.ducking;
  const opt = (value: string, label: string, on: boolean): string => `<option value="${esc(value)}"${on ? ' selected' : ''}>${esc(label)}</option>`;
  const loud = v.loudness ? String(v.loudness.lufs) : '';
  return `<label>Niveau à l’export<select data-vd-prop="snd-loud">${LOUD_CHOICES.map(([id, l]) => opt(id, l, loud === id)).join('')}${v.loudness && !LOUD_CHOICES.some(([id]) => id === loud) ? opt(loud, `Sur mesure (${loud})`, true) : ''}</select></label>
    <label class="vd-check"><input type="checkbox" data-vd-prop="snd-duck"${v.duck ? ' checked' : ''}> Baisser la musique quand un plan parle</label>
    ${sounds.length > 1 ? `<label>Voix off (les autres sons baissent quand elle parle)<select data-vd-prop="snd-voice">${opt('', 'Aucune', !dk)}${sounds.map((s) => opt(s.tag, `#${s.tag}`, dk?.voice === s.tag)).join('')}</select></label>${dk ? `<label>De combien<select data-vd-prop="snd-depth">${DEPTH_CHOICES.map(([id, l]) => opt(id, l, String(dk.depth) === id)).join('')}${DEPTH_CHOICES.some(([id]) => id === String(dk.depth)) ? '' : opt(String(dk.depth), 'Sur mesure', true)}</select></label>` : ''}` : ''}`;
}
export function setSound(v: Video, prop: string, el: { value: string; checked?: boolean }): void {
  if (prop === 'snd-loud') { if (el.value) v.loudness = { lufs: Number(el.value), peak: v.loudness?.peak ?? -1 }; else delete v.loudness; }
  else if (prop === 'snd-duck') { if (el.checked) v.duck = true; else delete v.duck; }
  else if (prop === 'snd-voice') { if (el.value) v.ducking = { depth: 9, attack: 0.05, release: 0.5, lift: 0, ...(v.ducking ?? {}), voice: el.value }; else delete v.ducking; }
  else if (prop === 'snd-depth' && v.ducking) v.ducking = { ...v.ducking, depth: Number(el.value) };
}

/** Place gardée pour les images des scènes 3D déjà rendues (réserve d'export) : au-delà, les plus anciennes sont effacées. */
const SEQ_CACHE_BYTES = 3_000_000_000;
const bytesToBase64 = (b: Uint8Array): string => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
export class VideoEditor {
  readonly element = document.createElement('div');
  private docs = new Map<string, Doc>();
  private doc: Doc | null = null;
  private tab: 'media' | 'text' | 'anims' | 'models' | 'versions' | 'rendus' = 'models';
  /** Le tiroir de gauche et les réglages du film : fermés, pour laisser la place à l'aperçu et aux pistes. */
  private panel = false;
  private filmPanel = false;
  private exportMenu = false;
  private openFolders = new Set<string>();
  private openTab(tab: VideoEditor['tab']): void { this.tab = tab; this.panel = true; }
  /** Outil ciseaux : glisser n'importe où sur les pistes surligne un passage (sinon, seulement sur la règle et le vide). */
  private cutting = false;
  private pick: { from: number; x: number; moved: boolean } | null = null;
  private clipboard: Block | null = null;
  private drag: { id: string; mode: 'move' | 'start' | 'end'; x: number; orig: Block; before: string; moved: boolean } | null = null;
  private playing = false;
  /** Suivre l'IA : le montage se place là où elle travaille ; on voit ce qu'elle fait. */
  follow = readFollow();
  private live: Live | null = null;
  /** Blocs que l'IA vient d'ajouter ou changer : ils arrivent un à un au prochain dessin, une seule fois. */
  private arrive = new Map<string, number>();
  private raf = 0;
  /** Vrai : « Mes vidéos ». Faux : le montage du film choisi. */
  private home = true;
  private films: FilmHome;
  private busy = '';
  private t0 = 0;
  private els = new Map<string, HTMLVideoElement | HTMLAudioElement | HTMLImageElement>();
  private durations = new Map<string, { duration: number; audio: boolean }>();
  private rendering = false;
  private percent = 0;

  /** Montre « Chargement… » puis « Terminé » pendant un travail long (branché sur l'indicateur général par main.ts). */
  work: <T>(task: () => Promise<T>) => Promise<T> = (task) => task();
  constructor(private invoke: Invoke | undefined, private fileUrl: (path: string) => string, private putBytes?: (cmd: string, bytes: ArrayBuffer, headers: Record<string, string>) => Promise<unknown>) {
    this.element.className = 'vd';
    this.element.tabIndex = -1;
    this.element.addEventListener('click', (e) => this.onClick(e));
    this.element.addEventListener('change', (e) => this.onChange(e));
    this.element.addEventListener('keydown', (e) => this.onKey(e));
    this.element.addEventListener('pointerdown', (e) => this.onDown(e));
    this.element.addEventListener('pointermove', (e) => this.onMove(e));
    this.element.addEventListener('pointerup', () => this.onUp());
    this.element.addEventListener('pointercancel', () => this.onUp());
    this.element.addEventListener('dragover', (e) => { if (!this.home && e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
    this.element.addEventListener('drop', (e) => { const files = [...(e.dataTransfer?.files ?? [])]; if (this.home || !files.length) return; e.preventDefault(); void this.dropFiles(files); });
    this.films = new FilmHome(this.element, {
      library: () => this.doc?.library ?? blankLibrary(), videos: () => this.doc?.videos ?? [],
      view: () => ({ error: this.doc?.error ?? '', templates: this.doc?.templates ?? [], busy: this.busy, filed: this.doc?.filed ? `${this.doc.filed.by} : ${this.doc.filed.undo.text}.` : '' }),
      thumb: (id) => this.thumb(id), open: (id) => this.openFilm(id), create: (model) => this.newVideo(model), importFiles: () => void this.importFiles(), drop: (files) => void this.dropFiles(files),
      change: (list) => this.fileFilms(list), addFolder: (name) => { const d = this.doc; if (d && this.canFile(d)) { addFolder(d.library, name); this.saveLibrary(d); } this.draw(); },
      filed: (keep) => { const d = this.doc, f = d?.filed; if (!d || !f) return; if (keep) { d.filed = null; this.draw(); } else this.unfile(d, f.undo); },
    });
    new ResizeObserver(() => { this.paint(); this.placeHead(); this.placeRange(); }).observe(this.element);
  }

  /* ---------- chargement et enregistrement ---------- */
  private open(root: string, disk: boolean): Doc {
    let d = this.docs.get(root);
    if (!d) { d = { library: blankLibrary(), filed: null, root, disk, sources: null, refs: null, videos: [], versions: [], versionsOf: '', saved: new Map(), writing: Promise.resolve(), sel: '', block: '', t: 0, undo: [], redo: [], loading: null, media: [], ai: null, error: '', templates: [], range: null, mark: '', picked: null }; this.docs.set(root, d); }
    if (!d.loading) {
      const doc = d;
      doc.loading = (async () => {
        if (!doc.disk || !this.invoke) return;
        try {
          await this.invoke('studio_init', { root });
          const films = await loadFilms(storeIO(this.invoke, root));
          doc.videos = films.videos; doc.saved = films.saved;
          if (films.skipped.length) toast(false, `Film illisible, laissé tel quel : ${films.skipped.join(', ')}`);
          doc.sel = doc.videos[0]?.id ?? '';
          await readStore(this.invoke, root, LIBRARY_FILE).then((t) => { doc.library = parseFilmLibrary(t); }, () => { doc.locked = true; toast(false, 'Le rangement de tes vidéos est illisible : tes films sont intacts, mais rien ne sera rangé.'); });
          doc.templates = parseTemplates(await readStore(this.invoke, root, 'video-models.json'));
        } catch (e) { doc.error = `Ouverture du studio impossible : ${String(e)}`; return; }
        // La liste des médias peut échouer sans mettre les montages en danger.
        await this.listMedia(doc).catch((e) => toast(false, `Médias illisibles : ${String(e)}`));
        // Les polices du dossier polices/ (et l'ancien marque/polices) servent aux textes des éléments : lues sur le disque, jamais téléchargées.
        void loadStudioFonts(this.invoke, root).then((f) => { if (f.length && this.doc === doc) this.paint(); }).catch(() => undefined);
      })().finally(() => { doc.ready = true; if (this.doc === doc) this.element.removeAttribute('data-loading'); });
    }
    return d;
  }
  private async listMedia(d: Doc): Promise<void> {
    if (!d.disk || !this.invoke) return;
    const l = (await this.invoke('studio_files', { root: d.root })) as { files: Media[]; total: number; truncated: boolean; capped: boolean; folders: { dir: string; count: number }[] } | null;
    d.media = l?.files ?? [];
    d.mediaInfo = l ? { total: l.total, truncated: l.truncated, capped: l.capped, folders: l.folders } : undefined;
  }
  mount(slot: HTMLElement, root: string, disk: boolean): void {
    const changed = this.doc?.root !== root;
    if (changed) { this.stop(); this.els.clear(); }
    const d = this.open(root, disk);
    this.doc = d; this.element.toggleAttribute('data-loading', !!d.disk && !d.ready); slot.append(this.element);
    if (changed) { this.home = true; this.draw(); void d.loading?.then(() => { if (this.doc === d) { if (d.media.length) this.tab = 'media'; this.draw(); } }); }
    else this.paint();
  }
  /** Ouvre le montage nommé `linked`, ou en crée un sous un nom libre. Renvoie son nom. */
  async openOrCreate(root: string, disk: boolean, linked: string, wanted: string, make: (name: string) => Video): Promise<string> {
    const d = this.open(root, disk); await d.loading;
    if (d.error) throw new Error(d.error);
    let v = linked ? findFilm(d.library, d.videos, linked) : undefined;
    if (!v) {
      let name = wanted.slice(0, 70) || say('Vidéo');
      for (let n = 2; d.videos.some((x) => x.name === name); n++) name = `${wanted.slice(0, 70)} · ${n}`;
      d.undo.push(JSON.stringify(d.videos)); d.redo = [];
      v = make(name); d.videos.unshift(v); this.save(d);
      toast(true, 'Montage créé avec les textes du contenu.');
    }
    d.sel = v.id; d.block = ''; d.range = null; d.mark = ''; d.t = 0; d.ai = null; this.home = false;
    if (this.doc === d) this.draw();
    return v.name;
  }
  /** Appel d'un agent (MCP) : appliqué tout de suite, annulable d'un clic. */
  async tool(root: string, disk: boolean, tool: string, args: Record<string, unknown>, client: string, brief?: BriefLike): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[]; meta?: ToolMeta }> {
    const by = (client.trim().split(/\s+/)[0] || 'L’IA').slice(0, 30);
    this.setLive({ by, tool, at: Date.now(), done: false });
    try { return await this.runTool(root, disk, tool, args, client, brief); }
    finally { this.setLive({ by, tool, at: Date.now(), done: true }); }
  }
  /** Ajoute un geste d'IA par-dessus les précédents : on les annule un par un, du dernier au premier. */
  private gesture(d: Doc, client: string, text: string, ids: string[], film: string): void {
    d.ai = { by: (client.trim().split(/\s+/)[0] || 'L’IA').slice(0, 30), text, ids, depth: d.undo.length, film, was: d.ai };
  }
  private setLive(l: Live): void {
    this.live = l;
    const el = this.element.querySelector<HTMLElement>('[data-vd-live]');
    if (el) el.textContent = liveLine(l, Date.now());
  }
  private async runTool(root: string, disk: boolean, tool: string, args: Record<string, unknown>, client: string, brief?: BriefLike): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[]; meta?: ToolMeta }> {
    const d = this.open(root, disk); await d.loading;
    if (d.error) return { text: d.error, isError: true };
    if (tool === LIBRARY_TOOL) return this.filmLibraryRun(d, args, client);
    if (isLast(args.id)) { const last = lastDropped(d.library, d.videos); if (!last) return { text: 'the human has not dropped any video yet: ask which one, or see video_list', isError: true }; args = { ...args, id: last.id }; }
    if (tool === 'marker_list') return this.markerList(d, args);
    if (tool === 'marker_reply') return this.markerReply(d, args, client);
    if (tool === 'video_view') return this.view(d, args);
    if (tool === 'video_listen') return this.listen(d, args, brief);
    if (tool === 'video_sheet') return this.sheet(d, args);
    if (tool === 'video_variant') return this.variantTool(d, args, client);
    if (tool === 'audio_tempo') return this.tempoTool(d, args);
    if (tool === 'reference_text') return this.ocrTool(d, args);
    if (tool === 'audio_inspect') return this.hearTool(d, args);
    if (tool === 'motion_compare') return this.motionTool(d, args);
    if (ATELIER_TOOLS.includes(tool)) return this.atelierRun(d, tool, args, client);
    if (RESEARCH_TOOLS.includes(tool)) return this.researchRun(d, args, client);
    if (RENDU_TOOLS.includes(tool)) return this.renduRun(d, args, client);
    if (tool === 'photo_parallax') return this.parallaxTool(d, args, client);
    if (tool === 'photo_cutout') return this.cutoutTool(d, args, client);
    if (tool === 'model_check') return this.modelCheckTool(d, args);
    if (tool === 'model_import') return this.modelImportTool(d, args, client);
    if (PHOTO_TOOLS.includes(tool)) return this.photoTool(d, args, client);
    if (REFRAME_TOOLS.includes(tool)) return this.reframeTool(d, args, client);
    if (QUALITY_TOOLS.includes(tool)) return tool === 'media_sync' ? this.syncTool(d, args) : this.qualityTool(d, args);
    if (tool === 'video_derush') return this.derushTool(d, args, client);
    // Effets interdits : ceux de « Général » et de la DA du film visé (ou de celle qu'on lui pose dans le même appel).
    { const film = d.videos.find((x) => x.id === args.id), op = (Array.isArray(args.operations) ? args.operations : []).find((o) => typeof (o as { da?: unknown }).da === 'string') as { da?: string } | undefined; setBans(bansOf([...activeDa(daList(), film?.da), ...activeDa(daList(), op?.da)])); }
    if (tool === 'sfx_make') return this.sfxTool(d, args, client);
    if (tool === 'reference_analyse' || tool === 'video_compare') return this.referenceTool(d, tool, args);
    if (REF_TOOLS.includes(tool)) return this.libraryTool(d, tool, args, client);
    if (tool === 'video_sources' || tool === 'media_source') return this.sourceTool(d, tool, args, client);
    if (tool === 'video_version') return this.versionTool(d, args, client);
    if (tool === 'video_captions' && args.words === undefined && args.text === undefined) { const a = await this.captionWords(d, args); if (typeof a === 'string') return { text: a, isError: true }; args = a; }
    // Avant qu'une IA change un film, son état est rangé (version automatique) : on peut toujours revenir.
    let versionBefore: number | undefined;
    if ((tool === 'video_edit' || tool === 'video_captions') && d.disk && this.invoke && typeof args.id === 'string') {
      const f = d.videos.find((x) => x.id === args.id);
      if (f) { const who = (client.trim().split(/\s+/)[0] || 'IA').slice(0, 30); try { versionBefore = (await saveVersion(storeIO(this.invoke, d.root), f, { by: who, auto: true, label: `avant ${who}`, now: Date.now() })).version.n; d.versionsOf = ''; } catch { /* échec de rangement : l'édition reste annulable en mémoire */ } }
    }
    if (tool === 'video_from_script') return this.fromScriptTool(d, args);
    if (tool === 'character_list') return { text: `Characters: ${PRESETS.map((p) => `${p.id} (${p.name})`).join(', ')}. Backdrops: ${BACKDROPS.map((b) => b.id).join(', ')}. Poses: ${POSES.join(', ')}. Expressions: ${EXPRESSIONS.join(', ')}. Make a talking clip with character_talk, or a whole story with video_from_script {characters:true}.`, isError: false };
    if (tool === 'character_talk') return this.characterTalkTool(d, args);
    if (tool === 'video_platform_check') {
      const v = d.videos.find((x) => x.id === String(args.id ?? '')), p = platformOf(String(args.platform ?? ''));
      if (!v) return { text: 'unknown video id', isError: true };
      if (!p) return { text: 'platform must be tiktok, shorts or reels', isError: true };
      return { text: platformText(v, p), isError: false };
    }
    if (tool === 'video_cover') return this.coverTool(d, args);
    if (tool === 'video_check') {
      const v = d.videos.find((x) => x.id === String(args.id ?? '')); if (!v) return { text: 'unknown video id', isError: true };
      if (!brief) return { text: `unknown brief id "${String(args.brief ?? '')}": give the id of a brief (brief_list)`, isError: true };
      const { rules, manual } = videoRules(brief);
      return { text: videoCheckText(brief, rules, manual, checkVideo(rules, measureVideo(v))), isError: false };
    }
    if (tool === 'video_list') await this.listMedia(d).catch(() => undefined);
    const before = JSON.stringify(d.videos);
    const pre = typeof args.id === 'string' ? d.videos.find((x) => x.id === args.id) : undefined, hashBefore = pre ? shortHash(JSON.stringify(pre)) : undefined;
    if (tool === 'video_edit') args = await this.soundDurations(args);
    const r = videoTool(d.videos, tool, args, d.media.map((m) => m.path), d.templates, d.mediaInfo, tool === 'video_list' ? filmLines(d.library, d.videos) : undefined);
    const film = r.dirty && r.id ? d.videos.find((x) => x.id === r.id) : pre;
    const meta: ToolMeta | undefined = film ? { film: film.id, filmName: film.name, ...(r.dirty ? { touched: film.blocks.filter((b) => (r.touched ?? []).includes(b.id)).map((b) => b.tag) } : {}), ...(hashBefore ? { hashBefore, hashAfter: shortHash(JSON.stringify(film)) } : {}), ...(versionBefore ? { versionBefore } : {}), ...(r.dirty && !pre ? { created: true } : {}) } : undefined;
    if (r.dirty) {
      d.undo.push(before); d.redo = []; d.sel = r.id!; d.block = ''; d.range = null; d.mark = '';
      const after = d.videos.find((x) => x.id === r.id)!, old = (JSON.parse(before) as Video[]).find((x) => x.id === r.id);
      this.gesture(d, client, gestureText(old, after), r.touched ?? [], after.id);
      this.films.stale(after.id);
      if (this.follow) {
        this.home = false;
        const film = d.videos.find((x) => x.id === d.sel), touched = (r.touched ?? []);
        const first = film?.blocks.filter((b) => touched.includes(b.id)).sort((a, b) => a.start - b.start);
        if (first?.length) { d.t = first[0]!.start; this.arrive = new Map(first.slice(0, 30).map((b, i) => [b.id, i])); }
      }
      this.save(d); if (this.doc === d) this.draw();
      if (this.doc !== d || !this.element.isConnected) toast(true, `${d.ai!.by} ${d.ai!.text}.`);
    }
    return { ...r, meta };
  }
  /** Dessine un clip de personnage dont la bouche suit la voix, et le range dans rush/personnages. */
  private async renderTalk(d: Doc, spec: CharacterSpec, decor: string, pose: Pose, expression: Expression, voice: string, name: string): Promise<string> {
    const invoke = this.invoke!, putBytes = this.putBytes!;
    const backdrop = backdropOf(decor) ?? BACKDROPS[0]!;
    const volumes = (await invoke('studio_voice_envelope', { root: d.root, rel: voice, fps: CLIP_FPS })) as number[];
    const dir = `rendus/.seq-char-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const canvas = document.createElement('canvas'); canvas.width = CANVAS_W; canvas.height = CANVAS_H;
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('canvas unavailable');
    for (let i = 0; i < clipFrames(volumes); i++) {
      drawFrame(ctx, spec, backdrop, { pose, expression, mouth: mouthLevel(volumes[i] ?? 0), blink: isBlinking(i), frame: i });
      const png = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
      if (!png) throw new Error('a frame could not be encoded');
      await putBytes('studio_seq_put_bytes', await png.arrayBuffer(), { 'x-root': encodeURIComponent(d.root), 'x-dir': dir, 'x-index': String(i) });
    }
    return (await invoke('studio_clip_encode', { root: d.root, dir, fps: CLIP_FPS, audio: voice, name })) as string;
  }
  /** `character_talk` : un personnage 2D dit une réplique (voix locale ou fichier son donné) ; le clip a la voix et une bouche qui la suit. */
  private async characterTalkTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    if (!this.invoke || !this.putBytes || !d.disk) return { text: 'character_talk needs the desktop app with the Studio folder ready', isError: true };
    const spec = presetOf(String(args.character ?? 'lea'));
    if (!spec) return { text: `unknown character "${String(args.character)}": ${PRESETS.map((p) => p.id).join(', ')} (character_list)`, isError: true };
    const pose = String(args.pose ?? 'debout') as Pose, expression = String(args.expression ?? 'neutre') as Expression, decor = String(args.decor ?? 'chambre');
    if (!POSES.includes(pose)) return { text: `pose must be one of ${POSES.join(', ')}`, isError: true };
    if (!EXPRESSIONS.includes(expression)) return { text: `expression must be one of ${EXPRESSIONS.join(', ')}`, isError: true };
    if (!backdropOf(decor)) return { text: `decor must be one of ${BACKDROPS.map((b) => b.id).join(', ')}`, isError: true };
    try {
      let voice = typeof args.voice === 'string' ? args.voice.trim() : '';
      if (!voice) {
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        if (!text) return { text: 'give voice (a sound file in the Studio) or text (spoken by the local voice)', isError: true };
        voice = ((await this.invoke('studio_voice_say', { root: d.root, text, voice: null, language: null, rate: null })) as { rel: string }).rel;
      }
      const rel = await this.renderTalk(d, spec, decor, pose, expression, voice, `${spec.id}-${String(args.name ?? 'replique')}`);
      await this.listMedia(d).catch(() => undefined);
      return { text: `Clip made: ${rel} (${spec.name}, ${decor}, ${pose}, ${expression}), 1080x1920 with the voice. Add it with video_edit {op:'add', track:'video', src:'${rel}', fit:'cover'}. Not seen by a human yet: check it with video_view.`, isError: false };
    } catch (e) { return { text: `Clip failed: ${String(e)}`, isError: true }; }
  }
  /** Chaque réplique d'un script joué par un personnage : voix locale, puis clip. Rend l'erreur, ou rien. */
  private async playLines(d: Doc, script: Script): Promise<string | null> {
    const cast = assignCharacters([...new Set(script.scenes.flatMap((s) => s.lines.map((l) => l.who ?? 'Narrateur')))]);
    for (const [i, scene] of script.scenes.entries()) for (const [j, line] of scene.lines.entries()) {
      try {
        const expression = (EXPRESSIONS as string[]).includes(line.expression ?? '') ? (line.expression as Expression) : 'neutre';
        const pose = (POSES as string[]).includes(line.pose ?? '') ? (line.pose as Pose) : 'debout';
        const spec = cast.get(line.who ?? 'Narrateur')!;
        line.clip = await this.renderTalk(d, spec, scene.decor ?? 'chambre', pose, expression, line.voice!, `${spec.id}-s${i + 1}-l${j + 1}`);
      } catch (e) { return `scene ${i + 1}, line ${j + 1}: character clip failed — ${String(e)}`; }
    }
    return null;
  }
  /** `video_cover` : une image du film, le titre dessiné dans la zone de sécurité, le PNG rangé dans exports/couvertures. */
  private async coverTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const p = platformOf(String(args.platform ?? 'tiktok')), path = String(args.path ?? '').trim(), title = String(args.title ?? '').trim();
    if (!p) return { text: 'platform must be tiktok, shorts or reels', isError: true };
    if (!path || !title) return { text: 'path and title are required', isError: true };
    if (!this.invoke || !this.putBytes || !d.disk) return { text: 'video_cover needs the desktop app with the Studio folder ready', isError: true };
    try {
      const frame = (await this.invoke('studio_cover_frame', { root: d.root, rel: path, at: typeof args.at === 'number' ? args.at : null })) as string;
      const bytes = (await this.invoke('studio_asset_read', { root: d.root, rel: frame })) as ArrayBuffer;
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      const canvas = document.createElement('canvas'); canvas.width = p.w; canvas.height = p.h;
      const ctx = canvas.getContext('2d'); if (!ctx) return { text: 'canvas unavailable', isError: true };
      drawCover(ctx, image, title, p);
      const png = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
      if (!png) return { text: 'the cover could not be encoded', isError: true };
      const saved = (await this.putBytes('studio_cover_put', await png.arrayBuffer(), { 'x-root': encodeURIComponent(d.root), 'x-name': encodeURIComponent(title.slice(0, 30).replace(/\s+/g, '-')) })) as string;
      await this.listMedia(d).catch(() => undefined);
      return { text: `Cover saved: ${saved} (${p.w}x${p.h}, ${p.label}). Not seen by a human yet: check it in the Studio.`, isError: false };
    } catch (e) { return { text: `Cover failed: ${String(e)}`, isError: true }; }
  }
  /** `video_from_script` : crée le film ; avec `voice`, chaque réplique est dite par la voix locale et sa durée est celle de la voix. */
  private async fromScriptTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const script = parseScript(args);
    if (typeof script === 'string') return { text: script, isError: true };
    if (script.voice) {
      if (!this.invoke || !d.disk) return { text: 'voice:true needs the desktop app with the Studio folder ready', isError: true };
      const failure = await this.speakLines(d, script);
      if (failure) return { text: failure, isError: true };
    }
    if (script.characters) {
      if (!this.putBytes) return { text: 'characters:true needs the desktop app', isError: true };
      const failure = await this.playLines(d, script);
      if (failure) return { text: failure, isError: true };
    }
    const film = scriptToVideo(script);
    this.show(film);
    const lines = script.scenes.reduce((n, s) => n + s.lines.length, 0);
    return { text: `Film created: ${film.id} "${film.name}", ${script.scenes.length} scenes, ${lines} lines, ${total(film)} s${script.voice ? ', voiced by the local voice' : ''}. Refine with video_edit; subtitles with video_captions.`, isError: false };
  }
  private async speakLines(d: Doc, script: Script): Promise<string | null> {
    for (const [i, scene] of script.scenes.entries()) for (const [j, line] of scene.lines.entries()) {
      if (line.voice) continue;
      try {
        const spoken = (await this.invoke!('studio_voice_say', { root: d.root, text: line.text, voice: script.voiceName ?? null, language: script.language ?? null, rate: null })) as { rel: string; duration: number };
        line.voice = spoken.rel; line.dur = Math.round((spoken.duration + 0.3) * 100) / 100;
      } catch (e) { return `scene ${i + 1}, line ${j + 1}: voice failed — ${String(e)}`; }
    }
    return null;
  }
  /** Un son ou un plan vidéo ajouté sans durée dure autant que son fichier (au lieu de 10 s ou 3 s) : la durée est lue par la sonde de média. */
  private async soundDurations(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const ops = args.operations; if (!Array.isArray(ops) || !this.invoke || !this.doc?.disk) return args;
    let changed = false;
    const out: unknown[] = [];
    for (const raw of ops) {
      const op = raw as Record<string, unknown> | null;
      if (op && typeof op === 'object' && op.op === 'add' && op.dur === undefined && typeof op.src === 'string' && op.src && (kindOf(op.src) === 'audio' || kindOf(op.src) === 'video')) {
        const info = await this.info(op.src).catch(() => undefined);
        if (info && info.duration > 0.1) { out.push({ ...op, dur: Math.round(Math.min(3600, info.duration) * 100) / 100 }); changed = true; continue; }
      } else if (op && typeof op === 'object' && op.op === 'add' && op.dur === undefined && typeof op.el === 'string' && op.src === undefined) {
        const e = findElement(op.el), src = e?.type === 'son' ? (e.spec as SonSpec).src : '';
        if (src && kindOf(src) === 'audio') { const info = await this.info(src).catch(() => undefined); if (info && info.duration > 0.1) { out.push({ ...op, dur: Math.round(Math.min(3600, info.duration) * 100) / 100 }); changed = true; continue; } }
      }
      out.push(raw);
    }
    return changed ? { ...args, operations: out } : args;
  }
  /** Repères : les « passages surlignés » des films sont LE système de repères (voir studioMarks.ts). */
  private markerList(d: Doc, args: Record<string, unknown>): { text: string; isError: boolean } {
    return markersText(d.videos, typeof args.film === 'string' ? args.film : '');
  }
  /** `marker_reply` : une réponse posée sur un passage surligné, par le même chemin que `video_edit` (version avant, annulation, journal). */
  private async markerReply(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean; meta?: ToolMeta }> {
    const text = typeof args.text === 'string' ? args.text.trim() : '';
    if (!text) return { text: 'text is required.', isError: true };
    const hit = findMark(d.videos, String(args.id ?? ''));
    if (typeof hit === 'string') return { text: hit, isError: true };
    const r = await this.tool(d.root, d.disk, 'video_edit', { id: hit.film.id, operations: [{ op: 'reply', tag: hit.tag, text }] }, client);
    return r.isError ? r : { ...r, text: `Reply saved on ${hit.film.id}#${hit.tag}: the human sees it under the passage and decides. When it is handled, send video_edit {id:"${hit.film.id}", operations:[{op:"resolve", tag:"${hit.tag}"}]}.` };
  }
  /** Versions : lister, ranger, comparer, restaurer. Rien n'est jamais écrasé ; restaurer range d'abord l'état actuel. */
  async versionTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean }> {
    const fail = (text: string): { text: string; isError: boolean } => ({ text, isError: true });
    const f = d.videos.find((x) => x.id === String(args.id ?? '')); if (!f) return fail('unknown video id');
    if (!d.disk || !this.invoke) return fail('versions need a workspace folder on disk');
    const io = storeIO(this.invoke, d.root), who = (client.trim().split(/\s+/)[0] || 'IA').slice(0, 30), action = String(args.action ?? 'list');
    try {
      const all = await listVersions(io, f.id);
      const pick = (v: unknown): Version | string => { const n = Number(v); const x = all.find((y) => y.n === n); return x ?? `no version ${String(v)} (see action "list")`; };
      if (action === 'list') return { text: `${f.id} "${f.name}": ${all.length} version(s)\n${all.map(versionLine).join('\n') || 'none yet: use action "save"'}`, isError: false };
      if (action === 'save') {
        const r = await saveVersion(io, f, { label: typeof args.label === 'string' ? args.label : '', note: typeof args.note === 'string' ? args.note : '', by: who, now: Date.now() });
        d.versionsOf = ''; if (this.doc === d) this.draw();
        return { text: r.created ? `Saved as version ${r.version.n}.` : `Nothing to save: the film is identical to version ${r.version.n}.`, isError: false };
      }
      if (action === 'compare') {
        const a = pick(args.n); if (typeof a === 'string') return fail(a);
        const other = args.with === undefined || args.with === 'current' ? null : pick(args.with); if (typeof other === 'string') return fail(other);
        return { text: comparisonText(compareFilms(a.film, other ? other.film : f, `v${a.n}`, other ? `v${other.n}` : 'current')), isError: false };
      }
      if (action === 'restore') {
        const v = pick(args.n); if (typeof v === 'string') return fail(v);
        return { text: await this.restore(d, f, v, who), isError: false };
      }
      return fail('action must be list, save, compare or restore');
    } catch (e) { return fail(`versions: ${String(e)}`); }
  }
  /** Remet un film dans l'état d'une version. L'état d'avant est rangé d'abord ; on peut aussi annuler d'un clic. */
  private async restore(d: Doc, f: Video, v: Version, who: string): Promise<string> {
    const io = storeIO(this.invoke!, d.root);
    await saveVersion(io, f, { by: who, auto: true, label: `avant retour à v${v.n}`, now: Date.now() });
    d.undo.push(JSON.stringify(d.videos)); d.redo = [];
    Object.assign(f, JSON.parse(JSON.stringify(v.film)) as Video, { id: f.id });
    d.block = ''; d.range = null; d.mark = ''; d.versionsOf = ''; this.save(d); if (this.doc === d) this.draw();
    return `Film restored to version ${v.n}. The state before is kept as a new version; the user can also undo.`;
  }
  private async refreshRendus(d: Doc): Promise<void> {
    if (d.rendus !== undefined || !d.disk || !this.invoke) return;
    d.rendus = null; // lecture en cours
    try { d.rendus = parseRendus(await readStore(this.invoke, d.root, RENDUS_FILE)); } catch { d.rendus = { jobs: [] }; }
    if (this.doc === d) this.draw();
  }
  /** Écran des coûts : le total dépensé, les rendus qui attendent un oui (avec leur coût annoncé), puis l'historique. */
  private rendusHtml(d: Doc): string {
    if (!d.disk) return '<p class="vd-hint">Le journal des rendus demande un dossier sur cet ordinateur.</p>';
    const r = d.rendus; if (!r) return '<p class="vd-hint">Chargement du journal des rendus…</p>';
    const wait = waitingJobs(r), money = (n: number): string => String(Math.round(n * 100) / 100);
    const job = (j: Rendus['jobs'][number]): string => `<div class="vd-job" data-state="${esc(j.state)}"><b>${esc(j.task)} · ${esc(j.model)}</b><small>${esc(j.state)} · ${esc(j.by)} · ${new Date(j.t).toLocaleString()}${j.characters.length ? ` · ${esc(j.characters.join(', '))}` : ''}</small>${j.input ? `<span>${esc(j.input)}</span>` : ''}<span>Coût annoncé : <b>${money(j.estimate)} ${esc(j.currency)}</b>${j.basis ? ` (${esc(j.basis)})` : ''}${j.cost !== null ? ` · réel : <b>${money(j.cost)} ${esc(j.currency)}</b>` : ''}</span>${j.out ? `<small>→ ${esc(j.out)}</small>` : ''}${j.state === 'proposé' ? `<span class="vd-jobact"><button class="btn fill" data-vd="job-approve" data-arg="${esc(j.id)}">J’accepte ce coût (${money(j.estimate)} ${esc(j.currency)})</button><button class="btn" data-vd="job-refuse" data-arg="${esc(j.id)}">Refuser</button></span>` : ''}</div>`;
    return `<p class="vd-total">Dépensé : <b>${esc(spentText(r).replace('nothing yet', 'rien pour l’instant'))}</b></p>${wait.length ? `<p class="vd-hint">${wait.length} rendu(s) attendent ton accord. Rien n’est payé tant que tu n’as pas accepté.</p>` : ''}${r.jobs.length ? [...wait, ...r.jobs.filter((j) => j.state !== 'proposé').reverse()].map(job).join('') : '<p class="vd-hint">Aucun rendu payant. Quand l’IA veut générer une voix, un visage ou une vidéo, elle propose ici avec son coût.</p>'}`;
  }
  /** Le bouton de l'humain : même contrôles que l'outil (consentement revérifié), ses mots sont ceux du bouton. */
  private async rendusAnswer(d: Doc, id: string, approve: boolean): Promise<void> {
    if (!this.invoke) return;
    const run = async (): Promise<void> => {
      const r = parseRendus(await readStore(this.invoke!, d.root, RENDUS_FILE)), a = parseAtelier(await readStore(this.invoke!, d.root, ATELIER_FILE));
      const o = renduTool(r, a, approve ? { action: 'approve', id, said: humanSaid(Date.now()) } : { action: 'refuse', id, note: 'Refusé par l’utilisateur avec le bouton' }, 'humain', Date.now());
      if (o.isError) { toast(false, o.text); return; }
      if (o.dirty) await this.invoke!('store_put', { root: d.root, name: RENDUS_FILE, text: serializeRendus(r) });
      d.rendus = r; toast(true, approve ? 'Accord enregistré : l’IA peut lancer ce rendu.' : 'Rendu refusé.');
    };
    const next = this.libraryTurn.then(run, run); this.libraryTurn = next;
    try { await next; } catch (e) { toast(false, `Journal des rendus illisible : ${String(e)}`); }
    if (this.doc === d) this.draw();
  }
  private async refreshVersions(d: Doc): Promise<void> {
    const v = this.video; if (!v || !d.disk || !this.invoke || d.versionsOf === v.id) return;
    d.versionsOf = v.id; try { d.versions = (await listVersions(storeIO(this.invoke, d.root), v.id)).reverse(); } catch { d.versions = []; }
    if (this.doc === d) this.draw();
  }
  /** `video_view` : une image du montage à l'instant t, rendue par ffmpeg comme l'export. */
  private async view(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    const plan = planFrame(d.videos, args);
    if (typeof plan === 'string') return { text: plan, isError: true };
    if (!d.disk || !this.invoke) return { text: 'seeing a frame needs a workspace folder on disk (ffmpeg renders it): no image here', isError: true };
    const small: Video = { ...plan.video, w: plan.w, h: plan.h };
    const spec = await this.smallSpec(d, small, `vue-${plan.video.id.replace(/[^a-z0-9]/gi, '').slice(0, 14)}`);
    if (typeof spec === 'string') return { text: spec, isError: true };
    try {
      const r = (await this.invoke('studio_render', { root: d.root, spec: JSON.stringify({ ...spec, folder: null, frame: plan.t }) })) as { out: string };
      const url = String(await this.invoke('studio_image', { root: d.root, rel: r.out }));
      const data = url.split(',')[1] ?? '';
      if (!data) return { text: 'the frame could not be read back', isError: true };
      return { text: frameCaption(plan, r.out), isError: false, images: [{ mime: 'image/png', data }] };
    } catch (e) { return { text: `cannot render the frame: ${String(e)}`, isError: true }; }
  }
  /** Le plan de rendu d'un film à petite taille (les textes et les plans sont en parts de l'image, donc tout suit) : sert à voir et à écouter. */
  private async smallSpec(d: Doc, small: Video, name: string): Promise<ReturnType<typeof renderSpec>> {
    for (const b of ofTrack(small, 'video')) if (b.src && kindOf(b.src) === 'video') await this.info(b.src);
    await this.warmLayers(small);
    { const bad = await this.warmModels(small).catch((e) => String(e)); if (bad) return bad; }
    const draw = (b: Block): Drawn => drawBlock(b, small.w, small.h);
    return renderSpec(small, (src) => this.durations.get(src)?.audio ?? false, draw, name, '', (b) => drawWordSprites(b, small.w, small.h), (bl) => drawCaptionBand(bl, small.w, small.h));
  }
  /** Lot D : `video_variant` — créer une variante (copie rattachée au film d'origine), lister, comparer côte à côte. */
  private async variantTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    const v = d.videos.find((x) => x.id === String(args.id ?? '')); if (!v) return { text: 'unknown video id', isError: true };
    const action = args.action === undefined ? 'list' : String(args.action);
    if (action === 'list') return { text: familyText(d.videos, v), isError: false };
    if (action === 'create') {
      const c = makeVariant(d.videos, v, args.label, args.format);
      if (typeof c === 'string') return { text: c, isError: true };
      d.undo.push(JSON.stringify(d.videos)); d.redo = []; d.videos.splice(Math.max(0, d.videos.indexOf(v)) + 1, 0, c);
      this.gesture(d, client, `prépare la variante « ${c.label} »`, [], c.id); this.save(d); if (this.doc === d) this.draw();
      return { text: `Variant "${c.label}" created: ${c.id} "${c.name}" (${c.w}x${c.h}), a copy of ${v.id} with the same block ids. Change it with video_edit id=${c.id}; compare with video_variant action "compare". The human picks the one to keep.`, isError: false };
    }
    if (action !== 'compare') return { text: 'action must be list, create or compare', isError: true };
    const fam = familyOf(d.videos, v), text = familyText(d.videos, v);
    if (fam.length < 2 || !d.disk || !this.invoke) return { text: fam.length < 2 ? text : `${text}\n(the side-by-side image needs a workspace folder on disk)`, isError: false };
    const t0 = args.t === undefined ? 1 : Number(args.t); if (!Number.isFinite(t0) || t0 < 0) return { text: 't must be a number of seconds ≥ 0', isError: true };
    const shots: { label: string; img: HTMLImageElement }[] = [];
    for (const f of fam) {
      if (!total(f)) continue;
      const r = await this.view(d, { id: f.id, t: Math.min(t0, Math.max(0, total(f) - 0.1)), max: 360 });
      const data = r.images?.[0]?.data; if (!data) return { text: `${text}\n(frame of "${f.label || 'origin'}" failed: ${r.text.slice(0, 200)})`, isError: false };
      const img = new Image(); await new Promise<void>((ok, ko) => { img.onload = () => ok(); img.onerror = () => ko(new Error('image')); img.src = `data:image/png;base64,${data}`; });
      shots.push({ label: f.label || 'origin', img });
    }
    const H = 360, pad = 8, cols = Math.min(4, shots.length), rows = Math.ceil(shots.length / cols);
    const ws = shots.map((x) => Math.round((x.img.width / x.img.height) * H)), cw = Math.max(...ws) + pad;
    const cv = document.createElement('canvas'); cv.width = cols * cw + pad; cv.height = rows * (H + 28 + pad) + pad;
    const g = cv.getContext('2d')!; g.fillStyle = '#808080'; g.fillRect(0, 0, cv.width, cv.height); g.font = '600 18px sans-serif'; g.textBaseline = 'top';
    shots.forEach((x, i) => { const cx = pad + (i % cols) * cw, cy = pad + Math.floor(i / cols) * (H + 28 + pad); g.fillStyle = '#ffffff'; g.fillText(`${i + 1}. ${x.label}`.slice(0, 30), cx, cy + 2); g.drawImage(x.img, cx, cy + 28, ws[i], H); });
    const data = cv.toDataURL('image/png').split(',')[1] ?? '';
    return { text: `${text}\n\nImage: frame at about ${t0}s of each film, side by side, numbered in the order of the table above (origin first), left to right then top to bottom.`, isError: false, images: data ? [{ mime: 'image/png', data }] : undefined };
  }
  /** Lot C : la photo du film d'une pièce (mesures + version gardée + référence suivie), pour `content_link`. */
  async filmSnap(root: string, disk: boolean, film: string, pieceId: string, refPath: string): Promise<Snap | string> {
    const d = this.open(root, disk); await d.loading;
    if (d.error) return d.error;
    const v = findFilm(d.library, d.videos, film);
    if (!v) return `the film "${film}" of this piece was not found in the Studio (open the piece with "Monter cette vidéo" first)`;
    if (!total(v)) return 'this film is empty: nothing to measure';
    let ref: RefSheet | null = null;
    if (refPath) {
      try { if (!d.refs) d.refs = d.disk && this.invoke ? parseRefs(await readStore(this.invoke, d.root, REF_FILE)) : []; } catch (e) { return String(e); }
      ref = d.refs!.find((x) => x.path === refPath) ?? null;
      if (!ref) return `no analysed reference "${refPath}": call reference_analyse first`;
    }
    let version: number | null = null;
    if (d.disk && this.invoke) { try { version = (await saveVersion(storeIO(this.invoke, d.root), v, { by: 'lien', label: `lié à ${pieceId}`, note: 'film mesuré et lié à une pièce', now: Date.now() })).version.n; d.versionsOf = ''; } catch { version = null; } }
    return makeSnap(measureVideo(v), { id: v.id, name: v.name }, version, ref, Date.now());
  }
  /** Références : fiches de mesures de vidéos déposées dans le dossier (`references.json`). */
  /** Écoute d'un fichier du dossier : parole / musique / silence, spectrogramme (image), extrait WAV pour la transcription. */
  private async hearTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    if (!d.disk || !this.invoke) return { text: 'listening to a file needs a workspace folder on disk', isError: true };
    await this.listMedia(d).catch(() => undefined);
    const path = String(args.path ?? ''), m = d.media.find((x) => x.path === path);
    if (!m || !['video', 'audio'].includes(kindOf(path))) return { text: `"${path}" is not a sound or video file of the folder (see video_list for the media)`, isError: true };
    const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    try {
      const h = (await this.invoke('studio_hear', { root: d.root, rel: path, from: num(args.from), to: num(args.to), excerpt: args.excerpt === true })) as Heard;
      const url = String(await this.invoke('studio_image', { root: d.root, rel: h.spectrogram })), data = url.split(',')[1] ?? '';
      return { text: hearText(path, h), isError: false, images: data ? [{ mime: 'image/png', data }] : undefined };
    } catch (e) { return { text: `cannot listen to it: ${String(e)}`, isError: true }; }
  }
  /** Une référence et sa reprise, comparées image par image (deux vidéos du dossier). */
  private async motionTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    if (!d.disk || !this.invoke) return { text: 'comparing two videos needs a workspace folder on disk', isError: true };
    const reference = String(args.reference ?? ''), copy = String(args.copy ?? ''), num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    for (const p of [reference, copy]) if (kindOf(p) !== 'video') return { text: `"${p}" is not a video file of the folder. reference = the video to follow, copy = an exported draft of yours (video_deliver or the export button).`, isError: true };
    try {
      const r = (await this.invoke('studio_motion_compare', { root: d.root, reference, copy, referenceFrom: num(args.reference_from), copyFrom: num(args.copy_from), seconds: num(args.seconds), fps: num(args.fps) })) as MotionCompared;
      const data = String(await this.invoke('studio_image', { root: d.root, rel: r.sheet })).split(',')[1] ?? '';
      return { text: motionText(reference, copy, r), isError: false, images: data ? [{ mime: 'image/png', data }] : undefined };
    } catch (e) { return { text: `cannot compare them: ${String(e)}`, isError: true }; }
  }
  /** Méthode : chaîne, modèles, idées, personnages. Un seul fichier du Studio, lu puis réécrit à chaque changement, un appel à la fois. */
  private atelierRun(d: Doc, tool: string, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean }> {
    const run = async (): Promise<{ text: string; isError: boolean }> => {
      if (tool === 'production_chain') return atelierTool(parseAtelier(null), tool, args, '', Date.now());
      if (!d.disk || !this.invoke) return { text: 'the method files are kept in the Studio folder: desktop app only', isError: true };
      try {
        const a = parseAtelier(await readStore(this.invoke, d.root, ATELIER_FILE));
        const o = atelierTool(a, tool, args, (client.trim().split(/\s+/)[0] || 'IA').slice(0, 30), Date.now());
        if (o.dirty) await this.invoke('store_put', { root: d.root, name: ATELIER_FILE, text: serializeAtelier(a) });
        return { text: o.text, isError: o.isError };
      } catch (e) { return { text: `cannot use the method files: ${String(e)}`, isError: true }; }
    };
    const next = this.libraryTurn.then(run, run); this.libraryTurn = next;
    return next;
  }
  /** Recherche : tendances, faits sourcés, médias libres. Adopter un média écrit aussi sa provenance (licence et source) : l'export le demande. */
  private researchRun(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean }> {
    const run = async (): Promise<{ text: string; isError: boolean }> => {
      if (!d.disk || !this.invoke) return { text: 'the research file is kept in the Studio folder: desktop app only', isError: true };
      const by = (client.trim().split(/\s+/)[0] || 'IA').slice(0, 30);
      try {
        const r = parseResearch(await readStore(this.invoke, d.root, RESEARCH_FILE));
        const o = researchTool(r, args, by, Date.now());
        if (o.isError) return { text: o.text, isError: true };
        let text = o.text;
        if (o.adopt) {
          const a = o.adopt, p = await this.sourceTool(d, 'media_source', { path: a.path, origin: a.free ? 'licensed' : 'third_party', source: a.source, author: a.author, license: a.license }, client);
          if (p.isError) return { text: `${p.text} The media was NOT adopted: put the file in the Studio folder first.`, isError: true };
          text += ` ${p.text}`;
        }
        if (o.dirty) await this.invoke('store_put', { root: d.root, name: RESEARCH_FILE, text: serializeResearch(r) });
        return { text, isError: false };
      } catch (e) { return { text: `cannot use the research file: ${String(e)}`, isError: true }; }
    };
    const next = this.libraryTurn.then(run, run); this.libraryTurn = next;
    return next;
  }
  /** Rendus payants (visage, voix, vidéo générée) : consentement, coût annoncé puis accepté, résultat rangé comme « généré » (l'export le marque). */
  private renduRun(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean }> {
    const run = async (): Promise<{ text: string; isError: boolean }> => {
      if (!d.disk || !this.invoke) return { text: 'the render log is kept in the Studio folder: desktop app only', isError: true };
      const by = (client.trim().split(/\s+/)[0] || 'IA').slice(0, 30);
      try {
        const r = parseRendus(await readStore(this.invoke, d.root, RENDUS_FILE)), a = parseAtelier(await readStore(this.invoke, d.root, ATELIER_FILE));
        const o = renduTool(r, a, args, by, Date.now());
        if (o.isError) return { text: o.text, isError: true };
        let text = o.text;
        if (o.dirty) { await this.invoke('store_put', { root: d.root, name: RENDUS_FILE, text: serializeRendus(r) }); d.rendus = r; if (this.doc === d && this.tab === 'rendus') this.draw(); }
        if (o.generated) { const p = await this.sourceTool(d, 'media_source', { path: o.generated.path, origin: 'generated', source: o.generated.source }, client); text += ` ${p.isError ? `Provenance not written (${p.text}): declare it with media_source origin "generated".` : p.text}`; }
        return { text, isError: false };
      } catch (e) { return { text: `cannot use the render log: ${String(e)}`, isError: true }; }
    };
    const next = this.libraryTurn.then(run, run); this.libraryTurn = next;
    return next;
  }
  /** Transcription locale d'une source, faite une seule fois par séance. */
  private heard = new Map<string, Promise<TranscriptResult>>();
  private hear(d: Doc, src: string, language: unknown): Promise<TranscriptWord[]> { return this.transcript(d.root, src, language).then((r) => r.words); }
  transcript(root: string, src: string, language: unknown): Promise<TranscriptResult> {
    const lang = typeof language === 'string' && language ? language : 'auto', key = `${root}|${src}|${lang}`, had = this.heard.get(key); if (had) return had;
    const p = this.invoke!('studio_transcribe', { root, rel: src, from: null, to: null, language: lang }) as Promise<TranscriptResult>;
    this.heard.set(key, p); p.catch(() => this.heard.delete(key)); return p;
  }
  /** Le bloc d'un film, pour en faire un élément réutilisable. */
  async blockOf(root: string, disk: boolean, video: unknown, tag: unknown): Promise<Block | null> {
    const d = this.open(root, disk); await d.loading; const v = isLast(video) ? lastDropped(d.library, d.videos) : d.videos.find((x) => x.id === video);
    return v?.blocks.find((b) => b.tag === cleanTag(String(tag ?? ''))) ?? null;
  }
  /** « last » ou un film deviennent le média à écouter ; un chemin reste tel quel. */
  async mediaOf(root: string, disk: boolean, ref: string): Promise<string> {
    const d = this.open(root, disk); await d.loading; const v = isLast(ref) ? lastDropped(d.library, d.videos) : d.videos.find((x) => x.id === ref); if (!v) return ref;
    return d.library.films[v.id]?.src ?? v.blocks.find((b) => b.src && kindOf(b.src) !== 'image')?.src ?? ref;
  }
  /** Sous-titres sans transcription fournie : le film est écouté ici, dans son montage actuel (les passages coupés ne sont pas sous-titrés). */
  private async captionWords(d: Doc, args: Record<string, unknown>): Promise<Record<string, unknown> | string> {
    const v = d.videos.find((x) => x.id === args.id); if (!v || !this.invoke || !d.disk) return args;
    const voice = v.blocks.filter((b) => b.track === 'son' && b.src && b.volume > 0 && (b.tag === v.ducking?.voice || /^voi[xce]/.test(b.tag))), speak = voice.length ? voice : ofTrack(v, 'video').filter((b) => b.src && kindOf(b.src) === 'video' && b.volume > 0);
    if (!speak.length) return 'nothing speaks in this film: give words, or text with from and to';
    const heard = new Map<string, TranscriptWord[]>();
    for (const src of new Set(speak.map((b) => b.src))) { try { heard.set(src, await this.hear(d, src, args.language)); } catch (e) { return `cannot transcribe ${src}: ${String(e)}. You can still give words yourself.`; } }
    const words = filmWords(speak, heard); return words.length ? { ...args, words, auto: true } : 'no speech was recognised in this film';
  }
  /** Dérush : les silences, reprises et hésitations d'un plan, retirés avec leur raison. Sans `apply`, on ne change rien : le plan seul. */
  private async derushTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean; meta?: ToolMeta }> {
    const fail = (text: string): { text: string; isError: boolean } => ({ text, isError: true });
    if (!d.disk || !this.invoke) return fail('derush needs a workspace folder on disk');
    const film = d.videos.find((x) => x.id === String(args.id ?? '')); if (!film) return fail('unknown video id (video_list)');
    if (Array.isArray(args.restore)) {
      const all = film.cuts ?? [], ids = args.restore.map((n) => all[Number(n) - 1]?.id); if (!ids.length || ids.some((x) => !x)) return { text: `RECORDED CUTS of "${film.name}" (restore: [numbers]):\n${cutLines(film)}`, isError: ids.length > 0 };
      const before = JSON.stringify(d.videos), n = ids.filter((x) => restoreCut(film, x!)).length; if (!n) return fail('these passages no longer fit in the film: their neighbours were changed');
      d.undo.push(before); d.redo = []; this.gesture(d, client, `a remis ${n} passage${n > 1 ? 's' : ''}`, [], film.id); this.save(d); if (this.doc === d) this.draw();
      return { text: `${n} passage(s) put back. The human can undo.`, isError: false };
    }
    const tag = typeof args.tag === 'string' ? cleanTag(args.tag) : '';
    const blocks = ofTrack(film, 'video').filter((b) => b.src && ['video', 'audio'].includes(kindOf(b.src)) && (!tag || b.tag === tag));
    if (!blocks.length) return fail(tag ? `no video block tagged #${tag} that plays a video file` : 'this film has no video block that plays a video file');
    const num = (x: unknown, lo: number, hi: number): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : undefined);
    const segOf = (v: unknown): Seg[] => (Array.isArray(v) ? v.slice(0, 2000) : []).map((x) => x as Record<string, unknown>).filter((x) => x && typeof x.text === 'string' && typeof x.start === 'number' && typeof x.end === 'number').map((x) => ({ start: x.start as number, end: x.end as number, text: String(x.text).slice(0, 400) }));
    const segs = segOf(args.segments), words = segOf(args.words);
    const mode = args.mode === 'screen' ? 'screen' : 'face';
    const srcs = new Set(blocks.map((b) => b.src));
    if ((segs.length || words.length) && srcs.size > 1 && typeof args.src !== 'string') return fail('the transcript belongs to one source: several are used here, give "src" (or "tag")');
    // Seulement ce qui est demandé : `cut` nomme ce qu'on retire, le reste n'est pas touché.
    const KINDS = ['silences', 'retakes', 'fillers'], want = Array.isArray(args.cut) ? args.cut.map(String) : null;
    if (want && (!want.length || want.some((x) => !KINDS.includes(x)))) return fail(`cut must list what to remove, among: ${KINDS.join(', ')}`);
    const asked = (k: string, old: boolean): boolean => (want ? want.includes(k) : old), listen = !!want && mode === 'face' && (want.includes('retakes') || want.includes('fillers')) && !segs.length && !words.length;
    const said: Seg[] = [];
    const opts = { mode, silences: asked('silences', true), maxPause: num(args.max_pause, 0.2, 5), minKeep: num(args.min_keep, 0.2, 5), retakes: asked('retakes', args.retakes !== false), fillers: asked('fillers', args.fillers !== false), pick: args.pick === 'best' ? 'best' : 'last' } as const;
    const clean = Object.fromEntries(Object.entries(opts).filter(([, x]) => x !== undefined));
    const plans = new Map<string, Plan>(); const notes: string[] = [];
    for (const src of srcs) {
      try {
        const sc = (await this.invoke('studio_derush_scan', { root: d.root, rel: src, noiseDb: num(args.noise_db, -60, -20) ?? null, minSilence: null, freeze: mode === 'screen' })) as { duration: number; audio: boolean; silences: { 0: number; 1: number }[]; freezes: { 0: number; 1: number }[] };
        if (!sc.audio) { notes.push(`${src}: no sound, nothing to cut by silence.`); continue; }
        let own: TranscriptWord[] = [];
        if (listen) { try { own = await this.hear(d, src, args.language); } catch (e) { return fail(`cannot transcribe ${src}: ${String(e)}. Nothing was cut. Use cut:["silences"], or give segments and words yourself.`); } said.push(...own.map((w) => ({ start: w.t, end: w.end, text: w.w }))); }
        const span = (l: { 0: number; 1: number }[]) => l.map((x) => ({ from: x[0], to: x[1] }));
        const mine = typeof args.src === 'string' ? args.src === src : true;
        plans.set(src, planDerush(sc.duration, span(sc.silences), span(sc.freezes), listen ? sentences(own) : mine ? segs : [], listen ? own.map((w) => ({ start: w.t, end: w.end, text: w.w })) : mine ? words : [], clean));
        if (mode === 'face' && !want && !segs.length && !words.length) notes.push(`${src}: silences only. For retakes or fillers, pass cut:["silences","retakes","fillers"]: the speech is then transcribed here.`);
        if (listen && want!.includes('fillers') && !own.some((w) => isFiller(w.w))) notes.push(`${src}: the local transcription heard no filler word (it often drops them): only a careful listen can tell.`);
      } catch (e) { return fail(`cannot measure ${src}: ${String(e)}`); }
    }
    if (!plans.size) return { text: notes.join('\n') || 'nothing to do', isError: false };
    const ops = blocks.flatMap((b) => { const p = plans.get(b.src); return p ? derushOps(b, p) : []; }).sort((x, y) => y.from - x.from);
    const merged: Plan = [...plans.values()].reduce((a, p) => ({ duration: a.duration + p.duration, removed: [...a.removed, ...p.removed], keep: [...a.keep, ...p.keep], saved: a.saved + p.saved }), { duration: 0, removed: [], keep: [], saved: 0 });
    const label = [...plans.keys()].join(', ');
    const checks = srcs.size === 1 && (words.length || said.length) ? verifyPlan(merged, words.length ? words : said) : [];
    if (!words.length && !said.length) notes.push('Cut points were NOT checked against the speech: send "words" (word timings) and the plan will say if a cut falls inside a word.');
    const clips = ofTrack(film, 'video').length + ops.length; if (clips > 200) notes.push(`WARNING: this makes about ${clips} shots and the export takes 200 at most: raise max_pause.`);
    if (args.apply === true && clips > 200) return fail(`Nothing was cut: about ${clips} shots, and the export takes 200 at most. Raise max_pause (now ${opts.maxPause ?? 0.5} s) or min_keep.`);
    if (args.apply !== true) return { text: `${derushText(label, merged, false, notes, checks)}\nTo apply: call video_derush again with apply:true (same arguments). Every cut then goes through video_edit: the film is versioned first and the human can undo.`, isError: false };
    if (!ops.length) return { text: `${derushText(label, merged, false, notes, checks)}\nNothing to cut.`, isError: false };
    const cuts = [...plans].flatMap(([src, p]) => cutsOf(blocks, src, p));
    let last: { text: string; isError: boolean; meta?: ToolMeta } = { text: '', isError: false };
    for (let i = 0; i < ops.length; i += 100) {
      last = await this.tool(d.root, d.disk, 'video_edit', { id: film.id, operations: ops.slice(i, i + 100) }, client);
      if (last.isError) return fail(`cut failed after ${i} cut(s): ${last.text}`);
    }
    film.cuts = [...(film.cuts ?? []), ...cuts]; this.save(d); if (this.doc === d) this.draw();
    return { text: derushText(label, merged, true, notes, checks), isError: false, meta: last.meta };
  }
  /** Recadrage automatique d'un plan large dans le cadre du film : le centre d'intérêt est mesuré (mouvement et détail), le plan est remplacé par des morceaux recadrés. */
  private async reframeTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean; meta?: ToolMeta }> {
    const fail = (text: string): { text: string; isError: boolean } => ({ text, isError: true });
    if (!d.disk || !this.invoke) return fail('reframing needs a workspace folder on disk');
    const film = d.videos.find((x) => x.id === String(args.id ?? '')); if (!film) return fail('unknown video id (video_list)');
    const b = ofTrack(film, 'video').find((x) => x.tag === cleanTag(String(args.tag ?? '')));
    if (!b || !b.src || kindOf(b.src) !== 'video') return fail('tag must name a video block that plays a video file (video_read shows the tags)');
    if (b.crop) return fail(`#${b.tag} is already cropped: remove its crop first (video_edit update {set:{crop:null}}), or reframe an uncropped shot`);
    try {
      const sc = (await this.invoke('studio_reframe_scan', { root: d.root, rel: b.src, from: b.from, to: b.from + b.dur * b.speed })) as { track: [number, number, number][]; faces?: number; width: number; height: number; contrast: number };
      const win = reframeWindow({ w: sc.width, h: sc.height }, { w: film.w, h: film.h });
      if (!win.axis) return { text: `#${b.tag} already has the film's shape (${sc.width}x${sc.height} in ${film.w}x${film.h}): nothing to reframe.`, isError: false };
      const pieces = planReframe(sc.track, b.from, b.from + b.dur * b.speed, { w: sc.width, h: sc.height }, { w: film.w, h: film.h }, { minPiece: typeof args.min_piece === 'number' ? args.min_piece : undefined, minMove: typeof args.min_move === 'number' ? args.min_move : undefined });
      if (args.apply !== true) return { text: `${reframeText(b.tag, pieces, win, sc.contrast, false, sc.faces ?? 0)}\nTo apply: call video_reframe again with apply:true. The film is versioned first and the human can undo.${b.motion.length ? '\nNote: the shot\'s camera motion is not carried over to the pieces.' : ''}`, isError: false };
      const r = await this.tool(d.root, d.disk, 'video_edit', { id: film.id, operations: reframeOps(b, pieces) }, client);
      if (r.isError) return fail(`not applied: ${r.text}`);
      return { text: reframeText(b.tag, pieces, win, sc.contrast, true, sc.faces ?? 0), isError: false, meta: r.meta };
    } catch (e) { return fail(`cannot reframe it: ${String(e)}`); }
  }
  /** Synchronisation de deux prises par le son (multi-caméra, micro séparé). */
  private async syncTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    if (!d.disk || !this.invoke) return { text: 'syncing needs a workspace folder on disk', isError: true };
    await this.listMedia(d).catch(() => undefined);
    const a = String(args.a ?? ''), b = String(args.b ?? '');
    const ok = (p: string): boolean => d.media.some((m) => m.path === p) && ['video', 'audio'].includes(kindOf(p));
    if (!ok(a) || !ok(b) || a === b) return { text: 'a and b must be two different video or audio files of the Studio folder (video_list shows them)', isError: true };
    try {
      const r = (await this.invoke('studio_sync', { root: d.root, a, b, maxOffset: typeof args.max_offset === 'number' ? args.max_offset : null, seconds: typeof args.seconds === 'number' ? args.seconds : null })) as SyncScan;
      return { text: syncText(a, b, r), isError: false };
    } catch (e) { return { text: `cannot sync them: ${String(e)}`, isError: true }; }
  }
  /** Qualité d'un média : changements de plan, flou, bandes noires, taille par rapport au film (ffmpeg, local). */
  private async qualityTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    if (!d.disk || !this.invoke) return { text: 'measuring a media needs a workspace folder on disk', isError: true };
    await this.listMedia(d).catch(() => undefined);
    const path = String(args.path ?? ''), m = d.media.find((x) => x.path === path);
    if (!m || !['video', 'image'].includes(kindOf(path))) return { text: `"${path}" is not a video or image of the folder (video_list shows the media)`, isError: true };
    const film = d.videos.find((x) => x.id === String(args.id ?? ''));
    try {
      const q = (await this.invoke('studio_quality_scan', { root: d.root, rel: path, threshold: typeof args.threshold === 'number' ? args.threshold : null })) as QualityScan;
      return { text: qualityText(path, q, film ? { w: film.w, h: film.h } : undefined, kindOf(path) === 'image'), isError: false };
    } catch (e) { return { text: `cannot measure it: ${String(e)}`, isError: true }; }
  }
  /** Détourage par script : un fond uni (ou un fond connu) devient transparent ; le PNG est écrit dans le dossier, la provenance suit l'image d'origine. */
  /** Contrôle d'un modèle 3D du dossier du Studio : lecture seule, rien n'est écrit. */
  private async modelCheckTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const fail = (text: string): { text: string; isError: boolean } => ({ text, isError: true });
    if (!d.disk || !this.invoke) return fail('checking a model needs a workspace folder on disk');
    const path = typeof args.path === 'string' ? args.path.trim().replace(/\\/g, '/') : '';
    await this.listMedia(d).catch(() => undefined);
    if (kindOf(path) !== 'model' || !d.media.some((m) => m.path === path)) return fail(`"${path}" is not a 3D model of the Studio folder (glb, gltf, obj, stl, fbx; video_list shows the media)`);
    try {
      const buf = (await this.invoke('studio_model_read', { root: d.root, rel: path })) as ArrayBuffer;
      const rep = inspectModel(path.split('.').pop() ?? '', buf);
      return { text: modelReportText(path, rep), isError: false };
    } catch (e) { return fail(`cannot read the model: ${String(e)}`); }
  }
  /** Un modèle venu d'ailleurs entre dans le dossier du Studio : copié avec ses fichiers, contrôlé, déclaré dans la provenance, puis annoncé prêt. */
  private async modelImportTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean }> {
    const fail = (text: string): { text: string; isError: boolean } => ({ text, isError: true });
    if (!d.disk || !this.invoke) return fail('importing a model needs a workspace folder on disk (desktop app)');
    const a = parseModelImport(args); if (typeof a === 'string') return fail(a);
    let done: ModelImported;
    try { done = (await this.invoke('studio_model_import', { root: d.root, from: a.from, name: a.name ?? null })) as ModelImported; } catch (e) { return fail(`cannot import the model: ${String(e)}`); }
    await this.listMedia(d).catch(() => undefined);
    let report: string;
    try { report = modelReportText(done.rel, inspectModel(done.rel.split('.').pop() ?? '', (await this.invoke('studio_model_read', { root: d.root, rel: done.rel })) as ArrayBuffer)); }
    catch (e) { report = `The model was stored but could not be checked (${String(e)}): run model_check on it.`; }
    const p = await this.sourceTool(d, 'media_source', { path: done.rel, origin: a.origin, source: a.source, author: a.author, license: a.license }, client);
    return { text: modelImportText(done, a, report, p.isError ? `Provenance NOT written (${p.text}): declare it with media_source before exporting.` : p.text), isError: false };
  }
  private async cutoutTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean }> {
    const fail = (text: string): { text: string; isError: boolean } => ({ text, isError: true });
    if (!d.disk || !this.invoke) return fail('cutting out needs a workspace folder on disk');
    const a = parseCutout(args); if (typeof a === 'string') return fail(a);
    await this.listMedia(d).catch(() => undefined);
    for (const p of [a.src, a.plate ?? a.src]) if (kindOf(p) !== 'image' || !d.media.some((m) => m.path === p)) return fail(`"${p}" is not an image of the Studio folder (video_list shows the media)`);
    try {
      const c = (await this.invoke('studio_cutout', { root: d.root, rel: a.src, out: a.out, mode: a.mode, color: a.color, similarity: a.similarity, blend: a.blend, feather: a.feather, plate: a.plate, bx: a.box })) as CutoutDone;
      await this.listMedia(d).catch(() => undefined);
      let note = '';
      const from = (await this.sources(d).catch(() => [] as Source[])).find((s) => s.path === a.src);
      if (from) { const p = await this.sourceTool(d, 'media_source', { path: c.out, origin: from.origin, source: from.source, author: from.author, license: from.license, note: `cut out of ${a.src}` }, client); note = p.isError ? `\nProvenance not copied: ${p.text}` : `\nProvenance copied from ${a.src}.`; }
      else note = `\nDeclare the provenance of ${c.out} with media_source before export.`;
      return { text: cutoutText(a, c) + note, isError: false };
    } catch (e) { return fail(`cannot cut it out: ${String(e)}`); }
  }
  /** Parallaxe : des images détourées superposées qui glissent à des vitesses différentes (calques sur la piste texte). */
  private async parallaxTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean; meta?: ToolMeta }> {
    const fail = (text: string): { text: string; isError: boolean } => ({ text, isError: true });
    const film = d.videos.find((x) => x.id === String(args.id ?? '')); if (!film) return fail('unknown video id (video_list)');
    const layers = parseLayers(args.layers); if (typeof layers === 'string') return fail(layers);
    if (d.disk) await this.listMedia(d).catch(() => undefined);
    const bad = layers.filter((l) => kindOf(l.src) !== 'image' || (d.disk && !d.media.some((m) => m.path === l.src)));
    if (bad.length) return fail(`not an image of the Studio folder: ${bad.slice(0, 5).map((l) => l.src).join(', ')}`);
    const dir = args.direction && typeof args.direction === 'object' ? (args.direction as { x?: unknown; y?: unknown }) : undefined;
    const plan = parallaxOps(layers, { start: typeof args.start === 'number' ? args.start : undefined, dur: typeof args.dur === 'number' ? args.dur : undefined, strength: typeof args.strength === 'number' ? args.strength : undefined, dir: dir && typeof dir.x === 'number' && typeof dir.y === 'number' ? { x: dir.x, y: dir.y } : undefined, tagPrefix: typeof args.tag_prefix === 'string' ? cleanTag(args.tag_prefix) || 'couche' : 'couche' });
    if (plan.error) return fail(plan.error);
    const r = await this.tool(d.root, d.disk, 'video_edit', { id: film.id, operations: plan.ops }, client);
    if (r.isError) return fail(`not applied: ${r.text}`);
    return { text: `${layers.length} layers added on the text track (background first, nearest last):\n${plan.lines.join('\n')}\nThe nearest layers must be cut-outs with a TRANSPARENT background (PNG), or they hide the others. Check with video_sheet. Each layer is a normal block: video_edit update {tag, set:{drift, x, y, scale, opacity}}. Provenance (media_source) is needed for each image before export.`, isError: false, meta: r.meta };
  }
  /** Photos réelles animées : un plan par photo, avec un mouvement de caméra vers ce qui compte. Tout passe par video_edit (version avant, annulable). */
  private async photoTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean; meta?: ToolMeta }> {
    const fail = (text: string): { text: string; isError: boolean } => ({ text, isError: true });
    const film = d.videos.find((x) => x.id === String(args.id ?? '')); if (!film) return fail('unknown video id (video_list); create the film first with video_edit {name, format}');
    const photos = parsePhotos(args.photos); if (typeof photos === 'string') return fail(photos);
    if (d.disk) await this.listMedia(d).catch(() => undefined);
    const known = new Set(d.media.map((m) => m.path)), bad = photos.filter((p) => kindOf(p.src) !== 'image' || (d.disk && !known.has(p.src)));
    if (bad.length) return fail(`not an image of the Studio folder: ${bad.slice(0, 5).map((p) => p.src).join(', ')} (video_list shows the media)`);
    const beatSec = film.beat ? 60 / film.beat.bpm : undefined;
    const plan = planPhotos(photos, { dur: typeof args.dur === 'number' ? args.dur : undefined, beatSec, transition: args.transition === null || args.transition === '' ? null : typeof args.transition === 'string' ? args.transition : undefined, tagPrefix: typeof args.tag_prefix === 'string' ? cleanTag(args.tag_prefix) || 'photo' : 'photo' });
    const r = await this.tool(d.root, d.disk, 'video_edit', { id: film.id, operations: plan.ops }, client);
    if (r.isError) return fail(`not applied: ${r.text}`);
    let note = '';
    try { const miss = sourceLines(film, await this.sources(d)).filter((l) => !l.ok && photos.some((p) => p.src === l.path)); if (miss.length) note = `\nProvenance missing for ${miss.map((l) => l.path).slice(0, 5).join(', ')}: declare it with media_source (the export is refused otherwise).`; } catch { /* sans dossier : rien à déclarer */ }
    return { text: `${photos.length} photo(s) animated${beatSec ? ` (lengths follow the film's beat)` : ''}:\n${plan.lines.join('\n')}${note}\nCheck with video_sheet; change one with video_edit update {tag, set:{motion}}.`, isError: false, meta: r.meta };
  }
  /** Texte à l'écran d'une référence (OCR local par Tesseract, s'il est installé). */
  private async ocrTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    if (!d.disk || !this.invoke) return { text: 'reading a reference needs a workspace folder on disk', isError: true };
    await this.listMedia(d).catch(() => undefined);
    const path = String(args.path ?? ''), m = d.media.find((x) => x.path === path);
    if (!m || kindOf(path) !== 'video') return { text: `"${path}" is not a video file of the folder (see video_list for the media)`, isError: true };
    const lang = typeof args.lang === 'string' && /^[a-z_+]{2,24}$/.test(args.lang) ? args.lang : null;
    if (typeof args.lang === 'string' && !lang) return { text: 'lang must be Tesseract language codes like "eng", "fra" or "eng+fra"', isError: true };
    try {
      if (!d.refs) d.refs = parseRefs(await readStore(this.invoke, d.root, REF_FILE));
      const ref = d.refs.find((x) => x.path === path);
      const at = Array.isArray(args.at) ? args.at.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0).slice(0, 12) : [];
      const times = at.length ? at : ocrTimes(ref, ref?.duration ?? 0);
      const r = (await this.invoke('studio_ocr', { root: d.root, rel: path, times, lang })) as { available: boolean; items: { t: number; text: string }[] };
      return { text: ocrText(path, r), isError: false };
    } catch (e) { return { text: `cannot read the text: ${String(e)}`, isError: true }; }
  }
  /** Bruitage synthétisé par le Studio (aucun échantillon de tiers) : fichier neuf dans Studio/sons, provenance déclarée « généré ». */
  /** DA posée sur un film (pour la rappeler à l'IA). */
  filmDa(id: string): string | undefined { return this.doc?.videos.find((x) => x.id === id)?.da; }
  private async sfxTool(d: Doc, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean }> {
    const kind = String(args.kind ?? '');
    if (kind === 'whoosh' && isBanned('whoosh')) return { text: refusal('whoosh'), isError: true };
    if (!(SFX_KINDS as readonly string[]).includes(kind)) return { text: `kind must be one of: ${SFX_KINDS.map((k) => `${k} (${SFX_HELP[k]})`).join('; ')}`, isError: true };
    if (!d.disk || !this.invoke) return { text: 'making a sound needs a workspace folder on disk', isError: true };
    const dur = typeof args.dur === 'number' && Number.isFinite(args.dur) ? args.dur : null, name = typeof args.name === 'string' ? args.name : null;
    try {
      const m = (await this.invoke('studio_sfx', { root: d.root, kind, dur, name })) as { path: string; seconds: number };
      await this.listMedia(d).catch(() => undefined);
      let list: Source[]; list = await this.sources(d);
      const r = setSource(list, { path: m.path, origin: 'generated', source: 'Vaultimate (local synthesis)', license: 'synthesized by Vaultimate from mathematical waveforms; no third-party material', note: `sfx ${kind}` }, d.media.map((x) => x.path), 'Vaultimate', Date.now());
      if (r.dirty) await this.invoke('store_put', { root: d.root, name: PROV_FILE, text: serializeSources(list) });
      return { text: `Made ${m.path} (${kind}, ${m.seconds}s), provenance recorded as generated. Place it with video_edit: {op:'add', track:'son', src:'${m.path}', start: <film second>, dur: ${m.seconds}, volume: 0.8}. Judge by ear is not possible for you: check the level with video_listen.`, isError: false };
    } catch (e) { return { text: `cannot make the sound: ${String(e)}`, isError: true }; }
  }
  /** Tempo et temps forts d'une musique (ou de la bande son d'une vidéo) du dossier. */
  private async tempoTool(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    if (!d.disk || !this.invoke) return { text: 'analysing the tempo needs a workspace folder on disk', isError: true };
    await this.listMedia(d).catch(() => undefined);
    const path = String(args.path ?? ''), m = d.media.find((x) => x.path === path);
    if (!m || kindOf(path) === 'image') return { text: `"${path}" is not an audio or video file of the folder (see video_list for the media)`, isError: true };
    const n = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : undefined);
    try {
      const t = parseTempo(await this.invoke('studio_tempo', { root: d.root, rel: path }));
      if (!t) return { text: 'the tempo analysis returned nothing usable', isError: true };
      return { text: tempoText(path, t, { at: n(args.at), from: n(args.from), to: n(args.to), every: n(args.every) }), isError: false };
    } catch (e) { return { text: `cannot find a tempo: ${String(e)}`, isError: true }; }
  }
  private async referenceTool(d: Doc, tool: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    try { if (!d.refs) d.refs = d.disk && this.invoke ? parseRefs(await readStore(this.invoke, d.root, REF_FILE)) : []; } catch (e) { return { text: String(e), isError: true }; }
    const refs = d.refs!;
    if (tool === 'video_compare') {
      const v = d.videos.find((x) => x.id === String(args.id ?? '')); if (!v) return { text: 'unknown video id', isError: true };
      const r = refs.find((x) => x.path === String(args.ref ?? ''));
      if (!r) return { text: `no analysed reference "${String(args.ref ?? '')}": ${refs.length ? `known: ${refs.map((x) => x.path).join(', ')}` : 'none yet, call reference_analyse with the path of a video file of the folder'}`, isError: true };
      return { text: compareRef(v.name, measureVideo(v), v.w, v.h, r, v), isError: false };
    }
    if (args.path === undefined) return { text: refs.length ? refs.map((r) => refText(r)).join('\n\n') : 'no reference analysed yet: call reference_analyse with the path of a video file of the folder (put it there first)', isError: false };
    if (!d.disk || !this.invoke) return { text: 'analysing a reference needs a workspace folder on disk', isError: true };
    await this.listMedia(d).catch(() => undefined);
    const path = String(args.path), m = d.media.find((x) => x.path === path);
    if (!m || kindOf(path) !== 'video') return { text: `"${path}" is not a video file of the folder (see video_list for the media)`, isError: true };
    try {
      const thr = typeof args.cut_threshold === 'number' && Number.isFinite(args.cut_threshold) ? Math.min(0.6, Math.max(0.1, args.cut_threshold)) : undefined;
      const a = (await this.invoke('studio_analyse', { root: d.root, rel: path, cutThreshold: thr ?? null })) as { probe: RefProbe; log: string; look?: RefLook | null; tempo?: { bpm: number; confidence: number; first_beat: number } | null };
      const sheet = analyseRef(path, a.probe, a.log, Date.now(), { look: a.look, tempo: a.tempo, threshold: thr }); putRef(refs, sheet);
      await this.invoke('store_put', { root: d.root, name: REF_FILE, text: serializeRefs(refs) });
      return { text: refText(sheet), isError: false };
    } catch (e) { return { text: `cannot analyse the reference: ${String(e)}`, isError: true }; }
  }
  /** La bibliothèque de références et de styles (`styles.json`) : relue à chaque fois, une écriture après l'autre. */
  private libraryTurn: Promise<unknown> = Promise.resolve();
  private libraryTool(d: Doc, tool: string, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    const run = async (): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> => {
      if (!d.disk || !this.invoke) return { text: 'references are kept in the Studio folder: desktop app only', isError: true };
      try {
        const lib = parseLibrary(await readStore(this.invoke, d.root, REFS_FILE));
        const by = (client.trim().split(/\s+/)[0] || 'IA').slice(0, 30);
        if (tool === 'reference_list') {
          if (!d.refs) d.refs = parseRefs(await readStore(this.invoke, d.root, REF_FILE));
          return libraryText(lib, d.refs, typeof args.style === 'string' ? args.style : undefined);
        }
        if (tool === 'reference_look') {
          const key = String(args.id ?? args.path ?? ''), item = findRef(lib, key), path = item?.path ?? (typeof args.path === 'string' ? args.path : '');
          if (!path) return { text: item ? `"${item.title}" is a link only (${item.url}): Vaultimate downloads nothing, ask the human to drop the file` : `unknown reference "${key}" (see reference_list)`, isError: true };
          const url = String(await this.invoke('studio_board', { root: d.root, rel: path }));
          const data = url.split(',')[1] ?? '';
          if (!data) return { text: 'the picture could not be read back', isError: true };
          return { text: `${path}: ${/\.(png|jpe?g)$/i.test(path) ? 'the image' : '12 frames spread over the video, left to right then top to bottom'}. Write what you see with reference_add (id, observation).`, isError: false, images: [{ mime: 'image/jpeg', data }] };
        }
        let out;
        if (tool === 'reference_add') {
          let media: string[] | null = null;
          if (typeof args.path === 'string' && args.path) { await this.listMedia(d).catch(() => undefined); media = d.media.map((m) => m.path); }
          out = addRef(lib, args, by, Date.now(), media);
        } else if (args.remove !== undefined) out = removeRef(lib, String(args.remove)) ? { text: 'Reference removed from the library (the file stays).', isError: false } : { text: 'unknown reference', isError: true };
        else out = saveStyle(lib, args, by, Date.now());
        if (!out.isError) await this.invoke('store_put', { root: d.root, name: REFS_FILE, text: serializeLibrary(lib) });
        return { text: out.text, isError: out.isError };
      } catch (e) { return { text: `cannot use the references: ${String(e)}`, isError: true }; }
    };
    const next = this.libraryTurn.then(run, run); this.libraryTurn = next;
    return next;
  }
  /** Fiches de provenance (`provenance.json` du dossier) : chargées à la demande, écrites à chaque déclaration. */
  private async sources(d: Doc): Promise<Source[]> {
    if (d.sources) return d.sources;
    d.sources = d.disk && this.invoke ? parseSources(await readStore(this.invoke, d.root, PROV_FILE)) : [];
    return d.sources;
  }
  private async sourceTool(d: Doc, tool: string, args: Record<string, unknown>, client: string): Promise<{ text: string; isError: boolean }> {
    let list: Source[]; try { list = await this.sources(d); } catch (e) { return { text: String(e), isError: true }; }
    if (tool === 'video_sources') {
      const v = d.videos.find((x) => x.id === String(args.id ?? '')); if (!v) return { text: 'unknown video id', isError: true };
      return { text: sourcesText(v, sourceLines(v, list)), isError: false };
    }
    if (!d.disk || !this.invoke) return { text: 'provenance is kept in the workspace folder: open one on disk', isError: true };
    await this.listMedia(d).catch(() => undefined);
    const r = setSource(list, args, d.media.map((m) => m.path), (client.trim().split(/\s+/)[0] || 'IA'), Date.now(), d.mediaInfo);
    if (r.dirty) { try { await this.invoke('store_put', { root: d.root, name: PROV_FILE, text: serializeSources(list) }); } catch (e) { return { text: `cannot save the provenance: ${String(e)}`, isError: true }; } if (this.doc === d) this.draw(); }
    return { text: r.text, isError: r.isError };
  }
  /** `video_sheet` : n images du film entier dans une seule image (une passe de ffmpeg). */
  private async sheet(d: Doc, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    const plan = planSheet(d.videos, args);
    if (typeof plan === 'string') return { text: plan, isError: true };
    if (!d.disk || !this.invoke) return { text: 'a contact sheet needs a workspace folder on disk (ffmpeg renders it): no image here', isError: true };
    const small: Video = { ...plan.video, w: plan.w, h: plan.h };
    const spec = await this.smallSpec(d, small, `planche-${plan.video.id.replace(/[^a-z0-9]/gi, '').slice(0, 14)}`);
    if (typeof spec === 'string') return { text: spec, isError: true };
    try {
      const r = (await this.invoke('studio_render', { root: d.root, spec: JSON.stringify({ ...spec, folder: null, ...(plan.shots ? { sheet_at: plan.times } : { sheet: plan.n }) }) })) as { out: string };
      const url = String(await this.invoke('studio_image', { root: d.root, rel: r.out }));
      const data = url.split(',')[1] ?? '';
      if (!data) return { text: 'the sheet could not be read back', isError: true };
      return { text: sheetCaption(plan, r.out), isError: false, images: [{ mime: 'image/png', data }] };
    } catch (e) { return { text: `cannot render the sheet: ${String(e)}`, isError: true }; }
  }
  /** `video_listen` : le son du montage en chiffres (silences, niveau) et sa courbe en image. */
  private async listen(d: Doc, args: Record<string, unknown>, brief?: BriefLike): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    const v = d.videos.find((x) => x.id === String(args.id ?? ''));
    if (!v) return { text: 'unknown video id', isError: true };
    if (!total(v)) return { text: 'this video is empty: nothing to hear', isError: true };
    if (!d.disk || !this.invoke) return { text: 'listening needs a workspace folder on disk (ffmpeg analyses the sound): nothing to hear here', isError: true };
    if (args.brief !== undefined && !brief) return { text: `unknown brief id "${String(args.brief)}": give the id of a brief (brief_list)`, isError: true };
    const small: Video = { ...v, w: 320, h: Math.max(16, Math.round(320 * v.h / v.w / 2) * 2) };
    const spec = await this.smallSpec(d, small, `ecoute-${v.id.replace(/[^a-z0-9]/gi, '').slice(0, 14)}`);
    if (typeof spec === 'string') return { text: spec, isError: true };
    try {
      const r = (await this.invoke('studio_render', { root: d.root, spec: JSON.stringify({ ...spec, folder: null, listen: true }) })) as { out: string; log: string };
      const m = parseListen(r.log ?? '', total(v));
      let text = listenText(v, m, r.out);
      if (brief) { const { rules, manual } = videoRules(brief); const audio = rules.filter((x) => AUDIO_RULES.includes(x.name)); if (audio.length) text += '\n' + videoCheckText(brief, audio, [], checkVideo(audio, measureVideo(v), m)); else text += `\nBrief ${brief.id}: no sound rule to check (write e.g. "niveau_max_lufs <= -14" or "silence_max_s <= 1.5").`; void manual; }
      const url = String(await this.invoke('studio_image', { root: d.root, rel: r.out }));
      const data = url.split(',')[1] ?? '';
      return { text, isError: false, images: data ? [{ mime: 'image/png', data }] : undefined };
    } catch (e) { return { text: `cannot analyse the sound: ${String(e)}`, isError: true }; }
  }
  private save(d = this.doc): void {
    if (d) this.films.stale(d.sel);
    if (!d?.disk || !this.invoke || d.error) return;
    // Un fichier par film : seuls les films modifiés sont réécrits, après une courte pause, un enregistrement à la fois.
    const inv = this.invoke; clearTimeout(d.timer);
    d.timer = setTimeout(() => {
      d.writing = d.writing.then(() => saveFilms(storeIO(inv, d.root), d.videos, d.saved)).then(() => undefined, (e) => toast(false, `Enregistrement impossible : ${String(e)}`));
    }, 300);
  }
  private get video(): Video | undefined { return this.doc?.videos.find((v) => v.id === this.doc?.sel); }
  private get block(): Block | undefined { return this.video?.blocks.find((b) => b.id === this.doc?.block); }
  private snapshot(): string { return JSON.stringify(this.doc?.videos ?? []); }
  private remember(before = this.snapshot()): void { const d = this.doc!; d.undo.push(before); if (d.undo.length > 80) d.undo.shift(); d.redo = []; d.ai = null; }
  private commit(change: () => void): void { if (!this.doc) return; this.remember(); change(); const v = this.video; if (v) reflow(v); this.save(); this.draw(); }
  private history(from: 'undo' | 'redo'): void {
    const d = this.doc; if (!d) return; const s = d[from].pop(); if (s === undefined) return;
    d[from === 'undo' ? 'redo' : 'undo'].push(this.snapshot());
    d.videos = JSON.parse(s) as Video[]; d.ai = null; d.range = null; if (!this.video) d.sel = d.videos[0]?.id ?? ''; this.save(); this.draw();
  }

  /* ---------- mes vidéos ---------- */
  private openFilm(id: string): void { const d = this.doc; if (!d) return; this.stop(); this.panel = false; this.filmPanel = false; this.exportMenu = false; Object.assign(d, { sel: id, block: '', mark: '', range: null, t: 0, picked: null }); if (d.ai?.film !== id) d.ai = null; this.home = false; this.draw(); this.element.focus({ preventScroll: true }); }
  goHome(): void { this.stop(); this.cutting = false; this.home = true; this.draw(); }
  private canFile(d: Doc): boolean { if (d.locked) toast(false, 'Le rangement est illisible : rien n’est écrit par-dessus.'); return !d.locked; }
  private saveLibrary(d: Doc): void {
    if (!d.disk || !this.invoke || d.error || d.locked) return;
    const inv = this.invoke; d.writing = d.writing.then(() => inv('store_put', { root: d.root, name: LIBRARY_FILE, text: serializeFilmLibrary(d.library) })).then(() => undefined, (e) => toast(false, `Rangement non enregistré : ${String(e)}`));
  }
  /** Rangement à la main : appliqué tout de suite, annulable depuis le message. */
  private fileFilms(list: Change[]): void {
    const d = this.doc; if (!d || !this.canFile(d)) { this.draw(); return; }
    const undo = snapshotLibrary(d.library, d.videos, ''), before = list.some((c) => c.name !== undefined) ? JSON.stringify(d.videos) : '', n = applyChanges(d.library, d.videos, list, Date.now());
    if (n) { if (before) { d.undo.push(before); d.redo = []; this.save(d); } this.saveLibrary(d); toast(true, `${changeText(list, n)}.`, { label: 'Annuler', run: () => this.unfile(d, undo) }); }
    this.draw();
  }
  private unfile(d: Doc, undo: Undo): void { d.library = restoreLibrary(undo, d.videos); d.filed = null; this.save(d); this.saveLibrary(d); if (this.doc === d) this.draw(); toast(true, 'Rangement annulé.'); }
  private filmLibraryRun(d: Doc, args: Record<string, unknown>, client: string): { text: string; isError: boolean } {
    if (args.changes !== undefined && d.locked) return { text: 'the filing of the videos is unreadable on disk: nothing is written over it. Tell the human.', isError: true };
    const before = JSON.stringify(d.videos), r = filmLibraryTool(d.library, d.videos, args, Date.now());
    if (r.dirty) {
      if (JSON.stringify(d.videos) !== before) { d.undo.push(before); d.redo = []; this.save(d); }
      const by = (client.trim().split(/\s+/)[0] || 'L’IA').slice(0, 30), was = d.filed?.undo; d.filed = { by, undo: was ? { ...was, text: `${was.text}, puis ${r.said!.toLowerCase()}`.slice(0, 200) } : r.undo! };
      this.saveLibrary(d); if (this.doc === d) this.draw();
      if (this.doc !== d || !this.home || !this.element.isConnected) toast(true, `${by} : ${r.said}.`);
    }
    return { text: r.text, isError: r.isError };
  }
  /** Une vignette à la fois : ouvrir quarante vidéos d'un coup gèlerait l'écran. */
  private thumbTurn: Promise<unknown> = Promise.resolve();
  private thumb(id: string): Promise<HTMLCanvasElement | null> {
    const d = this.doc, next = this.thumbTurn.then(async () => {
      const v = d?.videos.find((x) => x.id === id); if (!d || !v || !this.home) { this.films.stale(id); return null; }
      return filmThumb(v, async (rel) => this.fileUrl(String(await this.invoke!('studio_media_path', { root: d.root, rel }))));
    });
    this.thumbTurn = next.catch(() => undefined); return next;
  }

  /* ---------- médias ---------- */
  private player(src: string): HTMLVideoElement | HTMLAudioElement | HTMLImageElement | null {
    const d = this.doc; if (!d || !src || !this.invoke) return null;
    const had = this.els.get(src); if (had) return had;
    const kind = kindOf(src);
    const el = kind === 'video' ? document.createElement('video') : kind === 'audio' ? new Audio() : new Image();
    if (el instanceof HTMLMediaElement) { el.preload = 'auto'; el.addEventListener('seeked', () => this.paint()); el.addEventListener('loadeddata', () => this.paint()); }
    // Sans `crossOrigin`, un calque image rend le canevas illisible (« SecurityError ») : ni image de contrôle, ni export.
    else { el.crossOrigin = 'anonymous'; el.addEventListener('load', () => this.paint()); }
    this.els.set(src, el);
    void this.invoke('studio_media_path', { root: d.root, rel: src }).then((p) => { el.src = this.fileUrl(String(p)); }).catch(() => this.els.delete(src));
    return el;
  }
  private async info(src: string): Promise<{ duration: number; audio: boolean }> {
    const had = this.durations.get(src); if (had) return had;
    let v = { duration: 0, audio: kindOf(src) !== 'image' };
    try { const p = (await this.invoke?.('studio_probe', { root: this.doc!.root, rel: src })) as { duration: number; audio: boolean } | undefined; if (p) v = { duration: p.duration, audio: p.audio }; this.durations.set(src, v); } catch { /* ffprobe absent : durée par défaut */ }
    return v;
  }
  private async addMedia(src: string, replace?: Block): Promise<void> {
    const d = this.doc; if (!d) return;
    const kind = kindOf(src), info = kind === 'image' ? { duration: 0, audio: false } : await this.info(src);
    if (!this.video) this.newVideo('vide');
    const v = this.video!;
    if (replace) {
      if ((replace.track === 'son') !== (kind === 'audio')) { toast(false, replace.track === 'son' ? 'Choisis un son.' : 'Choisis une vidéo ou une image.'); return; }
      this.commit(() => { replace.src = src; replace.from = 0; if (info.duration) replace.dur = Math.min(replace.dur, info.duration); });
      toast(true, 'Média remplacé.'); return;
    }
    const name = cleanTag(src.split('/').pop()!.replace(/\.\w+$/, '')) || 'plan';
    this.commit(() => {
      const sel = this.block;
      const b = addBlock(v, { track: kind === 'audio' ? 'son' : 'video', tag: name.slice(0, 18), src, dur: info.duration || (kind === 'audio' ? Math.max(5, total(v)) : 3), start: kind === 'audio' ? d.t : 0 }, sel?.track === 'video' ? sel.id : undefined);
      d.block = b.id; d.t = b.start;
    });
  }
  private async importFiles(): Promise<void> {
    const d = this.doc; if (!d) return;
    if (!d.disk || !this.invoke) { toast(false, 'Ouvre un dossier sur cet ordinateur pour importer.'); return; }
    try {
      const reports = ((await this.invoke('studio_import', { root: d.root })) as RushReport[] | null) ?? [];
      await this.afterImport(d, reports);
    } catch (e) { toast(false, `Import impossible : ${String(e)}`); }
  }
  /** Fichiers glissés dans la fenêtre : envoyés par morceaux (jamais un film entier en mémoire), contrôlés puis rangés. */
  private async dropFiles(files: File[]): Promise<void> {
    const d = this.doc; if (!d || !files.length) return;
    if (!d.disk || !this.invoke || !this.putBytes) { toast(false, 'Ouvre un dossier sur cet ordinateur pour déposer des fichiers.'); return; }
    const reports: RushReport[] = [];
    for (const [i, file] of files.entries()) {
      const label = `Dépôt ${i + 1}/${files.length} : ${file.name}`;
      try {
        for (const { start, end } of chunkRanges(file.size)) {
          this.say(`${label} (${Math.round((end / Math.max(1, file.size)) * 100)} %)`);
          await this.putBytes('studio_rush_chunk', await file.slice(start, end).arrayBuffer(), { 'x-root': encodeURIComponent(d.root), 'x-name': encodeURIComponent(file.name), 'x-offset': String(start) });
        }
        reports.push((await this.invoke('studio_rush_finish', { root: d.root, name: file.name })) as RushReport);
      } catch (e) { reports.push({ name: file.name, rel: null, assessment: null, size: file.size, thumbnail: null, error: String(e) }); }
    }
    await this.afterImport(d, reports);
  }
  /** Ce qui avance : une ligne sur « Mes vidéos », un message dans le montage. */
  private say(text: string): void { this.busy = text; if (this.home && this.element.isConnected) this.films.say(text); else if (text) toast(true, text); }
  private async afterImport(d: Doc, reports: RushReport[]): Promise<void> {
    this.busy = ''; if (!reports.length) { this.draw(); return; }
    const summary = summarizeRushes(reports);
    if (summary.imported && this.home) {
      await this.listMedia(d).catch(() => undefined);
      const made = this.draftFilms(d, reports.flatMap((r) => (r.rel && r.assessment ? [{ rel: r.rel, name: r.name, kind: r.assessment.kind, duration: r.assessment.duration, width: r.assessment.width, height: r.assessment.height }] : [])));
      this.draw(); toast(summary.failed === 0, [made.length === 1 ? `« ${made[0]!.name} » est ajoutée. Dis à ton IA ce que tu veux en faire.` : made.length ? `${made.length} brouillons créés. Dis à ton IA ce que tu veux en faire.` : summary.message, ...summary.details.slice(0, 4)].join('\n'));
      return;
    }
    if (summary.imported) { await this.listMedia(d); this.openTab('media'); this.draw(); }
    toast(summary.failed === 0, [summary.message, ...summary.details.slice(0, 4)].join('\n'));
  }
  /** Un dépôt sur « Mes vidéos » : le média est déjà rangé, on crée le brouillon qui le montre. */
  private draftFilms(d: Doc, media: DroppedMedia[]): Video[] {
    const groups = draftsFor(media); if (!groups.length) return [];
    const now = Date.now(), folder = d.locked ? '' : this.films.folder; d.undo.push(JSON.stringify(d.videos)); d.redo = [];
    const made = groups.map((g, i) => {
      const lead = g.find((m) => m.kind !== 'audio') ?? g[0]!, v = fromModel('vide', filmNameOf(lead.name), formatFor(lead.width, lead.height));
      for (const m of g) addBlock(v, { track: m.kind === 'audio' ? 'son' : 'video', tag: m.kind === 'audio' ? 'son' : 'plan', src: m.rel, dur: m.kind === 'image' ? 3 : Math.max(0.1, m.duration || 3), fit: fitFor(m, v) });
      if (!v.blocks.some((b) => b.track === 'video')) addBlock(v, { track: 'video', tag: 'fond', dur: total(v) });
      d.videos.unshift(v); d.library.films[v.id] = { dropped: now + i, src: lead.rel, ...(folder ? { folder } : {}) }; return v;
    });
    d.sel = made.at(-1)!.id; this.save(d); this.saveLibrary(d); return made;
  }
  private newVideo(model: string): void {
    const d = this.doc!; const m = MODELS.find((x) => x.id === model), mine = d.templates.find((x) => x.id === model);
    this.show(mine ? fromTemplate(mine, `${mine.name} · ${d.videos.length + 1}`) : fromModel(model, `${!m || m.id === 'vide' ? say('Vidéo') : say(m.label)} · ${d.videos.length + 1}`));
  }
  private show(v: Video): void { const d = this.doc!; this.home = false; const folder = this.films.folder; if (folder && !d.locked) { d.library.films[v.id] = { folder }; this.saveLibrary(d); } this.commit(() => { d.videos.unshift(v); d.sel = v.id; d.block = ''; d.mark = ''; d.range = null; d.t = 0; }); }
  private saveTemplates(): void {
    const d = this.doc; if (!d?.disk || !this.invoke || d.error) return;
    void this.invoke('store_put', { root: d.root, name: 'video-models.json', text: JSON.stringify(d.templates) }).catch((e) => toast(false, `Enregistrement du modèle impossible : ${String(e)}`));
  }
  /** Applique un mouvement ou une transition au plan choisi ; sans plan choisi, à tous les plans. */
  private applyLook(prop: 'motion' | 'transition', id: string): void {
    const v = this.video; if (!v) { toast(false, 'Crée d’abord une vidéo.'); return; }
    const one = this.block?.track === 'video' ? this.block : null, clips = one ? [one] : ofTrack(v, 'video');
    if (!clips.length) { toast(false, 'La vidéo n’a pas encore de plan.'); return; }
    const first = ofTrack(v, 'video')[0];
    if (prop === 'transition' && one && one === first) { toast(false, 'Le premier plan n’a rien avant lui : choisis un plan suivant.'); return; }
    this.commit(() => { for (const c of clips) { if (prop === 'motion') c.motion = motionKeys(id); else if (c !== first) c.transition = id; } });
    const d = this.doc!; const c = one ?? clips[0];
    d.t = Math.max(0, c.start - (prop === 'transition' ? 0.4 : 0)); this.paint(); this.placeHead();
    toast(true, one ? `Appliqué à #${one.tag}.` : 'Appliqué à tous les plans.');
  }

  /* ---------- passages surlignés ---------- */
  private cutSelection(keep: boolean): void {
    const d = this.doc, v = this.video, r = d?.range; if (!d || !v || !r) return;
    this.stop();
    this.commit(() => { if (keep) keepRange(v, r.a, r.b); else cutRange(v, r.a, r.b); d.t = keep ? 0 : Math.min(r.a, total(v)); d.range = null; d.block = ''; d.mark = ''; });
    toast(true, keep ? 'Seul le passage est gardé. Ctrl+Z pour revenir.' : 'Passage supprimé. Ctrl+Z pour revenir.');
  }
  private markSelection(): void {
    const d = this.doc, v = this.video, r = d?.range; if (!d || !v || !r) return;
    this.commit(() => { d.mark = addMark(v, r.a, r.b).id; d.range = null; d.block = ''; });
    this.element.querySelector<HTMLTextAreaElement>('[data-vd-prop="note"]')?.focus();
  }
  private get mark(): Mark | undefined { return this.video?.marks?.find((m) => m.id === this.doc?.mark); }

  /* ---------- écran ---------- */
  draw(): void {
    const d = this.doc; if (!d) return;
    this.element.classList.toggle('vd-home', this.home);
    if (this.home) { this.films.draw(); return; }
    const v = this.video, b = this.block;
    const tabs = ([['media', 'Médias'], ['text', 'Textes'], ['anims', 'Animer'], ['models', 'Modèles'], ['versions', 'Versions'], ['rendus', 'Rendus']] as const).map(([id, l]) => `<button data-vd="tab" data-arg="${id}" aria-pressed="${this.panel && this.tab === id}">${l}</button>`).join('');
    const picked = d.picked, images = d.media.filter((m) => kindOf(m.path) === 'image');
    const fromImages = picked ? `<button class="btn fill" data-vd="slides"${picked.length < 2 ? ' disabled' : ''}>Créer la vidéo (${picked.length})</button><button class="btn" data-vd="pick-off">Annuler</button><p class="vd-hint">Clique les images dans l’ordre voulu.</p>`
      : images.length > 1 ? '<button class="btn" data-vd="pick-on">Images → vidéo</button>' : '';
    const item = (m: Media): string => { const k = kindOf(m.path), n = picked ? picked.indexOf(m.path) + 1 : 0; const btn = `<button class="vd-media" data-vd="media" data-arg="${esc(m.path)}" title="${esc(m.path)}"${picked ? ` aria-pressed="${n > 0}"` : ''}><i class="vd-k vd-k-${k}">${picked ? n || '' : k === 'audio' ? '♪' : k === 'image' ? '▣' : k === 'model' ? '◆' : '▶'}</i><span>${esc(m.path.split('/').pop()!)}</span></button>`; return k === 'model' && !picked ? `<span class="vd-mrow">${btn}<button class="btn vd-eye" data-vd="view3d" data-arg="${esc(m.path)}" title="Voir le modèle en 3D">Voir</button></span>` : btn; };
    const shown = picked ? images : d.media, byPath = new Map(shown.map((m) => [m.path, m])), folders = mediaFolders(shown.map((m) => m.path));
    const tree = folders.map((x, i) => { const open = !!picked || folders.length === 1 || this.openFolders.has(x.id); return `${x.section !== folders[i - 1]?.section ? `<b class="vd-h">${x.section}</b>` : ''}<button class="vd-folder" data-vd="folder" data-arg="${esc(x.id)}" aria-expanded="${open}"><i>${open ? '▾' : '▸'}</i><span>${esc(x.label)}</span><small>${x.paths.length}</small></button>${open ? `<div class="vd-files">${x.paths.map((p) => item(byPath.get(p)!)).join('')}</div>` : ''}`; }).join('');
    const media = `<button class="btn fill" data-vd="import">+ Importer</button>${fromImages}${d.media.length ? tree : '<p class="vd-hint">Tes vidéos, images et sons apparaîtront ici.</p>'}`;
    if (this.panel && this.tab === 'versions') void this.refreshVersions(d);
    if (this.panel && this.tab === 'rendus') void this.refreshRendus(d);
    const versions = !v ? '<p class="vd-hint">Ouvre un film.</p>' : !d.disk ? '<p class="vd-hint">Les versions demandent un dossier sur cet ordinateur.</p>' : `<input data-vd-vname placeholder="Nom de la version (facultatif)" aria-label="Nom de la version" maxlength="80"><button class="btn fill" data-vd="ver-save">Ranger une version</button>${d.versionsOf === v.id ? (d.versions.length ? d.versions.map((x) => `<div class="vd-ver"><b>${x.auto ? '' : '★ '}${esc(x.label || `Version ${x.n}`)}</b><small>v${x.n} · ${esc(x.by)} · ${new Date(x.t).toLocaleString()} · ${Math.round(x.film.blocks.length)} blocs</small><button class="btn" data-vd="ver-restore" data-arg="${x.n}">Restaurer</button></div>`).join('') : '<p class="vd-hint">Aucune version pour ce film. Une version automatique est rangée avant chaque modification par une IA.</p>') : '<p class="vd-hint">Chargement…</p>'}`;
    const clipSel = b?.track === 'video' ? b : null;
    const card = (prop: 'motion' | 'transition', id: string, label: string, on: boolean): string => `<button class="vd-fx" data-vd="fx" data-arg="${prop}|${id}" aria-pressed="${on}"><i class="vd-demo vd-demo-${id || 'cut'}"><s></s><s></s></i><span>${label}</span></button>`;
    const looks = `<p class="vd-hint">${clipSel ? `Pour le plan #${esc(clipSel.tag)}.` : 'Aucun plan choisi : appliqué à tous.'}</p>
      <b class="vd-h">Mouvement</b><div class="vd-fxgrid">${MOTIONS.map((m) => card('motion', m.id, m.label, !!clipSel && motionName(clipSel.motion) === m.id)).join('')}</div>
      <b class="vd-h">Transition</b><div class="vd-fxgrid">${TRANSITIONS.map(([id, l]) => card('transition', id, l, !!clipSel && clipSel.transition === id)).join('')}</div>`;
    const texts = `<b class="vd-h">Éléments animés</b><div class="vd-els">${elementLibrary().filter((e) => (e.type === 'texte' || e.type === 'verre') && e.category !== 'Cadres').map((e) => `<button data-vd="add-el" data-arg="${esc(e.id)}" title="${esc(e.use ?? '')}"><canvas data-el-canvas="${esc(e.id)}"></canvas><span>${esc(e.name)}</span></button>`).join('')}</div><b class="vd-h">Texte simple</b>` + STYLES.map((s) => `<button class="vd-style" data-vd="add-text" data-arg="${s.id}"><b style="color:${s.color};background:${s.bg || '#262626'}">${s.label}</b></button>`).join('') + '<p class="vd-hint">Le texte est ajouté à l’endroit de la tête de lecture.</p>';
    const model = (id: string, label: string, w: number, h: number): string => `<button class="vd-model" data-vd="model" data-arg="${id}"><i style="width:${Math.round(34 * Math.min(1, w / h))}px;height:${Math.round(34 * Math.min(1, h / w))}px"></i><span>${esc(label)}</span></button>`;
    const models = MODELS.map((m) => { const f = VFORMATS.find((x) => x.id === m.format)!; return model(m.id, m.label, f.w, f.h); }).join('');
    const mine = d.templates.map((t) => `<span class="vd-mine">${model(t.id, t.name, t.w, t.h)}<button data-vd="drop-model" data-arg="${t.id}" aria-label="Retirer le modèle ${esc(t.name)}" title="Retirer ce modèle">×</button></span>`).join('');
    const library = `${v ? '<button class="btn" data-vd="save-model">+ Ma vidéo en modèle</button>' : ''}${mine ? `<b class="vd-h">Mes modèles</b>${mine}<b class="vd-h">Fournis</b>` : ''}${models}`;
    const swatches = (prop: string, value: string): string => `<span class="vd-swatches">${SWATCHES.map((c) => `<button data-vd="set" data-arg="${prop}|${c}" style="background:${c}" aria-label="Couleur ${c}" aria-pressed="${value.toLowerCase() === c}"></button>`).join('')}</span>`;
    const anims = (prop: 'in' | 'out', value: Anim): string => `<span class="vd-anims">${ANIMS.map(([id, l]) => `<button data-vd="set" data-arg="${prop}|${id}" aria-pressed="${value === id}" title="${l}">${{ none: '∅', fade: '◐', 'slide-up': '↑', 'slide-down': '↓', 'slide-left': '←', 'slide-right': '→', pop: '✸', zoom: '⤢' }[id]}</button>`).join('')}</span>`;
    const range = (prop: string, label: string, value: number, min: number, max: number, step: number): string => `<label>${label} <output>${prop === 'tdur' ? `${Math.round(value * 100) / 100} s` : `${Math.round(value * 100)} %`}</output><input type="range" data-vd-prop="${prop}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
    const m = this.mark;
    const props = m && !b ? `
      <b class="vd-h">À retravailler · #${m.tag}</b><p class="vd-hint">${clock(m.start)} → ${clock(m.end)}</p>
      <label>Ce qu’il faut changer<textarea data-vd-prop="note" rows="4" placeholder="Ex. : plus rythmé, changer le texte…">${esc(m.note)}</textarea></label>${m.reply ? `<p class="vd-hint">Réponse de l’IA : ${esc(m.reply)}</p>` : ''}
      <button class="btn fill" data-vd="cite-mark">Copier pour mon IA</button><button class="btn" data-vd="drop-mark">Retirer le repère</button>` : b ? `
      <label class="vd-tag">Étiquette<span>#<input data-vd-prop="tag" value="${esc(b.tag)}"><button data-vd="cite" title="Copier la référence pour ton IA">⧉</button></span></label>
      ${b.track === 'texte' ? `<label>Texte<textarea data-vd-prop="text" rows="3">${esc(b.text)}</textarea></label>${(findElement(b.el)?.spec as Partial<TexteSpec> | undefined)?.mark ? '<p class="vd-hint">Les mots entre [[ et ]] ressortent.</p>' : ''}
        <label>Style<select data-vd-prop="style">${STYLES.map((s) => `<option value="${s.id}"${s.id === b.style ? ' selected' : ''}>${s.label}</option>`).join('')}</select></label>
        <label>Couleur</label>${swatches('color', b.color)}<label>Fond du texte</label>${swatches('bg', b.bg)}
        ${range('size', 'Taille', b.size, 0.03, 0.2, 0.005)}${range('y', 'Hauteur', b.y, 0.05, 0.95, 0.01)}
        <label>Entrée</label>${anims('in', b.in)}<label>Sortie</label>${anims('out', b.out)}` : ''}
      ${b.track === 'video' && !b.src ? `<label>Couleur du fond</label>${swatches('fill', b.fill)}` : ''}
      ${b.track === 'video' ? `<label>Mouvement<select data-vd-prop="motion">${motionName(b.motion) === 'perso' ? '<option value="perso" selected>Sur mesure</option>' : ''}${MOTIONS.map((x) => `<option value="${x.id}"${motionName(b.motion) === x.id ? ' selected' : ''}>${x.label}</option>`).join('')}</select></label>
        ${v && ofTrack(v, 'video')[0] !== b ? `<label>Transition avant ce plan<select data-vd-prop="transition">${TRANSITIONS.map(([id, l]) => `<option value="${id}"${b.transition === id ? ' selected' : ''}>${l}</option>`).join('')}</select></label>${b.transition ? range('tdur', 'Durée de la transition', b.tdur, 0.1, 1.5, 0.05) : ''}` : ''}
        ${b.src ? `<label>Cadrage<select data-vd-prop="fit"><option value="contain"${b.fit === 'contain' ? ' selected' : ''}>Image entière</option><option value="cover"${b.fit === 'cover' ? ' selected' : ''}>Plein cadre</option></select></label>` : ''}` : ''}
      ${b.track !== 'texte' ? `<button class="btn" data-vd="replace" aria-pressed="false">${b.src ? 'Remplacer le média' : 'Mettre un média'}</button>` : ''}
      ${b.src && kindOf(b.src) !== 'image' ? `${range('volume', 'Volume', b.volume, 0, 2, 0.05)}` : ''}
      ${b.src && kindOf(b.src) === 'video' ? `<label>Vitesse<select data-vd-prop="speed">${[0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => `<option value="${s}"${s === b.speed ? ' selected' : ''}>×${s}</option>`).join('')}</select></label>` : ''}
      <label>Durée (s)<input type="number" step="0.1" min="0.1" data-vd-prop="dur" value="${b.dur}"></label>`
      : v && this.filmPanel ? `<b class="vd-h">Réglages du film</b><label>Format</label><span class="vd-formats">${VFORMATS.map((f) => `<button data-vd="format" data-arg="${f.id}" aria-pressed="${v.w === f.w && v.h === f.h}">${f.label}</button>`).join('')}</span><b class="vd-h">Son du film</b>${soundPanel(v)}${cutsHtml(v)}` : '';
    const ib = (act: string, icon: string, label: string, off: boolean): string => `<button class="vd-ic" data-vd="${act}" title="${label}" aria-label="${label}"${off ? ' disabled' : ''}>${icon}</button>`;
    const end = v ? total(v) : 0, span = Math.max(10, end * 1.08);
    // Le nom de l'IA reste sur chaque bloc qu'elle a touché, jusqu'à ce que tu gardes ou annules.
    const who = (id: string): string => { for (let g = d.ai; g; g = g.was) if (g.ids.includes(id)) return g.by; return ''; };
    const tracks = TRACKS.map(([id, label]) => `<div class="vd-row"><span class="vd-rowname">${label}</span><div class="vd-lane" data-lane="${id}">${v ? ofTrack(v, id).map((x) => `<div class="vd-block vd-${id}${x.id === d.block ? ' on' : ''}${who(x.id) ? ' ai' : ''}${this.arrive.has(x.id) ? ' arrive' : ''}" data-block="${x.id}" role="button" tabindex="0" aria-label="${esc(x.tag)}, ${x.dur} secondes" title="#${esc(x.tag)}${who(x.id) ? ` · ${esc(who(x.id))}` : ''}" style="${this.arrive.has(x.id) ? `animation-delay:${this.arrive.get(x.id)! * 140}ms;` : ''}left:${(x.start / span) * 100}%;width:${(x.dur / span) * 100}%${id === 'video' && !x.src ? `;--fill:${x.fill}` : ''}"><i data-edge="start"></i><span>${x.track === 'texte' && (x.img || x.text) ? esc(x.img || plainText(x.text)) : `#${esc(x.tag)}`}</span>${who(x.id) ? `<em class="vd-who">${esc(who(x.id))}</em>` : ''}<i data-edge="end"></i></div>`).join('') : ''}</div></div>`).join('');
    const bands = (v?.marks ?? []).map((x) => `<button class="vd-mark${x.id === d.mark ? ' on' : ''}" data-mark="${x.id}" style="left:${(x.start / span) * 100}%;width:${((x.end - x.start) / span) * 100}%" title="${esc(x.note || 'À retravailler')}">#${x.tag}</button>`).join('');
    const ticks = Array.from({ length: Math.floor(span / this.tick(span)) + 1 }, (_, i) => i * this.tick(span)).map((s) => `<i style="left:${(s / span) * 100}%">${s}s</i>`).join('');
    // Redessiner détruit le bouton cliqué : on garde le clavier sur l'éditeur (Suppr, Ctrl+V…).
    const hadFocus = this.element.contains(document.activeElement);
    const list = this.tab === 'media' ? media : this.tab === 'text' ? texts : this.tab === 'anims' ? looks : this.tab === 'versions' ? versions : this.tab === 'rendus' ? this.rendusHtml(d) : library;
    const off = v && end ? '' : ' disabled';
    this.element.innerHTML = `
      <header class="vd-top"><button class="vd-tool" data-vd="home">‹ Mes vidéos</button>${v ? `<input class="vd-name" data-vd-prop="name" value="${esc(v.name)}" aria-label="Nom de la vidéo">` : ''}
        <span class="vd-now" data-vd-live>${esc(liveLine(this.live, Date.now()))}</span><button class="vd-tool" data-vd="follow" aria-pressed="${this.follow}" title="Se placer là où l’IA travaille">Suivre l’IA</button>
        <button class="vd-tool" data-vd="film-set" aria-pressed="${this.filmPanel && !b && !m}"${v ? '' : ' disabled'}>Réglages du film${v?.cuts?.length ? ` · ${v.cuts.length} coupe${v.cuts.length > 1 ? 's' : ''}` : ''}</button>
        ${this.rendering ? `<progress max="100" value="${this.percent}" aria-label="Rendu en cours"></progress><button class="btn" data-vd="cancel">Arrêter</button>` : `<span class="vd-export"><button class="btn fill" data-vd="export"${off}>Exporter</button><button class="btn fill" data-vd="export-menu" aria-label="Autres exports" aria-expanded="${this.exportMenu}"${off}>▾</button>${this.exportMenu ? '<span class="vd-menu"><button data-vd="export-draft"><b>Brouillon rapide</b><small>Moitié de la taille, pour juger le montage</small></button><button data-vd="export-max"><b>Qualité maximale</b><small>Pour la livraison finale, plus long</small></button></span>' : ''}</span>`}</header>
      <nav class="vd-rail" aria-label="Ajouter et régler">${tabs}</nav>
      ${this.panel ? `<div class="vd-lib"><div class="vd-list">${list}</div></div>` : ''}
      <div class="vd-view">
        ${d.error ? `<div class="err"><i class="adot"></i>${esc(d.error)}</div>` : ''}
        ${gestureHtml(d.ai)}
        <div class="vd-screen">${v && (end || this.panel) ? '<canvas aria-label="Aperçu de la vidéo"></canvas>' : `<div class="vd-start"><b>${v ? 'Cette vidéo est vide' : 'Demande une vidéo à ton IA, ou pars d’un modèle'}</b>${v ? '<p class="vd-hint">Dépose un média ici, ou demande à ton IA de la monter.</p><div><button class="btn fill" data-vd="import">Importer un média</button></div>' : `<div>${models}</div>`}</div>`}</div>
      </div>
      ${props ? `<div class="vd-props"><button class="vd-close" data-vd="props-off" aria-label="Fermer les réglages">×</button>${props}</div>` : ''}
      <div class="vd-bar">
        ${ib('play', this.playing ? ICON.pause : ICON.play, 'Lecture (Espace)', !v)}<span class="vd-time"><b data-vd-clock>${clock(d.t)}</b> / ${clock(end)}</span><span class="vd-sep"></span>
        ${ib('undo', ICON.undo, 'Annuler (Ctrl+Z)', !d.undo.length)}${ib('redo', ICON.redo, 'Rétablir (Ctrl+Y)', !d.redo.length)}<span class="vd-sep"></span>
        <button class="vd-tool" data-vd="cutting" aria-pressed="${this.cutting}" title="Glisse sur les pistes pour surligner un passage (C)"${v ? '' : ' disabled'}>${ICON.cut}<span>Choisir un passage</span></button><button class="vd-tool" data-vd="derush" title="Retire les silences du plan choisi, ou de tout le film. Pour les reprises et les « euh », demande à ton IA."${off}>Retirer les silences</button>
        ${b || this.clipboard ? '<span class="vd-sep"></span>' : ''}${b ? `${ib('split', ICON.split, 'Couper en deux à la tête de lecture (S)', false)}${ib('copy', ICON.copy, 'Copier (Ctrl+C)', false)}${ib('dup', ICON.dup, 'Dupliquer (Ctrl+D)', false)}${ib('del', ICON.trash, 'Supprimer (Suppr)', false)}` : ''}${this.clipboard && v ? ib('paste', ICON.paste, 'Coller (Ctrl+V)', false) : ''}
        <span class="vd-grow"></span>${b || !end ? '' : '<span class="vd-hint">Clique un bloc pour le régler.</span>'}
      </div>
      <div class="vd-time-area${this.cutting ? ' cutting' : ''}">${v ? `<div class="vd-row vd-ruler"><span class="vd-rowname"></span><div class="vd-lane" data-lane="ruler" title="Glisse pour surligner un passage">${ticks}${bands}</div></div>${tracks}<div class="vd-range" hidden><i data-range="a"></i><i data-range="b"></i></div><div class="vd-head"></div>` : ''}</div>
      <div class="vd-pop" role="toolbar" aria-label="Passage surligné" hidden><b></b><button data-vd="range-cut" class="btn fill">Supprimer</button><button data-vd="range-keep" class="btn">Garder seulement</button><button data-vd="range-mark" class="btn">À retravailler par l’IA</button><button data-vd="range-off" class="btn" aria-label="Annuler la sélection">✕</button></div>`;
    if (this.panel && this.tab === 'text') mountElements(this.element);
    this.arrive = new Map();
    this.element.dataset.span = String(span);
    if (hadFocus && !this.element.contains(document.activeElement)) this.element.focus({ preventScroll: true });
    this.paint(); this.placeHead(); this.placeRange();
  }
  private tick(span: number): number { return span <= 20 ? 1 : span <= 60 ? 5 : span <= 300 ? 30 : 60; }
  private get span(): number { return Number(this.element.dataset.span) || 10; }
  private placeHead(): void {
    const head = this.element.querySelector<HTMLElement>('.vd-head'), lane = this.element.querySelector<HTMLElement>('[data-lane="ruler"]');
    if (head && lane && this.doc) head.style.left = `${lane.offsetLeft + (this.doc.t / this.span) * lane.clientWidth}px`;
    const c = this.element.querySelector('[data-vd-clock]'); if (c && this.doc) c.textContent = clock(this.doc.t);
  }

  /** Surlignage du passage et ses boutons, posés juste au-dessus des pistes. */
  private placeRange(): void {
    const box = this.element.querySelector<HTMLElement>('.vd-range'), pop = this.element.querySelector<HTMLElement>('.vd-pop'), lane = this.element.querySelector<HTMLElement>('[data-lane="ruler"]'), area = this.element.querySelector<HTMLElement>('.vd-time-area');
    if (!pop || !this.doc) return;
    const r = this.doc.range;
    pop.hidden = !r || !!this.pick || !box;
    if (!box || !lane || !area) return;
    box.hidden = !r;
    if (!r) return;
    const x = lane.offsetLeft + (r.a / this.span) * lane.clientWidth, w = ((r.b - r.a) / this.span) * lane.clientWidth;
    box.style.left = `${x}px`; box.style.width = `${w}px`;
    pop.querySelector('b')!.textContent = `${clock(r.a)} → ${clock(r.b)}`;
    if (!pop.hidden) { pop.style.left = `${Math.max(4, Math.min(this.element.clientWidth - pop.offsetWidth - 4, area.offsetLeft + x + w / 2 - pop.offsetWidth / 2))}px`; pop.style.top = `${area.offsetTop - pop.offsetHeight - 4}px`; }
  }

  /* ---------- aperçu ---------- */
  /** Un plan, `at` secondes après son début, avec son mouvement de caméra. */
  private drawClip(ctx: CanvasRenderingContext2D, clip: Block, at: number, W: number, H: number): void {
    const c = motionAt(clip.motion, Math.max(0, Math.min(1, at / clip.dur)));
    const fx = beatFxAt(clip.fx, this.video?.beat, clip.start + at, at, clip.fxamount);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    // Effets sur le rythme : pulsation et secousse agrandissent et déplacent l'image dans le cadre, comme à l'export.
    if (fx.zoom !== 1 || fx.dx || fx.dy) { ctx.translate(W / 2 - fx.dx * W, H / 2 - fx.dy * H); ctx.scale(fx.zoom, fx.zoom); ctx.translate(-W / 2, -H / 2); }
    ctx.save();
    const grade = this.gradeFilterOf(clip); if (grade) ctx.filter = grade;
    if (clip.motion.length) { ctx.translate(W / 2, H / 2); ctx.scale(c.zoom, c.zoom); ctx.rotate((-c.rot * Math.PI) / 180); ctx.translate(-(W / 2 + (c.x * (W - W / c.zoom)) / 2), -(H / 2 + (c.y * (H - H / c.zoom)) / 2)); }
    ctx.fillStyle = clip.src ? '#000' : clip.fill; ctx.fillRect(0, 0, W, H);
    if (clip.src) {
      const el = this.player(clip.src);
      const [sw, sh] = el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : el instanceof HTMLImageElement ? [el.naturalWidth, el.naturalHeight] : [0, 0];
      // Recadrage : la partie gardée du média (parts de sa largeur et de sa hauteur) remplit le cadre comme le média entier le ferait.
      const cr = clip.crop, [cx, cy, cw, ch] = cr ? [cr.x * sw, cr.y * sh, cr.w * sw, cr.h * sh] : [0, 0, sw, sh];
      const win = clip.el ? findElement(clip.el) : undefined, glass = win?.type === 'verre' ? (win.spec as VerreSpec) : undefined;
      if (sw && sh && glass) {
        // Fenêtre de verre : le plan réduit, coins ronds et ombre, sur une copie floue et assombrie de lui-même.
        const kmin = Math.min(W, H) / 1080, m = Math.max(0, Math.min(0.3, glass.inset)) * W, bw = W - 2 * m, bh = H - 2 * m * (H / W);
        const k0 = Math.max(W / cw, H / ch);
        ctx.save(); ctx.filter = `blur(${glass.blur * kmin}px) brightness(0.85)`; ctx.drawImage(el as CanvasImageSource, cx, cy, cw, ch, (W - cw * k0) / 2, (H - ch * k0) / 2, cw * k0, ch * k0); ctx.restore();
        const r = Math.min(glass.radius * kmin, bw / 2, bh / 2), x = m, y = (H - bh) / 2;
        const rr = (): void => { ctx.beginPath(); ctx.roundRect(x, y, bw, bh, r); };
        ctx.save(); ctx.shadowColor = glass.shadow.color; ctx.shadowBlur = glass.shadow.blur * kmin; ctx.shadowOffsetY = glass.shadow.y * kmin; ctx.fillStyle = '#000'; rr(); ctx.fill(); ctx.restore();
        ctx.save(); rr(); ctx.clip();
        const k1 = Math.min(bw / cw, bh / ch) * (clip.fit === 'cover' ? Math.max(bw / cw / Math.min(bw / cw, bh / ch), bh / ch / Math.min(bw / cw, bh / ch)) : 1);
        ctx.drawImage(el as CanvasImageSource, cx, cy, cw, ch, x + (bw - cw * k1) / 2, y + (bh - ch * k1) / 2, cw * k1, ch * k1); ctx.restore();
        if (glass.border.width > 0) { ctx.save(); ctx.strokeStyle = glass.border.color; ctx.lineWidth = glass.border.width * kmin; ctx.beginPath(); ctx.roundRect(x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, bw - ctx.lineWidth, bh - ctx.lineWidth, Math.max(0, r - ctx.lineWidth / 2)); ctx.stroke(); ctx.restore(); }
      }
      else if (sw && sh) { const k = (clip.fit === 'cover' ? Math.max : Math.min)(W / cw, H / ch); ctx.drawImage(el as CanvasImageSource, cx, cy, cw, ch, (W - cw * k) / 2, (H - ch * k) / 2, cw * k, ch * k); }
      else { ctx.fillStyle = '#999'; ctx.font = `${14 * (window.devicePixelRatio || 1)}px system-ui`; ctx.textAlign = 'center'; ctx.fillText(clip.src.split('/').pop()!, W / 2, H / 2); }
    }
    ctx.restore();
    this.drawGradeOverlays(ctx, clip, fx.flash, W, H);
    ctx.restore();
  }
  /** Le filtre SVG d'étalonnage d'un plan, posé dans la page une fois par réglage ; son nom pour `ctx.filter`, ou null si les couleurs ne changent pas. */
  private gradeDefs: SVGDefsElement | null = null; private gradeSeen = new Map<string, string>();
  private gradeFilterOf(clip: Block): string | null {
    if (typeof document === 'undefined' || !clip.grade) return null;
    const id = `vd-grade-${clip.id}`, svg = gradeSvg(id, clip.grade); if (!svg) return null;
    if (!this.gradeDefs) {
      const root = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); root.setAttribute('width', '0'); root.setAttribute('height', '0'); root.style.position = 'absolute'; root.setAttribute('aria-hidden', 'true');
      this.gradeDefs = document.createElementNS('http://www.w3.org/2000/svg', 'defs'); root.append(this.gradeDefs); document.body.append(root);
    }
    if (this.gradeSeen.get(id) !== svg) {
      this.gradeSeen.set(id, svg); this.gradeDefs.querySelector(`#${id}`)?.remove();
      const holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); holder.innerHTML = svg; const node = holder.firstElementChild; if (node) this.gradeDefs.append(node);
    }
    return `url(#${id})`;
  }
  /** Ce qui se pose par-dessus l'image du plan : vignettage, grain et éclair du rythme (dans le cadre, pas dans le mouvement de caméra). */
  private grainTile: HTMLCanvasElement | null = null;
  private drawGradeOverlays(ctx: CanvasRenderingContext2D, clip: Block, flash: number, W: number, H: number): void {
    const g = clip.grade;
    if (g) {
      const va = vignetteAlpha(g);
      if (va > 0) { const R = Math.hypot(W, H) / 2, k = ctx.createRadialGradient(W / 2, H / 2, R * VIGNETTE_FROM, W / 2, H / 2, R); k.addColorStop(0, 'rgba(0,0,0,0)'); k.addColorStop(1, `rgba(0,0,0,${va})`); ctx.fillStyle = k; ctx.fillRect(0, 0, W, H); }
      const ga = grainAlpha(g);
      if (ga > 0 && typeof document !== 'undefined') {
        if (!this.grainTile) { const t = document.createElement('canvas'); t.width = t.height = 128; const x = t.getContext('2d')!, im = x.createImageData(128, 128); for (let i = 0; i < im.data.length; i += 4) { const v = Math.random() * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; } x.putImageData(im, 0, 0); this.grainTile = t; }
        const pat = ctx.createPattern(this.grainTile, 'repeat'); if (pat) { ctx.save(); ctx.globalAlpha = ga; ctx.globalCompositeOperation = 'overlay'; ctx.translate(Math.floor(Math.random() * 128), Math.floor(Math.random() * 128)); ctx.fillStyle = pat; ctx.fillRect(-128, -128, W + 256, H + 256); ctx.restore(); }
      }
    }
    if (flash > 0.004) { const v = Math.round(Math.min(1, flash) * 255); ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = `rgb(${v},${v},${v})`; ctx.fillRect(0, 0, W, H); ctx.restore(); }
  }
  /** Passage d'un plan au suivant, `p` de 0 à 1 (approche de ce que fera ffmpeg à l'export). */
  private drawPass(ctx: CanvasRenderingContext2D, kind: string, p: number, W: number, H: number, before: () => void, after: () => void, radius?: number, bez?: [number, number, number, number]): void {
    const curve = (x: number): number => (bez ? ease(bez, x) : x);
    const R = Math.hypot(W, H) / 2;
    const shifted = (x: number, y: number, f: () => void): void => { ctx.save(); ctx.translate(x, y); f(); ctx.restore(); };
    const clipped = (path: () => void, f: () => void): void => { ctx.save(); ctx.beginPath(); path(); ctx.clip(); f(); ctx.restore(); };
    const faded = (a: number, f: () => void): void => { ctx.save(); ctx.globalAlpha = a; f(); ctx.restore(); };
    if (kind === 'fadeblack' || kind === 'fadewhite') { if (p < 0.5) before(); else after(); faded(1 - Math.abs(p - 0.5) * 2, () => { ctx.fillStyle = kind === 'fadeblack' ? '#000' : '#fff'; ctx.fillRect(0, 0, W, H); }); }
    else if (kind.startsWith('slide')) { const [dx, dy] = kind === 'slideleft' ? [-1, 0] : kind === 'slideright' ? [1, 0] : kind === 'slideup' ? [0, -1] : [0, 1]; shifted(dx * p * W, dy * p * H, before); shifted(dx * (p - 1) * W, dy * (p - 1) * H, after); }
    else if (kind === 'wipeleft' || kind === 'smoothleft') { before(); clipped(() => ctx.rect(W * (1 - p), 0, W * p, H), after); }
    else if (kind === 'circleopen') { before(); clipped(() => ctx.arc(W / 2, H / 2, R * p, 0, Math.PI * 2), after); }
    else if (kind === 'circleclose') { after(); clipped(() => ctx.arc(W / 2, H / 2, R * (1 - p), 0, Math.PI * 2), before); }
    else if (kind === 'radial') { before(); clipped(() => { ctx.moveTo(W / 2, H / 2); ctx.arc(W / 2, H / 2, R, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.closePath(); }, after); }
    else if (kind === 'zoomin') { ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(1 + p, 1 + p); ctx.translate(-W / 2, -H / 2); before(); ctx.restore(); faded(p, after); }
    else if (kind === 'flou') {
      // Fondu enchaîné dont le flou monte puis redescend (sin de pi*p), comme à l'export ; la courbe de réglage est celle de l'export.
      const px = (radius ?? 24) * (Math.min(W, H) / 1080) * Math.sin(Math.PI * curve(p));
      ctx.save(); if (px > 0.3) ctx.filter = `blur(${px}px)`; before(); faded(curve(p), after); ctx.restore();
    }
    else { before(); faded(p, after); }
  }
  /** Dessine un texte (cartouche comprise) centré sur x = W/2, à la hauteur voulue. Sert à l'aperçu et au rendu. */
  private fontKeys = new Set<string>();
  /** Charge la police d'un élément (déjà sur le disque ou intégrée) puis redessine une fois : aucun téléchargement. */
  /** Charge l'image d'un calque et la donne au dessin ; redessine une fois prête. */
  private layerPic(src: string): HTMLImageElement | null {
    const el = this.player(src); if (!(el instanceof HTMLImageElement)) return null;
    if (el.complete && el.naturalWidth) setPic(src, el); else el.addEventListener('load', () => { setPic(src, el); this.paint(); }, { once: true });
    return el;
  }
  /** Avant un export ou une vue : toutes les images des calques sont chargées (sinon le calque manquerait sans prévenir). */
  private async warmLayers(v: Video): Promise<string | null> {
    for (const b of ofTrack(v, 'texte')) {
      if (!b.img) continue;
      const el = this.layerPic(b.img); if (!el) return `layer image ${b.img} cannot be loaded`;
      if (!(el.complete && el.naturalWidth)) await new Promise<void>((ok) => { el.addEventListener('load', () => ok(), { once: true }); el.addEventListener('error', () => ok(), { once: true }); setTimeout(ok, 8000); });
      if (!el.naturalWidth) return `layer image ${b.img} did not load`;
      setPic(b.img, el);
    }
    return null;
  }
  /** Visualiseur seul : ouvre un modèle 3D dans une fenêtre, sans toucher au film. */
  private async view3d(path: string): Promise<void> {
    const d = this.doc; if (!d || !this.invoke) return;
    document.querySelector('.vd-3d')?.dispatchEvent(new Event('close'));
    const shell = document.createElement('div'); shell.className = 'vd-3d'; shell.setAttribute('role', 'dialog'); shell.setAttribute('aria-label', `Modèle 3D ${path}`);
    shell.innerHTML = `<div class="vd-3d-box"><header><b>${esc(path.split('/').pop() ?? path)}</b><small data-3d-info>Chargement…</small><button class="btn" data-3d-close aria-label="Fermer">Fermer</button></header><div class="vd-3d-view"></div><div class="vd-3d-rep" data-3d-rep></div><p class="vd-hint">Glisser pour tourner · molette pour approcher · double-clic pour recentrer</p></div>`;
    document.body.appendChild(shell);
    let stop: (() => void) | null = null, gone = false;
    const close = (): void => { gone = true; stop?.(); shell.remove(); document.removeEventListener('keydown', key); };
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key); shell.addEventListener('close', close);
    shell.querySelector('[data-3d-close]')!.addEventListener('click', close); shell.addEventListener('pointerdown', (e) => { if (e.target === shell) close(); });
    try {
      const buf = (await this.invoke('studio_model_read', { root: d.root, rel: path })) as ArrayBuffer;
      const mod = await import('./scene3dView');
      if (gone) return;
      const rep = inspectModel(path.split('.').pop() ?? '', buf), box = shell.querySelector<HTMLElement>('[data-3d-rep]');
      if (box && (rep.errors.length || rep.warnings.length)) box.innerHTML = [...rep.errors.map((x) => `<p>✘ ${esc(x)}</p>`), ...rep.warnings.map((x) => `<p>⚠ ${esc(x)}</p>`)].join('');
      const view = await mod.showModel(path.split('.').pop() ?? '', buf, shell.querySelector<HTMLElement>('.vd-3d-view')!);
      if (gone) { view.close(); return; }
      stop = view.close; shell.querySelector('[data-3d-info]')!.textContent = view.info;
    } catch (e) { close(); toast(false, `Modèle 3D ${path} : ${e instanceof Error ? e.message : String(e)}`); }
  }
  /* ---------- scène 3D : le modèle est chargé une fois, puis photographié à l'instant voulu ---------- */
  private rigs = new Map<string, Rig | 'loading' | 'failed'>();
  private rigOf(path: string): Rig | null {
    const had = this.rigs.get(path); if (had instanceof Object) return had; if (had) return null;
    const d = this.doc; if (!d || !this.invoke) return null;
    this.rigs.set(path, 'loading');
    void (async () => {
      try {
        const buf = (await this.invoke!('studio_model_read', { root: d.root, rel: path })) as ArrayBuffer;
        const mod = await import('./scene3dView');
        this.rigs.set(path, await mod.Rig.load(path.split('.').pop() ?? '', buf)); this.paint();
      } catch (e) { this.rigs.set(path, 'failed'); toast(false, `Modèle 3D ${path} : ${e instanceof Error ? e.message : String(e)}`); }
    })();
    return null;
  }
  private assetLoads = new Map<string, Promise<void>>();
  /** Lit les fichiers d'habillage (texture, carte .hdr) que le bloc demande et les pose sur le modèle ; un fichier n'est lu qu'une fois. */
  private loadAssets(rig: Rig, b: Block): Promise<void> {
    const d = this.doc; if (!d || !this.invoke) return Promise.resolve();
    const jobs = rig.missing(b).map((path) => {
      const key = `${b.model}|${path}`; const had = this.assetLoads.get(key); if (had) return had;
      const job = (async () => {
        try {
          const bytes = (await this.invoke!('studio_asset_read', { root: d.root, rel: path })) as ArrayBuffer;
          if (/\.hdr$/i.test(path)) await rig.addHdri(path, bytes); else await rig.addMap(path, bytes);
        } catch (e) { toast(false, `Fichier 3D ${path} : ${e instanceof Error ? e.message : String(e)}`); }
      })();
      this.assetLoads.set(key, job); return job;
    });
    return Promise.all(jobs).then(() => undefined);
  }
  private async rigReady(path: string): Promise<Rig | null> {
    this.rigOf(path);
    for (let i = 0; i < 400 && this.rigs.get(path) === 'loading'; i++) await new Promise((ok) => setTimeout(ok, 50));
    const r = this.rigs.get(path); return r instanceof Object ? r : null;
  }
  /** Aperçu : le modèle à l'instant `t`, à sa place, avec sa dérive et ses fondus. */
  private drawModel(ctx: CanvasRenderingContext2D, b: Block, t: number, W: number, H: number): void {
    const rig = this.rigOf(b.model!); if (!rig) return;
    if (rig.missing(b).length) void this.loadAssets(rig, b).then(() => this.paint());
    const sq = layerRect(b, W, H), life = t - b.start, u = b.drift ? Math.max(0, Math.min(1, life / b.dur)) : 0;
    const fade = Math.min(b.in === 'none' ? 1 : life / ANIM_S, b.out === 'none' ? 1 : (b.dur - life) / ANIM_S, 1);
    ctx.save(); ctx.globalAlpha = Math.max(0, fade) * (b.opacity ?? 1); ctx.translate(b.drift ? b.drift.x * W * u : 0, b.drift ? b.drift.y * H * u : 0);
    ctx.drawImage(rig.frame(b, life, sq.w, sq.h), sq.x, sq.y, b.full ? W : sq.w, b.full ? H : sq.h); ctx.restore();
  }
  /** Avant un export ou une vue : chaque scène 3D est rendue image par image dans un dossier du Studio (ffmpeg lit la séquence). Rend un message d'erreur, ou null.
   *  Les dossiers sont GARDÉS d'un export à l'autre : leur nom vient de tout ce qui change une image (voir `seqKey`), donc une scène qui n'a pas bougé n'est pas rendue deux fois,
   *  même après avoir fermé l'application. Une scène immobile n'a qu'une image. */
  private async warmModels(v: Video, say?: (p: number) => void): Promise<string | null> {
    clearSeqs();
    const d = this.doc, blocks = ofTrack(v, 'texte').filter((b) => b.model); if (!blocks.length) return null;
    if (!d || !this.invoke) return '3D scene needs a workspace folder on disk';
    const invoke = this.invoke, jobs: { b: Block; rig: Rig; rect: ReturnType<typeof layerRect>; dir: string; n: number; fresh: boolean }[] = [];
    for (const b of blocks) {
      const rig = await this.rigReady(b.model!); if (!rig) return `3D model ${b.model} cannot be loaded`;
      await this.loadAssets(rig, b);
      const rect = layerRect(b, v.w, v.h), stamps = (await invoke('studio_stamp', { root: d.root, rels: [b.model, b.mat?.map ?? '', b.hdri ?? ''] }).catch(() => [])) as string[];
      const dir = seqKey(b, rect, ANIM_FPS, stamps), n = isStill(b) ? 1 : frameCount(b.dur, ANIM_FPS);
      const ready = jobs.some((j) => j.dir === dir) || (await invoke('studio_seq_ready', { root: d.root, dir, frames: n }).catch(() => false)) === true;
      jobs.push({ b, rig, rect, dir, n, fresh: !ready });
    }
    const todo = new Set(jobs.filter((j) => j.fresh).map((j) => j.dir)), total = [...todo].reduce((s, dir) => s + jobs.find((j) => j.dir === dir)!.n, 0); let done = 0;
    for (const j of jobs) {
      if (todo.has(j.dir)) {
        todo.delete(j.dir);
        await invoke('studio_seq_clear', { root: d.root, dir: j.dir }).catch(() => undefined);
        const before = done;
        // Les images s'enchaînent : pendant que l'une est encodée en PNG puis écrite sur le disque, la suivante est déjà dessinée (4 au plus en cours).
        await pool(j.n, 4, async (i) => { await this.putFrame(d.root, j.dir, i, await canvasPngBytes(j.rig.frame(j.b, i / ANIM_FPS, j.rect.w, j.rect.h))); },
          async (finished) => { done = before + finished; if (say && total && finished % 6 === 0) { say(done / total); await new Promise((ok) => setTimeout(ok, 0)); } });
        done = before + j.n;
      }
      await invoke('studio_seq_seal', { root: d.root, dir: j.dir, frames: j.n });
      setSeq(j.b.id, { dir: j.dir, frames: j.n, x: j.rect.x, y: j.rect.y, ...(j.n === 1 && isStill(j.b) ? { still: true } : {}) });
    }
    // Les scènes de ce film restent ; le reste de la réserve est rogné (les plus anciennes partent d'abord, et toute séquence inachevée).
    await invoke('studio_seq_trim', { root: d.root, keep: jobs.map((j) => j.dir), maxBytes: SEQ_CACHE_BYTES }).catch(() => undefined);
    return null;
  }
  /** Une image de la séquence, envoyée en octets quand l'application le permet (un tiers de moins que du texte base64). */
  private async putFrame(root: string, dir: string, index: number, png: ArrayBuffer): Promise<void> {
    if (this.putBytes) { await this.putBytes('studio_seq_put_bytes', png, { 'x-root': encodeURIComponent(root), 'x-dir': dir, 'x-index': String(index) }); return; }
    await this.invoke!('studio_seq_put', { root, dir, index, png: bytesToBase64(new Uint8Array(png)) });
  }
  private warmFont(b: Block): Promise<unknown> {
    const el = b.el ? findElement(b.el) : undefined; if (!el || (el.type !== 'texte' && el.type !== 'verre')) return Promise.resolve();
    const f = el.type === 'texte' ? (el.spec as TexteSpec).font : (el.spec as VerreSpec).label.font, key = `${f.weight} 20px "${cssFamily(f.family)}"`;
    if (this.fontKeys.has(key) || typeof document === 'undefined' || !document.fonts) return Promise.resolve();
    this.fontKeys.add(key);
    return document.fonts.load(key).then(() => { if (this.element.isConnected) this.draw(); }).catch(() => undefined);
  }
  paint(): void {
    const d = this.doc, v = this.video; if (!d || !v || !this.element.isConnected) return;
    const screen = this.element.querySelector<HTMLElement>('.vd-screen'), cv = screen?.querySelector('canvas'); if (!screen || !cv) return;
    const fit = Math.max(0.02, Math.min((screen.clientWidth - 20) / v.w, (screen.clientHeight - 20) / v.h));
    const cw = Math.max(2, Math.floor(v.w * fit)), ch = Math.max(2, Math.floor(v.h * fit)), ratio = window.devicePixelRatio || 1;
    cv.style.width = `${cw}px`; cv.style.height = `${ch}px`;
    if (cv.width !== Math.floor(cw * ratio) || cv.height !== Math.floor(ch * ratio)) { cv.width = Math.floor(cw * ratio); cv.height = Math.floor(ch * ratio); }
    const ctx = cv.getContext('2d')!, W = cv.width, H = cv.height, t = d.t;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    const active = (b: Block): boolean => t >= b.start && t < b.start + b.dur;
    const clips = ofTrack(v, 'video'), i = clips.findIndex(active), clip = clips[i];
    if (clip) {
      if (clip.src && !this.playing) { const el = this.player(clip.src); if (el instanceof HTMLVideoElement) { const want = clip.from + (t - clip.start) * clip.speed; if (Math.abs(el.currentTime - want) > 0.05 && !el.seeking && el.readyState) el.currentTime = want; } }
      const prev = clips[i - 1], dur = Math.min(clip.tdur, clip.dur), now = (): void => this.drawClip(ctx, clip, t - clip.start, W, H);
      if (prev && clip.transition && t - clip.start < dur) this.drawPass(ctx, clip.transition, (t - clip.start) / dur, W, H, () => this.drawClip(ctx, prev, prev.dur, W, H), now, clip.tradius, clip.tcurve);
      else now();
    }
    for (const b of ofTrack(v, 'texte').filter(active)) {
      // Élément à animation d'entrée : sa durée, sa courbe et sa montée (le flou mot à mot n'est montré que dans la bibliothèque, comme à l'export).
      const en = b.el && (b.in === 'fade' || b.in === 'slide-up') ? enterOf(findElement(b.el)) : undefined;
      this.warmFont(b);
      if (wordAnimOf(b)) {
        // Flou vers net, mot par mot : chaque mot a son propre départ ; le bloc garde seulement son fondu de sortie. Même dessin qu'à l'export.
        const q0 = b.out === 'none' ? 1 : Math.max(0, Math.min(1, (b.start + b.dur - t) / ANIM_S)), shown = !this.playing && b.id === d.block;
        ctx.save(); ctx.globalAlpha = shown ? 1 : q0; drawText(ctx, b, W, H, { t: shown ? Infinity : t, backdrop: true }); ctx.restore();
        continue;
      }
      const p0 = b.in === 'none' ? 1 : Math.min(1, (t - b.start) / (en ? en.dur : ANIM_S)), p = en ? ease(en.curve, p0) : p0, q = b.out === 'none' ? 1 : Math.min(1, (b.start + b.dur - t) / ANIM_S);
      // À l'arrêt, un bloc sélectionné se montre en entier, pour régler son texte.
      const still = !this.playing && b.id === d.block;
      const k = W / v.w, gap = still ? 0 : 1 - p;
      const dx = b.in === 'slide-left' ? 120 : b.in === 'slide-right' ? -120 : 0, dy = b.in === 'slide-up' ? (en ? en.rise : 60) : b.in === 'slide-down' ? -60 : 0;
      const zs = b.in === 'zoom' || b.out === 'zoom' ? zoomScale(b, t) : 1;
      if ((b.in === 'pop' && t - b.start < POP_S || (b.in === 'zoom' || b.out === 'zoom') && zs !== 1) && !still) {
        // Jaillit : le texte grandit depuis son centre avec un petit rebond (easeOutBack) ; Zoom doux : il se pose de 125 % à 100 % à l'entrée, grossit à 112 % à la sortie, sans rebond. Comme dans l'export.
        const zoom = b.in !== 'pop', u = Math.max(0, Math.min(1, (t - b.start) / POP_S)), sc = zoom ? zs : Math.max(0.02, 1 + 2.70158 * (u - 1) ** 3 + 1.70158 * (u - 1) ** 2);
        const off = document.createElement('canvas'); off.width = W; off.height = H;
        const box = drawText(off.getContext('2d')!, b, W, H);
        ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, (t - b.start) / (zoom ? ANIM_S : 0.1), q));
        ctx.translate(box.x + box.w / 2, box.y + box.h / 2); ctx.scale(sc, sc); ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2)); ctx.drawImage(off, 0, 0); ctx.restore();
        continue;
      }
      if (b.model) { this.drawModel(ctx, b, t, W, H); continue; }
      if (b.img) this.layerPic(b.img);
      const u = still || !b.drift ? 0 : Math.max(0, Math.min(1, (t - b.start) / b.dur));
      ctx.save(); ctx.globalAlpha = still ? 1 : Math.max(0, Math.min(p, q)); ctx.translate(dx * gap * k + (b.drift ? b.drift.x * W * u : 0), dy * gap * k + (b.drift ? b.drift.y * H * u : 0)); drawText(ctx, b, W, H, { backdrop: true }); ctx.restore();
    }
  }
  private play(): void {
    const d = this.doc, v = this.video; if (!d || !v) return;
    if (this.playing) { this.stop(); this.draw(); return; }
    if (d.t >= total(v) - 0.05) d.t = 0;
    this.playing = true; this.t0 = performance.now() - d.t * 1000; this.draw();
    const step = (): void => {
      if (!this.playing || this.doc !== d || !this.element.isConnected) { this.stop(); return; }
      d.t = (performance.now() - this.t0) / 1000;
      if (d.t >= total(v)) { d.t = total(v); this.stop(); this.draw(); return; }
      this.sync(v, d.t); this.paint(); this.placeHead();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  /** Cale les lecteurs vidéo et audio sur l'instant t. */
  private sync(v: Video, t: number): void {
    const live = new Set<string>();
    for (const b of v.blocks) {
      if (!b.src || b.track === 'texte' || kindOf(b.src) === 'image' || t < b.start || t >= b.start + b.dur) continue;
      const el = this.player(b.src); if (!(el instanceof HTMLMediaElement)) continue;
      live.add(b.src);
      const want = b.from + (t - b.start) * b.speed;
      el.playbackRate = b.speed; el.volume = Math.min(1, b.volume);
      if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want;
      if (el.paused) void el.play().catch(() => undefined);
    }
    for (const [src, el] of this.els) if (el instanceof HTMLMediaElement && !live.has(src) && !el.paused) el.pause();
  }
  private stop(): void {
    this.playing = false; cancelAnimationFrame(this.raf);
    for (const el of this.els.values()) if (el instanceof HTMLMediaElement) el.pause();
  }
  private seek(t: number): void {
    const d = this.doc, v = this.video; if (!d || !v) return;
    d.t = Math.max(0, Math.min(total(v), Math.round(t * 10) / 10));
    if (this.playing) this.t0 = performance.now() - d.t * 1000;
    this.paint(); this.placeHead();
  }

  /* ---------- actions ---------- */
  private onClick(e: Event): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-vd]'); const d = this.doc; if (!el || !d) return;
    const act = el.dataset.vd!, arg = el.dataset.arg ?? '', v = this.video, b = this.block;
    if (act === 'home') this.goHome();
    else if (act === 'tab') { if (this.panel && this.tab === arg) this.panel = false; else this.openTab(arg as VideoEditor['tab']); d.picked = null; this.draw(); }
    else if (act === 'film-set') { this.filmPanel = !this.filmPanel; if (this.filmPanel) { d.block = ''; d.mark = ''; } this.draw(); }
    else if (act === 'export-menu') { this.exportMenu = !this.exportMenu; this.draw(); }
    else if (act === 'props-off') { d.block = ''; d.mark = ''; this.filmPanel = false; this.draw(); }
    else if (act === 'folder') { if (!this.openFolders.delete(arg)) this.openFolders.add(arg); this.draw(); }
    else if (act === 'ver-save' && v) {
      const name = this.element.querySelector<HTMLInputElement>('[data-vd-vname]')?.value ?? '';
      void saveVersion(storeIO(this.invoke!, d.root), v, { label: name, by: 'humain', now: Date.now() }).then((r) => { d.versionsOf = ''; toast(true, r.created ? `Version ${r.version.n} rangée.` : 'Rien de neuf : identique à la dernière version.'); this.draw(); }, (e) => toast(false, `Impossible : ${String(e)}`));
    }
    else if (act === 'ver-restore' && v) {
      const x = d.versions.find((y) => y.n === Number(arg)); if (!x) return;
      void this.restore(d, v, x, 'humain').then(() => toast(true, `Film remis à la version ${x.n} (l'état d'avant est rangé).`), (e) => toast(false, `Impossible : ${String(e)}`));
    }
    else if (act === 'pick-on') { d.picked = []; this.draw(); }
    else if (act === 'pick-off') { d.picked = null; this.draw(); }
    else if (act === 'slides') { const list = d.picked ?? []; d.picked = null; this.stop(); this.openTab('anims'); this.show(slideshow(list, `Images ${d.videos.length + 1}`, VFORMATS.find((f) => v && f.w === v.w && f.h === v.h)?.id)); toast(true, 'Vidéo créée. Change les mouvements, ou demande à ton IA.'); }
    else if (act === 'fx') { const [prop, id] = arg.split('|'); this.applyLook(prop as 'motion' | 'transition', id); }
    else if (act === 'save-model' && v) { d.templates.unshift(toTemplate(v, v.name)); this.saveTemplates(); this.draw(); toast(true, `« ${v.name} » enregistrée dans tes modèles.`); }
    else if (act === 'drop-model') { d.templates = d.templates.filter((x) => x.id !== arg); this.saveTemplates(); this.draw(); toast(true, 'Modèle retiré.'); }
    else if (act === 'cutting') { this.cutting = !this.cutting; if (!this.cutting) d.range = null; this.draw(); if (this.cutting) toast(true, 'Glisse sur les pistes pour surligner le passage.'); }
    else if (act === 'range-cut') this.cutSelection(false);
    else if (act === 'range-keep') this.cutSelection(true);
    else if (act === 'range-mark') this.markSelection();
    else if (act === 'range-off') { d.range = null; this.placeRange(); }
    else if (act === 'drop-mark') this.commit(() => { if (v) v.marks = (v.marks ?? []).filter((x) => x.id !== d.mark); d.mark = ''; d.range = null; });
    else if (act === 'cite-mark') { const m = this.mark; if (m && v) void navigator.clipboard?.writeText(`#${m.tag} (${m.start}s → ${m.end}s) de la vidéo « ${v.name} » (id ${v.id})${m.note ? ` : ${m.note}` : ''}`).then(() => toast(true, 'Référence copiée : colle-la dans ton IA.'), () => toast(false, 'Copie impossible.')); }
    else if (act === 'import') void this.importFiles();
    else if (act === 'model') { this.stop(); this.newVideo(arg); }
    else if (act === 'view3d') void this.view3d(arg);
    else if (act === 'media' && d.picked) { d.picked = d.picked.includes(arg) ? d.picked.filter((x) => x !== arg) : [...d.picked, arg]; this.draw(); }
    else if (act === 'media') { const replacing = this.element.dataset.replace; delete this.element.dataset.replace; void this.addMedia(arg, replacing ? v?.blocks.find((x) => x.id === replacing) : undefined); }
    else if (act === 'add-text') {
      if (!v) this.newVideo('vide');
      const style = STYLES.find((s) => s.id === arg)!;
      this.commit(() => { const n = addBlock(this.video!, { track: 'texte', style: style.id, color: style.color, bg: style.bg, y: style.y, size: style.size, tag: style.id, text: say('Ton texte'), start: d.t, dur: 3 }); d.block = n.id; });
    }
    else if (act === 'add-el') {
      const e = findElement(arg); if (!e) return; if (!v) this.newVideo('vide');
      this.commit(() => { const n = addBlock(this.video!, { ...elementDefaults(e), tag: cleanTag(say(e.name).toLowerCase().replace(/[^\p{L}\d]+/gu, '-')) || 'texte', text: say(e.sample || 'Ton texte'), start: d.t, dur: 3 }); d.block = n.id; });
    }
    else if (act === 'undo') this.history('undo');
    else if (act === 'redo') this.history('redo');
    else if (act === 'follow') { this.follow = !this.follow; writeFollow(this.follow); this.draw(); }
    else if (act === 'undo-ai' && d.ai) {
      const g = d.ai, { text, was, depth } = g;
      while (d.undo.length >= depth) this.history('undo');
      d.ai = was; if (was && d.videos.some((x) => x.id === was.film)) d.sel = was.film;
      this.draw(); toast(true, `Annulé : ${g.by} ${text}.`);
    }
    else if (act === 'keep-ai') { d.ai = null; this.draw(); }
    else if (!v) return;
    else if (act === 'play') this.play();
    else if (act.startsWith('export')) { this.exportMenu = false; void this.export(act === 'export-draft' ? 'draft' : act === 'export-max' ? 'max' : ''); this.draw(); }
    else if (act === 'cancel') void this.invoke?.('studio_cancel');
    else if (act === 'format') { const f = VFORMATS.find((x) => x.id === arg)!; this.commit(() => { v.w = f.w; v.h = f.h; }); }
    else if (act === 'paste') this.paste();
    else if (act === 'derush') void this.derushNow();
    else if (act === 'cut-back') { const before = this.snapshot(); if (restoreCut(v, arg)) { this.remember(before); this.save(); this.draw(); } else toast(false, 'Ce passage n’a plus sa place : les plans autour ont changé.'); }
    else if (act === 'job-approve' || act === 'job-refuse') void this.rendusAnswer(d, arg, act === 'job-approve');
    else if (!b) return;
    else if (act === 'set') { const [prop, val] = arg.split('|'); this.commit(() => { (b as unknown as Record<string, unknown>)[prop] = prop === 'bg' && b.bg === val ? '' : val; }); }
    else if (act === 'split') this.split();
    else if (act === 'copy') this.copy();
    else if (act === 'dup') this.commit(() => { d.block = pasteBlock(v, b, Math.round((b.start + b.dur) * 10) / 10, b.id).id; });
    else if (act === 'del') this.remove();
    else if (act === 'replace') { this.element.dataset.replace = b.id; this.openTab('media'); this.draw(); toast(true, 'Clique le nouveau média à gauche, ou « Importer ».'); }
    else if (act === 'cite') {
      const ref = `#${b.tag} de la vidéo « ${v.name} » (id ${v.id})`;
      void navigator.clipboard?.writeText(ref).then(() => toast(true, 'Référence copiée : colle-la dans ton IA avec ta demande.'), () => toast(false, 'Copie impossible.'));
    }
  }
  private copy(): void { const b = this.block; if (!b) return; this.clipboard = { ...b }; this.draw(); toast(true, `#${b.tag} copié.`); }
  private paste(): void {
    const d = this.doc, v = this.video, c = this.clipboard; if (!d || !v || !c) return;
    this.commit(() => { d.block = pasteBlock(v, c, d.t, this.block?.track === 'video' ? d.block : undefined).id; });
  }
  private remove(): void { const v = this.video, b = this.block; if (!v || !b) return; this.commit(() => { removeBlock(v, b.id); this.doc!.block = ''; }); }
  /** Bouton Dérusher : les silences du plan choisi (sinon de tous les plans), par le même chemin que l'outil : version avant, annulation. */
  private async derushNow(): Promise<void> {
    const d = this.doc, v = this.video; if (!d || !v || !this.invoke) return;
    const b = this.block;
    toast(true, 'Dérush en cours… (selon l’ordinateur, cela peut prendre une minute)');
    const r = await this.work(() => this.tool(d.root, d.disk, 'video_derush', { id: v.id, ...(b && b.track === 'video' && b.src ? { tag: b.tag } : {}), apply: true }, 'Vous'));
    toast(!r.isError, r.isError ? r.text.slice(0, 160) : (r.text.split('\n')[0] ?? 'Dérush fait.').replace(/^Derush done on .*?: /, 'Dérush : ').replace(/ removed of /, ' s retirées sur ').replace(/\) ?,? ?.*$/, ')'));
  }
  private split(): void {
    const d = this.doc, v = this.video, b = this.block; if (!d || !v || !b) return;
    if (d.t <= b.start + 0.1 || d.t >= b.start + b.dur - 0.1) { toast(false, 'Place la tête de lecture au milieu du bloc à couper.'); return; }
    this.commit(() => { const right = splitBlock(v, b.id, d.t); if (right) d.block = right.id; });
  }
  private onChange(e: Event): void {
    const el = e.target as HTMLInputElement; const d = this.doc; const prop = el.dataset.vdProp; if (!d || !prop) return;
    // Pas de redessin ici : le clic qui fait quitter le champ (« Copier pour mon IA ») doit arriver à destination.
    if (prop === 'note') { const m = this.mark; if (m) { this.remember(); m.note = el.value.slice(0, 500); this.save(); } return; }
    const v = this.video, b = this.block; if (!v) return;
    if (prop === 'name') { this.commit(() => { v.name = el.value.trim() || v.name; }); return; }
    if (prop.startsWith('snd-')) { this.commit(() => setSound(v, prop, el)); return; }
    if (!b) return;
    this.commit(() => {
      if (prop === 'tag') b.tag = freeTag(v, el.value || b.tag, b.id);
      else if (prop === 'text') b.text = el.value.slice(0, 300);
      else if (prop === 'style') { const s = STYLES.find((x) => x.id === el.value)!; Object.assign(b, { style: s.id, color: s.color, bg: s.bg, y: s.y, size: s.size }); }
      else if (prop === 'dur') b.dur = Math.max(0.1, Number(el.value) || b.dur);
      else if (prop === 'size' || prop === 'y' || prop === 'volume' || prop === 'speed' || prop === 'tdur') b[prop] = Number(el.value);
      else if (prop === 'motion') { if (el.value !== 'perso') b.motion = motionKeys(el.value); }
      else if (prop === 'transition') b.transition = el.value;
      else if (prop === 'fit') b.fit = el.value === 'cover' ? 'cover' : 'contain';
    });
  }
  private onKey(e: KeyboardEvent): void {
    if (this.home || (e.target as HTMLElement).matches('input, textarea, select')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    const run = (f: () => void): void => { e.preventDefault(); e.stopPropagation(); f(); this.element.focus({ preventScroll: true }); };
    if (mod && k === 'z') run(() => this.history(e.shiftKey ? 'redo' : 'undo'));
    else if (mod && k === 'y') run(() => this.history('redo'));
    else if (mod && k === 'c') run(() => this.copy());
    else if (mod && k === 'x') run(() => { if (this.block) { this.copy(); this.remove(); } });
    else if (mod && k === 'v') run(() => this.paste());
    else if (mod && k === 'd') run(() => { const v = this.video, b = this.block; if (v && b) this.commit(() => { this.doc!.block = pasteBlock(v, b, b.start + b.dur, b.id).id; }); });
    else if (!mod && k === 's') run(() => this.split());
    else if (!mod && k === 'c') run(() => { this.cutting = !this.cutting; if (!this.cutting && this.doc) this.doc.range = null; this.draw(); });
    else if (e.key === 'Escape' && !this.doc?.range && !this.cutting && (this.exportMenu || this.block || this.mark || this.filmPanel || this.panel)) run(() => { const d = this.doc!; if (this.exportMenu) this.exportMenu = false; else if (d.block || d.mark || this.filmPanel) { d.block = ''; d.mark = ''; this.filmPanel = false; } else this.panel = false; this.draw(); });
    else if (e.key === 'Escape' && (this.doc?.range || this.cutting)) run(() => { this.cutting = false; this.doc!.range = null; this.draw(); });
    else if (e.key === 'Delete' || e.key === 'Backspace') run(() => { if (this.doc?.range && !this.doc.mark) this.cutSelection(false); else this.remove(); });
    else if (e.key === ' ') run(() => this.play());
    else if (e.key === 'ArrowLeft') run(() => this.seek((this.doc?.t ?? 0) - (e.shiftKey ? 1 : 0.1)));
    else if (e.key === 'ArrowRight') run(() => this.seek((this.doc?.t ?? 0) + (e.shiftKey ? 1 : 0.1)));
    else if (e.key === 'Enter') { const id = (e.target as HTMLElement).dataset.block; if (id && this.doc) run(() => { this.doc!.block = id; this.draw(); }); }
  }

  /* ---------- pistes à la souris ---------- */
  private timeAt(clientX: number): number {
    const lane = this.element.querySelector<HTMLElement>('[data-lane="ruler"]')!; const r = lane.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * this.span;
  }
  private onDown(e: PointerEvent): void {
    const t = e.target as HTMLElement; const d = this.doc, v = this.video; if (!d || !v || !t.closest('.vd-time-area')) return;
    const bl = t.closest<HTMLElement>('[data-block]'), band = t.closest<HTMLElement>('[data-mark]'), edge = t.dataset.range;
    e.preventDefault(); this.element.focus({ preventScroll: true });
    if (band) { const m = v.marks?.find((x) => x.id === band.dataset.mark); if (m) { this.stop(); d.mark = m.id; d.block = ''; d.range = null; d.t = m.start; this.draw(); } return; }
    // Passage : sur la règle, dans le vide, par les poignées, ou partout avec l'outil « Sélectionner ».
    if (edge || !bl || this.cutting) {
      const at = this.clamp(this.timeAt(e.clientX));
      const from = edge && d.range ? (edge === 'a' ? d.range.b : d.range.a) : at;
      if (!edge) d.range = null;
      this.stop();
      this.pick = { from, x: e.clientX, moved: !!edge };
      this.element.setPointerCapture(e.pointerId); this.seek(at); this.placeRange();
      return;
    }
    const b = v.blocks.find((x) => x.id === bl.dataset.block)!;
    const mode = (t.dataset.edge as 'start' | 'end' | undefined) ?? 'move';
    this.drag = { id: b.id, mode, x: this.timeAt(e.clientX), orig: { ...b }, before: this.snapshot(), moved: false };
    d.block = b.id; d.mark = ''; d.range = null;
    if (d.t < b.start || d.t >= b.start + b.dur) d.t = b.start;
    this.draw();
    this.element.setPointerCapture(e.pointerId);
  }
  /** Instant dans la vidéo, collé aux jonctions des plans quand on en est tout près. */
  private clamp(t: number): number {
    const v = this.video; if (!v) return 0;
    const end = total(v), x = Math.max(0, Math.min(end, Math.round(t * 10) / 10));
    return [0, end, ...ofTrack(v, 'video').map((b) => b.start)].find((edge) => Math.abs(edge - t) < this.span / 150) ?? x;
  }
  private onMove(e: PointerEvent): void {
    const p = this.pick;
    if (p && this.doc) {
      if (!p.moved && Math.abs(e.clientX - p.x) < 4) return;
      p.moved = true;
      const at = this.clamp(this.timeAt(e.clientX));
      this.doc.range = Math.abs(at - p.from) >= 0.1 ? { a: Math.min(at, p.from), b: Math.max(at, p.from) } : null;
      this.seek(at); this.placeRange();
      return;
    }
    const g = this.drag, v = this.video; if (!g || !v) return;
    const b = v.blocks.find((x) => x.id === g.id); if (!b) return;
    const delta = this.timeAt(e.clientX) - g.x; const r = (x: number): number => Math.round(x * 10) / 10;
    if (!g.moved && Math.abs(delta) < this.span / 300) return;
    g.moved = true;
    const o = g.orig;
    if (g.mode === 'end') b.dur = r(Math.max(0.2, o.dur + delta));
    else if (g.mode === 'start') {
      const cut = Math.max(b.track === 'video' || b.src ? -o.from / o.speed : -o.start, Math.min(o.dur - 0.2, delta));
      b.dur = r(o.dur - cut); if (b.src) b.from = r(o.from + cut * o.speed); if (b.track !== 'video') b.start = r(o.start + cut);
    } else if (b.track !== 'video') b.start = r(Math.max(0, o.start + delta));
    else {
      const mid = o.start + delta + o.dur / 2;
      reorder(v, b.id, ofTrack(v, 'video').filter((x) => x.id !== b.id && x.start + x.dur / 2 < mid).length);
    }
    reflow(v);
    // Pendant le geste on ne déplace que les blocs, sans reconstruire l'écran.
    for (const x of v.blocks) { const n = this.element.querySelector<HTMLElement>(`[data-block="${x.id}"]`); if (n) { n.style.left = `${(x.start / this.span) * 100}%`; n.style.width = `${(x.dur / this.span) * 100}%`; } }
    this.paint();
  }
  private onUp(): void {
    // Après un surlignage on redessine : le panneau de droite et les blocs ne montrent plus l'ancienne sélection.
    if (this.pick) { this.pick = null; const d = this.doc; if (d?.range) { d.block = ''; d.mark = ''; } this.draw(); return; }
    const g = this.drag; if (!g) return;
    this.drag = null;
    if (g.moved) { this.remember(g.before); this.save(); this.draw(); }
  }

  /* ---------- export ---------- */
  progress(p: number): void { this.percent = Math.round(p * 100); const bar = this.element.querySelector('progress'); if (bar) bar.value = this.percent; }
  /** Les fiches des médias du film, complètes : ce qui manque est demandé à l'humain. `null` : pas d'export. */
  private async declaredLines(d: Doc, v: Video): Promise<SourceLine[] | null> {
    const list = await this.sources(d);
    const bad = sourceLines(v, list).filter((l) => !l.ok);
    if (!bad.length) return sourceLines(v, list);
    const answers = await askOrigins(bad.map((l) => l.path), list);
    if (!answers) return null;
    await this.listMedia(d).catch(() => undefined);
    const known = d.media.map((m) => m.path), next = list.map((s) => ({ ...s }));
    for (const a of answers) {
      const r = setSource(next, { ...a }, known, 'human', Date.now(), d.mediaInfo);
      if (r.isError) { toast(false, `Export impossible : « ${a.path} » est introuvable dans le dossier du Studio.`); return null; }
    }
    await this.invoke!('store_put', { root: d.root, name: PROV_FILE, text: serializeSources(next) });
    d.sources = next;
    const lines = sourceLines(v, next);
    if (lines.some((l) => !l.ok)) { toast(false, 'Le montage a changé pendant ta réponse : relance l’export.'); return null; }
    return lines;
  }
  private async export(mode: '' | 'draft' | 'max' = ''): Promise<void> {
    const draft = mode === 'draft';
    const d = this.doc, full = this.video; if (!d || !full || this.rendering) return;
    // Brouillon : même film à la moitié de la taille (les textes, plans et calques sont en parts de l'image), encodé au plus vite.
    const even = (n: number): number => Math.max(2, Math.round(n / 4) * 2);
    const v: Video = draft ? { ...full, w: even(full.w), h: even(full.h) } : full;
    if (!d.disk || !this.invoke) { toast(false, 'L’export demande un dossier sur cet ordinateur.'); return; }
    this.stop();
    let mark: string | undefined;
    try { const lines = await this.declaredLines(d, v); if (!lines) return; mark = generatedMark(lines.map((l) => l.origin)); } catch (e) { toast(false, String(e)); return; }
    for (const b of ofTrack(v, 'video')) if (b.src && kindOf(b.src) === 'video') await this.info(b.src);
    await Promise.all(ofTrack(v, 'texte').map((b) => this.warmFont(b)));
    { const bad = await this.warmLayers(v); if (bad) { toast(false, `Export impossible : ${bad}.`); return; } }
    if (ofTrack(v, 'texte').some((b) => b.model)) {
      this.rendering = true; this.percent = 0; this.draw();
      const bad = await this.warmModels(v, (p) => this.progress(p * 0.5)).catch((e) => String(e));
      if (bad) { this.rendering = false; this.draw(); toast(false, `Export impossible : ${bad}.`); return; }
    }
    const folder = (v.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'video') + (draft ? '-brouillon' : mode === 'max' ? '-qualite-max' : '');
    const draw = (b: Block): Drawn => drawBlock(b, v.w, v.h);
    const spec = renderSpec(v, (src) => this.durations.get(src)?.audio ?? false, draw, folder, folder, (b) => drawWordSprites(b, v.w, v.h), (bl) => drawCaptionBand(bl, v.w, v.h));
    if (typeof spec === 'string') { toast(false, spec); return; }
    if (mark) (spec as { comment?: string }).comment = mark;
    if (draft) (spec as { draft?: boolean }).draft = true;
    if (mode === 'max') (spec as { max_quality?: boolean }).max_quality = true;
    this.rendering = true; this.percent = 0; this.draw();
    try {
      const r = (await this.invoke('studio_render', { root: d.root, spec: JSON.stringify(spec) })) as { out: string; copy?: string | null; copy_err?: string | null };
      if (r.copy) toast(true, `Vidéo exportée. Copie dans Téléchargements : ${r.copy}`, { label: 'Ouvrir le dossier', run: () => void this.invoke?.('export_folder_open').catch((e) => toast(false, String(e))) });
      else toast(true, `Vidéo exportée : ${r.out}${r.copy_err ? ` (copie dans Téléchargements impossible : ${r.copy_err})` : ''}`);
      const notes = elementWarnings(v); if (notes.length) toast(false, `Éléments non rendus à l’export (ils restent dans le montage) : ${notes.join(' · ')}`);
    } catch (e) { toast(false, `Export impossible : ${String(e)}`); }
    clearSeqs();
    this.rendering = false; this.draw();
  }
}
