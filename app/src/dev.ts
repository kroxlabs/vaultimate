/** Plugin Dev : arbre de fichiers, git, variables d'environnement. Rendu pur ; les données viennent des commandes Rust (lecture seule). */
import { locale } from './i18n';
export interface Entry { p: string; d: boolean; s: number }
export interface TreeData { entries: Entry[]; truncated: boolean }
export interface GitInfo { status: { branch: string; upstream: string; ahead: number; behind: number; changed: [string, string][] }; remote: string; commits: { h: string; a: string; w: string; s: string }[] }
export interface EnvVar { file: string; key: string; len: number; secret: boolean; empty: boolean }
export interface EnvFile { file: string; example: boolean; ignored: boolean | null; vars: EnvVar[] }
export interface DevState {
  sync?: { busy: string; msg: string; err: boolean };
  tree: TreeData | null; open: Set<string>; filter: string; preview: { path: string; text?: string; error?: string } | null;
  git: GitInfo | { error: string } | null; env: EnvFile[] | { error: string } | null; revealed: Record<string, string>; loading: Record<string, boolean>; error: Record<string, string>;
}
export const devBlank = (): DevState => ({ tree: null, open: new Set(), filter: '', preview: null, git: null, env: null, revealed: {}, loading: {}, error: {} });

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const fmt = (n: number): string => n.toLocaleString(locale());
export const size = (n: number): string => (n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} Ko` : `${(n / 1048576).toFixed(1)} Mo`);
const head = (cap: string, title: string, extra = ''): string => `<div class="fhead"><div><div class="cap">${cap}</div><div class="h1" style="font-size:34px">${title}</div></div>${extra}</div>`;
const err = (t: string): string => `<div class="err"><i class="adot"></i>${esc(t)}</div>`;
const nothing = (t: string): string => `<div class="empty">${t}</div>`;
export const extOf = (p: string): string => { const n = p.split('/').pop() ?? p; const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };

/** Lignes visibles de l'arbre : un dossier replié cache ses descendants ; avec un filtre, la liste est plate. */
export function visibleRows(entries: Entry[], open: Set<string>, filter: string, cap = 1500): { rows: (Entry & { depth: number })[]; total: number } {
  const f = filter.trim().toLowerCase();
  const rows: (Entry & { depth: number })[] = [];
  let total = 0;
  for (const e of entries) {
    const parts = e.p.split('/');
    if (f) { if (e.d || !e.p.toLowerCase().includes(f)) continue; }
    else { let ok = true; for (let i = 1; i < parts.length; i++) if (!open.has(parts.slice(0, i).join('/'))) { ok = false; break; } if (!ok) continue; }
    total++;
    if (rows.length < cap) rows.push({ ...e, depth: f ? 0 : parts.length - 1 });
  }
  return { rows, total };
}

export function filesView(root: string, d: DevState, canRead: boolean): string {
  if (!canRead) return `<div class="cmd">${head('Dev · fichiers', 'Structure de fichiers')}${nothing('Cette vue lit le disque : elle fonctionne dans l\'application de bureau, sur un espace réel (pas la démonstration).')}</div>`;
  if (d.error.tree) return `<div class="cmd">${head('Dev · fichiers', 'Structure de fichiers')}${err(d.error.tree)}</div>`;
  if (!d.tree) return `<div class="cmd">${head('Dev · fichiers', 'Structure de fichiers')}${nothing('Lecture de l\'arborescence…')}</div>`;
  const { rows, total } = visibleRows(d.tree.entries, d.open, d.filter);
  const files = d.tree.entries.filter((e) => !e.d);
  const exts = new Map<string, number>(); for (const f of files) exts.set(extOf(f.p) || '(sans)', (exts.get(extOf(f.p) || '(sans)') ?? 0) + 1);
  const top = [...exts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${esc(k)} ${fmt(n)}`).join(' · ');
  const list = rows.map((r) => {
    const name = r.p.split('/').pop() ?? r.p;
    const pad = `style="padding-left:${12 + r.depth * 16}px"`;
    if (r.d) return `<button class="tr dir" ${pad} data-dev-dir="${esc(r.p)}"><span class="ar">${d.open.has(r.p) ? '▾' : '▸'}</span><span translate="no">${esc(name)}</span></button>`;
    return `<button class="tr" ${pad} data-dev-file="${esc(r.p)}" aria-current="${d.preview?.path === r.p}"><span class="ar"></span><span>${esc(d.filter.trim() ? r.p : name)}</span><span class="cap tsz">${size(r.s)}</span></button>`;
  }).join('');
  const pv = d.preview;
  const lines = pv?.text ? pv.text.split('\n') : [];
  const preview = !pv ? nothing('Choisis un fichier : aperçu texte en lecture seule (jamais un secret, jamais du binaire).')
    : `<div class="cap" style="display:flex;justify-content:space-between;gap:12px"><span class="mono" translate="no">${esc(pv.path)}</span>${/\.md$/i.test(pv.path) ? `<button class="proof" data-note="${esc(pv.path)}" data-line="0">Ouvrir comme note</button>` : ''}</div>${pv.error ? err(pv.error) : `<div class="note" style="padding:0">${lines.slice(0, 400).map((l, i) => `<div class="ln"><i>${i + 1}</i><span>${esc(l) || ' '}</span></div>`).join('')}${lines.length > 400 ? `<div class="cap" style="padding:8px 0">… ${fmt(lines.length - 400)} lignes de plus</div>` : ''}</div>`}`;
  return `<div class="cmd" style="padding-bottom:20px">${head(`Dev · ${esc(root)}`, 'Structure de fichiers', `<button class="btn" data-dev-refresh="tree">Actualiser</button>`)}
    <div class="kpis">${`<div class="kpi"><div class="cap">Fichiers</div><div class="kn mono">${fmt(files.length)}</div><div class="cap ks">${d.tree.truncated ? 'liste tronquée à 8 000' : 'dossiers lourds exclus'}</div></div><div class="kpi"><div class="cap">Dossiers</div><div class="kn mono">${fmt(d.tree.entries.length - files.length)}</div><div class="cap ks">.git, node_modules, target exclus</div></div><div class="kpi" style="flex:2"><div class="cap">Types</div><div class="cap" style="font-size:13px;text-transform:none;letter-spacing:.03em;color:var(--ink)">${top || '—'}</div></div>`}</div>
    <div class="devsplit"><div class="panel" style="padding:0"><input class="search" data-dev-filter placeholder="Filtrer les fichiers…" value="${esc(d.filter)}" aria-label="Filtrer les fichiers"><div class="trees">${list || nothing('Aucun fichier.')}${total > rows.length ? `<div class="cap" style="padding:10px 12px">+ ${fmt(total - rows.length)} autres : affine le filtre</div>` : ''}</div></div><div class="panel">${preview}</div></div></div>`;
}

