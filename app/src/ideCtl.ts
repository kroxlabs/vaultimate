/** Écran Projet de l'IDE, en lecture seule : arborescence, structure, spec, branches et agents. Les agents écrivent, tu suis. */
import { miniMd, specFiles, visibleRows, type Entry, type GitInfo, type TreeData } from './dev';
import { graphSvg, lanes, color, ROW_H, type GNode } from './ideGraph';
import type { Kind } from './diagram';
import { GROUPS, scan, scanFiles, structureText, type Group, type Item } from './ideScan';
import { mapFiles, type Source } from './codeMap';
import { MapCtl } from './mapCtl';
import { covers, type Claim } from './claims';
import { STATUS_LABEL, type Task } from './project';
import type { Wt } from './worktrees';
import { diffHtml, editHtml, testState, TEST_LABEL, type CodeEdit, type Diff, type Tested } from './codeDiff';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
export interface Call { t: number; tool: string; client: string; error: boolean; files?: string[] }
/** Ce que l'application sait des agents, redemandé à chaque affichage. */
export interface Live { calls: Call[]; tasks: Task[]; claims: Claim[]; /** Ce que chaque IA fait en ce moment. */ jobs?: { who: string; title: string; progress: number }[] }
interface Branch { name: string; remote: boolean; current: boolean; when: string; author: string; subject: string; ahead: number; behind: number }
interface Branches { base: string; branches: Branch[]; log: GNode[] }
type Tab = 'carte' | 'structure' | 'spec' | 'branches' | 'agents';
interface Doc {
  root: string; disk: boolean; tab: Tab; tree: TreeData | null; open: Set<string>; filter: string;
  items: Item[] | null; scanning: Promise<void> | null; group: Group | ''; search: string;
  specPath: string; specText: string;
  git: GitInfo | null; branches: Branches | null; gitError: string; wts: Wt[];
  /** Le travail d'une IA, ouvert pour être relu. */
  review: { agent: string; diff: Diff | null; error: string; busy: string; msg: string; sure: boolean; words: string } | null; testLine: string;
  file: { path: string; line: number; text: string; error: string } | null; error: string; loading: Promise<void> | null; live: () => Live; drawn: string;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const SCHEMAS: [Kind, string, string][] = [
  ['bdd', 'MCD · base de données', 'Depuis tes fichiers SQL et Prisma'],
  ['classes', 'UML · classes', 'Depuis les classes de ton code'],
  ['fonctionnel', 'UML · cas d’usage', 'Depuis tes notes « En tant que… je veux… »'],
  ['features', 'Fonctionnalités', 'Depuis les titres et listes de tes notes'],
];
const TABS: [Tab, string][] = [['carte', 'Carte'], ['structure', 'Structure'], ['spec', 'Spec'], ['branches', 'Branches'], ['agents', 'Agents']];
const ONLINE = 120000;
const agentOf = (client: string): string => (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
const ago = (t: number): string => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? 'à l’instant' : s < 3600 ? `il y a ${Math.round(s / 60)} min` : s < 86400 ? `il y a ${Math.round(s / 3600)} h` : `il y a ${Math.round(s / 86400)} j`; };
/** Les noms d'outils deviennent une phrase lisible. */
const DOING: [RegExp, string][] = [[/^job_take/, 'a pris un travail'], [/^job_update/, 'a rendu compte'], [/^job_|^ai_directory/, 'a regardé les travaux'], [/^studio_|^video_/, 'a travaillé au Studio'], [/^worktree_create/, 'a créé sa branche de travail'], [/^worktree/, 'a regardé les branches'], [/^task_create/, 'a créé une tâche'], [/^task_update/, 'a avancé une tâche'], [/^task/, 'a lu les tâches'], [/^claim_create/, 'a réservé des fichiers'], [/^claim/, 'a géré ses réservations'], [/^message_post/, 'a écrit un message'], [/^message/, 'a lu les messages'], [/^feature/, 'a consulté les fonctionnalités'], [/^diagram_edit/, 'a modifié un diagramme'], [/^diagram/, 'a lu un diagramme'], [/^video_edit/, 'a modifié une vidéo'], [/^poster_propose/, 'a proposé une affiche'], [/^project_structure|^dev_|^code_(search|read)/, 'a exploré le code'], [/^code_edit/, 'a écrit du code dans sa copie'], [/^code_diff/, 'a relu un changement'], [/^code_test/, 'a lancé tes tests'], [/^code_commit/, 'a commité son travail'], [/^team_/, 'a suivi le plan d’équipe'], [/^propose_edit/, 'a proposé une modification de note'], [/^(ask|query|fact|explain|entity|search_notes|read_note|vault_overview)/, 'a cherché dans les notes']];
export const doing = (tool: string): string => DOING.find(([re]) => re.test(tool))?.[1] ?? `a utilisé ${tool}`;

export class IdeScreen {
  /** « Créer un schéma » depuis la structure : l'application ouvre l'éditeur de diagrammes. */
  onDiagram: ((kind: Kind) => void) | null = null;
  tested: (root: string, agent: string) => Tested | undefined = () => undefined;
  /** Confie une correction, avec les mots de l'utilisateur, à l'IA qui a écrit. */
  fix: (agent: string, words: string) => void = () => undefined;
  edits: (root: string) => CodeEdit[] = () => [];
  test: (agent: string) => Promise<Tested> = () => Promise.reject(new Error('indisponible'));
  readonly element = document.createElement('div');
  /** La carte du code : la même à l'écran et pour les IA. */
  readonly map: MapCtl;
  private docs = new Map<string, Doc>();
  private doc: Doc | null = null;
  private timer = 0;
  /** Dernière relecture des branches au retour sur l'écran. */
  private seen = 0;

