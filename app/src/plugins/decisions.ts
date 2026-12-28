/** Registre de décisions : chaque décision (quoi, pourquoi, qui, quand, domaine, statut, ce qu'elle remplace). Un agent propose, l'humain confirme. Repérage simple des contradictions entre décisions actives. Pur sauf `mount3d`. */
import { registerPlugin, pk, type PlugCtx, type ToolOut, type Scene3 } from '../kit';
import { HUMAN } from '../project';
import { fold } from '../../../src/core/agent/search';
import { esc, clip, clipLong, list, day, raw, key, content, negated } from './pkText';
import { mountScene } from '../scenes3d';
import { clipLabel } from './label';
import type { SGraph, SPoint, SLink, SGuide, SText } from './pkScene';

export type DStatus = 'proposee' | 'active' | 'remplacee' | 'abandonnee';
export const DSTATUS: DStatus[] = ['proposee', 'active', 'remplacee', 'abandonnee'];
export const DLABEL: Record<DStatus, string> = { proposee: 'Proposée', active: 'Active', remplacee: 'Remplacée', abandonnee: 'Abandonnée' };
const DEN: Record<DStatus, string> = { proposee: 'proposed (waiting for the human)', active: 'active', remplacee: 'replaced', abandonnee: 'abandoned' };
export interface Decision { id: string; title: string; why: string; area: string; by: string; t: number; status: DStatus; replaces: string; replacedBy: string; alternatives: string[]; tags: string[]; source: string; weight: number; rejected: boolean; decidedAt: number }
export interface DecUi { area: string; pick: string; notice: string; form: boolean; replacing: string }
export interface DecState { decisions: Decision[]; dismissed: string[]; ui: DecUi }

const MAX_DEC = 2000, T_TITLE = 200, T_WHY = 2000, T_ITEM = 200;
const uiBlank = (): DecUi => ({ area: '', pick: '', notice: '', form: false, replacing: '' });
export const blankDecisions = (): DecState => ({ decisions: [], dismissed: [], ui: uiBlank() });
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isD = (v: unknown): v is DStatus => typeof v === 'string' && (DSTATUS as string[]).includes(v);
const nextId = (ds: Decision[]): string => `d${ds.reduce((m, d) => Math.max(m, Number(d.id.slice(1)) || 0), 0) + 1}`;
export const areaKey = (a: string): string => fold(a).replace(/\s+/g, ' ').trim();
const weightOf = (v: unknown): number => { const n = typeof v === 'number' ? v : ({ faible: 1, low: 1, normale: 2, normal: 2, medium: 2, forte: 3, high: 3 } as Record<string, number>)[fold(String(v ?? ''))] ?? 2; return Math.max(1, Math.min(3, Math.round(n) || 2)); };

/* ---------- lecture / écriture ---------- */
export function parseDecisions(text: string | null): DecState {
  const s = blankDecisions(); if (!text) return s;
  try {
    const j = JSON.parse(text) as unknown; const src = Array.isArray(j) ? j : arr(obj(j).decisions);
    for (const r0 of src) {
      const r = obj(r0); const id = clip(r.id, 12); const title = clip(r.title, T_TITLE);
      if (!/^d\d+$/.test(id) || !title || s.decisions.some((d) => d.id === id)) continue;
      s.decisions.push({ id, title, why: clipLong(r.why, T_WHY), area: clip(r.area, 60) || 'Général', by: clip(r.by, 40) || HUMAN, t: num(r.t), status: isD(r.status) ? r.status : 'proposee', replaces: clip(r.replaces, 12), replacedBy: clip(r.replacedBy, 12), alternatives: list(r.alternatives, 12, T_ITEM), tags: list(r.tags, 12, 40), source: clip(r.source, 300), weight: weightOf(r.weight), rejected: r.rejected === true, decidedAt: num(r.decidedAt) });
      if (s.decisions.length >= MAX_DEC) break;
    }
    const ids = new Set(s.decisions.map((d) => d.id));
    for (const d of s.decisions) { if (d.replaces === d.id || !ids.has(d.replaces)) d.replaces = ''; if (d.replacedBy === d.id || !ids.has(d.replacedBy)) d.replacedBy = ''; }
    if (!Array.isArray(j)) s.dismissed = list(obj(j).dismissed, 500, 30);
  } catch { /* fichier illisible : départ à vide */ }
  return s;
}
export const serializeDecisions = (s: DecState): string => JSON.stringify({ v: 1, decisions: s.decisions, dismissed: s.dismissed }, null, 1);