const STATUS: Record<string, string> = { M: 'modifié', A: 'ajouté', D: 'supprimé', R: 'renommé', C: 'copié', '??': 'non suivi', U: 'conflit', UU: 'conflit', AA: 'conflit', DD: 'conflit' };
function syncPanel(d: DevState, g: GitInfo): string {
  const s = d.sync, busy = s?.busy ?? '', s0 = g.status;
  const dis = busy || !g.remote ? ' disabled' : '';
  return `<div class="panel"><div class="cap">Partager ce projet avec ton équipe (dépôt git privé)</div>
    <div class="btns"><button class="btn" data-dev-sync="fetch"${dis}>${busy === 'fetch' ? '…' : 'Vérifier'}</button><button class="btn" data-dev-sync="pull"${dis}${s0.behind ? '' : ' title="rien à récupérer"'}>${busy === 'pull' ? '…' : `Récupérer${s0.behind ? ` (${s0.behind})` : ''}`}</button><button class="btn" data-dev-sync="push"${dis}>${busy === 'push' ? '…' : `Pousser${s0.ahead ? ` (${s0.ahead})` : ''}`}</button></div>
    ${s ? `<div class="${s.err ? 'err' : 'badge'}" style="align-self:flex-start;white-space:pre-wrap">${s.err ? '<i class="adot"></i>' : ''}${esc(s.msg)}</div>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.03em;max-width:90ch">${g.remote ? `Dépôt : ${esc(g.remote)}. ` : 'Aucun dépôt distant : ajoutes-en un (git remote add origin …) pour partager. '}Récupérer n'avance que sans conflit (jamais de fusion forcée). Pousser n'écrase jamais le dépôt distant. Valider et publier tes modifications reste ta décision : Vaultimate ne fait ni commit ni force. Chaque agent travaille sur sa branche (worktrees).</div></div>`;
}
export function gitView(root: string, d: DevState, canRead: boolean): string {
  const H = head('Dev · git · partage', 'Gestion git', canRead ? `<button class="btn" data-dev-refresh="git">Actualiser</button>` : '');
  if (!canRead) return `<div class="cmd">${H}${nothing('Cette vue interroge git sur le disque : application de bureau, espace réel.')}</div>`;
  if (!d.git) return `<div class="cmd">${H}${nothing('Lecture de l\'état git…')}</div>`;
  if ('error' in d.git) return `<div class="cmd">${H}${err(d.git.error)}</div>`;
  const g = d.git, s = g.status;
  const sync = s.upstream ? `${s.ahead ? `↑ ${s.ahead} à pousser` : ''}${s.ahead && s.behind ? ' · ' : ''}${s.behind ? `↓ ${s.behind} à récupérer` : ''}${!s.ahead && !s.behind ? 'à jour avec ' + esc(s.upstream) : ''}` : 'aucune branche distante suivie';
  const changed = s.changed.map(([c, p]) => `<div class="ev"><span class="mono t">${esc(c || ' ')}</span><span class="vb">${STATUS[c] ?? esc(c)}</span><span class="tg mono">${esc(p)}</span><span></span></div>`).join('');
  const commits = g.commits.map((c) => `<div class="ev"><span class="mono t">${esc(c.h)}</span><span class="vb">${esc(c.a)}</span><span class="tg">${esc(c.s)}</span><span class="cap mt">${esc(c.w)}</span></div>`).join('');
  return `<div class="cmd">${H}<div class="kpis"><div class="kpi"><div class="cap">Branche</div><div class="kn mono" style="font-size:26px;overflow-wrap:anywhere">${esc(s.branch)}</div><div class="cap ks">${sync}</div></div><div class="kpi${s.changed.length ? '' : ''}"><div class="cap">Modifications</div><div class="kn mono">${fmt(s.changed.length)}</div><div class="cap ks">${s.changed.length ? 'non validées' : 'arbre propre'}</div></div><div class="kpi" style="flex:2"><div class="cap">Dépôt distant</div><div class="cap" style="font-size:13px;text-transform:none;color:var(--ink);overflow-wrap:anywhere">${esc(g.remote) || 'aucun'}</div><div class="cap ks">identifiants retirés de l'adresse</div></div></div>
    <div class="panel"><div class="cap">Fichiers modifiés</div><div class="evs">${changed || '<div class="cap" style="padding:8px 0">Rien à valider.</div>'}</div></div>
    <div class="panel"><div class="cap">Derniers commits</div><div class="evs">${commits || '<div class="cap" style="padding:8px 0">Aucun commit.</div>'}</div></div>
    ${syncPanel(d, g)}</div>`;
}

