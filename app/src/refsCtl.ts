/** Écran « Références » du Studio : déposer des vidéos, des images ou des liens, les annoter, en tirer des styles.
 *  Il passe par les mêmes outils que les IA (reference_*), pour qu'il n'y ait qu'un seul chemin d'écriture. */
import { readStore } from './disk';
import { toast } from './toast';
import { parseRefs, REF_FILE, type RefSheet } from './reference';
import { emptyLibrary, parseLibrary, REFS_FILE, styleStats, type Library, type RefItem, type RefStyle, type StyleStats } from './refs';
import type { Invoke } from './studioDir';

export type Upload = (bytes: ArrayBuffer, headers: Record<string, string>) => Promise<unknown>;
export type RunTool = (root: string, disk: boolean, tool: string, args: Record<string, unknown>) => Promise<{ text: string; isError: boolean }>;

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const KIND: Record<RefItem['kind'], string> = { video: 'Vidéo', image: 'Image', link: 'Lien' };
const ACCEPT = /\.(mp4|mov|mkv|webm|avi|m4v|png|jpe?g|webp)$/i;

export function measuresFr(m: RefSheet): string {
  return [`${Math.round(m.duration)} s`, `${m.width}×${m.height}`, m.avgS !== null ? `plan moyen ${m.avgS} s` : '', m.tempo ? `${Math.round(m.tempo.bpm)} BPM` : ''].filter(Boolean).join(' · ');
}
export function statsFr(s: StyleStats): string {
  if (!s.measured) return s.videos ? `${s.videos} vidéo(s), pas encore mesurées` : 'aucune vidéo';
  return [`${s.measured} vidéo(s) mesurée(s)`, s.duration !== null ? `durée ${s.duration} s` : '', s.shot !== null ? `plan ${s.shot} s` : '', s.bpm !== null ? `${Math.round(s.bpm)} BPM` : ''].filter(Boolean).join(' · ');
}
/** La phrase à coller dans Claude ou Codex pour faire écrire la recette. */
export const askRecipe = (name: string): string => `Avec Vaultimate : lis le style « ${name} » (reference_list), regarde chaque référence (reference_look), note ce que tu vois (reference_add), puis écris la recette du style (reference_style).`;

export interface RefsState { lib: Library; sheets: RefSheet[]; picked: Set<string>; url: string; note: string; name: string; busy: string; error: string; confirm: string; desktop: boolean }

export function refsHtml(s: RefsState): string {
  if (!s.desktop) return '<div class="cmd"><div class="h1" style="font-size:34px">Références et styles</div><div class="cap">Les références sont rangées dans le dossier du Studio : disponibles dans l’application de bureau.</div></div>';
  const card = (i: RefItem): string => {
    const m = i.path ? s.sheets.find((x) => x.path === i.path) : undefined;
    return `<div class="panel rf-card">
      ${i.path ? `<img class="rf-thumb" data-rf-thumb="${esc(i.path)}" alt="Aperçu de ${esc(i.title)}">` : `<div class="rf-thumb rf-link mono">${esc(i.url)}</div>`}
      <div class="row"><b translate="no">${esc(i.title)}</b><span class="cap">${KIND[i.kind]}</span></div>
      ${m ? `<div class="cap" style="text-transform:none">${esc(measuresFr(m))}</div>` : ''}
      ${i.path && i.url ? `<div class="cap mono rf-url">${esc(i.url)}</div>` : ''}
      <textarea data-rf-note="${esc(i.id)}" rows="2" aria-label="Ce que tu en retiens" placeholder="Ce que tu en retiens">${esc(i.note)}</textarea>
      ${i.seen ? `<details><summary class="cap">Vu par l’IA</summary><div class="rf-seen">${esc(i.seen)}</div></details>` : '<div class="cap" style="text-transform:none">Pas encore décrite par une IA.</div>'}
      <div class="row"><label class="cap"><input type="checkbox" data-rf-pick="${esc(i.id)}"${s.picked.has(i.id) ? ' checked' : ''}> choisir pour un style</label>
      <button class="btn" data-rf="remove" data-arg="${esc(i.id)}">${s.confirm === i.id ? 'Confirmer le retrait' : 'Retirer'}</button></div></div>`;
  };
  const style = (x: RefStyle): string => `<div class="panel">
    <div class="row"><span class="big" translate="no">${esc(x.name)}</span><span class="cap">${x.refs.length} référence(s)</span></div>
    <div class="cap" style="text-transform:none">${esc(statsFr(styleStats(s.lib, x, s.sheets)))}</div>
    <textarea data-rf-recipe="${esc(x.name)}" rows="6" aria-label="Recette du style" placeholder="La recette du style : structure, rythme, transitions, typographie, couleurs, son. Demande à une IA de l’écrire.">${esc(x.recipe)}</textarea>
    <div class="btns"><button class="btn" data-rf="ask" data-arg="${esc(x.name)}">Copier la demande pour l’IA</button></div></div>`;
  const busy = s.busy ? ' disabled' : '';
  return `<div class="cmd"><div class="fhead"><div><div class="cap">Studio · références</div><div class="h1" style="font-size:34px">Références et styles</div></div></div>
    <div class="panel rf-drop" data-rf-drop>
      <div><b>Dépose ici des vidéos ou des images</b><div class="cap" style="text-transform:none">Elles sont copiées dans le dossier du Studio et analysées sur cet ordinateur. Pour étude : rien n’en est repris.</div></div>
      <label class="btn fill">Choisir des fichiers<input type="file" data-rf-files multiple accept="video/*,image/png,image/jpeg,image/webp" hidden></label>
      <div class="rf-add"><input data-rf-url type="url" value="${esc(s.url)}" placeholder="Ou colle un lien (TikTok, YouTube, page…)" aria-label="Lien">
      <input data-rf-linknote value="${esc(s.note)}" placeholder="Ce que tu en retiens" aria-label="Note sur le lien">
      <button class="btn" data-rf="link"${busy}>Garder le lien</button></div>
      <div class="cap" style="text-transform:none">Un lien est gardé tel quel : Vaultimate ne télécharge rien. Dépose le fichier pour que l’IA puisse le voir.</div>
      ${s.busy ? `<div class="cap" role="status">${esc(s.busy)}</div>` : ''}${s.error ? `<div class="err"><i class="adot"></i>${esc(s.error)}</div>` : ''}
    </div>
    <div class="panel"><div class="row"><span class="cap">Nouveau style · ${s.picked.size} référence(s) choisie(s)</span></div>
      <div class="rf-add"><input data-rf-name value="${esc(s.name)}" placeholder="Nom du style (pub Apple, edit, motion à voix…)" aria-label="Nom du style"><button class="btn fill" data-rf="style">Créer ou mettre à jour</button></div></div>
    ${s.lib.styles.length ? `<div class="cgrid">${s.lib.styles.map(style).join('')}</div>` : ''}
    ${s.lib.items.length ? `<div class="rf-grid">${s.lib.items.map(card).join('')}</div>` : '<div class="empty">Aucune référence pour l’instant.</div>'}
  </div>`;
}