/* ---------- contradictions ---------- */
const GENERIC = new Set(['utiliser', 'use', 'using', 'faire', 'make', 'mettre', 'choisir', 'choose', 'passer', 'adopter', 'adopt', 'prendre', 'take', 'avoir', 'etre', 'be', 'have', 'decision', 'decide', 'decider', 'on', 'nous', 'we', 'tout', 'all', 'pour', 'for', 'the', 'and', 'with', 'to', 'of', 'in', 'a']);
const GEN = new Set([...GENERIC].map((w) => key(w)));
const PAIRS: [string, string][] = [['garder', 'supprimer'], ['ajouter', 'retirer'], ['ajouter', 'supprimer'], ['activer', 'desactiver'], ['autoriser', 'interdire'], ['accepter', 'refuser'], ['ouvrir', 'fermer'], ['public', 'prive'], ['local', 'cloud'], ['synchrone', 'asynchrone'], ['augmenter', 'reduire'], ['augmenter', 'baisser'], ['monter', 'baisser'], ['inclure', 'exclure'], ['centraliser', 'decentraliser'], ['manuel', 'automatique'], ['gratuit', 'payant'], ['mensuel', 'annuel'], ['interne', 'externe'], ['toujours', 'jamais'], ['obligatoire', 'facultatif'], ['oui', 'non'], ['enable', 'disable'], ['allow', 'forbid'], ['allow', 'deny'], ['keep', 'remove'], ['keep', 'drop'], ['add', 'remove'], ['open', 'close'], ['public', 'private'], ['sync', 'async'], ['increase', 'decrease'], ['include', 'exclude'], ['manual', 'automatic'], ['free', 'paid'], ['monthly', 'yearly'], ['internal', 'external'], ['always', 'never'], ['required', 'optional'], ['accept', 'reject'], ['online', 'offline'], ['en ligne', 'hors ligne']];
const ANT = new Map<string, Set<string>>();
for (const [a, b] of PAIRS) { const ka = key(a), kb = key(b); if (!ANT.has(ka)) ANT.set(ka, new Set()); if (!ANT.has(kb)) ANT.set(kb, new Set()); (ANT.get(ka) as Set<string>).add(kb); (ANT.get(kb) as Set<string>).add(ka); }
/** Mots porteurs d'un titre, sans les verbes passe-partout (« utiliser », « passer »). */
const core = (text: string): Set<string> => new Set(content(text).filter((w) => !GEN.has(w)));
const keysRaw = (text: string): Set<string> => new Set(raw(text).map(key));
const covers = (phrase: string, set: Set<string>): boolean => { const ws = [...core(phrase)]; return ws.length > 0 && ws.filter((w) => set.has(w)).length / ws.length >= 0.6; };
export interface Cand { title: string; why?: string; area?: string; alternatives?: string[]; replaces?: string; id?: string }
export interface Hit { d: Decision; level: 'conflit' | 'a-verifier'; reason: string }
/**
 * Une proposition (ou un texte) contredit-elle une décision ? Heuristique honnête, par mots, sans comprendre le sens :
 * 1. elle reprend une option que la décision avait écartée (ou écarte ce que la décision avait choisi) ;
 * 2. mêmes mots mais l'une est à la forme négative (« sans », « ne… pas », « never ») ;
 * 3. deux mots opposés (garder / supprimer, public / privé…) sur le même sujet ;
 * 4. même domaine, même sujet, choix différent (« Base : PostgreSQL » / « Base : SQLite ») : à vérifier.
 * Une décision qui en remplace explicitement une autre ne la contredit pas.
 */
