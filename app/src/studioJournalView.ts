/** Bas de l'onglet Contenu : les consignes permanentes, le dossier interne du Studio et la liste lisible de ce que les IA y ont fait. */
import { locale } from './i18n';
import { MOTION_BASE_FR } from './motionBase';
import { GUIDES } from './motionGuide';
import { agentsOf, changeText, filterJournal, parseJournal, type JournalEntry } from './studioJournal';
import { loadStudioDir, nestedNotice, studioInfo, type Invoke, type StudioInfo } from './studioDir';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const when = (t: number): string => new Date(t).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export interface JournalState { entries: JournalEntry[]; who: string; onlyChanges: boolean; info: StudioInfo | null; check: string; error: string; busy: boolean; consignes: string }

export function journalHtml(s: JournalState): string {
  const rows = filterJournal(s.entries, s.who, s.onlyChanges).slice(0, 300);
  const agents = agentsOf(s.entries);
  const dis = s.busy ? ' disabled' : '';
  const folder = s.info
    ? `<div class="row jr-folder"><div><div class="cap">Studio interne de l’application (géré par Vaultimate)</div><div class="mono jr-path">${esc(s.info.dir)}</div><div class="cap" style="text-transform:none">Structure : films, rush, sons (bruitages, musiques, voix), voix, polices, éléments, modèles, marque, outils, packs, exports, affiches, rendus.</div>${nestedNotice(s.info) ? `<div class="cap jr-warn" style="text-transform:none">${esc(nestedNotice(s.info))}</div>` : ''}</div><div class="jr-btns"><button class="btn" data-jr="reveal"${dis}>Ouvrir le dossier</button><button class="btn" data-jr="check"${dis}>Vérifier la structure</button></div></div>`
    : '<div class="cap">Le dossier du Studio n’est connu que dans l’application de bureau.</div>';
  const list = rows.length
    ? rows.map((e) => `<div class="jr-row${e.ok ? '' : ' jr-bad'}"><span class="mono jr-t">${esc(when(e.t))}</span><span class="jr-who">${esc(e.who)}</span><span class="jr-what"><b>${esc(e.tool)}</b> <span class="jr-sum">${esc(e.summary.replace(e.tool, '').trim())}</span>${e.filmName || e.film ? `<span class="jr-film">film : ${esc(e.filmName ?? '')} <span class="mono">${esc(e.film ?? '')}</span></span>` : ''}${e.touched?.length ? `<span class="jr-film">blocs : ${esc(e.touched.join(', '))}</span>` : ''}${!e.ok && e.error ? `<span class="jr-film jr-warn">${esc(e.error.slice(0, 160))}</span>` : ''}</span><span class="cap jr-chg">${esc(changeText(e))}</span></div>`).join('')
    : `<div class="cap" style="padding:10px 0">${s.entries.length ? 'Aucun appel ne correspond à ce filtre.' : 'Aucune IA n’a encore utilisé les outils du Studio (rien n’est écrit tant qu’aucun appel n’a eu lieu).'}</div>`;
  const rules = `<div class="panel"><div class="row jr-folder"><div style="flex:1;min-width:0"><div class="cap">Consignes permanentes · lues par les IA avant chaque création</div>${s.consignes ? `<pre class="jr-check jr-rules">${esc(s.consignes)}</pre>` : '<div class="cap" style="text-transform:none;margin-top:4px">Aucune pour l’instant. Dis à ton IA dans le chat, par exemple : « retiens pour toutes les vidéos : pas de musique trop forte, le logo à la fin ». Elle l’écrit ici.</div>'}</div><div class="jr-btns"><button class="btn" data-jr="rules-open"${dis}>Modifier le fichier</button><button class="btn" data-jr="refresh">Actualiser</button></div></div></div>`;
  const motion = `<div class="panel"><div class="cap">Motion design · réglage de base</div>${MOTION_BASE_FR.map(([t, x]) => `<div class="cap" style="text-transform:none;margin-top:4px"><b>${t}</b> : ${x}</div>`).join('')}<div class="cap" style="text-transform:none;margin-top:8px"><b>Guides livrés avec le Studio</b> : ${GUIDES.map((g) => `<span>${esc(g.label)}</span>`).join(', ')}</div><div class="cap" style="text-transform:none;margin-top:8px">Pour faire autrement, dis-le à ton IA : tes consignes passent devant ce réglage.</div></div>`;
  return `<div class="cmd"><div class="fhead"><div><div class="cap">Contenus · journal</div><div class="h1" style="font-size:34px">Ce que font les IA</div></div></div>
    ${rules}${motion}<div class="panel">${folder}${s.check ? `<pre class="jr-check">${esc(s.check)}</pre>` : ''}${s.error ? `<div class="err"><i class="adot"></i>${esc(s.error)}</div>` : ''}</div>
    <div class="panel"><div class="row jr-filter"><label>IA <select data-jr="who"><option value="">Toutes</option>${agents.map((a) => `<option value="${esc(a)}"${a === s.who ? ' selected' : ''}>${esc(a)}</option>`).join('')}</select></label><label><input type="checkbox" data-jr="changes"${s.onlyChanges ? ' checked' : ''}> Seulement les changements de film</label><span class="cap">${rows.length}${s.entries.length > rows.length ? ` sur ${s.entries.length}` : ''} appel(s)</span><button class="btn" data-jr="refresh">Actualiser</button></div>${list}</div></div>`;
}

