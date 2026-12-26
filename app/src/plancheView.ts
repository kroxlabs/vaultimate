/** Écran « Planche » : relit le fichier à l'ouverture et après chaque écriture d'une IA ; porte aussi les deux outils. */
import { readStore } from './disk';
import { PLANCHE_FILE, citedFiles, parsePlanches, plancheHtml, plancheTool, type Out, type Planches } from './planche';
import type { Invoke } from './studioDir';

export class PlanchePanel {
  readonly element = document.createElement('div');
  private data: Planches = { boards: [] };
  private chosen = '';
  private root = '';
  private shown = false;
  private last = '';
  private urls = new Map<string, string>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private invoke: Invoke | undefined, private fileUrl: (path: string) => string) {
    this.element.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      if (t.dataset.planche === 'film') { this.chosen = t.value; this.draw(); }
    });
  }

  mount(slot: HTMLElement, root: string): void {
    slot.append(this.element);
    if (this.shown && root === this.root) return;
    this.shown = true; this.root = root;
    void this.load();
  }
  hide(): void { this.shown = false; }

  /** Les appels passent l'un après l'autre : deux écritures en même temps ne s'écrasent pas. */
  tool(root: string, tool: string, args: Record<string, unknown>, client: string): Promise<Out> {
    const run = async (): Promise<Out> => {
      const invoke = this.invoke!;
      const data = parsePlanches(await readStore(invoke, root, PLANCHE_FILE));
      if (tool === 'storyboard_set') {
        for (const rel of citedFiles(args)) await invoke('studio_media_path', { root, rel });
      }
      const out = plancheTool(data, tool, args, (client.trim().split(/\s+/)[0] || 'IA').slice(0, 30), Date.now());
      if (out.dirty) {
        await invoke('store_put', { root, name: PLANCHE_FILE, text: JSON.stringify(data) });
        this.root = root; this.data = data; this.chosen = data.boards[0]?.name ?? '';
        this.draw();
      }
      return out;
    };
    const next = this.queue.then(run, run).catch((e: unknown): Out => ({ text: String(e instanceof Error ? e.message : e), isError: true }));
    this.queue = next;
    return next;
  }

  private async load(): Promise<void> {
    if (!this.invoke) return;
    this.data = parsePlanches(await readStore(this.invoke, this.root, PLANCHE_FILE).catch(() => null));
    this.draw();
  }

  private url(rel: string): string {
    const key = `${this.root}|${rel}`, known = this.urls.get(key);
    if (known !== undefined) return known;
    this.urls.set(key, '');
    void this.invoke?.('studio_media_path', { root: this.root, rel }).then((p) => { this.urls.set(key, this.fileUrl(String(p))); this.draw(); }, () => undefined);
    return '';
  }

  private draw(): void {
    const html = plancheHtml(this.data, this.chosen, (rel) => this.url(rel));
    // Ne rien reconstruire si rien ne change : un clip en cours de lecture ne repart pas.
    if (html !== this.last) { this.last = html; this.element.innerHTML = html; }
  }
}
