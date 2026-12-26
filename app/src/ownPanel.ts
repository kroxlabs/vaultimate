/** Écran « Tes outils » : les outils en dossier, les serveurs MCP et les trieurs de l'utilisateur. Lui seul autorise ; aucune IA n'a accès à cet écran. */
import { parseSorter, type Sorter } from '../../src/core/rag/sorters';
import type { Invoke } from './studioDir';
import type { Draft } from './toolMaker';

export interface OwnTool { id: string; name: string; title: string; description: string; readOnly: boolean; command: string[]; env: string[]; timeout: number; dir: string; hash: string; problems: string[]; on: boolean; changed: boolean; missing: string[]; undo: boolean; who?: string[] | null }
export interface OwnMcpTool { name: string; tool: string; description?: string; readOnly: boolean; hash: string; on: boolean; changed: boolean }
export interface OwnServer { name: string; target: string; remote: boolean; env: string[]; headers: string[]; hash: string; problem: string; on: boolean; changed: boolean; listed: boolean; missing: string[]; keys: string[]; who?: string[] | null; tools: OwnMcpTool[] }
export interface OwnState { root: string; tools: OwnTool[]; servers: OwnServer[]; drafts: Draft[]; error: string }
export interface OwnUi { state: OwnState; sorters: Sorter[]; msg: string; error: string; busy: string }
export const blankOwn = (): OwnUi => ({ state: { root: '', tools: [], servers: [], drafts: [], error: '' }, sorters: [], msg: '', error: '', busy: '' });

const esc = (s: string): string => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
/** Noms des outils autorisés qui se déclarent en lecture seule : ouverts aux IA limitées à la lecture. */
export const readNames = (s: OwnState): string[] => [...s.tools, ...s.servers.flatMap((x) => (x.on ? x.tools : []))].filter((t) => t.on && t.readOnly).map((t) => t.name);

/** Outil → les IA pour qui l'utilisateur l'a accepté sur l'accueil. */
export const lentTo = (s: OwnState): [string, string[]][] => [...s.tools.filter((t) => t.on).map((t): [string, string[]] => [t.name, t.who ?? []]), ...s.servers.filter((x) => x.on).flatMap((x) => x.tools.filter((t) => t.on).map((t): [string, string[]] => [t.name, x.who ?? []]))];

export const SORTER_EXAMPLE = (id: string): string => `---
name: ${id}
description: À quoi sert ce trieur, en une phrase
# Mots d'une question qui le déclenchent :
when: [code, bug, api]
# Ce qu'il préfère (règles fixes, sans IA) :
folders: [Technique]
tags: [code]
words: [fonction, erreur, version]
# Facultatif : le nom d'une connexion de « Mes IA ». Elle lira alors les passages trouvés et choisira.
# ai: claude
keep: 12
---
Critères lus par l'IA, si tu en choisis une. Exemple :
Garde les passages qui décrivent le comportement actuel du code. Écarte les idées non retenues et les vieux comptes rendus.
`;