/** Panneau monté dans l'onglet ; il relit le journal du dossier à l'ouverture et à chaque nouvel appel. */
export class JournalPanel {
  readonly element = document.createElement('div');
  private s: JournalState = { entries: [], who: '', onlyChanges: false, info: null, check: '', error: '', busy: false, consignes: '' };
  private shown = false;
  constructor(private invoke: Invoke | undefined, private onFolderChanged: () => void) {
    this.element.className = 'jr';
    this.element.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-jr]'); if (b && b.tagName === 'BUTTON') void this.act(b.dataset.jr ?? ''); });
    this.element.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement; if (t.dataset?.jr === 'who') this.s.who = t.value; else if (t.dataset?.jr === 'changes') this.s.onlyChanges = (t as HTMLInputElement).checked; else return;
      this.draw();
    });
  }
  mount(slot: HTMLElement): void { slot.append(this.element); this.shown = true; this.draw(); void this.refresh(); }
  hide(): void { this.shown = false; }
  /** Une ligne vient d'être écrite : on relit si l'onglet est ouvert. */
  noteWritten(): void { if (this.shown && this.element.isConnected) void this.refresh(); }
  async refresh(): Promise<void> {
    if (!this.invoke) { this.draw(); return; }
    try {
      this.s.info = studioInfo() ?? (await loadStudioDir(this.invoke));
      this.s.entries = parseJournal((await this.invoke('studio_journal_read', { limit: 400 })) as string[]);
      this.s.consignes = String((await this.invoke('studio_consignes_get')) ?? '');
      this.s.error = '';
    } catch (e) { this.s.error = `Journal illisible : ${String(e).slice(0, 160)}`; }
    this.draw();
  }
  private async act(a: string): Promise<void> {
    if (!this.invoke) return;
    if (a === 'refresh') { await this.refresh(); return; }
    this.s.busy = true; this.s.error = ''; this.draw();
    try {
      if (a === 'check') this.s.check = String(await this.invoke('studio_check'));
      else if (a === 'reveal') await this.invoke('studio_reveal');
      else if (a === 'rules-open') await this.invoke('studio_consignes_open');
    } catch (e) { this.s.error = String(e).slice(0, 200); }
    this.s.busy = false; await this.refresh();
  }
  private draw(): void { this.element.innerHTML = journalHtml(this.s); }
}