export function envView(root: string, d: DevState, canRead: boolean): string {
  const H = head('Dev · environnements · valeurs masquées', 'Environnements et variables', canRead ? `<button class="btn" data-dev-refresh="env">Actualiser</button>` : '');
  const guard = `<div class="decide"><div class="cap">Garantie</div><div style="font-size:14px;line-height:1.5">Valeurs visibles seulement si tu cliques « Voir ». Jamais envoyées à une IA.</div></div>`;
  if (!canRead) return `<div class="cmd">${H}${guard}${nothing('Cette vue lit les fichiers .env sur le disque : application de bureau, espace réel.')}</div>`;
  if (!d.env) return `<div class="cmd">${H}${guard}${nothing('Recherche des fichiers .env…')}</div>`;
  if ('error' in d.env) return `<div class="cmd">${H}${err(d.env.error)}</div>`;
  const files = d.env;
  const total = files.reduce((a, f) => a + f.vars.length, 0);
  const exposed = files.filter((f) => !f.example && f.ignored === false);
  const blocks = files.map((f) => `<div class="panel"><div class="cap" style="display:flex;justify-content:space-between;gap:10px"><span class="mono">${esc(f.file)}</span><span>${f.example ? 'Modèle · sans valeurs réelles' : f.ignored === true ? '<i class="sdot"></i>Ignoré par Git' : f.ignored === false ? '<span class="flag"><i class="adot"></i>Pas ignoré par Git</span>' : 'Git : inconnu'}</span></div>
    ${f.vars.map((v) => { const id = `${v.file}|${v.key}`; const shown = d.revealed[id]; return `<div class="ev"><span class="mono vb" style="overflow-wrap:anywhere">${esc(v.key)}</span><span class="mono tg">${shown !== undefined ? esc(shown) : v.empty ? '(vide)' : '•'.repeat(Math.min(12, Math.max(4, v.len)))}</span><span class="cap mt">${v.secret ? 'Secret · ' : ''}${v.len} car.</span>${v.empty ? '<span></span>' : shown !== undefined ? `<button class="proof" data-env-hide="${esc(id)}">Masquer</button>` : `<button class="proof" data-env-reveal="${esc(id)}">Voir</button>`}</div>`; }).join('') || '<div class="cap" style="padding:8px 0">Aucune variable.</div>'}</div>`).join('');
  return `<div class="cmd">${H}<div class="kpis"><div class="kpi"><div class="cap">Fichiers .env</div><div class="kn mono">${files.length}</div><div class="cap ks">dans ${esc(root.split(/[\\/]/).pop() ?? root)}</div></div><div class="kpi"><div class="cap">Variables</div><div class="kn mono">${total}</div><div class="cap ks">valeurs masquées</div></div><div class="kpi${exposed.length ? ' bad' : ''}"><div class="cap">À risque</div><div class="kn mono">${exposed.length}</div><div class="cap ks">fichier(s) secret(s) non ignoré(s) par git</div></div></div>${guard}${blocks || nothing('Aucun fichier .env dans cet espace.')}</div>`;
}