export function conflictWith(c: Cand, d: Decision): Hit | null {
  if (c.id === d.id || (c.replaces && c.replaces === d.id) || (c.id && d.replaces === c.id)) return null;
  const ct = core(c.title), dt = core(d.title);
  const sameArea = !c.area || areaKey(c.area) === areaKey(d.area);
  for (const alt of d.alternatives) if (covers(alt, ct) && !negated(c.title)) return { d, level: 'conflit', reason: `« ${alt} » avait été écarté par ${d.id}` };
  for (const alt of c.alternatives ?? []) if (covers(alt, dt)) return { d, level: 'conflit', reason: `écarte « ${alt} », choisi par ${d.id}` };
  const shared = [...ct].filter((w) => dt.has(w)); const sim = shared.length / Math.max(1, Math.min(ct.size, dt.size));
  if (sim >= 0.5 && negated(c.title) !== negated(d.title)) return { d, level: 'conflit', reason: 'mêmes mots, mais l\'une est à la forme négative' };
  const ck = keysRaw(c.title), dk = keysRaw(d.title);
  const word = (t: string, k: string): string => raw(t).find((x) => key(x) === k) ?? k;
  for (const w of ck) for (const o of ANT.get(w) ?? []) if (dk.has(o) && !ck.has(o) && (shared.length > 0 || sameArea)) return { d, level: 'conflit', reason: `mots opposés sur le même sujet (${word(c.title, w)} / ${word(d.title, o)})` };
  if (sameArea && shared.length && sim >= 0.34) {
    if (sim === 1 && ct.size === dt.size) return { d, level: 'a-verifier', reason: 'semble déjà décidé (doublon ?)' };
    if ([...ct].some((w) => !dt.has(w)) && [...dt].some((w) => !ct.has(w))) return { d, level: 'a-verifier', reason: `même sujet (${shared.slice(0, 3).join(', ')}), choix différent ?` };
  }
  return null;
}
/** Décisions en vigueur (actives, et proposées si demandé) qui semblent contredites par `c`, les plus sûres d'abord. */
export function check(s: DecState, c: Cand, withProposed = false): Hit[] {
  const hits: Hit[] = [];
  for (const d of s.decisions) { if (d.status !== 'active' && !(withProposed && d.status === 'proposee')) continue; const h = conflictWith(c, d); if (h) hits.push(h); }
  return hits.sort((a, b) => (a.level === b.level ? b.d.t - a.d.t : a.level === 'conflit' ? -1 : 1));
}
const pairKey = (a: string, b: string): string => (Number(a.slice(1)) < Number(b.slice(1)) ? `${a}|${b}` : `${b}|${a}`);
/** Contradictions possibles entre décisions actives d'un même domaine (sauf celles que l'humain a écartées). */
export function contradictions(s: DecState): { a: Decision; b: Decision; level: Hit['level']; reason: string; key: string }[] {
  const act = s.decisions.filter((d) => d.status === 'active'); const out: { a: Decision; b: Decision; level: Hit['level']; reason: string; key: string }[] = [];
  for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
    const a = act[i], b = act[j]; if (areaKey(a.area) !== areaKey(b.area)) continue; const k = pairKey(a.id, b.id); if (s.dismissed.includes(k)) continue;
    const h = conflictWith({ ...a }, b) ?? conflictWith({ ...b }, a); if (h) out.push({ a, b, level: h.level, reason: h.reason, key: k });
  }
  return out;
}
/** Chaîne de remplacement d'une décision : des plus anciennes aux plus récentes. */
export function chain(s: DecState, d: Decision): Decision[] {
  const by = new Map(s.decisions.map((x) => [x.id, x])); const back: Decision[] = []; const seen = new Set([d.id]);
  for (let x = by.get(d.replaces); x && !seen.has(x.id); x = by.get(x.replaces)) { seen.add(x.id); back.unshift(x); }
  const fwd: Decision[] = []; for (let x = by.get(d.replacedBy); x && !seen.has(x.id); x = by.get(x.replacedBy)) { seen.add(x.id); fwd.push(x); }
  return [...back, d, ...fwd];
}
export const dependents = (s: DecState, d: Decision): number => s.decisions.filter((x) => x.replaces === d.id).length;
export const areas = (s: DecState): string[] => { const m = new Map<string, string>(); for (const d of s.decisions) if (!m.has(areaKey(d.area))) m.set(areaKey(d.area), d.area); return [...m.values()].sort((a, b) => a.localeCompare(b, 'fr')); };

/* ---------- changements ---------- */
export function confirm(s: DecState, id: string, now: number): boolean {
  const d = s.decisions.find((x) => x.id === id); if (!d || d.status !== 'proposee') return false;
  d.status = 'active'; d.decidedAt = now; const old = s.decisions.find((x) => x.id === d.replaces);
  if (old && (old.status === 'active' || old.status === 'proposee')) { old.status = 'remplacee'; old.replacedBy = d.id; }
  return true;
}
export function logHuman(s: DecState, f: Record<string, string>, now: number): Decision | string {
  const title = clip(f.title, T_TITLE); if (!title) return 'Écris la décision.';
  const d: Decision = { id: nextId(s.decisions), title, why: clipLong(f.why, T_WHY), area: clip(f.area, 60) || 'Général', by: HUMAN, t: now, status: 'proposee', replaces: s.decisions.some((x) => x.id === f.replaces) ? f.replaces : '', replacedBy: '', alternatives: list((f.alternatives ?? '').replace(/;/g, '\n'), 12, T_ITEM), tags: [], source: clip(f.source, 300), weight: weightOf(Number(f.weight) || 2), rejected: false, decidedAt: 0 };
  s.decisions.push(d); confirm(s, d.id, now); return d;
}

