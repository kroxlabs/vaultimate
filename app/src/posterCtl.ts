/** Éditeur d'affiches : un seul écran, sans défilement de page. L'élément est gardé d'un rendu à l'autre (main.ts le replace). */
import { readStore, saveLater } from './disk';
import { FONTS } from './studio';
import { renderPosterCanvas } from './posterDraw';
import { planView, viewCaption, viewFileName, type ViewPlan } from './posterView';
import { diffPosters, diffText, highlightBoxes } from './posterDiff';
import { briefRules, checkRules, checkText, type BriefLike } from './posterCheck';
import { measurePoster, measuresText, type Box } from './posterMeasure';
import { drawLayer, imgs, textHeight, textNeeded } from './studioDraw';
import { toast } from './toast';
import { accept, FORMATS, formatOf, fromTemplate, layer, parsePosters, pdfFromJpeg, posterTool, refuse, resize, slug, addRequest, resolveRequest, noteRetouch, TEMPLATES, uid, cleanTag, type PLayer, type Poster } from './poster';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
interface Doc { root: string; disk: boolean; posters: Poster[]; sel: string; layer: string; undo: string[]; redo: string[]; loading: Promise<void> | null; error: string }

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const svg = (d: string): string => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  models: svg('<rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/>'),
  text: svg('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'),
  shape: svg('<rect x="3" y="11" width="10" height="10"/><circle cx="16" cy="8" r="5"/>'),
  image: svg('<rect x="3" y="4" width="18" height="16"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18l5-5 4 4 3-3 4 4"/>'),
  undo: svg('<path d="M9 7L4 12l5 5M4 12h10a6 6 0 016 6"/>'),
  redo: svg('<path d="M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6"/>'),
  left: svg('<path d="M4 6h16M4 12h10M4 18h13"/>'), center: svg('<path d="M4 6h16M7 12h10M5 18h14"/>'), right: svg('<path d="M4 6h16M10 12h10M7 18h13"/>'),
  up: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'), down: svg('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11"/><path d="M5 15H4V4h11v1"/>'),
  trash: svg('<path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13"/>'),
};
const SWATCHES = ['#ffffff', '#0a0a0a', '#a3a3a3', '#ff7a1a', '#e5484d', '#2f9e44', '#2563eb', '#f4f1ea'];
const b64 = (u: Uint8Array): string => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

export class PosterEditor {
  readonly element = document.createElement('div');
  private docs = new Map<string, Doc>();
  private doc: Doc | null = null;
  private panel: '' | 'models' | 'shape' = '';
  private drag: { id: string; mode: 'move' | 'size'; dx: number; dy: number; ratio: number; before: string; moved: boolean } | null = null;
  private guides = { x: false, y: false };
  private lastDown = { id: '', at: 0 };
  private loadingImg = new Set<string>();

