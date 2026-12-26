/** Le panneau du Store IA : lit le PC une fois à l'ouverture (et à la demande), puis affiche le catalogue avec un verdict par modèle. */
import { CATS, iaStoreHtml, type Cat, type Hardware, type Scan } from './iaStore';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

export class IaStorePanel {
  readonly element = document.createElement('div');
  private scan: Scan = { state: 'loading' };
  private cat: Cat | 'tout' = 'tout';
  private busy = false;
  constructor(private invoke: Invoke | undefined) {
    this.element.className = 'ad-wrap';
    this.element.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('a')) return;
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ias]');
      if (b?.dataset.ias === 'scan') void this.refresh();
      else if (b?.dataset.ias === 'cat') { const id = b.dataset.id ?? 'tout'; this.cat = id === 'tout' || CATS.some((c) => c.id === id) ? (id as Cat | 'tout') : 'tout'; this.draw(); }
    });
  }
  mount(slot: HTMLElement): void { slot.append(this.element); this.draw(); if (this.scan.state !== 'ok') void this.refresh(); }
  hide(): void { /* rien à libérer : l'analyse est gardée jusqu'à la prochaine demande */ }
  async refresh(): Promise<void> {
    if (this.busy) return;
    if (!this.invoke) { this.scan = { state: 'error', message: 'L\'analyse du PC n\'est disponible que dans l\'application de bureau.' }; this.draw(); return; }
    this.busy = true; this.scan = { state: 'loading' }; this.draw();
    try { this.scan = { state: 'ok', hw: (await this.invoke('hardware_scan')) as Hardware }; }
    catch (e) { this.scan = { state: 'error', message: String(e).slice(0, 200) }; }
    this.busy = false; this.draw();
  }
  private draw(): void { const top = this.element.scrollTop; this.element.innerHTML = iaStoreHtml(this.scan, this.cat); this.element.scrollTop = top; }
}