const badge = (t: { on: boolean; changed: boolean }): string => (t.on ? '✓ Autorisé' : t.changed ? '▲ A changé : à relire' : 'Bloqué');
const line = (label: string, value: string): string => `<div class="ad-kv"><span class="cap">${label}</span><span class="mono" style="overflow-wrap:anywhere">${esc(value)}</span></div>`;
export function ownHtml(u: OwnUi): string {
  const s = u.state, dis = u.busy ? ' disabled' : '';
  const btn = (act: string, arg: string, label: string, fill = false): string => `<button class="btn${fill ? ' fill' : ''}" data-own="${act}" data-arg="${esc(arg)}"${dis}>${label}</button>`;
  const none = (t: string): string => `<div class="cap" style="padding:8px 0;text-transform:none">${t}</div>`;
  const keys = (names: string[], missing: string[]): string => names.map((n) => `<form class="ad-btns" data-own-form="key" data-pk-form="cle-${esc(n)}"><input type="hidden" name="id" value="${esc(n)}"><input class="inp" type="password" name="value" required autocomplete="off" aria-label="Clé ${esc(n)}" placeholder="${missing.includes(n) ? `Colle ta clé ${esc(n)}` : `${esc(n)} : enregistrée`}" style="max-width:320px"><button class="btn"${dis}>${missing.includes(n) ? 'Enregistrer' : 'Remplacer'}</button></form>`).join('');
  const tools = s.tools.map((t) => `<div class="ad-row"><div class="ad-head" style="cursor:default"><b>${esc(t.title)}</b><span class="cap">${badge(t)}</span></div>
    <div class="ad-sheet"><p>${esc(t.description)}</p>${line('Lance', t.command.join(' '))}${line('Dossier', t.dir)}${t.env.length ? line('Reçoit', t.env.join(', ')) : ''}
    <div class="cap" style="text-transform:none">${t.readOnly ? 'Se déclare en lecture seule : ouvert à toutes tes IA.' : `Peut modifier : réservé aux IA qui ont le droit d’écriture${t.who?.length ? `, et à ${esc(t.who.join(', '))}` : ''}.`}</div>
    ${t.problems.map((p) => `<div class="ad-warn">${esc(p)}</div>`).join('')}</div>${keys(t.env, t.missing)}
    <div class="ad-btns">${t.undo ? btn('tool-undo', t.id, 'Version précédente') : ''}${t.on ? btn('tool-off', t.id, 'Bloquer') : t.problems.length ? '' : btn('tool-on', t.id, 'Autoriser', true)}</div></div>`).join('');
  const servers = s.servers.map((x) => `<div class="ad-row"><div class="ad-head" style="cursor:default"><b>${esc(x.name)}</b><span class="cap">${badge(x)}</span></div>
    <div class="ad-sheet">${line(x.remote ? 'Adresse' : 'Lance', x.target)}${x.env.length || x.headers.length ? line('Reçoit', [...x.env, ...x.headers].join(', ')) : ''}${x.problem ? `<div class="ad-warn">${esc(x.problem)}</div>` : ''}
    ${x.on ? x.tools.map((t) => `<div class="ad-row"><b>${esc(t.tool)}</b> <span class="cap">${badge(t)}${t.readOnly ? ' · lecture seule' : ''}</span><p>${esc((t.description ?? '').slice(0, 600))}</p>${t.on ? btn('mcp-off', `${x.name}|${t.tool}`, 'Bloquer') : btn('mcp-on', `${x.name}|${t.tool}`, 'Autoriser')}</div>`).join('') : ''}</div>
    ${keys(x.keys, x.missing)}<div class="ad-btns">${x.on ? `${btn('server-list', x.name, x.listed ? 'Relire ses outils' : 'Voir tous ses outils')}${x.tools.some((t) => !t.on) ? btn('mcp-all', x.name, 'Autoriser tous ses outils') : ''}${btn('server-off', x.name, 'Couper')}` : x.problem ? '' : btn('server-on', x.name, 'Autoriser et connecter', true)}</div></div>`).join('');
  const sorters = u.sorters.map((x) => `<div class="ad-row"><div class="ad-head" style="cursor:default"><b>${esc(x.name)}</b><span class="cap">${x.problems.length ? '▲ À corriger' : x.enabled ? '✓ Actif' : 'Coupé'} · ${x.ai ? `trie avec ${esc(x.ai)}` : 'règles fixes, sans IA'}</span></div>
    <div class="ad-sheet"><p>${esc(x.description)}</p>${line('Déclenché par', x.when.join(', ') || 'son nom seulement')}${x.ai ? '<div class="cap" style="text-transform:none">Cette IA reçoit les extraits trouvés dans tes notes, à chaque recherche concernée.</div>' : ''}${x.problems.map((p) => `<div class="ad-warn">${esc(p)}</div>`).join('')}</div></div>`).join('');
  const maker = (kind: string, label: string, extra = ''): string => `<form class="ad-btns" data-own-form="${kind}"><input class="inp" name="id" placeholder="mon-${kind === 'tool' ? 'outil' : 'trieur'}" aria-label="${label}" maxlength="48" required style="max-width:240px">${extra}<button class="btn"${dis}>${label}</button></form>`;
  const at = esc(s.root || '~/.vaultimate');
  return `<div class="cmd ad"><div class="fhead"><div><div class="cap">Ajoutés par toi · rien ne se lance sans ton accord</div><div class="h1" style="font-size:34px">Tes outils</div></div><div class="jr-btns">${btn('refresh', '', 'Actualiser')}</div></div>
    ${u.busy ? `<div class="panel cap" role="status" style="text-transform:none">${esc(u.busy)}</div>` : ''}${u.msg ? `<div class="panel cap" role="status" style="text-transform:none">${esc(u.msg)}</div>` : ''}${[u.error, s.error].filter(Boolean).map((e) => `<div class="panel err" role="alert"><i class="adot"></i>${esc(e)}</div>`).join('')}
    <div class="panel"><b>Le plus simple : demande à Claude</b><p style="margin:6px 0 0;color:var(--soft)">« Ajoute à Vaultimate un outil qui… », « Modifie mon outil météo pour… » ou « Branche Notion à Vaultimate ». Il prépare, tu acceptes sur l’accueil.</p></div>
    <div class="panel"><div class="cap">Outils en dossier · ${s.tools.length}</div>${none(`Un dossier dans <span class="mono">${at}/tools</span>, avec un tool.json et ton script. Un outil autorisé a les mêmes droits que toi sur ce PC : n’autorise que ce que tu as lu.`)}${tools}
      ${maker('tool', 'Créer un outil d’exemple', '<select class="inp" name="lang" aria-label="Langage" style="max-width:130px"><option value="python">Python</option><option value="node">Node</option></select>')}</div>
    <div class="panel"><div class="cap">Serveurs MCP · ${s.servers.length}</div>${none(`Déclarés dans <span class="mono">${at}/mcp.json</span>, au format « mcpServers » habituel.`)}${servers}</div>
    <div class="panel"><div class="cap">Trieurs · ${u.sorters.length}</div>${none(`Des spécialistes qui reclassent les passages trouvés dans tes notes. Un fichier par trieur dans <span class="mono">${at}/sorters</span>. Sans trieur, la recherche répond directement.`)}${sorters}${maker('sorter', 'Créer un trieur d’exemple')}</div></div>`;
}