export class RefsPanel {
  readonly element = document.createElement('div');
  private s: RefsState = { lib: emptyLibrary(), sheets: [], picked: new Set(), url: '', note: '', name: '', busy: '', error: '', confirm: '', desktop: false };
  private root = '';
  private shown = false;
  private thumbs = new Map<string, string>();
  private loading = false;
  constructor(private invoke: Invoke | undefined, private upload: Upload | undefined, private run: RunTool) {
    this.element.className = 'rf';
    this.element.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-rf]'); if (b) void this.act(b.dataset.rf ?? '', b.dataset.arg ?? ''); });
    this.element.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (t.hasAttribute('data-rf-url')) this.s.url = t.value; else if (t.hasAttribute('data-rf-linknote')) this.s.note = t.value; else if (t.hasAttribute('data-rf-name')) this.s.name = t.value; });
    this.element.addEventListener('change', (e) => void this.change(e.target as HTMLInputElement));
    this.element.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); this.element.classList.add('over'); } });
    this.element.addEventListener('dragleave', (e) => { if (!this.element.contains(e.relatedTarget as Node | null)) this.element.classList.remove('over'); });
    this.element.addEventListener('drop', (e) => { this.element.classList.remove('over'); const f = [...(e.dataTransfer?.files ?? [])]; if (!f.length) return; e.preventDefault(); e.stopPropagation(); void this.addFiles(f); });
  }
  mount(slot: HTMLElement, root: string, disk: boolean): void {
    slot.append(this.element);
    const changed = root !== this.root;
    this.root = root; this.s.desktop = disk && !!this.invoke;
    if (changed) { this.thumbs.clear(); this.s.picked.clear(); this.s.lib = emptyLibrary(); }
    if (!this.shown || changed) { this.shown = true; this.draw(); void this.refresh(); }
  }
  hide(): void { this.shown = false; }
  /** Une IA vient de toucher à la bibliothèque : on relit si l'écran est ouvert. */
  noteChanged(): void { if (this.shown && this.element.isConnected) void this.refresh(); }
  async refresh(): Promise<void> {
    if (!this.invoke || !this.s.desktop) { this.draw(); return; }
    try {
      this.s.lib = parseLibrary(await readStore(this.invoke, this.root, REFS_FILE));
      this.s.sheets = parseRefs(await readStore(this.invoke, this.root, REF_FILE));
    } catch (e) { this.s.error = `Références illisibles : ${String(e).slice(0, 160)}`; }
    this.draw();
  }
  private async tool(tool: string, args: Record<string, unknown>): Promise<boolean> {
    const r = await this.run(this.root, this.s.desktop, tool, args);
    if (r.isError) this.s.error = r.text.slice(0, 250);
    return !r.isError;
  }
  private async addFiles(files: File[]): Promise<void> {
    if (!this.upload || !this.s.desktop) { toast(false, 'Le dépôt demande l’application de bureau.'); return; }
    if (this.s.busy) { toast(false, 'Un dépôt est déjà en cours.'); return; }
    this.s.error = '';
    let added = 0, n = 0;
    for (const f of files) {
      this.s.busy = `${++n}/${files.length} · ${f.name}`; this.draw();
      try {
        if (!ACCEPT.test(f.name)) throw new Error(`${f.name} : seulement des vidéos et des images.`);
        const { name, bytes } = /\.webp$/i.test(f.name) ? await asPng(f) : { name: f.name, bytes: await f.arrayBuffer() };
        const path = String(await this.upload(bytes, { 'x-root': encodeURIComponent(this.root), 'x-name': encodeURIComponent(name) }));
        if (!(await this.tool('reference_add', { path }))) continue;
        added++;
        if (!/\.(png|jpe?g)$/i.test(path)) { this.s.busy = `${n}/${files.length} · analyse de ${f.name}`; this.draw(); await this.tool('reference_analyse', { path }); }
      } catch (e) { this.s.error = String(e instanceof Error ? e.message : e).slice(0, 250); }
    }
    this.s.busy = '';
    if (added) toast(true, `${added} référence(s) ajoutée(s).`);
    await this.refresh();
  }
  private async change(t: HTMLInputElement): Promise<void> {
    if (t.hasAttribute('data-rf-files')) { const f = [...(t.files ?? [])]; t.value = ''; if (f.length) await this.addFiles(f); return; }
    const pick = t.dataset.rfPick, note = t.dataset.rfNote, recipe = t.dataset.rfRecipe;
    if (pick) { if (t.checked) this.s.picked.add(pick); else this.s.picked.delete(pick); this.draw(); return; }
    // Pas de redessin ici : le clic qui a fait perdre le focus au champ doit encore atteindre son bouton.
    if (note) { if (await this.tool('reference_add', { id: note, note: t.value })) { const i = this.s.lib.items.find((x) => x.id === note); if (i) i.note = t.value; toast(true, 'Note gardée.'); } else toast(false, this.s.error); }
    else if (recipe) { if (await this.tool('reference_style', { name: recipe, recipe: t.value })) { const x = this.s.lib.styles.find((y) => y.name === recipe); if (x) x.recipe = t.value; toast(true, 'Recette gardée.'); } else toast(false, this.s.error); }
  }
  private async act(a: string, arg: string): Promise<void> {
    this.s.error = '';
    if (a === 'ask') { try { await navigator.clipboard.writeText(askRecipe(arg)); toast(true, 'Demande copiée : colle-la dans Claude ou Codex.'); } catch { toast(false, 'Copie impossible.'); } return; }
    if (a === 'link') {
      if (!this.s.url.trim()) { this.s.error = 'Colle d’abord un lien.'; this.draw(); return; }
      if (await this.tool('reference_add', { url: this.s.url.trim(), ...(this.s.note.trim() ? { note: this.s.note } : {}) })) { this.s.url = ''; this.s.note = ''; }
    } else if (a === 'style') {
      if (!this.s.picked.size) { this.s.error = 'Coche d’abord au moins une référence.'; this.draw(); return; }
      if (await this.tool('reference_style', { name: this.s.name, refs: [...this.s.picked] })) { this.s.name = ''; this.s.picked.clear(); }
    } else if (a === 'remove') {
      if (this.s.confirm !== arg) { this.s.confirm = arg; this.draw(); return; }
      this.s.confirm = ''; this.s.picked.delete(arg);
      await this.tool('reference_style', { remove: arg });
    }
    await this.refresh();
  }
  private draw(): void {
    const top = this.element.querySelector('.cmd')?.scrollTop ?? 0;
    this.element.innerHTML = refsHtml(this.s);
    const c = this.element.querySelector('.cmd'); if (c) c.scrollTop = top;
    void this.loadThumbs();
  }
  /** Les aperçus arrivent un par un, posés dans les images sans redessiner l'écran (on ne perd pas la saisie). */
  private async loadThumbs(): Promise<void> {
    for (const img of this.element.querySelectorAll<HTMLImageElement>('img[data-rf-thumb]')) { const u = this.thumbs.get(img.dataset.rfThumb ?? ''); if (u) img.src = u; }
    if (this.loading || !this.invoke) return;
    this.loading = true;
    try {
      for (;;) {
        const path = [...this.element.querySelectorAll<HTMLImageElement>('img[data-rf-thumb]')].map((i) => i.dataset.rfThumb ?? '').find((p) => !this.thumbs.has(p));
        if (path === undefined) break;
        this.thumbs.set(path, await this.invoke('studio_board', { root: this.root, rel: path }).then(String, () => ''));
        for (const img of this.element.querySelectorAll<HTMLImageElement>('img[data-rf-thumb]')) if (img.dataset.rfThumb === path && this.thumbs.get(path)) img.src = this.thumbs.get(path)!;
      }
    } finally { this.loading = false; }
  }
}

/** ffmpeg du Studio n'accepte pas le WebP ici : il est converti en PNG avant d'être rangé. */
async function asPng(f: File): Promise<{ name: string; bytes: ArrayBuffer }> {
  const bmp = await createImageBitmap(f);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  if (!blob) throw new Error(`${f.name} : image illisible`);
  return { name: f.name.replace(/\.webp$/i, '.png'), bytes: await blob.arrayBuffer() };
}