  constructor(private invoke: Invoke | undefined) {
    this.map = new MapCtl(invoke);
    this.element.className = 'ide';
    this.element.addEventListener('click', (e) => this.onClick(e));
    this.element.addEventListener('input', (e) => { const t = e.target as HTMLTextAreaElement; if (t.id === 'ide-fix-t' && this.doc?.review) this.doc.review.words = t.value; });
    this.element.addEventListener('submit', (e) => {
      { const r = this.doc?.review; if ((e.target as HTMLElement).matches('[data-ide-fix]') && r) { e.preventDefault(); e.stopPropagation(); const w = r.words.trim(); if (!w) return; r.words = ''; r.msg = `Correction envoyée à ${r.agent}. Suis-la dans Agents › Travaux, puis reviens relire.`; this.fix(r.agent, w); this.draw(); return; } }
      const f = e.target as HTMLFormElement, d = this.doc; if (!f.matches('[data-ide-test]') || !d || !this.invoke) return;
      e.preventDefault(); e.stopPropagation();
      const line = String(new FormData(f).get('line') ?? '').trim();
      void this.invoke('code_test_set', { root: d.root, line }).then(() => { d.testLine = line; this.draw(); }, () => undefined);
    });
    this.element.addEventListener('input', (e) => this.onInput(e));
    this.element.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.doc?.file) { this.doc.file = null; this.draw(); } });
  }

  private open(root: string, disk: boolean, live: () => Live): Doc {
    let d = this.docs.get(root);
    if (!d) { d = { root, disk, tab: 'carte', tree: null, open: new Set(), filter: '', items: null, scanning: null, group: '', search: '', specPath: '', specText: '', git: null, branches: null, gitError: '', wts: [], review: null, testLine: '', file: null, error: '', loading: null, live, drawn: '' }; this.docs.set(root, d); }
    d.live = live;
    return d;
  }
  /** Ouvre directement la relecture d'une IA (depuis un plan terminé). */
  private wanted = '';
  review(agent: string): void { this.wanted = agent; }
  /** Montre la carte à la prochaine visite de l'écran. */
  openMap(root: string): void { const d = this.docs.get(root); if (d) { d.tab = 'carte'; d.file = null; d.review = null; if (this.doc === d) this.draw(); } }
  mount(slot: HTMLElement, root: string, disk: boolean, live: () => Live): void {
    const changed = this.doc?.root !== root;
    const d = this.open(root, disk, live);
    this.doc = d; slot.append(this.element);
    if (!d.loading) d.loading = this.load(d);
    if (changed) this.draw(); else { this.refreshLive(); if (d.disk && Date.now() - this.seen > 1500) { this.seen = Date.now(); void this.loadGit(d).then(() => this.refreshLive()); } }
    if (this.wanted && d.disk) { const who = this.wanted; this.wanted = ''; d.tab = 'agents'; void this.openReview(d, who); }
    // Git est relu régulièrement tant que l'écran est visible : les agents travaillent pendant qu'on regarde.
    if (!this.timer) this.timer = window.setInterval(() => {
      if (!this.element.isConnected) { window.clearInterval(this.timer); this.timer = 0; return; }
      if (this.doc && !document.hidden) void this.loadGit(this.doc).then(() => this.refreshLive());
    }, 10000);
  }

  /* ---------- lecture ---------- */
  private async load(d: Doc): Promise<void> {
    if (!d.disk || !this.invoke) { d.error = 'Cet écran lit un dossier de ton ordinateur : ouvre un projet dans l’application.'; if (this.doc === d) this.draw(); return; }
    await Promise.all([this.loadTree(d), this.loadGit(d)]);
    if (this.doc === d) this.draw();
    await this.analyse(d);
    const first = d.tree ? specFiles(d.tree.entries)[0] : '';
    if (first && !d.specPath) await this.openSpec(d, first);
    if (this.doc === d) this.draw();
  }
  private async loadTree(d: Doc): Promise<void> {
    try { d.tree = (await this.invoke!('dev_tree', { path: d.root })) as TreeData; d.error = ''; } catch (e) { d.error = `Lecture du dossier impossible : ${String(e)}`; }
  }
  private async loadGit(d: Doc): Promise<void> {
    if (!d.disk || !this.invoke) return;
    try {
      d.git = (await this.invoke('dev_git', { path: d.root })) as GitInfo;
      d.branches = (await this.invoke('dev_branches', { path: d.root })) as Branches;
      d.gitError = '';
    } catch (e) { d.gitError = String(e); }
    try { d.testLine = String((await this.invoke('code_test_get', { root: d.root })) ?? ''); } catch { d.testLine = ''; }
    try { d.wts = ((await this.invoke('wt_list', { root: d.root })) as Wt[] | null) ?? []; } catch { d.wts = []; }
  }
  private analyse(d: Doc): Promise<void> {
    if (!d.scanning) d.scanning = (async () => {
      const entries = d.tree?.entries ?? [], wanted = new Set(scanFiles(entries)), paths = [...new Set([...wanted, ...mapFiles(entries)])].sort(), files = await this.read(d.root, paths);
      await this.map.load(d.root, d.root.split(/[\\/]/).filter(Boolean).pop() ?? 'Projet', files);
      d.items = scan(files.filter((f): f is { path: string; text: string } => f.text !== null && wanted.has(f.path)));
    })();
    return d.scanning;
  }
  /** Les textes du projet, par paquets ; un fichier secret, illisible ou trop gros revient vide. */
  private async read(root: string, paths: string[]): Promise<Source[]> {
    const out: Source[] = [];
    for (let i = 0; i < paths.length; i += 200) {
      const part = paths.slice(i, i + 200); let got: (string | null)[] | null = null;
      try { got = (await this.invoke!('dev_sources', { root, paths: part })) as (string | null)[]; } catch { /* un par un */ }
      if (!Array.isArray(got) || got.length !== part.length) got = await Promise.all(part.map(async (path) => { try { return (await this.invoke!('dev_read', { root, path })) as string; } catch { return null; } }));
      part.forEach((path, k) => out.push({ path, text: typeof got![k] === 'string' ? got![k]! : null }));
    }
    return out;
  }
  /** Pour la « Vue d'ensemble » : la structure et l'historique, lus à neuf. */
  async snapshot(root: string, disk: boolean, live: () => Live): Promise<{ items: Item[]; git: GitInfo | null; error: string }> {
    if (!disk || !this.invoke) return { items: [], git: null, error: 'Cet écran lit un dossier de ton ordinateur : ouvre un projet dans l’application.' };
    const d = this.open(root, disk, live);
    d.scanning = null;
    await Promise.all([this.loadTree(d), this.loadGit(d)]);
    if (!d.error) await this.analyse(d);
    return { items: d.items ?? [], git: d.git, error: d.error };
  }
  /** Pour un agent (MCP) : la structure du projet. */
  async structure(root: string, disk: boolean, live: () => Live, ask: { at?: unknown; list?: unknown } = {}): Promise<{ text: string; isError: boolean }> {
    if (!disk || !this.invoke) return { text: 'This workspace is not a folder on disk.', isError: true };
    const d = this.open(root, disk, live);
    d.scanning = null;
    await this.loadTree(d);
    if (d.error) return { text: d.error, isError: true };
    await this.analyse(d);
    if (this.doc === d && this.element.isConnected) this.draw();
    if (typeof ask.list === 'string' && ask.list) { const g = GROUPS.find(([x]) => x === ask.list); return g ? { text: structureText((d.items ?? []).filter((i) => i.group === ask.list)), isError: false } : { text: `list must be one of: ${GROUPS.map(([x]) => x).join(', ')}.`, isError: true }; }
    return this.map.text(root, typeof ask.at === 'string' ? ask.at : '');
  }
  private async openFile(path: string, line = 1): Promise<void> {
    const d = this.doc!;
    const file = { path, line, text: '', error: '' };
    d.file = file; this.draw();
    try { file.text = (await this.invoke!('dev_read', { root: d.root, path })) as string; } catch (e) { file.error = String(e); }
    if (d.file !== file) return;
    this.draw();
    this.element.querySelector('.ide-line.on')?.scrollIntoView({ block: 'center' });
  }
  private async openSpec(d: Doc, path: string): Promise<void> {
    d.specPath = path;
    try { d.specText = (await this.invoke!('dev_read', { root: d.root, path })) as string; } catch (e) { d.specText = String(e); }
  }

  /* ---------- qui touche quoi ---------- */
  private agents(d: Doc): { name: string; last: number; branch: Wt | undefined; tasks: Task[]; files: string[]; claimed: string[]; calls: Call[] }[] {
    const live = d.live(), now = Date.now();
    const claims = live.claims.filter((c) => c.t0 + c.ttl * 60000 > now);
    const names = new Set<string>([...live.calls.filter((c) => c.client).map((c) => agentOf(c.client)), ...d.wts.map((w) => w.agent), ...claims.map((c) => c.owner)]);
    for (const e of this.edits(d.root)) if (![...names].some((n) => n.toLowerCase() === e.agent)) names.add(e.agent);
    return [...names].map((name) => {
      const branch = d.wts.find((w) => w.agent.toLowerCase() === name.toLowerCase());
      const calls = live.calls.filter((c) => c.client && agentOf(c.client) === name).sort((a, b) => b.t - a.t);
      return {
        name, branch, calls, last: calls[0]?.t ?? 0,
        tasks: live.tasks.filter((t) => t.owner.toLowerCase() === name.toLowerCase() && t.status !== 'done'),
        files: branch?.changed ?? [], claimed: claims.filter((c) => c.owner === name).flatMap((c) => c.paths),
      };
    }).sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
  }

  /* ---------- dessin ---------- */
  private draw(): void {
    const d = this.doc; if (!d) return;
    d.drawn = this.liveKey(d);
    if (d.error) { this.element.innerHTML = `<p class="ide-note">${esc(d.error)}</p>`; return; }
    const scroll = this.element.querySelector('.ide-body')?.scrollTop ?? 0, treeScroll = this.element.querySelector('.ide-tree')?.scrollTop ?? 0;
    const focus = (document.activeElement as HTMLElement | null)?.dataset?.ideInput;
    const online = this.agents(d).filter((a) => Date.now() - a.last < ONLINE).length;
    const count: Record<Tab, string> = { carte: '', structure: d.items ? String(d.items.length) : '', spec: '', branches: d.branches ? String(d.branches.branches.length) : '', agents: online ? `● ${online}` : '' };
    const st = d.git?.status;
    this.element.innerHTML = `
      <div class="ide-side"><input data-ide-input="filter" value="${esc(d.filter)}" placeholder="Chercher un fichier…" aria-label="Chercher un fichier"><div class="ide-tree">${this.tree(d)}</div></div>
      <div class="ide-top" role="tablist">${TABS.map(([t, label]) => `<button role="tab" data-ide="tab" data-arg="${t}" aria-selected="${t === d.tab && !d.file && !d.review}">${label}${count[t] ? ` <i>${count[t]}</i>` : ''}</button>`).join('')}
        <span class="ide-grow"></span>${st ? `<span class="ide-branch" title="Branche actuelle">⎇ <b>${esc(st.branch)}</b>${st.changed.length ? ` · ${st.changed.length} modifié${st.changed.length > 1 ? 's' : ''}` : ' · à jour'}${st.ahead ? ` · ${st.ahead} à envoyer` : ''}${st.behind ? ` · ${st.behind} à recevoir` : ''}</span>` : ''}
        <button data-ide="reload" title="Relire le projet" aria-label="Relire le projet">↻</button></div>
      <div class="ide-body">${d.file ? this.fileView(d.file) : d.review ? this.reviewView(d, d.review) : d.tab === 'carte' ? (d.items ? '<div class="cm-slot"></div>' : '<p class="ide-note">Lecture du code pour dessiner la carte…</p>') : d.tab === 'structure' ? this.structureView(d) : d.tab === 'spec' ? this.specView(d) : d.tab === 'branches' ? this.branchesView(d) : this.agentsView(d)}</div>`;
    { const slot = this.element.querySelector<HTMLElement>('.cm-slot'); if (slot) this.map.mount(slot, d.root); }
    const body = this.element.querySelector('.ide-body'), tree = this.element.querySelector('.ide-tree');
    if (body) body.scrollTop = scroll; if (tree) tree.scrollTop = treeScroll;
    if (focus) { const i = this.element.querySelector<HTMLInputElement>(`[data-ide-input="${focus}"]`); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }
  }
  private liveKey(d: Doc): string {
    const l = d.live();
    return JSON.stringify([l.calls[0]?.t, l.tasks.map((t) => t.status + t.owner), l.jobs, l.claims.length, d.git?.status, d.wts, d.branches?.log[0]?.h, d.branches?.branches.length, this.edits(d.root).map((e) => [e.agent, e.n, Date.now() - e.at < 8000]), Math.floor(Date.now() / 60000)]);
  }
  private refreshLive(): void { const d = this.doc; if (d && !d.error && !d.review && this.liveKey(d) !== d.drawn) this.draw(); }

  private tree(d: Doc): string {
    if (!d.tree) return '<p class="ide-note">Lecture…</p>';
    const { rows, total } = visibleRows(d.tree.entries, d.open, d.filter, 600);
    const changed = new Map((d.git?.status.changed ?? []).map(([s, p]) => [p.replace(/\/$/, ''), s]));
    const agents = this.agents(d);
    const mark = (e: Entry): string => {
      const mine = changed.has(e.p) || (e.d && [...changed.keys()].some((p) => p.startsWith(e.p + '/')));
      const who = e.d ? [] : agents.filter((a) => a.files.includes(e.p) || a.claimed.some((c) => covers({ paths: [c] } as Claim, e.p)));
      return `${who.map((a) => `<u title="${esc(a.name)} travaille ici">${esc(a.name.slice(0, 2))}</u>`).join('')}${mine ? '<s title="Modifié, pas encore commité"><i class="sdot"></i></s>' : ''}`;
    };
    return rows.map((e) => `<button class="ide-row" data-ide="${e.d ? 'dir' : 'file'}" data-arg="${esc(e.p)}" style="padding-left:${6 + e.depth * 12}px" ${e.d ? `aria-expanded="${d.open.has(e.p)}"` : ''} aria-current="${d.file?.path === e.p}"><i>${e.d ? (d.open.has(e.p) || d.filter ? '▾' : '▸') : ''}</i><span>${esc(d.filter ? e.p : e.p.split('/').pop()!)}</span>${mark(e)}</button>`).join('')
      + (total > rows.length ? `<p class="ide-note">${total - rows.length} de plus : affine la recherche.</p>` : '');
  }
  private fileView(f: NonNullable<Doc['file']>): string {
    const head = `<div class="ide-filehead"><button data-ide="close">← Retour</button><b translate="no">${esc(f.path)}</b><span>lecture seule</span><button data-ide="onmap" data-arg="${esc(f.path)}">Voir sur la carte</button><button data-ide="copy" data-arg="${esc(f.path)}">Copier le chemin</button></div>`;
    if (f.error) return `${head}<p class="ide-note">${esc(f.error)}</p>`;
    if (!f.text) return `${head}<p class="ide-note">Lecture…</p>`;
    const lines = f.text.replace(/\r/g, '').split('\n').slice(0, 3000);
    return `${head}<div class="ide-code">${lines.map((l, i) => `<div class="ide-line${i + 1 === f.line && f.line > 1 ? ' on' : ''}"><i>${i + 1}</i><code>${esc(l) || ' '}</code></div>`).join('')}</div>`;
  }
  private structureView(d: Doc): string {
    if (!d.items) return '<p class="ide-note">Analyse du code…</p>';
    const make = `<div class="ide-make" role="group" aria-label="Créer un schéma"><b>Créer un schéma</b>${SCHEMAS.map(([kind, label, hint]) => `<button data-ide="diagram" data-arg="${kind}" title="${hint}">${label}</button>`).join('')}</div>`;
    if (!d.items.length) return `${make}<p class="ide-note">Aucune page, API, table, commande ou composant reconnu dans ce dossier.</p>`;
    const q = d.search.toLowerCase();
    const found = d.items.filter((i) => !q || `${i.method} ${i.label} ${i.path}`.toLowerCase().includes(q));
    const present = GROUPS.filter(([g]) => d.items!.some((i) => i.group === g));
    const chips = present.map(([g, label]) => `<button class="ide-chip" data-ide="group" data-arg="${g}" aria-pressed="${d.group === g}"><b>${found.filter((i) => i.group === g).length}</b>${label}</button>`).join('');
    const cards = present.filter(([g]) => !d.group || d.group === g).map(([g, label]) => {
      const list = found.filter((i) => i.group === g); if (!list.length) return '';
      const max = d.group ? 400 : 12;
      return `<section class="ide-card"><h4>${label} <i>${list.length}</i></h4>${list.slice(0, max).map((i) => `<button class="ide-item" data-ide="file" data-arg="${esc(i.path)}" data-line="${i.line}" title="${esc(i.detail ? `${i.path} — ${i.detail}` : i.path)}">${i.method ? `<em class="ide-m ide-m-${i.method.split(',')[0].toLowerCase()}">${esc(i.method)}</em>` : ''}<span>${esc(i.label)}</span><small>${esc(i.path.split('/').slice(-2).join('/'))}</small></button>`).join('')}${list.length > max ? `<button class="ide-more" data-ide="group" data-arg="${g}">Voir les ${list.length}</button>` : ''}</section>`;
    }).join('');
    return `${make}<div class="ide-chips">${chips}<input data-ide-input="search" value="${esc(d.search)}" placeholder="Filtrer : /api, user, POST…" aria-label="Filtrer la structure"></div><div class="ide-cards${d.group ? ' one' : ''}">${cards || '<p class="ide-note">Rien ne correspond.</p>'}</div>`;
  }
  private specView(d: Doc): string {
    const files = d.tree ? specFiles(d.tree.entries) : [];
    if (!files.length) return '<p class="ide-note">Aucune spec trouvée. Ajoute un README.md ou un dossier docs/ — ou demande à ton IA de l’écrire.</p>';
    return `<div class="ide-spec"><nav>${files.map((p) => `<button data-ide="spec" data-arg="${esc(p)}" aria-current="${p === d.specPath}">${esc(p)}</button>`).join('')}</nav><article>${d.specPath ? miniMd(d.specText) : ''}</article></div>`;
  }
  private branchesView(d: Doc): string {
    if (d.gitError) return `<p class="ide-note">${esc(d.gitError)}</p>`;
    const b = d.branches; if (!b) return '<p class="ide-note">Lecture de git…</p>';
    const max = Math.max(1, ...b.branches.map((x) => Math.max(x.ahead, x.behind)));
    const bar = (n: number, cls: string): string => `<span class="ide-bar ${cls}"><i style="width:${n ? Math.max(8, (n / max) * 100) : 0}%"></i></span>`;
    const list = b.branches.map((x) => {
      const wt = d.wts.find((w) => w.branch === x.name);
      return `<div class="ide-br${x.current ? ' on' : ''}"><div><b translate="no">${esc(x.name)}</b>${x.current ? '<em>actuelle</em>' : ''}${x.name === b.base ? '<em>principale</em>' : ''}${x.remote ? '<em>en ligne</em>' : ''}${wt ? `<em class="agent">${esc(wt.agent)}${wt.dirty ? ` · ${wt.dirty} en cours` : ''}</em>` : ''}</div>
        ${x.name === b.base ? '' : `<div class="ide-ab" title="${x.behind} commit(s) en retard, ${x.ahead} en avance sur ${esc(b.base)}"><small>−${x.behind}</small>${bar(x.behind, 'behind')}${bar(x.ahead, 'ahead')}<small>+${x.ahead}</small></div>`}
        <small>${esc(x.subject)} · ${esc(x.when)}</small></div>`;
    }).join('');
    const placed = lanes(b.log), g = graphSvg(placed);
    const refs = (r: string, lane: number): string => r.split(', ').filter((x) => x && x !== 'HEAD' && !x.endsWith('/HEAD')).map((x) => `<em style="border-color:${color(lane)}">${esc(x.replace('HEAD -> ', ''))}</em>`).join('');
    return `<div class="ide-branches"><div class="ide-brlist">${list}</div><div class="ide-graph"><div>${g.svg}</div><ol>${placed.map((c) => `<li style="height:${ROW_H}px" title="${esc(`${c.h} · ${c.a} · ${c.w}`)}">${refs(c.r, c.lane)}<span>${esc(c.s)}</span><small>${esc(c.w)}</small></li>`).join('')}</ol></div></div>`;
  }
  private agentsView(d: Doc): string {
    const list = this.agents(d);
    if (!list.length) return '<p class="ide-note">Aucun agent pour l’instant. Connecte ton IA à Vaultimate : son travail apparaîtra ici en direct.</p>';
    return `${this.testForm(d)}<div class="ide-agents">${list.map((a) => {
      const on = Date.now() - a.last < ONLINE;
      const edit = this.edits(d.root).find((e) => e.agent === a.name.toLowerCase());
      const files = [...new Set([...a.files, ...a.claimed.map((c) => c || '(tout le projet)')])];
      return `<section class="ide-card ide-agent"><h4><span class="ide-dot${on ? ' on' : ''}"></span>${esc(a.name)} <i>${on ? 'actif' : a.last ? ago(a.last) : 'pas vu depuis l’ouverture'}</i></h4>
        ${(d.live().jobs ?? []).filter((j) => j.who.toLowerCase() === a.name.toLowerCase()).map((j) => `<p class="ide-task"><em>En cours</em>${esc(j.title)}</p>`).join('') || (a.tasks.length ? a.tasks.slice(0, 3).map((t) => `<p class="ide-task"><em>${STATUS_LABEL[t.status]}</em>${esc(t.title)}</p>`).join('') : '<p class="ide-note">Rien en cours.</p>')}
        ${a.branch ? `<p class="ide-meta">⎇ ${esc(a.branch.branch)} · +${a.branch.ahead} commit${a.branch.ahead > 1 ? 's' : ''}${a.branch.behind ? ` · ${a.branch.behind} de retard` : ''}${a.branch.dirty ? ` · ${a.branch.dirty} fichier(s) en cours` : ''}</p>` : ''}
        ${edit ? editHtml(edit, Date.now()) : ''}
        ${a.branch && (a.branch.ahead || a.branch.dirty) ? `<p class="ide-meta">${TEST_LABEL[testState(null, this.tested(d.root, a.branch.agent))]}${this.tested(d.root, a.branch.agent)?.before ? ' (déjà avant ce travail)' : ''}</p><div class="btns"><button class="btn fill" data-ide="review" data-arg="${esc(a.branch.agent)}">Relire et fusionner</button></div>` : ''}
        ${files.length ? `<div class="ide-files">${files.slice(0, 8).map((f) => `<button data-ide="file" data-arg="${esc(f)}">${esc(f)}</button>`).join('')}${files.length > 8 ? `<small>+ ${files.length - 8}</small>` : ''}</div>` : ''}
        ${a.calls.length ? `<ul class="ide-log">${a.calls.slice(0, 5).map((c) => `<li class="${c.error ? 'ko' : ''}"><span>${esc(doing(c.tool))}${c.error ? ' (échec)' : ''}</span><small>${ago(c.t)}</small></li>`).join('')}</ul>` : ''}</section>`;
    }).join('')}</div>`;
  }

  private testForm(d: Doc): string {
    return `<form class="ide-test" data-ide-test><label for="ide-test-line">Tes tests</label><input id="ide-test-line" name="line" value="${esc(d.testLine)}" placeholder="npm ci && npm test" maxlength="500" spellcheck="false"><button class="btn">Enregistrer</button><small>Cette commande se lance dans la copie de chaque IA, avec tes droits sur ce PC. Toi seul peux la changer.</small></form>`;
  }
  private reviewView(d: Doc, r: NonNullable<Doc['review']>): string {
    const w = d.wts.find((x) => x.agent === r.agent), t = this.tested(d.root, r.agent), state = testState(r.diff, t), dis = r.busy ? ' disabled' : '';
    const head = `<div class="ide-filehead"><button data-ide="unreview">← Retour</button><b>${esc(r.agent)}</b><span>${esc(r.diff ? `${r.diff.branch} → ${r.diff.base}` : '')}</span></div>`;
    if (r.error && !r.diff) return `${head}<p class="ide-note">${esc(r.error)}</p>`;
    if (!r.diff) return `${head}<p class="ide-note">Lecture des changements…</p>`;
    const warn = state === 'ok' ? '' : state === 'ko' ? (t?.before ? 'Les tests échouent, mais ils échouaient déjà avant ce travail.' : 'Les tests échouent à cause de ce travail.') : state === 'old' ? 'Le code a changé depuis les tests.' : 'Rien n’a été testé.';
    return `${head}<div class="ide-verdict"><b class="t-${state}">${TEST_LABEL[state]}${state === 'ko' && t?.before ? ' (déjà avant ce travail)' : ''}</b>
      <button class="btn" data-ide="test"${dis || (d.testLine ? '' : ' disabled title="Écris d’abord ta commande de test dans l’onglet Agents"')}>Lancer les tests</button>
      ${r.diff.dirty ? '<span>Cette IA n’a pas fini de commiter.</span>' : w?.ahead ? (r.sure ? `<span>${warn} Fusionner quand même dans ${esc(r.diff.base)} ?</span><button class="btn fill" data-ide="merge"${dis}>Oui, fusionner</button>` : `<button class="btn fill" data-ide="${warn ? 'sure' : 'merge'}"${dis}>Fusionner</button>`) : '<span>Rien à fusionner.</span>'}
      ${r.busy ? `<span role="status">${esc(r.busy)}</span>` : ''}</div>${r.msg ? `<p class="ide-note" role="status">${esc(r.msg)}</p>` : ''}${t && state !== 'none' ? `<details class="ide-diff"${state === 'ko' ? ' open' : ''}><summary>Journal des tests · ${t.seconds} s</summary><pre class="ide-pre">${esc(t.text)}</pre></details>` : ''}${diffHtml(r.diff)}
      <form class="ide-fix" data-ide-fix><label for="ide-fix-t">Demander une correction à ${esc(r.agent)}</label><textarea id="ide-fix-t" name="words" rows="3" maxlength="4000" placeholder="Clique sur une ligne pour la citer, puis dis ce qui ne va pas.">${esc(r.words)}</textarea><button class="btn">Envoyer</button></form>`;
  }
  private async openReview(d: Doc, agent: string, msg = ''): Promise<void> {
    d.file = null; d.review = { agent, diff: null, error: '', busy: '', msg, sure: false, words: d.review?.agent === agent ? d.review.words : '' }; this.draw();
    const r = d.review;
    try { r.diff = (await this.invoke!('code_diff', { root: d.root, agent })) as Diff; } catch (e) { r.error = String(e); }
    if (d.review === r) this.draw();
  }
  private async reviewAct(d: Doc, act: 'test' | 'merge'): Promise<void> {
    const r = d.review; if (!r || !this.invoke || r.busy) return;
    r.busy = act === 'test' ? 'Tests en cours…' : 'Fusion…'; r.msg = ''; this.draw();
    try {
      if (act === 'test') await this.test(r.agent);
      else {
        // Ce qui est fusionné doit être ce qui a été relu : si l'IA a écrit depuis, on remontre.
        const now = (await this.invoke('code_diff', { root: d.root, agent: r.agent })) as Diff;
        if (now.head !== r.diff?.head || now.dirty) { r.busy = ''; await this.openReview(d, r.agent, 'Cette IA a écrit depuis ta relecture : rien n’a été fusionné. Voici la version à jour.'); return; }
        r.msg = String(await this.invoke('wt_merge', { root: d.root, agent: r.agent }));
        await this.invoke('wt_sync_all', { root: d.root }).catch(() => undefined);
      }
    } catch (e) { r.msg = String(e); }
    r.busy = ''; r.sure = false;
    await this.load(d).catch(() => undefined); if (d.review === r) await this.openReview(d, r.agent, r.msg);
  }

  /* ---------- actions ---------- */
  private onClick(e: MouseEvent): void {
    const b = (e.target as Element).closest<HTMLElement>('[data-ide]'); const d = this.doc;
    if (!b || !d) return;
    const act = b.dataset.ide!, arg = b.dataset.arg ?? '';
    if (act === 'tab') { d.tab = arg as Tab; d.file = null; d.review = null; this.draw(); }
    else if (act === 'review') void this.openReview(d, arg);
    else if (act === 'unreview') { d.review = null; this.draw(); }
    else if (act === 'quote' && d.review) {
      const t = this.element.querySelector<HTMLTextAreaElement>('#ide-fix-t'); if (!t || String(window.getSelection() ?? '')) return;
      t.value = `${t.value}${t.value && !t.value.endsWith('\n') ? '\n' : ''}${arg} : `; d.review.words = t.value; t.focus(); t.scrollIntoView({ block: 'nearest' });
    }
    else if (act === 'sure' && d.review) { d.review.sure = true; this.draw(); }
    else if (act === 'test' || act === 'merge') void this.reviewAct(d, act);
    else if (act === 'dir') { if (d.open.has(arg)) d.open.delete(arg); else d.open.add(arg); this.draw(); }
    else if (act === 'file') { if (d.tree?.entries.some((x) => x.p === arg && !x.d)) void this.openFile(arg, Number(b.dataset.line ?? 1)); }
    else if (act === 'onmap') { if (this.map.show(d.root, arg)) { d.tab = 'carte'; d.file = null; } this.draw(); }
    else if (act === 'close') { d.file = null; this.draw(); }
    else if (act === 'copy') void navigator.clipboard?.writeText(arg).then(() => { b.textContent = 'Copié ✓'; });
    else if (act === 'diagram') this.onDiagram?.(arg as Kind);
    else if (act === 'group') { d.group = d.group === arg ? '' : (arg as Group); this.draw(); }
    else if (act === 'spec') void this.openSpec(d, arg).then(() => this.draw());
    else if (act === 'reload') { d.scanning = null; d.items = null; d.loading = this.load(d); this.draw(); }
  }
  private onInput(e: Event): void {
    const t = e.target as HTMLInputElement; const d = this.doc; if (!d) return;
    if (t.dataset.ideInput === 'filter') d.filter = t.value;
    else if (t.dataset.ideInput === 'search') d.search = t.value;
    else return;
    this.draw();
  }
}
