/** Dashboards : Agent, Missions, Activité, Analyse des faits. Données seulement, rendu en HTML/SVG noir et blanc. */
import { locale } from './i18n';
import { toolLabel } from './flux';
import type { Registry } from '../../src/core/facts/registry';
import type { SessionSummary } from '../../src/core/direct/dashboard';
import type { Line } from './flux';

export interface DashData {
  reg: Registry; files: Map<string, string>; summaries: SessionSummary[]; lines: Line[];
  mcpCalls: { t: number; tool: string; error: boolean }[]; conflictKeys: Set<string>; now: number; live: boolean;
}
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const fmt = (n: number): string => n.toLocaleString(locale());
const head = (cap: string, title: string): string => `<div class="fhead"><div><div class="cap">${cap}</div><div class="h1" style="font-size:34px">${title}</div></div></div>`;
const empty = (t: string): string => `<div class="empty">${t}</div>`;
export const bar = (rows: { label: string; n: number; bad?: number }[], max?: number): string => {
  const m = max ?? Math.max(1, ...rows.map((r) => r.n));
  return rows.map((r) => `<div class="hb"><span class="hl" title="${esc(r.label)}">${esc(r.label)}</span><span class="hbar"><i style="width:${Math.max(r.n ? 1.5 : 0, (r.n / m) * 100).toFixed(1)}%"></i>${r.bad ? `<b style="width:${((r.bad / m) * 100).toFixed(1)}%"></b>` : ''}</span><span class="mono hn">${r.bad ? `<span class="flag"><i class="adot"></i>${r.bad}</span> ` : ''}${fmt(r.n)}</span></div>`).join('') || '<div class="cap">Rien.</div>';
};
const kpi = (label: string, n: number | string, sub = '', bad = false): string => `<div class="kpi${bad ? ' bad' : ''}"><div class="cap">${label}</div><div class="kn mono">${typeof n === 'number' ? fmt(n) : n}</div><div class="cap ks">${sub}</div></div>`;
const dur = (ms: number): string => { const s = Math.round(ms / 1000); return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`; };
const BLOCK: Record<string, string> = { 'permission-denied': 'Permission refusée', 'lock-would-deny': 'Le verrou aurait refusé', 'tool-error': 'Outil en erreur', interrupt: 'Interruption', compaction: 'Contexte compacté', 'waiting-permission': 'Attend un accord', 'no-result': 'Appel sans résultat' };

/* ---------- Agent ---------- */
export function agentView(d: DashData): string {
  const S = d.summaries;
  if (!S.length) return `<div class="cmd">${head('Agent · sessions lues dans .vaultimate/sessions', 'Agent')}${empty(d.live ? 'Aucune session. Branche le connecteur Vaultimate dans Claude Code : chaque session apparaît ici avec ses outils, ses refus et son contexte.' : 'Lance « Simuler un agent » dans Flux : une session de démonstration apparaît ici.')}</div>`;
  const tot = S.reduce((a, s) => ({ calls: a.calls + s.tools.calls, err: a.err + s.tools.errors, den: a.den + s.permissions.denied, out: a.out + s.tokens.output, comp: a.comp + s.tokens.compactions }), { calls: 0, err: 0, den: 0, out: 0, comp: 0 });
  const tools = new Map<string, number>(); for (const s of S) for (const t of s.tools.top) tools.set(toolLabel(t.name), (tools.get(toolLabel(t.name)) ?? 0) + t.count);
  const toolRows = [...tools].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([label, n]) => ({ label, n }));
  const cards = S.map((s) => {
    const bl = s.blockers.map((b) => `<div class="row"><span>${BLOCK[b.code] ?? b.code}</span><span class="mono flag">${b.count}</span></div>`).join('');
    return `<div class="panel"><div class="cap" style="display:flex;justify-content:space-between"><span>${esc(s.agent)}${s.model ? ' · ' + esc(s.model) : ''}</span><span class="mono">${esc(s.session.slice(0, 8))}</span></div>
      <div style="font-size:18px;font-weight:600">${esc(s.goal ?? 'Sans objectif déclaré')}</div>
      <div class="cap">${new Date(s.from).toLocaleString(locale())} · ${dur(s.to - s.from)}${s.ended ? ' · terminée' : ' · en cours'}</div>
      <div class="row"><span>Appels d'outils</span><span class="mono">${s.tools.calls} (${s.tools.errors} erreur${s.tools.errors > 1 ? 's' : ''})</span></div>
      <div class="row"><span>Notes lues dans le vault</span><span class="mono">${s.vaultFiles.read} · ${s.vaultFiles.distinct} distinctes</span></div>
      <div class="row"><span>Permissions</span><span class="mono">${s.permissions.requests} demandées · <span class="${s.permissions.denied ? 'flag' : ''}">${s.permissions.denied} refusées</span></span></div>
      <div class="row"><span>Jetons</span><span class="mono">${s.tokens.context !== undefined ? fmt(s.tokens.context) + ' contexte · ' : ''}${fmt(s.tokens.output)} sortie</span></div>
      ${s.subagents.length ? `<div class="row"><span>Sous-agents</span><span class="mono">${s.subagents.map((x) => `${esc(x.type)} ×${x.started}`).join(', ')}</span></div>` : ''}
      ${bl ? `<div class="cap" style="margin-top:4px">Ce qui l'a bridé</div>${bl}` : ''}</div>`;
  }).join('');
  return `<div class="cmd">${head(`Agent · ${S.length} session${S.length > 1 ? 's' : ''} lue${S.length > 1 ? 's' : ''}`, 'Ce que l\'agent a utilisé')}
    <div class="kpis">${kpi('Sessions', S.length)}${kpi('Appels d\'outils', tot.calls)}${kpi('Erreurs', tot.err, 'outils', tot.err > 0)}${kpi('Refus', tot.den, 'permissions', tot.den > 0)}${kpi('Jetons produits', tot.out)}${kpi('Compactions', tot.comp, 'contexte', tot.comp > 0)}</div>
    <div class="cgrid"><div class="panel wide"><div class="cap">Outils les plus utilisés</div>${bar(toolRows)}</div>${cards}</div></div>`;
}

/* ---------- Missions ---------- */
export function missionsView(d: DashData): string {
  const S = d.summaries.filter((s) => s.goal || s.steps.length || s.tasks.open.length || s.tasks.done.length || s.subagents.length);
  if (!S.length) return `<div class="cmd">${head('Missions · ce que l\'agent dit faire', 'Missions')}${empty('Aucune mission déclarée. Quand l\'agent annonce un objectif, des étapes ou crée des tâches, tout apparaît ici, avec ce qui reste ouvert.')}</div>`;
  const open = S.reduce((a, s) => a + s.tasks.open.length, 0), done = S.reduce((a, s) => a + s.tasks.done.length, 0);
  const running = S.reduce((a, s) => a + s.subagents.reduce((b, x) => b + x.running, 0), 0);
  const cards = S.map((s) => {
    const total = s.tasks.open.length + s.tasks.done.length;
    const pct = total ? Math.round((s.tasks.done.length / total) * 100) : 0;
    return `<div class="panel wide"><div class="cap" style="display:flex;justify-content:space-between"><span>Session ${esc(s.session.slice(0, 8))} · ${new Date(s.from).toLocaleString(locale())}</span><span class="mono">${s.ended ? 'terminée' : 'en cours'}</span></div>
      <div style="font-size:22px;font-weight:600">${esc(s.goal ?? 'Sans objectif déclaré')}</div>
      ${total ? `<div class="hbar" style="height:12px"><i style="width:${pct}%"></i></div><div class="cap">${s.tasks.done.length} faite${s.tasks.done.length > 1 ? 's' : ''} sur ${total} (${pct} %)</div>` : ''}
      ${s.steps.length ? `<div class="cap">Étapes annoncées</div>${s.steps.map((x, i) => `<div class="row"><span class="mono" style="color:var(--soft)">${i + 1}</span><span style="flex:1;margin-left:12px">${esc(x)}</span></div>`).join('')}` : ''}
      ${s.tasks.open.length ? `<div class="cap">Ouvertes</div>${s.tasks.open.map((x) => `<div class="row"><span><i class="gdot"></i>${esc(x)}</span></div>`).join('')}` : ''}
      ${s.tasks.done.length ? `<div class="cap">Terminées</div>${s.tasks.done.map((x) => `<div class="row" style="color:var(--soft)"><span><i class="sdot"></i>${esc(x)}</span></div>`).join('')}` : ''}
      ${s.subagents.length ? `<div class="cap">Sous-agents</div>${s.subagents.map((x) => `<div class="row"><span>${esc(x.type)}</span><span class="mono">${x.started} lancé${x.started > 1 ? 's' : ''} · ${x.running} en cours</span></div>`).join('')}` : ''}</div>`;
  }).join('');
  return `<div class="cmd">${head('Missions · ce que l\'agent dit faire', 'Missions')}<div class="kpis">${kpi('Missions', S.length)}${kpi('Tâches ouvertes', open, '', open > 0)}${kpi('Tâches terminées', done)}${kpi('Sous-agents actifs', running)}</div><div class="cgrid">${cards}</div></div>`;
}

/* ---------- Activité ---------- */
export function heat(times: number[], now: number): { grid: number[][]; max: number } {
  const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  let max = 0;
  for (const t of times) {
    if (now - t > 7 * 86400000 || t > now + 60000) continue;
    const dt = new Date(t); const day = 6 - Math.min(6, Math.floor((now - t) / 86400000));
    const c = ++grid[day][dt.getHours()]; if (c > max) max = c;
  }
  return { grid, max };
}
export function activityView(d: DashData): string {
  const times = [...d.lines.map((l) => l.t), ...d.mcpCalls.map((c) => c.t)];
  if (!times.length) return `<div class="cmd">${head('Activité · 7 derniers jours', 'Activité')}${empty('Rien à montrer pour l\'instant. L\'activité de l\'agent et les appels MCP dessinent ici leur rythme, heure par heure.')}</div>`;
  const { grid, max } = heat(times, d.now);
  const dayName = (i: number): string => new Date(d.now - (6 - i) * 86400000).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' });
  const cells = grid.map((row, i) => `<div class="hrow"><span class="cap hd">${dayName(i)}</span>${row.map((v, h) => `<i title="${dayName(i)} ${h} h : ${v}" style="opacity:${v ? (0.18 + 0.82 * v / Math.max(1, max)).toFixed(2) : 0.07}"></i>`).join('')}</div>`).join('');
  const touched = new Map<string, { r: number; w: number }>();
  for (const l of d.lines) for (const f of l.files) { const v = touched.get(f) ?? { r: 0, w: 0 }; if (/modifié|corrig|accepté| (modifie|rédige)$/.test(l.verb)) v.w++; else v.r++; touched.set(f, v); }
  const top = [...touched].sort((a, b) => (b[1].r + b[1].w) - (a[1].r + a[1].w)).slice(0, 10).map(([label, v]) => ({ label, n: v.r + v.w, bad: v.w }));
  const mcp = new Map<string, number>(); for (const c of d.mcpCalls) mcp.set(toolLabel(c.tool), (mcp.get(toolLabel(c.tool)) ?? 0) + 1);
  return `<div class="cmd">${head('Activité · 7 derniers jours', 'Rythme de l\'agent')}
    <div class="kpis">${kpi('Événements', times.length)}${kpi('Lectures', d.lines.filter((l) => / (lit|cherche dans des fichiers)$/.test(l.verb)).length)}${kpi('Écritures', d.lines.filter((l) => / (modifie|rédige)$/.test(l.verb)).length, 'par l\'agent')}${kpi('Appels MCP', d.mcpCalls.length)}${kpi('Notes touchées', touched.size)}${kpi('Alertes', d.lines.filter((l) => l.who === 'warn').length, 'refus, erreurs', d.lines.some((l) => l.who === 'warn'))}</div>
    <div class="cgrid"><div class="panel wide"><div class="cap">Événements par heure · du plus ancien (haut) à aujourd'hui (bas)</div><div class="heat"><div class="hrow"><span class="hd"></span>${Array.from({ length: 24 }, (_, h) => `<span class="cap hh">${h % 6 === 0 ? h : ''}</span>`).join('')}</div>${cells}</div></div>
    <div class="panel"><div class="cap">Notes les plus touchées <span style="text-transform:none">(rouge : écrites)</span></div>${bar(top)}</div>
    <div class="panel"><div class="cap">Ce que tes IA ont fait dans Vaultimate</div>${bar([...mcp].sort((a, b) => b[1] - a[1]).map(([label, n]) => ({ label, n })))}</div></div></div>`;
}

/* ---------- Analyse des faits ---------- */
export function analyseView(d: DashData): string {
  const { reg, files } = d;
  const ents = [...reg.entities.values()].filter((e) => reg.bySubject.get(e.key)?.length);
  const withFacts = new Set(reg.facts.map((f) => f.path));
  const bare = [...files.keys()].filter((p) => !withFacts.has(p));
  const types = new Map<string, number>(); for (const f of reg.facts) types.set(f.vtype, (types.get(f.vtype) ?? 0) + 1);
  const TL: Record<string, string> = { text: 'Texte', number: 'Nombre', money: 'Montant', date: 'Date', area: 'Surface', days: 'Durée', ref: 'Lien vers une chose', place: 'Lieu', email: 'Courriel', phone: 'Téléphone' };
  const months = new Map<string, number>(); for (const f of reg.facts) if (/^\d{4}-\d{2}/.test(f.date)) months.set(f.date.slice(0, 7), (months.get(f.date.slice(0, 7)) ?? 0) + 1);
  const monthRows = [...months].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-12).map(([label, n]) => ({ label, n }));
  const byFolder = new Map<string, { n: number; bad: number }>(); for (const e of ents) { const k = e.folder || '(racine)'; const v = byFolder.get(k) ?? { n: 0, bad: 0 }; v.n++; if (d.conflictKeys.has(e.key)) v.bad++; byFolder.set(k, v); }
  const rich = ents.map((e) => ({ label: e.label, n: reg.bySubject.get(e.key)!.length, bad: d.conflictKeys.has(e.key) ? 1 : 0 })).sort((a, b) => b.n - a.n).slice(0, 10);
  const cover = files.size ? Math.round(((files.size - bare.length) / files.size) * 100) : 0;
  const replaced = reg.facts.filter((f) => f.standing === 'archive').length;
  return `<div class="cmd">${head('Analyse · ce que le moteur a compris du vault', 'Faits et conflits')}
    <div class="kpis">${kpi('Valeurs écrites', reg.facts.length)}${kpi('Choses nommées', ents.length)}${kpi('Conflits', d.conflictKeys.size, '', d.conflictKeys.size > 0)}${kpi('Couverture', `${cover} %`, 'notes avec au moins une valeur')}${kpi('Notes sans valeur', bare.length, 'texte libre seulement')}${kpi('Archives', replaced, 'valeurs de rang le plus bas')}</div>
    <div class="cgrid"><div class="panel"><div class="cap">Types de valeurs</div>${bar([...types].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: TL[k] ?? k, n })))}</div>
    <div class="panel"><div class="cap">Choses par dossier <span style="text-transform:none">(rouge : en conflit)</span></div>${bar([...byFolder].sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([label, v]) => ({ label, ...v })))}</div>
    <div class="panel"><div class="cap">Choses les plus documentées</div>${bar(rich)}</div>
    <div class="panel"><div class="cap">Fraîcheur · valeurs datées par mois</div>${monthRows.length ? bar(monthRows) : '<div class="cap">Aucune valeur datée.</div>'}</div>
    ${bare.length ? `<div class="panel wide"><div class="cap">Notes sans valeur lisible par le moteur (${bare.length})</div>${bare.slice(0, 12).map((p) => `<button class="lnk" data-note="${esc(p)}" data-line="0"><span>${esc(p)}</span><span class="cap">ouvrir</span></button>`).join('')}</div>` : ''}</div></div>`;
}