/* ---------- outils MCP ---------- */
const out = (text: string, isError = false, dirty = false): ToolOut => ({ text, isError, dirty });
export const DEC_TOOLS = ['decision_log', 'decision_list', 'decision_read', 'decision_check'];
const line = (d: Decision): string => `${d.id} · ${DEN[d.status]} · [${d.area}] ${d.title} — ${d.by}, ${day(d.t)}${d.replaces ? ` · replaces ${d.replaces}` : ''}${d.replacedBy ? ` · replaced by ${d.replacedBy}` : ''}`;
const hitLine = (h: Hit): string => `- ${h.level === 'conflit' ? 'LIKELY CONFLICT' : 'to check'} with ${h.d.id} [${h.d.area}] "${h.d.title}" (${DEN[h.d.status]}): ${h.reason}`;
export function handleDecisions(s: DecState, tool: string, args: Record<string, unknown>, client: string, now: number): ToolOut {
  const who = clip(client, 40) || 'agent';
  if (tool === 'decision_list') {
    const a = clip(args.area, 60), st = clip(args.status, 20).toLowerCase();
    const want: DStatus | '' = st ? (({ proposed: 'proposee', proposee: 'proposee', active: 'active', replaced: 'remplacee', remplacee: 'remplacee', abandoned: 'abandonnee', abandonnee: 'abandonnee' } as Record<string, DStatus>)[fold(st)] ?? '') : '';
    if (st && !want) return out('status must be one of: proposed, active, replaced, abandoned.', true);
    const ds = s.decisions.filter((d) => (!a || areaKey(d.area) === areaKey(a)) && (!want || d.status === want)).sort((x, y) => y.t - x.t);
    if (!ds.length) return out(s.decisions.length ? `No decision matches. Areas: ${areas(s).join(', ')}.` : 'No decision logged yet. Log one with decision_log (the human confirms it).');
    return out(ds.slice(0, 200).map(line).join('\n') + (ds.length > 200 ? `\n… ${ds.length - 200} more` : '') + `\nAreas: ${areas(s).join(', ')}. Before deciding something, call decision_check.`);
  }
  if (tool === 'decision_read') {
    const d = s.decisions.find((x) => x.id === clip(args.id, 12).toLowerCase()); if (!d) return out(`Unknown decision "${clip(args.id, 12)}". Use decision_list.`, true);
    const ch = chain(s, d); const hits = d.status === 'active' || d.status === 'proposee' ? check(s, d) : [];
    return out([line(d), d.why ? `Why: ${d.why}` : '', d.alternatives.length ? `Alternatives rejected: ${d.alternatives.join('; ')}` : '', d.source ? `Source note: ${d.source}` : '', d.status === 'proposee' ? 'Waiting for the human to confirm or reject it.' : '', d.rejected ? 'The human rejected this proposal.' : '', ch.length > 1 ? `Replacement chain (oldest first): ${ch.map((x) => `${x.id} (${DEN[x.status]})`).join(' -> ')}` : '', hits.length ? `Possible conflicts:\n${hits.map(hitLine).join('\n')}` : ''].filter(Boolean).join('\n'));
  }
  if (tool === 'decision_check') {
    const text = clip(args.text ?? args.title, T_WHY); if (!text) return out('Give the text of what you plan to decide or do.', true);
    const hits = check(s, { title: text, area: clip(args.area, 60) || undefined, alternatives: list(args.alternatives, 12, T_ITEM) }, true);
    const replaced = s.decisions.filter((d) => d.status === 'remplacee' && conflictWith({ title: text }, d) === null && covers(d.title, core(text)));
    return out([hits.length ? `${hits.length} active or proposed decision(s) may conflict:\n${hits.map(hitLine).join('\n')}\nIf you mean to change one of them, log your decision with replaces=<id>; the human confirms.` : 'No conflict found with active decisions.', replaced.length ? `Note: similar decisions were replaced before: ${replaced.map((d) => `${d.id} -> ${chain(s, d).at(-1)?.id}`).join(', ')}.` : '', 'Word-based check: it can miss conflicts written with different words, and flag false ones. Read the decisions it cites.'].filter(Boolean).join('\n'));
  }
  if (tool === 'decision_log') {
    const title = clip(args.title, T_TITLE); if (!title) return out('Give a title: the decision in one sentence.', true);
    const rep = clip(args.replaces, 12).toLowerCase(); const old = rep ? s.decisions.find((x) => x.id === rep) : undefined;
    if (rep && !old) return out(`Unknown decision to replace "${rep}".`, true);
    if (old && old.status !== 'active') return out(`${old.id} is ${DEN[old.status]}: only an active decision can be replaced.`, true);
    if (s.decisions.length >= MAX_DEC) return out('The decision log is full.', true);
    const d: Decision = { id: nextId(s.decisions), title, why: clipLong(args.why, T_WHY), area: clip(args.area, 60) || 'Général', by: who, t: now, status: 'proposee', replaces: old?.id ?? '', replacedBy: '', alternatives: list(args.alternatives, 12, T_ITEM), tags: list(args.tags, 12, 40), source: clip(args.source, 300), weight: weightOf(args.importance), rejected: false, decidedAt: 0 };
    const hits = check(s, d);
    s.decisions.push(d);
    return out([`Logged ${d.id} as PROPOSED: the human must confirm it in Vaultimate before it counts.`, hits.length ? `It may conflict with:\n${hits.map(hitLine).join('\n')}\nIf yours should replace one, log it again with replaces=<id> (and say so to the human).` : 'No conflict found with active decisions.'].join('\n'), false, true);
  }
  return out(`Unknown tool ${tool}.`, true);
}

