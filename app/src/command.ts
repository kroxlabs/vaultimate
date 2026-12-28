/** Tableau de bord Command : l'état du vault et de l'agent d'un coup d'œil. SVG et CSS seulement, noir et blanc, alerte en rouge. */
import { locale } from './i18n';
import type { Registry } from '../../src/core/facts/registry';
import type { Line } from './flux';

export interface CommandData {
  reg: Registry; notes: number; entities: { label: string; key: string; folder: string; conflict: boolean }[];
  lines: Line[]; mcpCalls: { t: number; tool: string; error: boolean }[]; pending: number; mcpOn: boolean; mcpPort: number; now: number;
  denied: number; errors: number; sessions: number; live: boolean;
  /** Vue en direct (mur d'écrans) au lieu des panneaux détaillés. */
  wall: boolean;
}
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const fmt = (n: number): string => n.toLocaleString(locale());
const STAND: Record<string, string> = { decision: 'Décision', record: 'Fiche', journal: 'Journal', proposal: 'Proposition', archive: 'Archive' };

/** Événements par minute sur les 30 dernières minutes (l'agent et le MCP). */
export function activity(times: number[], now: number, buckets = 30): number[] {
  const out = new Array<number>(buckets).fill(0);
  for (const t of times) {
    const age = Math.floor((now - t) / 60000);
    if (age >= 0 && age < buckets) out[buckets - 1 - age]++;
  }
  return out;
}