export class OwnPanel {
  readonly element = document.createElement('div');
  readonly ui: OwnUi = blankOwn();
  private shown = false;
  constructor(private invoke: Invoke | undefined, private onState: (s: OwnState) => void) {
    this.element.className = 'ad-wrap';
    this.element.addEventListener('click', (ev) => { const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-own]'); if (b) { ev.stopPropagation(); void this.act(b.dataset.own as string, b.dataset.arg ?? ''); } });
    this.element.addEventListener('submit', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const f = ev.target as HTMLFormElement, v = new FormData(f), id = String(v.get('id') ?? '').trim();
      if (f.dataset.ownForm === 'key') { void this.go('Enregistrement…', async () => { await this.call('own_key', { name: id, value: String(v.get('value') ?? '') }); return 'Clé enregistrée sur ce PC. Seuls les outils qui la demandent la reçoivent.'; }); return; }
      void this.go('Création…', async () => {
        const path = f.dataset.ownForm === 'tool' ? await this.call('own_create', { id, lang: String(v.get('lang')) }) : await this.call('own_create_sorter', { id, text: SORTER_EXAMPLE(id) });
        return `Créé : ${String(path)}. Modifie-le, puis reviens ici.`;
      });
    });
  }
  mount(slot: HTMLElement): void { if (this.element.parentElement !== slot) slot.appendChild(this.element); if (!this.shown) { this.shown = true; this.draw(); void this.go('', () => Promise.resolve('')); } }
  hide(): void { this.shown = false; }
  private call(cmd: string, args?: Record<string, unknown>): Promise<unknown> { return this.invoke ? this.invoke(cmd, args) : Promise.reject(new Error('Cet écran a besoin de l’application de bureau.')); }

  /** Relit les fichiers : à l'ouverture, après chaque action, et avant chaque recherche pour les trieurs. */
  async load(): Promise<void> {
    if (!this.invoke) return;
    this.ui.state = (await this.call('own_state')) as OwnState;
    await this.loadSorters(); this.onState(this.ui.state); if (this.shown && !this.ui.busy && !(document.activeElement instanceof HTMLInputElement && this.element.contains(document.activeElement))) this.draw();
  }
  async loadSorters(): Promise<Sorter[]> {
    if (this.invoke) this.ui.sorters = ((await this.call('own_sorters')) as [string, string][]).map(([id, text]) => parseSorter(id, text));
    return this.ui.sorters;
  }
  private async go(busy: string, work: () => Promise<string>): Promise<void> {
    if (this.ui.busy) return;
    Object.assign(this.ui, { busy, msg: '', error: '' }); if (busy) this.draw();
    try { this.ui.msg = await work(); } catch (e) { this.ui.error = String(e instanceof Error ? e.message : e); }
    try { await this.load(); } catch (e) { this.ui.error ||= String(e); }
    this.ui.busy = ''; this.draw();
  }
  private async act(act: string, arg: string): Promise<void> {
    const s = this.ui.state, server = s.servers.find((x) => x.name === arg.split('|')[0]), tool = s.tools.find((t) => t.id === arg);
    // L'empreinte envoyée est celle de ce qui est affiché : si le fichier a changé entre-temps, l'accord est refusé.
    if (act === 'refresh') return this.go('Lecture…', async () => '');
    if ((act === 'tool-on' || act === 'tool-off') && tool) return this.go('Enregistrement…', async () => { await this.call('own_allow_tool', { id: tool.id, hash: tool.hash, on: act === 'tool-on' }); return ''; });
    if (act === 'tool-undo' && tool) return this.go('Retour à la version précédente…', async () => { await this.call('own_undo', { id: tool.id }); return 'Version précédente remise. Le même bouton revient à l’autre.'; });
    if (!server) return;
    if (act === 'server-on' || act === 'server-off') return this.go(act === 'server-on' ? 'Connexion au serveur… Le premier lancement peut prendre une minute.' : 'Arrêt…', async () => { await this.call('own_allow_server', { name: server.name, hash: server.hash, on: act === 'server-on' }); return act === 'server-on' ? 'Connecté. Choisis maintenant les outils que tes IA peuvent utiliser.' : ''; });
    if (act === 'server-list') return this.go('Lecture des outils du serveur…', async () => { await this.call('own_list_server', { name: server.name }); return ''; });
    const chosen = act === 'mcp-all' ? server.tools.filter((t) => !t.on) : server.tools.filter((t) => t.tool === arg.slice(server.name.length + 1));
    if (chosen.length) return this.go('Enregistrement…', async () => {
      if (act !== 'mcp-off' && !server.listed) await this.call('own_list_server', { name: server.name });
      await this.call('own_allow_mcp', { server: server.name, tools: chosen.map((t) => [t.tool, t.hash]), on: act !== 'mcp-off' }); return '';
    });
  }
  private draw(): void { if (!this.shown) return; const top = this.element.scrollTop; this.element.innerHTML = ownHtml(this.ui); this.element.scrollTop = top; }
}