/* ---------- actions de l'interface (humain) ---------- */
const form = (input: string): Record<string, string> => { try { const o = JSON.parse(input) as unknown; return o && typeof o === 'object' ? o as Record<string, string> : {}; } catch { return {}; } };
export function actDecisions(s: DecState, action: string, arg: string, now: number, input: string): boolean {
  const f = form(input); const d = s.decisions.find((x) => x.id === arg); s.ui.notice = '';
  switch (action) {
    case 'area': s.ui.area = arg; return false;
    case 'pick': s.ui.pick = arg; return false;
    case 'form': s.ui.form = !s.ui.form; s.ui.replacing = ''; return false;
    case 'replace-ask': if (!d || d.status !== 'active') return false; s.ui.form = true; s.ui.replacing = d.id; return false;
    case 'log': { const hits = check(s, { title: clip(f.title, T_TITLE), area: clip(f.area, 60) || 'Général', replaces: f.replaces }); const r = logHuman(s, f, now); if (typeof r === 'string') { s.ui.notice = r; return false; } s.ui.form = false; s.ui.replacing = ''; s.ui.pick = r.id; if (hits.length) s.ui.notice = `Enregistrée. Attention : elle semble contredire ${hits.map((h) => `${h.d.id} « ${clipLabel(h.d.title, 40)} »`).join(', ')}. Remplace ou abandonne l'une des deux si besoin.`; return true; }
    case 'confirm': return confirm(s, arg, now);
    case 'reject': if (!d || d.status !== 'proposee') return false; d.status = 'abandonnee'; d.rejected = true; d.decidedAt = now; return true;
    case 'abandon': if (!d || d.status !== 'active') return false; d.status = 'abandonnee'; d.decidedAt = now; return true;
    case 'dismiss': if (!/^d\d+\|d\d+$/.test(arg) || s.dismissed.includes(arg)) return false; s.dismissed.push(arg); return true;
  }
  return false;
}