function spark(vals: number[]): string {
  const w = 600, h = 120, max = Math.max(1, ...vals), bw = w / vals.length;
  const bars = vals.map((v, i) => { const bh = v ? Math.max(3, (v / max) * (h - 14)) : 1.5; return `<rect x="${(i * bw + 2).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${bh.toFixed(1)}" fill="currentColor" opacity="${v ? 1 : .35}"/>`; }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Activité de l'agent sur 30 minutes" class="spark">${bars}</svg>`;
}

function bars(rows: { label: string; n: number; bad?: number }[], max: number): string {
  return rows.map((r) => `<div class="hb"><span class="hl">${esc(r.label)}</span><span class="hbar"><i style="width:${Math.max(r.n ? 1.5 : 0, (r.n / Math.max(1, max)) * 100).toFixed(1)}%"></i>${r.bad ? `<b style="width:${((r.bad / Math.max(1, max)) * 100).toFixed(1)}%"></b>` : ''}</span><span class="mono hn">${r.bad ? `<span class="flag"><i class="adot"></i>${r.bad}</span> ` : ''}${fmt(r.n)}</span></div>`).join('');
}

const viewSwitch = (wall: boolean): string => `<div class="chips" style="padding:0"><button class="chip" data-mur="1" aria-pressed="${wall}">Vue en direct</button><button class="chip" data-mur="0" aria-pressed="${!wall}">Détails</button></div>`;

export function commandView(d: CommandData): string {
  const conflicts = d.entities.filter((e) => e.conflict);
  const times = [...d.lines.map((l) => l.t), ...d.mcpCalls.map((c) => c.t)];
  const act = activity(times, d.now);
  const last = act.reduce((a, b) => a + b, 0);
  const calls = d.lines.length + d.mcpCalls.length;
  const kpi = (label: string, n: number | string, sub: string, bad = false): string => `<div class="kpi${bad ? ' bad' : ''}"><div class="cap">${label}</div><div class="kn mono">${typeof n === 'number' ? fmt(n) : n}</div><div class="cap ks">${sub}</div></div>`;
  const byFolder = new Map<string, { n: number; bad: number }>();
  for (const e of d.entities) { const k = e.folder || '(racine)'; const v = byFolder.get(k) ?? { n: 0, bad: 0 }; v.n++; if (e.conflict) v.bad++; byFolder.set(k, v); }
  const folders = [...byFolder].sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([label, v]) => ({ label, ...v }));
  const stand = new Map<string, number>();
  for (const f of d.reg.facts) stand.set(f.standing, (stand.get(f.standing) ?? 0) + 1);
  const standRows = ['decision', 'record', 'journal', 'proposal', 'archive'].map((k) => ({ label: STAND[k], n: stand.get(k) ?? 0 }));
  const recent = [...d.lines].sort((a, b) => b.t - a.t).slice(0, 7);
  const health = conflicts.length ? `<span class="flag"><i class="adot"></i>${conflicts.length} conflit${conflicts.length > 1 ? 's' : ''} à trancher</span>` : '<i class="sdot"></i>tout est tranché';
  return `<div class="cmd">
    <div class="fhead"><div><div class="cap">Command · ${health}</div><div class="h1" style="font-size:34px">Vue d'ensemble</div></div><div class="btns">${conflicts.length ? '<button class="btn fill" data-tab="conflits">Régler les conflits</button>' : ''}${viewSwitch(d.wall)}</div></div>
    ${d.wall ? '<div id="mur-slot"></div></div>' : `    <div class="kpis">${kpi('Notes', d.notes, 'lues localement')}${kpi('Valeurs écrites', d.reg.facts.length, 'chacune avec sa preuve')}${kpi('Conflits', conflicts.length, conflicts.length ? 'à trancher par toi' : 'aucun', conflicts.length > 0)}${kpi('Appels de l\'agent', calls, `${d.sessions} session${d.sessions > 1 ? 's' : ''} · MCP inclus`)}${kpi('Refus et erreurs', d.denied + d.errors, 'verrou et outils', d.denied + d.errors > 0)}${kpi('En attente de toi', d.pending, 'propositions de l\'IA', d.pending > 0)}</div>
    <div class="cgrid">
      <div class="panel wide"><div class="cap" style="display:flex;justify-content:space-between"><span>Activité de l'agent · 30 dernières minutes</span><span class="mono">${fmt(last)} événement${last > 1 ? 's' : ''}</span></div>${spark(act)}<div class="axis cap"><span>−30 min</span><span>−15</span><span>maintenant</span></div></div>
      <div class="panel"><div class="cap">Connexion des IA</div><div class="big">${d.mcpOn ? '<i class="sdot"></i>Actif' : '<i class="gdot"></i>Coupé'}</div><div class="cap">${d.mcpPort ? 'sur cet ordinateur' : 'non démarré'} · ${fmt(d.mcpCalls.length)} appel${d.mcpCalls.length > 1 ? 's' : ''} reçu${d.mcpCalls.length > 1 ? 's' : ''}</div><button class="btn" data-tab="connecteurs" style="margin-top:8px">Connecteurs</button></div>
      <div class="panel"><div class="cap">Choses nommées par dossier</div>${bars(folders, Math.max(1, ...folders.map((f) => f.n)))}</div>
      <div class="panel"><div class="cap">Rang des valeurs écrites</div>${bars(standRows, Math.max(1, ...standRows.map((r) => r.n)))}</div>
      <div class="panel"><div class="cap">À trancher</div>${conflicts.length ? conflicts.slice(0, 6).map((e) => `<button class="lnk" data-entity="${esc(e.key)}" data-goto="faits"><span translate="no">${esc(e.label)}</span><span class="cap">${esc(e.folder)} <i class="adot"></i></span></button>`).join('') : '<div class="cap">Aucune contradiction.</div>'}</div>
      <div class="panel wide"><div class="cap">Dernière activité de l'agent</div>${recent.length ? recent.map((l) => `<div class="ev${l.who === 'warn' ? ' warn' : l.who === 'you' ? ' you' : ''}"><span class="mono t">${new Date(l.t).toLocaleTimeString(locale())}</span><span class="vb">${esc(l.verb)}</span><span class="tg">${esc(l.target)}</span><span class="cap mt">${esc(l.meta)}</span></div>`).join('') : `<div class="cap" style="padding:10px 0">${d.live ? 'Aucune session pour l\'instant.' : 'Simule un agent dans l\'onglet Flux pour voir ce panneau vivre.'}</div>`}</div>
    </div></div>`}`;
}
