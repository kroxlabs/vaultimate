/** Le bouton « Mettre à jour » : il n'apparaît que lorsqu'une version publiée est plus récente que celle-ci.
 *  Aucun compte, aucune donnée envoyée : l'application lit la dernière version publiée. */
type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
export interface Available { version: string; notes: string }

export class Updates {
  available: Available | null = null;
  installing = false;
  constructor(private invoke: Invoke | undefined, private changed: () => void, private failed: (why: string) => void) {}

  async check(): Promise<void> {
    if (!this.invoke || this.installing) return;
    let found: Available | null;
    // Hors ligne ou serveur absent : on réessaiera, inutile de déranger.
    try { found = (await this.invoke('update_check')) as Available | null; } catch { return; }
    if (found?.version !== this.available?.version) { this.available = found; this.changed(); }
  }

  async install(): Promise<void> {
    if (!this.invoke || !this.available || this.installing) return;
    this.installing = true; this.changed();
    // Laisse partir les enregistrements en attente avant que l'installeur ferme la fenêtre.
    await new Promise((ok) => setTimeout(ok, 600));
    try { await this.invoke('update_install'); } catch (e) { this.failed(String(e)); }
    this.installing = false; this.changed();
  }

  button(): string {
    const a = this.available;
    if (!a) return '';
    const notes = a.notes.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
    return `<button class="ht tb upd-btn" data-update ${this.installing ? 'disabled' : ''} title="${notes || 'Installer et relancer'}">${this.installing ? 'Téléchargement…' : `↑ Mettre à jour · ${a.version}`}</button>`;
  }
}