/* ---------- vue 2D ---------- */
const P = 'decisions';
function hitsHtml(hs: Hit[]): string { return hs.length ? `<div class="pk-dec-hits">${hs.map((h) => `<div class="${h.level === 'conflit' ? 'bad' : 'warn'}">${h.level === 'conflit' ? '<i class="adot"></i>Contredit' : '? À vérifier avec'} ${esc(h.d.id)} « ${esc(clipLabel(h.d.title, 60))} » : ${esc(h.reason)}</div>`).join('')}</div>` : ''; }
function proposalCard(s: DecState, d: Decision): string {
  const old = s.decisions.find((x) => x.id === d.replaces);
  return `<div class="pk-dec-prop"><div class="pk-dec-ph"><span class="badge pk-dec-b-proposee">Proposée</span><span class="cap">${esc(d.by)} · ${esc(d.area)} · ${day(d.t)}</span></div>
    <div class="pk-dec-pt" translate="no">${esc(d.title)}</div>${d.why ? `<div class="pk-dec-why">${esc(d.why)}</div>` : ''}
    ${d.alternatives.length ? `<div class="pk-dec-alt"><span class="cap">Écarté :</span> ${d.alternatives.map(esc).join(' · ')}</div>` : ''}
    ${d.source ? `<div class="cap">Note source : <button class="proof" data-note="${esc(d.source)}" data-line="0" title="Ouvrir la note source">${esc(d.source)}</button></div>` : ''}
    ${old ? `<div class="pk-dec-rep">Remplacerait <b>${esc(old.id)}</b> « ${esc(old.title)} »</div>` : ''}${hitsHtml(check(s, d))}
    <div class="btns"><button class="btn fill" ${pk(P, 'confirm', d.id)}>Confirmer</button><button class="btn" ${pk(P, 'reject', d.id)}>Refuser</button></div></div>`;
}
function formHtml(s: DecState): string {
  const rep = s.decisions.find((x) => x.id === s.ui.replacing); const all = areas(s);
  const actives = s.decisions.filter((x) => x.status === 'active');
  return `<section class="panel pk-dec-form" data-pk-form><div class="cap">${rep ? `Nouvelle décision qui remplace ${esc(rep.id)} « ${esc(clipLabel(rep.title, 60))} »` : 'Noter une décision'}</div>
    <input class="inp" name="title" maxlength="200" placeholder="La décision, en une phrase (ex. : Paiement par Stripe uniquement)">
    <textarea class="inp" name="why" rows="2" maxlength="2000" placeholder="Pourquoi ?"></textarea>
    <div class="pk-dec-frow"><label><span class="cap">Domaine</span><input class="inp" name="area" maxlength="60" list="pk-dec-areas" value="${esc(rep?.area ?? (s.ui.area || ''))}" placeholder="ex. : Paiement"></label>
    <label><span class="cap">Remplace</span><select class="inp" name="replaces"><option value="">(rien)</option>${actives.map((x) => `<option value="${esc(x.id)}"${x.id === rep?.id ? ' selected' : ''}>${esc(x.id)} · ${esc(clipLabel(x.title, 40))}</option>`).join('')}</select></label>
    <label><span class="cap">Importance</span><select class="inp" name="weight"><option value="1">Faible</option><option value="2" selected>Normale</option><option value="3">Forte</option></select></label></div>
    <input class="inp" name="alternatives" maxlength="600" placeholder="Options écartées, séparées par ; (facultatif)">
    <datalist id="pk-dec-areas">${all.map((a) => `<option value="${esc(a)}">`).join('')}</datalist>
    <div class="btns"><button class="btn fill" ${pk(P, 'log')}>Enregistrer</button><button class="btn" ${pk(P, 'form')}>Annuler</button></div></section>`;
}
function rowHtml(s: DecState, d: Decision, flagged: Set<string>): string {
  const by = s.decisions.find((x) => x.id === d.replacedBy), rep = s.decisions.find((x) => x.id === d.replaces);
  return `<div class="pk-dec-row st-${d.status}${flagged.has(d.id) ? ' pk-dec-flag' : ''}"><span class="pk-dec-date">${day(d.t)}</span><span class="pk-dec-main"><span class="pk-dec-title" translate="no">${esc(d.title)}</span>${d.why ? `<span class="pk-dec-why">${esc(clipLabel(d.why, 140))}</span>` : ''}${rep ? `<span class="pk-dec-link">remplace ${esc(rep.id)} « ${esc(clipLabel(rep.title, 40))} »</span>` : ''}${by ? `<span class="pk-dec-link">→ remplacée par ${esc(by.id)} « ${esc(clipLabel(by.title, 40))} »</span>` : ''}${d.source ? `<span class="pk-dec-link">source : <button class="proof" data-note="${esc(d.source)}" data-line="0" title="Ouvrir la note source">${esc(d.source)}</button></span>` : ''}</span>
    <span class="pk-dec-meta"><span class="badge pk-dec-b-${d.status}">${d.rejected ? 'Refusée' : DLABEL[d.status]}</span><span class="cap">${esc(d.id)} · ${esc(d.by)}</span>${d.status === 'active' ? `<span class="pk-dec-acts"><button class="pk-dec-lk" ${pk(P, 'replace-ask', d.id)}>remplacer</button><button class="pk-dec-lk" ${pk(P, 'abandon', d.id)}>abandonner</button></span>` : ''}</span></div>`;
}
export function decView2d(s: DecState): string {
  const props = s.decisions.filter((d) => d.status === 'proposee').sort((a, b) => a.t - b.t); const cons = contradictions(s); const act = s.decisions.filter((d) => d.status === 'active').length;
  const flagged = new Set(cons.flatMap((c) => [c.a.id, c.b.id]));
  const stats = `<div class="pk-dec-stats"><span><b>${act}</b> active${act > 1 ? 's' : ''}</span><span class="${props.length ? 'o' : ''}"><b>${props.length}</b> à confirmer</span><span class="${cons.length ? 'r' : ''}"><b>${cons.length}</b> contradiction${cons.length > 1 ? 's' : ''} possible${cons.length > 1 ? 's' : ''}</span><span class="pk-dec-sp"></span><button class="btn${s.ui.form ? '' : ' fill'}" ${pk(P, 'form')}>${s.ui.form ? 'Fermer' : '+ Noter une décision'}</button></div>`;
  const strip = props.length ? `<section class="pk-dec-confirm"><div class="cap">À confirmer · proposées par les agents</div>${props.map((d) => proposalCard(s, d)).join('')}</section>` : '';
  const alerts = cons.length ? `<section class="pk-dec-alerts">${cons.map((c) => `<div class="pk-dec-alert ${c.level}"><div><b>${c.level === 'conflit' ? '<i class="adot"></i>Contradiction possible' : '? À vérifier'}</b> · ${esc(c.a.area)} — ${esc(c.reason)}</div><div class="pk-dec-pair"><span>${esc(c.a.id)} « ${esc(c.a.title)} »</span><span>${esc(c.b.id)} « ${esc(c.b.title)} »</span></div><div class="btns"><button class="pk-dec-lk" ${pk(P, 'abandon', c.a.id)}>abandonner ${esc(c.a.id)}</button><button class="pk-dec-lk" ${pk(P, 'abandon', c.b.id)}>abandonner ${esc(c.b.id)}</button><button class="pk-dec-lk" ${pk(P, 'dismiss', c.key)}>pas de conflit</button></div></div>`).join('')}</section>` : '';
  if (!s.decisions.length) return `<div class="pk-dec">${stats}${s.ui.form ? formHtml(s) : ''}<div class="pk-dec-hero"><div class="h1">Garde la trace de ce qui a été décidé.</div><p>Chaque décision : quoi, pourquoi, qui, quand. Les agents proposent les leurs (tu confirmes) et vérifient avant d'agir qu'ils ne contredisent pas une décision en vigueur.</p></div></div>`;
  const all = areas(s); const filt = s.ui.area && all.some((a) => areaKey(a) === areaKey(s.ui.area)) ? s.ui.area : '';
  const chips = `<div class="pk-dec-chips"><button class="pk-dec-chip${filt ? '' : ' on'}" ${pk(P, 'area', '')}>Tous · ${s.decisions.length}</button>${all.map((a) => `<button class="pk-dec-chip${areaKey(a) === areaKey(filt) ? ' on' : ''}" ${pk(P, 'area', a)}>${esc(a)} · ${s.decisions.filter((d) => areaKey(d.area) === areaKey(a)).length}</button>`).join('')}</div>`;
  const groups = all.filter((a) => !filt || areaKey(a) === areaKey(filt)).map((a) => { const ds = s.decisions.filter((d) => areaKey(d.area) === areaKey(a) && d.status !== 'proposee').sort((x, y) => y.t - x.t); return ds.length ? `<section class="pk-dec-group"><div class="pk-dec-gh"><span>${esc(a)}</span><span class="cap">${ds.filter((d) => d.status === 'active').length} active(s)</span></div>${ds.map((d) => rowHtml(s, d, flagged)).join('')}</section>` : ''; }).join('');
  const note = `<div class="pk-dec-note">Les contradictions sont repérées par les mots, pas par le sens : relis toujours.</div>`;
  return `<div class="pk-dec">${stats}${s.ui.notice ? `<div class="err"><i class="adot"></i>${esc(s.ui.notice)}</div>` : ''}${s.ui.form ? formHtml(s) : ''}${strip}${alerts}${chips}${groups}${note}</div>`;
}

