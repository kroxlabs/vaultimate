/** Onglet « Outils » du Studio : ce que les IA proposent d'ajouter (outils avec code, sons, musiques, voix, polices,
 *  éléments, modèles) et ce qui est installé. L'humain seul installe, refuse, retire ou importe un dossier local. */
import { locale } from './i18n';
import type { Invoke } from './studioDir';

export interface AddonFile { path: string; url: string; sha256: string; bytes: number }
export interface Manifest {
  v: number; id: string; name: string; version: string; kind: string; description?: string;
  license: { id: string; url?: string; attribution?: string };
  source: { url: string; author?: string };
  files: AddonFile[];
  run?: { cmd: string; args: string[]; timeout?: number } | null;
  access?: { read: string[]; write: string[] };
}
export interface Proposal { manifest: Manifest; by: string; at: number; /** Empreinte de ce qui est affiché : l’accord ne vaut que pour elle. */ hash: string }
export interface Receipt { manifest: Manifest; proposed_by: string; installed_at: number; dest: string; verified: boolean }
export interface AddonState { installed: Receipt[]; proposals: Proposal[]; open: string; msg: string; error: string; busy: boolean }

export const KIND_LABEL: Record<string, string> = { outil: 'Outils (avec code)', bruitage: 'Bruitages', musique: 'Musiques', voix: 'Voix', police: 'Polices', element: 'Éléments', modele: 'Modèles' };
const KINDS = Object.keys(KIND_LABEL);
const esc = (s: string): string => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export const hostOf = (url: string): string => (url ?? '').replace(/^https?:\/\//, '').split(/[/?#]/)[0] ?? '';
export const mb = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} Go` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1e3))} Ko`);
export const totalOf = (m: Manifest): number => m.files.reduce((a, f) => a + (f.bytes || 0), 0);
const day = (t: number): string => new Date(t * 1000).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Fiche détaillée : tout ce que l'humain doit voir avant d'installer. */
export function sheetHtml(m: Manifest): string {
  const files = m.files.slice(0, 60).map((f) => `<div class="ad-file"><span class="mono">${esc(f.path)}</span><span class="cap">${mb(f.bytes)}</span>${f.url ? `<span class="cap">${esc(hostOf(f.url))}</span>` : ''}<span class="mono ad-sha" title="SHA-256">${esc(f.sha256.slice(0, 16))}…</span></div>`).join('') + (m.files.length > 60 ? `<div class="cap">… et ${m.files.length - 60} autre(s)</div>` : '');
  const code = m.kind === 'outil'
    ? `<div class="ad-warn"><b>Contient du code.</b> Une fois installé, les IA pourront lancer <span class="mono">${esc(m.run?.cmd ?? '?')}</span> depuis le Studio. Elles ne pourront lui passer que des fichiers de : lecture ${esc((m.access?.read ?? []).join(', ') || 'aucun')} ; écriture ${esc((m.access?.write ?? []).join(', ') || 'aucun')}. N’installe que ce dont tu connais la source.</div>`
    : '<div class="cap" style="text-transform:none">Données seulement : aucun programme n’est accepté dans ce type d’ajout.</div>';
  return `<div class="ad-sheet">${m.description ? `<p>${esc(m.description)}</p>` : ''}
    <div class="ad-kv"><span class="cap">Source</span><a class="mono" href="${esc(m.source.url)}" target="_blank" rel="noopener">${esc(hostOf(m.source.url))}</a>${m.source.author ? `<span class="cap">par ${esc(m.source.author)}</span>` : ''}</div>
    <div class="ad-kv"><span class="cap">Licence</span><span class="mono">${esc(m.license.id)}</span>${m.license.attribution ? `<span class="cap">${esc(m.license.attribution)}</span>` : ''}</div>
    <div class="ad-kv"><span class="cap">Taille</span><span class="mono">${mb(totalOf(m))}</span><span class="cap">${m.files.length} fichier(s), empreinte SHA-256 vérifiée à l’installation</span></div>
    ${code}<div class="ad-files">${files}</div></div>`;
}