/* ---------- Spec / README ---------- */
const SPEC_RE = /(^|\/)(readme|spec|specs|specification|architecture|design|roadmap|contributing|changelog|claude|agents)[^/]*\.(md|markdown|txt)$/i;
/** Documents de cadrage du projet : README, spec, architecture… à la racine d'abord, puis le dossier docs/. */
export function specFiles(entries: Entry[]): string[] {
  const rank = (p: string): number => { const d = p.split('/').length - 1; const n = (p.split('/').pop() ?? '').toLowerCase(); return d * 10 + (n.startsWith('readme') ? 0 : n.startsWith('spec') ? 1 : 2); };
  return entries.filter((e) => !e.d && (SPEC_RE.test(e.p) || /^docs?\/.+\.(md|markdown)$/i.test(e.p)) && !/(^|\/)(node_modules|dist|target|\.git|\.vaultimate)\//.test(e.p)).map((e) => e.p).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 60);
}
/** Markdown minimal, sûr : tout est échappé d'abord, puis titres, listes, code, gras, citations. */
export function miniMd(src: string): string {
  const out: string[] = []; let code = false, list = false;
  const inline = (s: string): string => esc(s).replace(/`([^`]+)`/g, '<code class="mono">$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  const close = (): void => { if (list) { out.push('</ul>'); list = false; } };
  for (const line of src.replace(/\r/g, '').split('\n')) {
    if (/^```/.test(line)) { close(); out.push(code ? '</pre>' : '<pre class="mono" style="white-space:pre-wrap;margin:8px 0;padding:10px;border:1px solid var(--line)">'); code = !code; continue; }
    if (code) { out.push(esc(line) + '\n'); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { close(); const n = h[1].length; out.push(`<div style="font-size:${[26, 21, 17, 15][n - 1]}px;font-weight:600;margin:${n < 3 ? 18 : 12}px 0 6px">${inline(h[2])}</div>`); continue; }
    const li = /^\s*[-*]\s+(.*)$/.exec(line) ?? /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (li) { if (!list) { out.push('<ul style="margin:4px 0 4px 20px">'); list = true; } out.push(`<li>${inline(li[1])}</li>`); continue; }
    close();
    if (/^>\s?/.test(line)) { out.push(`<div style="border-left:3px solid var(--line);padding-left:10px;color:var(--soft)">${inline(line.replace(/^>\s?/, ''))}</div>`); continue; }
    out.push(line.trim() ? `<p style="margin:6px 0;line-height:1.55">${inline(line)}</p>` : '');
  }
  close(); if (code) out.push('</pre>');
  return out.join('');
}
export function specView(d: DevState, canRead: boolean): string {
  const h = head('IDE · cadrage du projet', 'Spec et README');
  if (!canRead) return `<div class="cmd">${h}${nothing('Cette vue lit le disque : elle fonctionne dans l\'application de bureau, sur un espace réel (pas la démonstration).')}</div>`;
  if (d.error.tree) return `<div class="cmd">${h}${err(d.error.tree)}</div>`;
  if (!d.tree) return `<div class="cmd">${h}${nothing('Lecture de l\'arborescence…')}</div>`;
  const files = specFiles(d.tree.entries);
  if (!files.length) return `<div class="cmd">${h}${nothing('Aucun README ni document de spec trouvé (README, SPEC, ARCHITECTURE, docs/…).')}</div>`;
  const cur = d.preview && files.includes(d.preview.path) ? d.preview : null;
  const list = files.map((p) => `<button class="tr" data-dev-file="${esc(p)}" aria-current="${cur?.path === p}"><span class="ar"></span><span>${esc(p)}</span></button>`).join('');
  const doc = !cur ? nothing('Choisis un document.') : cur.error ? err(cur.error) : cur.text === undefined ? nothing('Lecture…') : /\.txt$/i.test(cur.path) ? `<pre class="mono" style="white-space:pre-wrap">${esc(cur.text)}</pre>` : miniMd(cur.text);
  return `<div class="cmd">${h}<div class="cgrid" style="grid-template-columns:minmax(220px,1fr) 3fr"><div class="panel" style="gap:0">${list}</div><div class="panel" style="min-width:0;overflow:auto">${doc}</div></div></div>`;
}