/* ---------- vue 3D ---------- */
const DCOL: Record<DStatus, number> = { active: 0xf2f2f2, proposee: 0xff8a1f, remplacee: 0x6a6a6a, abandonnee: 0x3c3c3c };
/** Positions 3D : x = temps (ordre des dates, écart minimal garanti), z = couloir du domaine, y = importance + nombre de décisions qui en dépendent. */
const LANE = 7;
/** Étiquette au-dessus (une décision sur deux dans chaque couloir) pour éviter les chevauchements. */
const flip = new Map<string, boolean>();
export function decLayout(s: DecState): Map<string, { x: number; y: number; z: number }> {
  const ds = [...s.decisions].sort((a, b) => a.t - b.t || Number(a.id.slice(1)) - Number(b.id.slice(1))); const lanes = areas(s).map(areaKey);
  const m = new Map<string, { x: number; y: number; z: number }>(); if (!ds.length) return m;
  const t0 = ds[0].t, span = Math.max(1, ds[ds.length - 1].t - t0), W = Math.max(14, ds.length * 2); const lastX = new Map<number, number>(), lastN = new Map<number, number>();
  for (const d of ds) { const z = lanes.indexOf(areaKey(d.area)); flip.set(d.id, ((lastN.get(z) ?? 0) % 2) === 1); lastN.set(z, (lastN.get(z) ?? 0) + 1); let x = ((d.t - t0) / span) * W; x = Math.max(x, (lastX.get(z) ?? -Infinity) + 3.2); lastX.set(z, x); m.set(d.id, { x, y: d.weight * 1.5 + dependents(s, d) * 0.9, z: z * LANE }); }
  const xs = [...m.values()].map((p) => p.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2, zm = ((lanes.length - 1) * LANE) / 2;
  for (const p of m.values()) { p.x -= mid; p.z -= zm; }
  return m;
}
export function decGraph(s: DecState): SGraph {
  const pos = decLayout(s); const cons = contradictions(s); const red = new Set(cons.filter((c) => c.level === 'conflit').flatMap((c) => [c.a.id, c.b.id])), org = new Set(cons.filter((c) => c.level !== 'conflit').flatMap((c) => [c.a.id, c.b.id]));
  for (const d of s.decisions) if (d.status === 'proposee' && check(s, d).length) org.add(d.id);
  const pts: SPoint[] = [], links: SLink[] = [], guides: SGuide[] = [], texts: SText[] = [];
  for (const d of s.decisions) { const p = pos.get(d.id); if (!p) continue; const alert = red.has(d.id) ? 0xff3b30 : org.has(d.id) ? 0xff8a1f : 0; pts.push({ id: d.id, label: clipLabel(d.title, 18), sub: d.id, ...p, color: alert || DCOL[d.status], size: 0.32 + d.weight * 0.13, pulse: !!alert, quiet: d.status === 'remplacee' || d.status === 'abandonnee', up: flip.get(d.id) === true }); guides.push({ pts: [[p.x, 0, p.z], [p.x, p.y, p.z]], color: 0x555555, opacity: 0.5 }); }
  for (const d of s.decisions) if (d.replaces && pos.has(d.replaces)) links.push({ from: d.replaces, to: d.id, color: 0xbdbdbd, opacity: 0.9 });
  for (const c of cons) links.push({ from: c.a.id, to: c.b.id, color: c.level === 'conflit' ? 0xff3b30 : 0xff8a1f });
  const xs = [...pos.values()].map((p) => p.x), x0 = Math.min(0, ...xs) - 2, x1 = Math.max(0, ...xs) + 2; const zs = new Map<string, number>();
  for (const d of s.decisions) { const p = pos.get(d.id); if (p) zs.set(areaKey(d.area), p.z); }
  areas(s).forEach((a) => { const z = zs.get(areaKey(a)) ?? 0; guides.push({ pts: [[x0, 0, z], [x1, 0, z]], color: 0x8a8a8a, opacity: 0.45 }); texts.push({ text: a.toUpperCase(), x: x0 - 2.5, y: 0, z, color: '#bdbdbd' }); });
  const ds = [...s.decisions].sort((a, b) => a.t - b.t); const zFront = Math.max(0, ...[...zs.values()]) + 2.4;
  if (ds.length) { guides.push({ pts: [[x0, 0, zFront], [x1, 0, zFront]], color: 0x5a5a5a, opacity: 0.5 }); const first = ds[0], last = ds[ds.length - 1]; texts.push({ text: day(first.t), x: (pos.get(first.id) as { x: number }).x, y: -0.6, z: zFront }); if (last !== first) texts.push({ text: `${day(last.t)} →`, x: (pos.get(last.id) as { x: number }).x, y: -0.6, z: zFront }); }
  return { points: pts, links, guides, texts, view: { yaw: 0.06, pitch: 0.95 } };
}
function detail(s: DecState, id: string): string {
  const d = s.decisions.find((x) => x.id === id);
  if (!d) { const props = s.decisions.filter((x) => x.status === 'proposee').length, cons = contradictions(s).length; return `<div class="cap">Vue d'ensemble</div><div class="pk-dec-dt">${s.decisions.length} décisions · ${areas(s).length} domaines</div><div>${props ? `<b class="o">${props} à confirmer</b> (orange). ` : ''}${cons ? `<b class="r">${cons} contradiction(s) possible(s)</b> (rouge, pulsation).` : 'Aucune contradiction repérée.'}</div><div class="cap">Gauche → droite : le temps. Un couloir par domaine. Hauteur : importance et décisions qui en découlent. Traits gris : « remplace ».</div>`; }
  const ch = chain(s, d); const hits = d.status === 'active' || d.status === 'proposee' ? check(s, d) : [];
  const acts = d.status === 'proposee' ? `<button class="btn fill" ${pk(P, 'confirm', d.id)}>Confirmer</button><button class="btn" ${pk(P, 'reject', d.id)}>Refuser</button>` : d.status === 'active' ? `<button class="btn" ${pk(P, 'replace-ask', d.id)}>Remplacer</button><button class="btn" ${pk(P, 'abandon', d.id)}>Abandonner</button>` : '';
  return `<div class="pk-dec-ph"><span class="badge pk-dec-b-${d.status}">${d.rejected ? 'Refusée' : DLABEL[d.status]}</span><span class="cap">${esc(d.id)} · ${esc(d.area)}</span></div><div class="pk-dec-dt" translate="no">${esc(d.title)}</div>${d.why ? `<div class="pk-dec-why">${esc(d.why)}</div>` : ''}<div class="cap">${esc(d.by)} · ${day(d.t)}</div>
    ${d.alternatives.length ? `<div class="pk-dec-alt"><span class="cap">Écarté :</span> ${d.alternatives.map(esc).join(' · ')}</div>` : ''}${d.source ? `<div class="cap">Note : <button class="proof" data-note="${esc(d.source)}" data-line="0" title="Ouvrir la note source">${esc(d.source)}</button></div>` : ''}
    ${ch.length > 1 ? `<div class="cap">Chaîne</div><div class="pk-dec-chain">${ch.map((x) => `<button class="pk-dec-lk${x.id === d.id ? ' on' : ''}" ${pk(P, 'pick', x.id)}>${esc(x.id)}</button>`).join(' → ')}</div>` : ''}${hitsHtml(hits)}${acts ? `<div class="btns">${acts}</div>` : ''}`;
}
export function decView3d(s: DecState): string {
  const leg = `<div class="pk-brief-leg"><span><i style="background:#f2f2f2"></i>active</span><span><i style="background:#ff8a1f"></i>à confirmer / à vérifier</span><span><i style="background:#ff3b30"></i>contradiction</span><span><i style="background:#6a6a6a"></i>remplacée</span></div>`;
  return `<div class="pk-dec">${s.ui.form ? formHtml(s) : ''}<div class="pk-brief-3d"><div class="pk-brief-stage"><div id="pk3d" class="pk3d"></div></div><aside class="panel pk-brief-side">${detail(s, s.ui.pick)}<div class="pk-brief-help cap">Clic = zoom et détail · glisser = tourner · molette = zoom · double-clic = vue d'ensemble</div>${leg}</aside></div></div>`;
}
export function mountDecisions(host: HTMLElement, s0: DecState, act: (a: string, arg: string) => void): Scene3 {
  let s = s0; const h = mountScene(host, decGraph(s), (id) => act('pick', id), () => s.ui.pick, 270);
  return { update(n) { s = n as DecState; h.set(decGraph(s)); }, dispose() { h.dispose(); } };
}

registerPlugin<DecState>({
  id: 'decisions', label: 'Décisions', env: 'ia-rapports', store: 'decisions.json',
  about: 'Ce qui a été décidé, et pourquoi',
  blank: blankDecisions, parse: parseDecisions, serialize: serializeDecisions, tools: DEC_TOOLS,
  handle: handleDecisions,
  view2d: (s: DecState, _ctx: PlugCtx) => decView2d(s),
  view3d: (s: DecState) => decView3d(s),
  mount3d: (host, s, act) => mountDecisions(host, s, act),
  action: actDecisions,
});