export function addonsHtml(s: AddonState): string {
  const dis = s.busy ? ' disabled' : '';
  const props = s.proposals.length
    ? s.proposals.map((p) => { const m = p.manifest; const open = s.open === `p:${m.id}`; return `<div class="ad-row${m.kind === 'outil' ? ' ad-code' : ''}"><div class="ad-head" data-ad="open" data-id="p:${esc(m.id)}"><span class="ad-kind">${esc(KIND_LABEL[m.kind] ?? m.kind)}</span><b>${esc(m.name)}</b><span class="mono cap">${esc(m.version)}</span><span class="cap">${mb(totalOf(m))} · ${esc(m.license.id)} · ${esc(hostOf(m.source.url))}</span><span class="cap">proposé par ${esc(p.by)}</span></div>${open ? sheetHtml(m) : ''}<div class="ad-btns"><button class="btn" data-ad="open" data-id="p:${esc(m.id)}">${open ? 'Masquer la fiche' : 'Voir la fiche'}</button><button class="btn pri" data-ad="install" data-id="${esc(m.id)}"${dis}>Installer</button><button class="btn" data-ad="remove" data-id="${esc(m.id)}"${dis}>Refuser</button></div></div>`; }).join('')
    : '<div class="cap" style="padding:8px 0;text-transform:none">Aucune proposition. Une IA peut proposer un ajout avec l’outil addon_propose ; il apparaît ici et rien n’est téléchargé avant ton clic.</div>';
  const groups = KINDS.map((k) => {
    const of = s.installed.filter((r) => r.manifest.kind === k);
    if (!of.length) return '';
    return `<div class="ad-group"><div class="cap">${esc(KIND_LABEL[k])} · ${of.length}</div>${of.map((r) => { const m = r.manifest; const open = s.open === `i:${m.id}`; return `<div class="ad-row"><div class="ad-head" data-ad="open" data-id="i:${esc(m.id)}"><b>${esc(m.name)}</b><span class="mono cap">${esc(m.version)}</span><span class="cap">${esc(m.license.id)} · ${esc(r.dest)}/</span><span class="cap">installé le ${esc(day(r.installed_at))}</span></div>${open ? sheetHtml(m) : ''}<div class="ad-btns"><button class="btn" data-ad="open" data-id="i:${esc(m.id)}">${open ? 'Masquer' : 'Détails'}</button><button class="btn" data-ad="remove" data-id="${esc(m.id)}"${dis}>Retirer</button></div></div>`; }).join('')}</div>`;
  }).join('');
  return `<div class="cmd ad"><div class="fhead"><div><div class="cap">Studio · outils</div><div class="h1" style="font-size:34px">Ce que les IA peuvent utiliser</div></div><div class="jr-btns"><button class="btn" data-ad="import"${dis}>Importer un dossier…</button><button class="btn" data-ad="refresh"${dis}>Actualiser</button></div></div>
    ${s.msg ? `<div class="panel cap" style="text-transform:none">${esc(s.msg)}</div>` : ''}${s.error ? `<div class="panel err"><i class="adot"></i>${esc(s.error)}</div>` : ''}
    <div class="panel"><div class="cap">Propositions en attente · ${s.proposals.length}</div>${props}</div>
    <div class="panel"><div class="cap">Installés · ${s.installed.length}</div>${groups || '<div class="cap" style="padding:8px 0;text-transform:none">Rien d’installé pour l’instant.</div>'}</div></div>`;
}

/** Panneau monté dans l'onglet ; relit la liste à l'ouverture et quand une IA propose quelque chose. */
export class AddonsPanel {
  readonly element = document.createElement('div');
  private s: AddonState = { installed: [], proposals: [], open: '', msg: '', error: '', busy: false };
  private shown = false;
  constructor(private invoke: Invoke | undefined, private onChanged: () => void) {
    this.element.className = 'ad-wrap';
    this.element.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ad]');
      if (!b || (e.target as HTMLElement).closest('a')) return;
      void this.act(b.dataset.ad ?? '', b.dataset.id ?? '');
    });
  }
  mount(slot: HTMLElement): void { slot.append(this.element); this.shown = true; this.draw(); void this.refresh(); }
  hide(): void { this.shown = false; }
  noteChanged(): void { if (this.shown && this.element.isConnected) void this.refresh(); }
  async refresh(): Promise<void> {
    if (!this.invoke) { this.s.error = 'Les outils du Studio ne sont disponibles que dans l’application de bureau.'; this.draw(); return; }
    try { const r = (await this.invoke('addon_list')) as { installed: Receipt[]; proposals: Proposal[] }; this.s.installed = r.installed; this.s.proposals = r.proposals; this.s.error = ''; }
    catch (e) { this.s.error = String(e).slice(0, 200); }
    this.draw();
  }
  private async act(a: string, id: string): Promise<void> {
    if (a === 'open') { this.s.open = this.s.open === id ? '' : id; this.draw(); return; }
    if (!this.invoke) return;
    if (a === 'refresh') { await this.refresh(); return; }
    this.s.busy = true; this.s.error = ''; this.s.msg = a === 'install' ? 'Téléchargement et vérification en cours…' : ''; this.draw();
    try {
      if (a === 'install') { const r = (await this.invoke('addon_install', { id, hash: this.s.proposals.find((p) => p.manifest.id === id)?.hash ?? '' })) as Receipt; this.s.msg = `« ${r.manifest.name} » installé dans ${r.dest}/ (empreintes vérifiées).`; }
      else if (a === 'remove') this.s.msg = String(await this.invoke('addon_remove', { id }));
      else if (a === 'import') {
        const folder = (await this.invoke('pick_vault')) as string | null;
        if (folder) { const r = (await this.invoke('addon_import_local', { folder })) as Receipt; this.s.msg = `« ${r.manifest.name} » importé dans ${r.dest}/.`; } else this.s.msg = '';
      }
      this.onChanged();
    } catch (e) { this.s.msg = ''; this.s.error = String(e).slice(0, 400); }
    this.s.busy = false; await this.refresh();
  }
  private draw(): void { this.element.innerHTML = addonsHtml(this.s); }
}
