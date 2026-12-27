/** Les gestes de l'accueil du Studio : ouvrir, choisir, ranger, déposer. L'éditeur (videoCtl.ts) garde les films et le disque. */
import { ALL, ARCHIVES, gridHtml, homeBlank, homeHtml, pickHtml, shownCards, type HomeView } from './filmHome';
import { renameAll, stateOf, type Change, type Library, type Sort } from './filmLibrary';
import type { Video } from './video';

export interface HomeHost {
  library(): Library; videos(): Video[]; view(): HomeView; thumb(id: string): Promise<HTMLCanvasElement | null>;
  open(id: string): void; create(model: string): void; importFiles(): void; drop(files: File[]): void;
  change(list: Change[]): void; addFolder(name: string): void; filed(keep: boolean): void;
}
export class FilmHome {
  readonly state = homeBlank();
  private thumbs = new Map<string, HTMLCanvasElement>();
  private asked = new Set<string>();
  private eye: IntersectionObserver | null = null;
  private last = '';
  constructor(private el: HTMLElement, private host: HomeHost) {
    el.addEventListener('click', (e) => this.onClick(e));
    el.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (t.matches('[data-fh-q]')) { this.state.q = t.value; this.grid(); } });
    el.addEventListener('change', (e) => { const t = e.target as HTMLSelectElement; if (t.matches('[data-fh-sort]')) { this.state.sort = t.value as Sort; this.grid(); } });
    el.addEventListener('submit', (e) => this.onSubmit(e));
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.shown && (this.state.ask || this.state.sel.size)) { e.stopPropagation(); if (this.state.ask) this.state.ask = ''; else this.state.sel.clear(); this.draw(); } });
    el.addEventListener('dragstart', (e) => { const id = (e.target as HTMLElement).closest?.<HTMLElement>('[data-film]')?.dataset.film; if (id && e.dataTransfer) { if (!this.state.sel.has(id)) { this.state.sel.clear(); this.state.sel.add(id); } e.dataTransfer.setData('text/x-film', id); e.dataTransfer.effectAllowed = 'move'; } });
    el.addEventListener('dragover', (e) => this.onOver(e));
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget as Node | null)) this.lit(null, false); });
    el.addEventListener('drop', (e) => this.onDrop(e));
    el.addEventListener('dragend', () => this.lit(null, false));
  }
  private get shown(): boolean { return this.el.classList.contains('vd-home'); }
  /** Dossier où ranger ce qu'on dépose maintenant. */
  get folder(): string { return this.state.folder === ALL || this.state.folder === ARCHIVES ? '' : this.state.folder; }
  /** Le film a changé : sa vignette sera refaite à la prochaine vue. */
  stale(id: string): void { this.asked.delete(id); }

  draw(): void {
    const l = this.host.library(), v = this.host.videos(), s = this.state, ids = new Set(v.map((x) => x.id)), top = this.el.querySelector('[data-fh-grid]')?.scrollTop ?? 0;
    for (const id of s.sel) if (!ids.has(id)) s.sel.delete(id);
    const typing = this.el.querySelector<HTMLInputElement>('[data-fh-q]') === document.activeElement;
    this.el.innerHTML = homeHtml(l, v, s, this.host.view());
    const grid = this.el.querySelector('[data-fh-grid]'); if (grid) grid.scrollTop = top;
    if (typing) { const q = this.el.querySelector<HTMLInputElement>('[data-fh-q]')!; q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    else if (s.ask) this.el.querySelector<HTMLInputElement>('[data-fh-form] input')?.focus();
    this.watch();
  }
  private grid(): void {
    const box = this.el.querySelector('[data-fh-grid]'); if (box) box.innerHTML = gridHtml(this.host.library(), this.host.videos(), this.state);
    const bar = this.el.querySelector('[data-fh-bar]'); if (bar) bar.innerHTML = pickHtml(this.host.library(), this.state);
    if (this.state.ask) bar?.querySelector<HTMLInputElement>('input')?.focus();
    this.watch();
  }
  /** Une vignette n'est faite que si sa carte est à l'écran. */
  private watch(): void {
    this.eye?.disconnect();
    this.eye = new IntersectionObserver((seen) => { for (const x of seen) if (x.isIntersecting) void this.fill((x.target as HTMLElement).dataset.film!); }, { root: this.el.querySelector('[data-fh-grid]'), rootMargin: '80px' });
    for (const c of this.el.querySelectorAll<HTMLElement>('[data-film]')) { this.place(c.dataset.film!); this.eye.observe(c); }
  }
  private async fill(id: string): Promise<void> {
    if (this.asked.has(id)) return; this.asked.add(id);
    const pic = await this.host.thumb(id).catch(() => null); if (!pic) return;
    this.thumbs.set(id, pic); this.place(id);
  }
  private place(id: string): void {
    const pic = this.thumbs.get(id); if (pic) this.el.querySelector(`[data-film="${CSS.escape(id)}"] .fh-pic > :first-child`)?.replaceWith(pic);
  }
  /** L'avancement d'un dépôt, sans redessiner la grille à chaque morceau envoyé. */
  say(text: string): void { const p = this.el.querySelector('[data-fh-busy]'); if (p) p.textContent = text; else this.draw(); }
  private done(list: Change[]): void { this.state.ask = ''; this.state.sel.clear(); this.host.change(list); }
  private pickedInOrder(): string[] { const on = shownCards(this.host.library(), this.host.videos(), this.state).map((c) => c.id).filter((id) => this.state.sel.has(id)); return on.length === this.state.sel.size ? on : [...this.state.sel]; }

  private onClick(e: MouseEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-fh]'); if (!b || !this.shown) return;
    const act = b.dataset.fh!, arg = b.dataset.arg ?? '', s = this.state;
    if (act === 'open' && !s.sel.size && !e.ctrlKey && !e.shiftKey) { this.host.open(arg); return; }
    if (act === 'open' || act === 'pick') {
      const order = shownCards(this.host.library(), this.host.videos(), s).map((c) => c.id), a = order.indexOf(this.last), z = order.indexOf(arg);
      if (e.shiftKey && a >= 0 && z >= 0) for (const id of order.slice(Math.min(a, z), Math.max(a, z) + 1)) s.sel.add(id);
      else if (!s.sel.delete(arg)) s.sel.add(arg);
      this.last = arg; if (!s.sel.size) s.ask = ''; this.grid();
      this.el.querySelector<HTMLElement>(`[data-fh="${act}"][data-arg="${CSS.escape(arg)}"]`)?.focus({ preventScroll: true });
    }
    else if (act === 'folder') { s.folder = arg; s.sel.clear(); s.ask = ''; this.draw(); }
    else if (act === 'state') { s.state = stateOf(arg) ?? ''; this.draw(); }
    else if (act === 'clear') { s.q = ''; s.state = ''; this.draw(); }
    else if (act === 'ask') { s.ask = s.ask === arg ? '' : (arg as typeof s.ask); if (arg === 'new' || arg === 'folder') this.draw(); else this.grid(); }
    else if (act === 'all') { for (const c of shownCards(this.host.library(), this.host.videos(), s)) s.sel.add(c.id); this.grid(); }
    else if (act === 'none') { s.sel.clear(); s.ask = ''; this.grid(); }
    else if (act === 'archive') this.done([...s.sel].map((id) => ({ id, archived: arg === '1' })));
    else if (act === 'to-folder') this.done([...s.sel].map((id) => ({ id, folder: arg })));
    else if (act === 'to-state') this.done([...s.sel].map((id) => ({ id, state: stateOf(arg) })));
    else if (act === 'unfile' || act === 'keep') this.host.filed(act === 'keep');
    else if (act === 'import') this.host.importFiles();
    else if (act === 'model') { s.ask = ''; this.host.create(arg); }
  }
  private onSubmit(e: Event): void {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('[data-fh-form]'); if (!f) return;
    e.preventDefault(); e.stopPropagation();
    const v = String(new FormData(f).get('v') ?? '').trim(), kind = f.dataset.fhForm; if (!v) return;
    if (kind === 'folder') { this.state.ask = ''; this.host.addFolder(v); }
    else if (kind === 'to-new') this.done([...this.state.sel].map((id) => ({ id, folder: v })));
    else if (kind === 'name') this.done(renameAll(this.pickedInOrder(), v));
  }
  private lit(into: Element | null, files: boolean): void { this.el.querySelectorAll('.into').forEach((x) => x.classList.remove('into')); into?.classList.add('into'); this.el.classList.toggle('dropping', files); }
  private target(e: DragEvent): HTMLElement | null { return (e.target as HTMLElement).closest?.<HTMLElement>('[data-into]') ?? null; }
  private onOver(e: DragEvent): void {
    if (!this.shown || !e.dataTransfer) return;
    if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); this.lit(null, true); }
    else if (e.dataTransfer.types.includes('text/x-film')) { const t = this.target(e), ok = !!t && t.dataset.into !== ALL; this.lit(ok ? t : null, false); if (ok) e.preventDefault(); }
  }
  private onDrop(e: DragEvent): void {
    if (!this.shown || !e.dataTransfer) return;
    const files = [...e.dataTransfer.files], t = this.target(e); this.lit(null, false);
    if (files.length) { e.preventDefault(); this.host.drop(files); return; }
    if (!t || !e.dataTransfer.types.includes('text/x-film')) return;
    e.preventDefault(); const into = t.dataset.into!, ids = [...this.state.sel];
    this.done(ids.map((id) => (into === ARCHIVES ? { id, archived: true } : { id, folder: into, archived: false })));
  }
}