  constructor(private invoke: Invoke | undefined) {
    this.element.className = 'pst';
    this.element.tabIndex = -1;
    this.element.addEventListener('click', (e) => this.onClick(e));
    this.element.addEventListener('change', (e) => this.onChange(e));
    this.element.addEventListener('input', (e) => this.onInput(e));
    this.element.addEventListener('keydown', (e) => this.onKey(e));
    this.element.addEventListener('pointerdown', (e) => this.onDown(e));
    this.element.addEventListener('pointermove', (e) => this.onMove(e));
    this.element.addEventListener('pointerup', () => this.onUp());
    this.element.addEventListener('pointercancel', () => this.onUp());
    this.element.addEventListener('dragover', (e) => e.preventDefault());
    this.element.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) void this.addFile(f); });
    this.element.addEventListener('paste', (e) => { const f = e.clipboardData?.files[0]; if (f) { e.preventDefault(); void this.addFile(f); } });
    new ResizeObserver(() => this.paint()).observe(this.element);
  }

  /* ---------- chargement et enregistrement ---------- */
  private open(root: string, disk: boolean): Doc {
    let d = this.docs.get(root);
    if (!d) { d = { root, disk, posters: [], sel: '', layer: '', undo: [], redo: [], loading: null, error: '' }; this.docs.set(root, d); }
    if (!d.loading) {
      const doc = d;
      doc.loading = (async () => {
        if (!doc.disk || !this.invoke) return;
        try { doc.posters = parsePosters(await readStore(this.invoke, root, 'posters.json')); doc.sel = doc.posters[0]?.id ?? ''; }
        catch (e) { doc.error = `Lecture impossible : ${String(e)}`; }
      })();
    }
    return d;
  }
  mount(slot: HTMLElement, root: string, disk: boolean): void {
    const changed = this.doc?.root !== root;
    const d = this.open(root, disk);
    this.doc = d; slot.append(this.element);
    if (changed) { this.panel = ''; this.draw(); void d.loading?.then(() => { if (this.doc === d) this.draw(); }); }
    else this.paint();
  }
  /** Appel d'un agent (MCP). La proposition est visible tout de suite si l'éditeur est ouvert. */
  async tool(root: string, disk: boolean, tool: string, args: Record<string, unknown>, client: string, brief?: BriefLike): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    const d = this.open(root, disk); await d.loading;
    if (d.error) return { text: d.error, isError: true };
    if (tool === 'poster_view' || tool === 'poster_diff' || tool === 'poster_measures') return this.view(d, tool, args);
    if (tool === 'poster_check') {
      const v = planView(d.posters, args); if (typeof v === 'string') return { text: v, isError: true };
      if (!brief) return { text: `unknown brief id "${String(args.brief ?? '')}": give the id of a brief (brief_list)`, isError: true };
      const { rules, manual } = briefRules(brief);
      const m = measurePoster({ w: v.poster.w, h: v.poster.h, ...v.shown }, this.textH);
      return { text: `${v.which === 'pending' ? 'Checking your PROPOSAL (not accepted yet).\n' : ''}${checkText(brief, rules, manual, checkRules(rules, m))}`, isError: false };
    }
    const r = posterTool(d.posters, tool, args, client);
    if (r.dirty) { if (r.id) { d.sel = r.id; d.layer = ''; } this.save(d); if (this.doc === d) this.draw(); toast(true, 'Une IA te propose une affiche : Studio › Affiche.'); }
    return r;
  }
  /** Dessine une vue (dessin partagé), avec en option des zones surlignées. Renvoie le PNG en base64. */
  private async paintView(v: ViewPlan, marks: { box: Box; kind: string }[] = []): Promise<string | null> {
    const cv = document.createElement('canvas'); cv.width = v.outW; cv.height = v.outH;
    const ctx = cv.getContext('2d'); if (!ctx) return null;
    ctx.translate(-v.offX * v.k, -v.offY * v.k);
    // Les images de l'affiche doivent être chargées avant de dessiner, sinon la vue montrerait « image… ».
    const need = v.shown.layers.flatMap((l) => (l.type === 'image' && l.src && !imgs.has(l.src) ? [l.src] : []));
    for (const src of new Set(need)) this.ensureImage(src);
    for (let i = 0; i < 40 && need.some((x) => !imgs.has(x)) && this.loadingImg.size; i++) await new Promise((r) => setTimeout(r, 50));
    renderPosterCanvas(ctx, v.shown, v.fullW, v.fullH, v.k);
    const colour: Record<string, string> = { added: '#00c46a', removed: '#e5322d', changed: '#ff7a1a', bg: '#ff7a1a' };
    for (const m of marks) { ctx.fillStyle = `${colour[m.kind] ?? '#ff7a1a'}40`; ctx.strokeStyle = colour[m.kind] ?? '#ff7a1a'; ctx.lineWidth = Math.max(2, 3 * v.k); ctx.fillRect(m.box.x * v.k, m.box.y * v.k, m.box.w * v.k, m.box.h * v.k); ctx.strokeRect(m.box.x * v.k, m.box.y * v.k, m.box.w * v.k, m.box.h * v.k); }
    return cv.toDataURL('image/png').split(',')[1] ?? '';
  }
  private async keepView(d: Doc, v: ViewPlan, data: string, tag: string): Promise<string | undefined> {
    if (!d.disk || !this.invoke) return undefined;
    try { return String(await this.invoke('poster_render', { root: d.root, file: viewFileName(v.poster, `${tag}${v.which}`, Date.now()), data })); } catch { return undefined; }
  }
  /** Hauteur réelle d'un texte (px de l'affiche), mesurée par le même code que le dessin. */
  private textH = (l: PLayer): number => textNeeded(l, 1);
  /** `poster_view`, `poster_diff`, `poster_measures` : l'IA voit et mesure. Même dessin que l'aperçu et l'export ; le PNG est aussi rangé dans Studio/rendus/. */
  private async view(d: Doc, tool: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; images?: { mime: string; data: string }[] }> {
    const v = planView(d.posters, tool === 'poster_diff' ? { ...args, which: 'pending' } : args);
    if (typeof v === 'string') return { text: tool === 'poster_diff' && v.startsWith('this poster has no pending') ? 'this poster has no pending proposal: nothing to compare' : v, isError: true };
    if (tool === 'poster_measures') return { text: measuresText(measurePoster({ w: v.poster.w, h: v.poster.h, ...v.shown }, this.textH), v.poster), isError: false };
    const diff = tool === 'poster_diff' ? diffPosters(v.poster)! : null;
    const data = await this.paintView(v, diff ? highlightBoxes(diff, v.poster) : []);
    if (data === null) return { text: 'cannot draw here (no canvas)', isError: true };
    const file = await this.keepView(d, v, data, diff ? 'diff-' : '');
    const text = diff ? `${diffText(diff, v.poster)}\n\nImage: the proposal, with changed areas highlighted (orange changed, green added, red removed from where it was).\n${viewCaption(v, file)}` : viewCaption(v, file);
    return { text, isError: false, images: [{ mime: 'image/png', data }] };
  }
  private save(d = this.doc): void {
    if (!d?.disk || !this.invoke || d.error) return;
    saveLater(this.invoke, d.root, 'posters.json', () => JSON.stringify(d.posters), (m) => toast(false, m));
  }
  private get poster(): Poster | undefined { return this.doc?.posters.find((p) => p.id === this.doc?.sel); }
  private get current(): PLayer | undefined { return this.poster?.layers.find((l) => l.id === this.doc?.layer); }
  private snapshot(): string { return JSON.stringify(this.doc?.posters ?? []); }
  private remember(before = this.snapshot()): void { const d = this.doc!; d.undo.push(before); if (d.undo.length > 60) d.undo.shift(); d.redo = []; }
  private commit(change: () => void): void {
    if (!this.doc) return; this.remember();
    const p = this.poster, before = p ? (JSON.parse(JSON.stringify(p.layers)) as PLayer[]) : [], eligible = new Set((p?.requests ?? []).filter((r) => r.status === 'acceptee').map((r) => r.id));
    change();
    // Une zone acceptée que l'humain retouche ensuite : la demande ne comptera plus « sans retouche ».
    const q = this.poster; if (q && q === p) noteRetouch(q, before, eligible);
    this.save(); this.draw();
  }
  private history(from: 'undo' | 'redo'): void {
    const d = this.doc; if (!d) return; const s = d[from].pop(); if (!s) return;
    d[from === 'undo' ? 'redo' : 'undo'].push(this.snapshot());
    d.posters = JSON.parse(s) as Poster[]; if (!this.poster) d.sel = d.posters[0]?.id ?? ''; this.save(); this.draw();
  }

  /* ---------- images ---------- */
  private ensureImage(src: string): void {
    const d = this.doc; if (!d || !src || imgs.has(src) || this.loadingImg.has(src) || !this.invoke) return;
    this.loadingImg.add(src);
    const get = src.startsWith('asset:') ? this.invoke('store_get', { root: d.root, name: `img-${src.slice(6)}.txt` }) : this.invoke('studio_image', { root: d.root, rel: src });
    void get.then((url) => { const im = new Image(); im.onload = () => { imgs.set(src, im); this.paint(); }; im.src = String(url); }).catch(() => undefined);
  }
  private async addFile(file: File): Promise<void> {
    const d = this.doc; if (!d) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { toast(false, 'Choisis une image PNG, JPG ou WebP.'); return; }
    try {
      const raw = await new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ko(r.error); r.readAsDataURL(file); });
      const im = await new Promise<HTMLImageElement>((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('image illisible')); i.src = raw; });
      // Le stockage est limité à 4 Mo par image : on réduit jusqu'à tenir.
      let url = raw;
      for (let max = 2400; url.length > 3_900_000 || max === 2400; max = Math.round(max * 0.75)) {
        const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
        if (k === 1 && raw.length <= 3_900_000) break;
        const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
        url = file.type === 'image/png' && max > 1200 ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.9);
        if (max < 400) break;
      }
      const id = uid(''), src = `asset:${id}`;
      if (d.disk && this.invoke) await this.invoke('store_put', { root: d.root, name: `img-${id}.txt`, text: url });
      const shown = new Image(); shown.onload = () => { imgs.set(src, shown); this.paint(); }; shown.src = url;
      let p = this.poster;
      this.remember();
      const background = !p || !p.layers.length;
      if (!p) { p = fromTemplate(TEMPLATES[0], 1080, 1350, file.name.replace(/\.\w+$/, '')); d.posters.unshift(p); d.sel = p.id; }
      const k = background ? Math.max(p.w / im.naturalWidth, p.h / im.naturalHeight) : Math.min((p.w * 0.6) / im.naturalWidth, (p.h * 0.6) / im.naturalHeight);
      const w = background ? p.w : Math.round(im.naturalWidth * k), h = background ? p.h : Math.round(im.naturalHeight * k);
      const l = layer({ type: 'image', name: background ? 'fond' : 'image', tag: background ? 'fond' : 'image', src, fit: 'cover', x: Math.round((p.w - w) / 2), y: Math.round((p.h - h) / 2), w, h });
      p.layers.push(l); d.layer = l.id; this.save(); this.draw();
      toast(true, 'Image ajoutée.');
    } catch (e) { toast(false, `Image impossible à ajouter : ${String(e)}`); }
  }

  /* ---------- écran ---------- */
  draw(): void {
    const d = this.doc; if (!d) return;
    const p = this.poster, l = this.current;
    const rail = ([['models', 'Modèles'], ['text', 'Texte'], ['shape', 'Formes'], ['image', 'Image']] as const)
      .map(([id, label]) => `<button class="pst-tool" data-pst="${id}" aria-pressed="${this.panel === id}">${ICON[id]}<span>${label}</span></button>`).join('');
    const models = `<div class="pst-fly" role="dialog" aria-label="Modèles"><b>Choisis un point de départ</b><div class="pst-models">${TEMPLATES.map((t) => `<button data-pst="new" data-arg="${t.id}"><canvas data-thumb-tpl="${t.id}" width="108" height="135"></canvas><span>${t.label}</span></button>`).join('')}</div></div>`;
    const shapes = `<div class="pst-fly" role="dialog" aria-label="Formes"><b>Ajouter une forme</b><div class="pst-shapes">${[['rect', 'Rectangle', 'border-radius:0'], ['round', 'Arrondi', 'border-radius:12px'], ['circle', 'Rond', 'border-radius:50%;width:48px'], ['line', 'Trait', 'height:6px']].map(([id, n, css]) => `<button data-pst="add-shape" data-arg="${id}" aria-label="${n}"><i style="${css}"></i><span>${n}</span></button>`).join('')}</div></div>`;
    const top = p ? `<input class="pst-name" data-pst-name value="${esc(p.name)}" aria-label="Nom de l'affiche">
      <div class="pst-formats" role="group" aria-label="Format">${FORMATS.map((f) => `<button data-pst="format" data-arg="${f.id}" aria-pressed="${formatOf(p)?.id === f.id}" title="${f.label} · ${f.w} × ${f.h}"><i style="width:${Math.round(18 * Math.min(1, f.w / f.h))}px;height:${Math.round(18 * Math.min(1, f.h / f.w))}px"></i><span>${f.label}</span></button>`).join('')}</div>
      <span class="pst-grow"></span>
      <button class="pst-ic" data-pst="undo" title="Annuler (Ctrl+Z)" aria-label="Annuler"${d.undo.length ? '' : ' disabled'}>${ICON.undo}</button><button class="pst-ic" data-pst="redo" title="Rétablir (Ctrl+Y)" aria-label="Rétablir"${d.redo.length ? '' : ' disabled'}>${ICON.redo}</button>
      <button class="btn fill" data-pst="png">PNG</button><button class="btn" data-pst="pdf">PDF</button>` : '<b>Affiches</b>';
    const swatches = (prop: string, value: string): string => `<span class="pst-swatches">${SWATCHES.map((c) => `<button data-pst="color" data-arg="${prop}|${c}" style="background:${c}" aria-label="Couleur ${c}" aria-pressed="${value.toLowerCase() === c}"></button>`).join('')}<input type="color" data-pst-prop="${prop}" value="${value}" aria-label="Autre couleur"></span>`;
    const tools = !p ? '' : l ? `
      ${l.type === 'text' ? `<select data-pst-prop="font" aria-label="Police">${FONTS.map((f) => `<option${f === l.font ? ' selected' : ''}>${f}</option>`).join('')}</select>
        <span class="pst-step"><button data-pst="size" data-arg="-1" aria-label="Plus petit">−</button><output>${Math.round(l.size)}</output><button data-pst="size" data-arg="1" aria-label="Plus grand">+</button></span>
        <button class="pst-ic" data-pst="bold" aria-pressed="${l.weight >= 700}" aria-label="Gras"><b>G</b></button>
        ${(['left', 'center', 'right'] as const).map((a) => `<button class="pst-ic" data-pst="align" data-arg="${a}" aria-pressed="${l.align === a}" aria-label="Aligner ${{ left: 'à gauche', center: 'au centre', right: 'à droite' }[a]}">${ICON[a]}</button>`).join('')}
        ${swatches('color', l.color)}` : ''}
      ${l.type === 'rect' ? swatches('fill', l.fill) : ''}
      ${l.type === 'image' ? `<button class="btn" data-pst="fill-page">Remplir la page</button>` : ''}
      <label class="pst-op" title="Opacité"><span>Opacité</span><input type="range" min="0.05" max="1" step="0.05" value="${l.opacity}" data-pst-prop="opacity"></label>
      <span class="pst-grow"></span>
      <label class="pst-tag" title="Étiquette que tu peux citer à ton IA">#<input data-pst-prop="tag" value="${esc(l.tag)}" placeholder="étiquette" aria-label="Étiquette de la zone"></label>
      <button class="pst-ic" data-pst="cite" title="Copier la référence de cette zone" aria-label="Copier la référence"${l.tag ? '' : ' disabled'}>#⧉</button>
      <button class="pst-ic" data-pst="dup" title="Dupliquer (Ctrl+D)" aria-label="Dupliquer">${ICON.copy}</button>
      <button class="pst-ic" data-pst="del" title="Supprimer (Suppr)" aria-label="Supprimer">${ICON.trash}</button>`
      : `<span class="pst-hint">Fond</span>${swatches('bg', p.bg)}<span class="pst-grow"></span><span class="pst-hint">Clique un élément pour le modifier · double-clic pour écrire</span>`;
    const pending = p?.pending ? `<div class="pst-pending" role="status"><span><b>${esc(p.pending.by)}</b> propose : ${esc(p.pending.note)}. L'aperçu montre sa version.</span><button class="btn fill" data-pst="accept">Accepter</button><button class="btn" data-pst="refuse">Refuser</button></div>` : '';
    const stage = p ? '<div class="pst-paper"><canvas aria-label="Affiche : glisse un élément pour le déplacer"></canvas></div>'
      : `<div class="pst-start"><b>Crée ta première affiche</b><div class="pst-models">${TEMPLATES.map((t) => `<button data-pst="new" data-arg="${t.id}"><canvas data-thumb-tpl="${t.id}" width="108" height="135"></canvas><span>${t.label}</span></button>`).join('')}</div><button class="btn" data-pst="image">Importer une image (PNG, JPG, export Canva)</button></div>`;
    const layers = p ? [...p.layers].reverse().map((x) => `<button class="pst-layer" data-pst="select" data-arg="${x.id}" aria-pressed="${x.id === d.layer}"><canvas data-thumb-layer="${x.id}" width="44" height="32"></canvas><span>${x.tag ? '#' + esc(x.tag) : esc(x.type === 'text' ? x.text.slice(0, 18) : x.name)}</span></button>`).join('') : '';
    // Redessiner détruit le bouton cliqué : on garde le clavier sur l'éditeur (Suppr, Ctrl+V…).
    const hadFocus = this.element.contains(document.activeElement);
    this.element.innerHTML = `
      <div class="pst-rail">${rail}</div>
      <div class="pst-top">${top}</div>
      <div class="pst-tools">${tools}</div>
      <div class="pst-stage">${d.error ? `<div class="err"><i class="adot"></i>${esc(d.error)}</div>` : ''}${pending}${stage}${this.panel === 'models' ? models : this.panel === 'shape' ? shapes : ''}</div>
      <div class="pst-layers"><div class="cap">Calques</div>${layers}${p ? this.asks(p, l) : ''}${l ? `<div class="pst-order"><button class="pst-ic" data-pst="order" data-arg="1" aria-label="Passer devant">${ICON.up}</button><button class="pst-ic" data-pst="order" data-arg="-1" aria-label="Passer derrière">${ICON.down}</button></div>` : ''}</div>
      <div class="pst-pages">${d.posters.map((x) => `<button data-pst="open" data-arg="${x.id}" aria-pressed="${x.id === d.sel}" title="${esc(x.name)}"><canvas data-thumb-page="${x.id}" width="${Math.round(56 * x.w / x.h)}" height="56"></canvas>${x.pending ? '<i aria-label="Proposition en attente"></i>' : ''}</button>`).join('')}<button class="pst-add" data-pst="models" aria-label="Nouvelle affiche">+</button></div>
      <input type="file" accept="image/png,image/jpeg,image/webp" data-pst-file hidden>`;
    if (hadFocus && !this.element.contains(document.activeElement)) this.element.focus({ preventScroll: true });
    this.paint();
  }

  /** « Clic + phrase » : demander à l'IA de retoucher la zone choisie, et suivre les demandes. */
  private asks(p: Poster, l: PLayer | undefined): string {
    const STATE: Record<string, string> = { ouverte: 'À traiter par l’IA', prise: 'Proposition déposée', acceptee: 'Acceptée : clôture si c’est bon', resolue: 'Résolue' };
    const rows = (p.requests ?? []).filter((r) => r.status !== 'resolue' || p.requests!.indexOf(r) >= p.requests!.length - 5).map((r) => `<div class="pst-ask"><b>#${esc(r.tag)}</b> ${esc(r.note)}<small>${STATE[r.status]}${r.status === 'resolue' ? (r.retouched ? ' · avec retouches' : ' · sans retouche') : ''}</small>${r.status === 'acceptee' ? `<button class="btn" data-pst="req-done" data-arg="${esc(r.id)}">Clôturer</button>` : r.status === 'ouverte' ? `<button class="pst-ic" data-pst="req-del" data-arg="${esc(r.id)}" aria-label="Retirer la demande">×</button>` : ''}</div>`).join('');
    const form = l && l.tag ? `<div class="pst-askform"><input data-pst-ask placeholder="Dis à l’IA quoi changer sur #${esc(l.tag)}" aria-label="Demande pour l’IA sur #${esc(l.tag)}" maxlength="300"><button class="btn" data-pst="ask">Demander</button></div>` : '<div class="pst-hint">Clique une zone (avec une étiquette) pour demander une retouche à ton IA.</div>';
    return `<div class="pst-asks"><div class="cap">Demandes à l’IA</div>${form}${rows}</div>`;
  }
  /** Dessine une affiche dans un canevas à l'échelle k (même code que la vue de l'IA : posterDraw.ts). */
  private render(ctx: CanvasRenderingContext2D, p: { bg: string; layers: PLayer[] }, w: number, h: number, k: number): void {
    renderPosterCanvas(ctx, p, w, h, k, (src) => this.ensureImage(src));
  }
  paint(): void {
    const d = this.doc; if (!d || !this.element.isConnected) return;
    const p = this.poster;
    const stage = this.element.querySelector<HTMLElement>('.pst-stage');
    const cv = this.element.querySelector<HTMLCanvasElement>('.pst-paper canvas');
    if (p && stage && cv) {
      const shown = p.pending ? { ...p, bg: p.pending.bg, layers: p.pending.layers } : p;
      const availW = stage.clientWidth - 32, availH = stage.clientHeight - 32 - (p.pending ? 60 : 0);
      const fit = Math.max(0.05, Math.min(availW / p.w, availH / p.h));
      const ratio = window.devicePixelRatio || 1;
      cv.style.width = `${Math.floor(p.w * fit)}px`; cv.style.height = `${Math.floor(p.h * fit)}px`;
      cv.width = Math.floor(p.w * fit * ratio); cv.height = Math.floor(p.h * fit * ratio);
      const ctx = cv.getContext('2d')!; const k = cv.width / p.w;
      this.render(ctx, shown, cv.width, cv.height, k);
      const l = !p.pending ? this.current : undefined;
      if (l) {
        const h = l.type === 'text' ? textHeight(l, 1) : l.h;
        ctx.strokeStyle = '#ff7a1a'; ctx.lineWidth = 2 * ratio; ctx.strokeRect(l.x * k, l.y * k, l.w * k, h * k);
        ctx.fillStyle = '#ff7a1a'; const s = 6 * ratio; ctx.fillRect((l.x + l.w) * k - s, (l.y + h) * k - s, s * 2, s * 2);
      }
      ctx.strokeStyle = '#ff7a1a'; ctx.lineWidth = ratio; ctx.setLineDash([6, 6]);
      if (this.guides.x) { ctx.beginPath(); ctx.moveTo(cv.width / 2, 0); ctx.lineTo(cv.width / 2, cv.height); ctx.stroke(); }
      if (this.guides.y) { ctx.beginPath(); ctx.moveTo(0, cv.height / 2); ctx.lineTo(cv.width, cv.height / 2); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    for (const c of this.element.querySelectorAll<HTMLCanvasElement>('[data-thumb-page]')) {
      const q = d.posters.find((x) => x.id === c.dataset.thumbPage); if (q) this.render(c.getContext('2d')!, q.pending && !q.layers.length ? q.pending : q, c.width, c.height, c.width / q.w);
    }
    for (const c of this.element.querySelectorAll<HTMLCanvasElement>('[data-thumb-tpl]')) {
      const t = TEMPLATES.find((x) => x.id === c.dataset.thumbTpl); if (t) this.render(c.getContext('2d')!, fromTemplate(t, 1080, 1350, '', 0), c.width, c.height, c.width / 1080);
    }
    for (const c of this.element.querySelectorAll<HTMLCanvasElement>('[data-thumb-layer]')) {
      const l = p?.layers.find((x) => x.id === c.dataset.thumbLayer); if (!l) continue;
      const ctx = c.getContext('2d')!; ctx.fillStyle = p!.bg; ctx.fillRect(0, 0, c.width, c.height);
      const h = l.type === 'text' ? textHeight(l, 1) : l.h; const k = Math.min(c.width / l.w, c.height / h);
      drawLayer(ctx, { ...l, h }, k, null, { x: (c.width - l.w * k) / 2, y: (c.height - h * k) / 2 });
    }
  }

  /* ---------- actions ---------- */
  private onClick(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pst]'); const d = this.doc; if (!b || !d) return;
    const act = b.dataset.pst!, arg = b.dataset.arg ?? '';
    const p = this.poster, l = this.current;
    if (act === 'models' || act === 'shape') { this.panel = this.panel === act ? '' : act; this.draw(); return; }
    if (act === 'image') { this.element.querySelector<HTMLInputElement>('[data-pst-file]')?.click(); return; }
    if (act === 'new') {
      const t = TEMPLATES.find((x) => x.id === arg)!;
      this.panel = '';
      this.commit(() => { const f = p ?? FORMATS[1]; const n = fromTemplate(t, f.w, f.h, `${t.id === 'vide' ? 'Affiche' : t.label} ${d.posters.length + 1}`); d.posters.unshift(n); d.sel = n.id; d.layer = ''; });
      return;
    }
    if (act === 'open') { d.sel = arg; d.layer = ''; this.panel = ''; this.draw(); return; }
    if (act === 'undo' || act === 'redo') { this.history(act); return; }
    if (!p) { if (act === 'text' || act === 'add-shape') toast(false, 'Choisis d’abord un modèle.'); return; }
    if (p.pending && act !== 'accept' && act !== 'refuse') { toast(false, 'Accepte ou refuse d’abord la proposition.'); return; }
    if (act === 'accept') { this.commit(() => { accept(p); d.layer = ''; }); toast(true, 'Proposition acceptée.'); return; }
    if (act === 'refuse') { this.commit(() => { refuse(d.posters, p); if (!this.poster) d.sel = d.posters[0]?.id ?? ''; }); toast(true, 'Proposition refusée.'); return; }
    if (act === 'select') { d.layer = arg; this.draw(); return; }
    if (act === 'ask') {
      const inp = this.element.querySelector<HTMLInputElement>('[data-pst-ask]'); const sel = l;
      if (!inp || !sel) return;
      if (!sel.tag) { toast(false, 'Donne d’abord une étiquette à cette zone.'); return; }
      const note = inp.value;
      this.commit(() => { if (!addRequest(p, sel.tag, note)) toast(false, 'Écris ce que tu veux changer.'); else toast(true, 'Demande déposée : ton IA la voit avec poster_read.'); });
      return;
    }
    if (act === 'req-done') { this.commit(() => { const clean = resolveRequest(p, arg); toast(true, clean ? 'Clôturée : acceptée sans retouche.' : 'Clôturée : acceptée avec retouches.'); }); return; }
    if (act === 'req-del') { this.commit(() => { p.requests = (p.requests ?? []).filter((r) => r.id !== arg || r.status !== 'ouverte'); }); return; }
    if (act === 'format') { const f = FORMATS.find((x) => x.id === arg)!; this.commit(() => resize(p, f.w, f.h)); return; }
    if (act === 'png' || act === 'pdf') { void this.export(act); return; }
    if (act === 'text') { this.commit(() => { const n = layer({ type: 'text', name: 'texte', tag: this.freeTag(p, 'texte'), text: 'Ton texte', x: Math.round(p.w * 0.1), y: Math.round(p.h * 0.45), w: Math.round(p.w * 0.8), size: Math.round(Math.min(p.w, p.h) * 0.07), weight: 700, align: 'center', color: this.contrast(p.bg) }); p.layers.push(n); d.layer = n.id; this.panel = ''; }); return; }
    if (act === 'add-shape') {
      const m = Math.min(p.w, p.h);
      const dims = arg === 'circle' ? { w: m * 0.3, h: m * 0.3, radius: 500 } : arg === 'line' ? { w: m * 0.5, h: m * 0.012, radius: 0 } : { w: m * 0.5, h: m * 0.22, radius: arg === 'round' ? m * 0.04 : 0 };
      this.commit(() => { const n = layer({ type: 'rect', name: 'forme', tag: this.freeTag(p, 'forme'), fill: '#ff7a1a', ...dims, radius: Math.min(500, dims.radius), x: Math.round((p.w - dims.w) / 2), y: Math.round((p.h - dims.h) / 2) }); p.layers.push(n); d.layer = n.id; this.panel = ''; });
      return;
    }
    if (act === 'color') { const [prop, c] = arg.split('|'); this.commit(() => { if (prop === 'bg') p.bg = c; else if (l) (l as unknown as Record<string, unknown>)[prop] = c; }); return; }
    if (!l) return;
    if (act === 'size') this.commit(() => { l.size = Math.max(8, Math.min(600, Math.round(l.size * (arg === '1' ? 1.1 : 1 / 1.1)))); });
    else if (act === 'bold') this.commit(() => { l.weight = l.weight >= 700 ? 400 : 700; });
    else if (act === 'align') this.commit(() => { l.align = arg as PLayer['align']; });
    else if (act === 'fill-page') this.commit(() => { Object.assign(l, { x: 0, y: 0, w: p.w, h: p.h, fit: 'cover' }); });
    else if (act === 'dup') this.duplicate();
    else if (act === 'del') this.remove();
    else if (act === 'order') this.commit(() => { const i = p.layers.indexOf(l), j = i + Number(arg); if (j >= 0 && j < p.layers.length) { p.layers.splice(i, 1); p.layers.splice(j, 0, l); } });
    else if (act === 'cite') {
      const ref = `#${l.tag} de l'affiche « ${p.name} » (id ${p.id})`;
      void navigator.clipboard?.writeText(ref).then(() => toast(true, 'Référence copiée : colle-la dans ton IA avec ta demande.'), () => toast(false, 'Copie impossible.'));
    }
  }
  private freeTag(p: Poster, base: string): string { let n = 1, t = base; while (p.layers.some((x) => x.tag === t)) t = `${base}-${++n}`; return t; }
  private contrast(bg: string): string { const v = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16)); return v[0] * 0.3 + v[1] * 0.59 + v[2] * 0.11 > 140 ? '#0a0a0a' : '#ffffff'; }
  private duplicate(): void { const p = this.poster, l = this.current; if (!p || !l) return; this.commit(() => { const n = { ...l, id: uid('l'), x: l.x + 30, y: l.y + 30, tag: l.tag ? this.freeTag(p, l.tag) : '' }; p.layers.push(n); this.doc!.layer = n.id; }); }
  private remove(): void { const p = this.poster, l = this.current; if (!p || !l) return; this.commit(() => { p.layers.splice(p.layers.indexOf(l), 1); this.doc!.layer = ''; }); }

  private onChange(e: Event): void {
    const el = e.target as HTMLInputElement; const p = this.poster;
    if (el.matches('[data-pst-file]')) { const f = el.files?.[0]; if (f) void this.addFile(f); el.value = ''; return; }
    if (!p) return;
    if (el.matches('[data-pst-name]')) { this.commit(() => { p.name = el.value.trim() || p.name; }); return; }
    const prop = el.dataset.pstProp; if (!prop) return;
    const l = this.current;
    this.commit(() => {
      if (prop === 'bg') p.bg = el.value;
      else if (l && prop === 'tag') l.tag = cleanTag(el.value);
      else if (l && prop === 'opacity') l.opacity = Number(el.value);
      else if (l) (l as unknown as Record<string, unknown>)[prop] = el.value;
    });
  }
  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement; const l = this.current;
    if (l && el.dataset.pstProp === 'opacity') { const keep = l.opacity; l.opacity = Number(el.value); this.paint(); l.opacity = keep; }
  }

  /* ---------- souris ---------- */
  private point(e: PointerEvent): { x: number; y: number; k: number } | null {
    const cv = this.element.querySelector<HTMLCanvasElement>('.pst-paper canvas'); const p = this.poster; if (!cv || !p) return null;
    const r = cv.getBoundingClientRect(); const k = r.width / p.w;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k, k };
  }
  private onDown(e: PointerEvent): void {
    const t = e.target as HTMLElement; const p = this.poster; const d = this.doc;
    if (!d || !p || p.pending || t.tagName !== 'CANVAS' || !t.closest('.pst-paper')) return;
    const at = this.point(e)!; const boxH = (l: PLayer): number => (l.type === 'text' ? textHeight(l, 1) : l.h);
    const sel = this.current;
    const corner = sel && Math.abs(at.x - (sel.x + sel.w)) < 14 / at.k && Math.abs(at.y - (sel.y + boxH(sel))) < 14 / at.k;
    const hit = corner ? sel : [...p.layers].reverse().find((l) => at.x >= l.x && at.x <= l.x + l.w && at.y >= l.y && at.y <= l.y + boxH(l));
    e.preventDefault(); this.element.focus({ preventScroll: true });
    this.panel = '';
    if (!hit) { d.layer = ''; this.draw(); return; }
    d.layer = hit.id; this.draw();
    // Double-clic : détecté ici, car l'écran se redessine entre les deux clics.
    const twice = !corner && this.lastDown.id === hit.id && e.timeStamp - this.lastDown.at < 450;
    this.lastDown = { id: hit.id, at: twice ? 0 : e.timeStamp };
    if (twice) { this.editText(); return; }
    this.drag = { id: hit.id, mode: corner ? 'size' : 'move', dx: at.x - hit.x, dy: at.y - hit.y, ratio: hit.w / Math.max(1, boxH(hit)), before: this.snapshot(), moved: false };
    this.element.setPointerCapture(e.pointerId);
  }
  private onMove(e: PointerEvent): void {
    const g = this.drag, p = this.poster, l = this.current; if (!g || !p || !l) return;
    const at = this.point(e); if (!at) return;
    g.moved = true;
    if (g.mode === 'size') {
      l.w = Math.max(20, Math.round(at.x - l.x));
      if (l.type === 'image' && !e.shiftKey) l.h = Math.round(l.w / g.ratio); else if (l.type === 'rect') l.h = Math.max(4, Math.round(at.y - l.y));
    } else {
      let x = Math.round(at.x - g.dx), y = Math.round(at.y - g.dy);
      const h = l.type === 'text' ? textHeight(l, 1) : l.h, snap = 8 / at.k;
      this.guides = { x: Math.abs(x + l.w / 2 - p.w / 2) < snap, y: Math.abs(y + h / 2 - p.h / 2) < snap };
      if (this.guides.x) x = Math.round((p.w - l.w) / 2);
      if (this.guides.y) y = Math.round((p.h - h) / 2);
      l.x = x; l.y = y;
    }
    this.paint();
  }
  private onUp(): void {
    const g = this.drag; if (!g) return;
    this.drag = null; this.guides = { x: false, y: false };
    if (g.moved) {
      this.remember(g.before);
      const q = this.poster; const was = (JSON.parse(g.before) as Poster[]).find((x) => x.id === q?.id);
      if (q && was) noteRetouch(q, was.layers, new Set((was.requests ?? []).filter((r) => r.status === 'acceptee').map((r) => r.id)));
      this.save(); this.draw();
    } else this.paint();
  }
  /** Écrire directement sur l'affiche. */
  private editText(): void {
    const p = this.poster, l = this.current; const paper = this.element.querySelector<HTMLElement>('.pst-paper'); const cv = paper?.querySelector('canvas');
    if (!p || p.pending || !l || l.type !== 'text' || !paper || !cv) return;
    const k = cv.getBoundingClientRect().width / p.w;
    const a = document.createElement('textarea');
    a.className = 'pst-edit'; a.value = l.text; a.setAttribute('aria-label', 'Texte');
    Object.assign(a.style, { left: `${l.x * k}px`, top: `${l.y * k}px`, width: `${l.w * k}px`, height: `${Math.max(textHeight(l, 1) * k, 40)}px`, font: `${l.weight} ${l.size * k}px/1.2 "${l.font}", system-ui, sans-serif`, textAlign: l.align });
    let done = false;
    const finish = (keep: boolean): void => { if (done) return; done = true; const v = a.value; a.remove(); if (keep && v !== l.text) this.commit(() => { l.text = v.slice(0, 2000); }); };
    a.addEventListener('blur', () => finish(true));
    a.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') finish(false); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) finish(true); });
    paper.append(a); a.focus(); a.select();
  }
  private onKey(e: KeyboardEvent): void {
    if ((e.target as HTMLElement).matches('input, textarea, select')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); this.history(e.shiftKey ? 'redo' : 'undo'); return; }
    if (mod && k === 'y') { e.preventDefault(); this.history('redo'); return; }
    const l = this.current; if (!l || this.poster?.pending) return;
    if (mod && k === 'd') { e.preventDefault(); this.duplicate(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.remove(); return; }
    if (e.key === 'Escape') { this.doc!.layer = ''; this.draw(); return; }
    const step = e.shiftKey ? 20 : 2;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (move[e.key]) { e.preventDefault(); this.commit(() => { l.x += move[e.key][0]; l.y += move[e.key][1]; }); this.element.focus({ preventScroll: true }); }
  }

  /* ---------- export ---------- */
  private async export(kind: 'png' | 'pdf'): Promise<void> {
    const p = this.poster, d = this.doc; if (!p || !d) return;
    const f = formatOf(p);
    const k = f?.mm ? 2 : 1; // impression : environ 300 points par pouce
    const c = document.createElement('canvas'); c.width = p.w * k; c.height = p.h * k;
    this.render(c.getContext('2d')!, p, c.width, c.height, k);
    const bytes = (url: string): Uint8Array => Uint8Array.from(atob(url.split(',')[1]), (x) => x.charCodeAt(0));
    const data = kind === 'png' ? bytes(c.toDataURL('image/png')) : pdfFromJpeg(bytes(c.toDataURL('image/jpeg', 0.94)), c.width, c.height, f?.mm);
    const name = slug(p.name), file = `${name}.${kind}`;
    try {
      if (d.disk && this.invoke) {
        const where = await this.invoke('poster_export', { root: d.root, project: name, file, data: b64(data) });
        await this.invoke('poster_export', { root: d.root, project: name, file: 'projet.json', data: b64(new TextEncoder().encode(JSON.stringify(p, null, 1))) });
        toast(true, `Enregistré : ${String(where)}`);
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data as BlobPart])); a.download = file; a.click(); URL.revokeObjectURL(a.href);
        toast(true, `${file} téléchargé.`);
      }
    } catch (e) { toast(false, `Export impossible : ${String(e)}`); }
  }
}
