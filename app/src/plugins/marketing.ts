/** Plugin « Contenu et marketing » : vidéos courtes (TikTok, Reels, Shorts). Les agents proposent des idées, scripts et chiffres ; l'humain valide, programme et publie.
 *  Modèle pur (sans DOM) : données, outils MCP, rapport, cadence, disposition 3D et vue 2D. La scène three.js est dans marketingScene.ts. */
import { registerPlugin, pk, type PlugCtx, type ToolOut } from '../kit';
import { HUMAN, safeClient, agentName } from '../project';
import { mountMarketing } from '../scenes3d';
import { editStats, parseSnap, snapText, type Snap } from '../editLink';
import { draftText, parseDraft, prepareDraft, type Draft } from '../publication';
import { PROFILES } from '../networks';

export type MStatus = 'proposé' | 'idée' | 'script' | 'tourné' | 'monté' | 'programmé' | 'publié' | 'abandonné';
export const STATUSES: MStatus[] = ['proposé', 'idée', 'script', 'tourné', 'monté', 'programmé', 'publié', 'abandonné'];
/** Colonnes du tableau (les propositions ont leur bandeau « À valider », les abandons sont repliés). */
export const BOARD: MStatus[] = ['idée', 'script', 'tourné', 'monté', 'programmé', 'publié'];
export const STATUS_LABEL: Record<MStatus, string> = { proposé: 'À valider', idée: 'Idée', script: 'Script', tourné: 'Tourné', monté: 'Monté', programmé: 'Programmé', publié: 'Publié', abandonné: 'Abandonné' };
/** Statuts que seul l'humain peut poser (un agent ne publie ni ne programme jamais, et n'accepte pas une idée). */
export const HUMAN_ONLY: MStatus[] = ['programmé', 'publié'];
export const AGENT_STAGES: MStatus[] = ['idée', 'script', 'tourné', 'monté', 'abandonné'];
export type Platform = 'tiktok' | 'reels' | 'shorts' | 'autre';
export const PLATFORMS: Platform[] = ['tiktok', 'reels', 'shorts', 'autre'];
export const PLATFORM_LABEL: Record<Platform, string> = { tiktok: 'TikTok', reels: 'Reels', shorts: 'Shorts', autre: 'Autre' };
export const PLATFORM_BADGE: Record<Platform, string> = { tiktok: 'TT', reels: 'IG', shorts: 'YT', autre: '+' };
export type Format = 'face-camera' | 'ecran' | 'montage' | 'tendance' | 'carrousel' | 'autre';
export const FORMATS: Format[] = ['face-camera', 'ecran', 'montage', 'tendance', 'carrousel', 'autre'];
export const FORMAT_LABEL: Record<Format, string> = { 'face-camera': 'Face caméra', ecran: 'Capture d\'écran', montage: 'Montage', tendance: 'Tendance', carrousel: 'Carrousel', autre: 'Autre' };
const FORMAT_ALIAS: Record<string, Format> = { 'talking-head': 'face-camera', 'face-cam': 'face-camera', facecam: 'face-camera', 'screen-recording': 'ecran', screen: 'ecran', 'screencast': 'ecran', edit: 'montage', trend: 'tendance', carousel: 'carrousel', other: 'autre' };
const PLATFORM_ALIAS: Record<string, Platform> = { tiktok: 'tiktok', tt: 'tiktok', reels: 'reels', reel: 'reels', instagram: 'reels', ig: 'reels', shorts: 'shorts', short: 'shorts', youtube: 'shorts', yt: 'shorts', autre: 'autre', other: 'autre', linkedin: 'autre', x: 'autre' };
export const METRICS = ['views', 'likes', 'comments', 'shares', 'saves', 'follows'] as const;
export type MetricKey = (typeof METRICS)[number];
export const METRIC_LABEL: Record<MetricKey, string> = { views: 'Vues', likes: 'J\'aime', comments: 'Commentaires', shares: 'Partages', saves: 'Enreg.', follows: 'Abonnés' };
export type Metrics = Record<MetricKey, number>;

export interface Campaign { id: string; name: string; goal: string; audience: string; message: string; by: string; created: number }
export interface Piece {
  id: string; title: string; hook: string; format: Format; platforms: Platform[]; script: string; shots: string[]; status: MStatus;
  planned: string; published: string; link: string; metrics: Metrics | null; metricsBy: string; notes: string; campaign: string; montage: string; snap: Snap | null; style: string; pub: Draft | null;
  by: string; acceptedBy: string; request: string; created: number; updated: number;
}
export interface IdeaRequest { id: string; text: string; by: string; t: number; done: boolean; answers: number }
export interface MktUi { sel: string; cmp: boolean; all: boolean }
/** Niveau de confiance d'un style (lot D). Seul l'humain le change (clic dans la fiche) ; il ne donne jamais le droit de publier. */
export type Level = 'un_par_un' | 'lot' | 'exceptions';
export const LEVELS: Level[] = ['un_par_un', 'lot', 'exceptions'];
export const LEVEL_LABEL: Record<Level, string> = { un_par_un: 'Un par un', lot: 'Lot à valider d\'un coup', exceptions: 'Seulement les exceptions' };
export const levelOf = (v: unknown): Level | null => (LEVELS as string[]).includes(String(v)) ? (String(v) as Level) : null;
export interface MktState { campaigns: Campaign[]; pieces: Piece[]; requests: IdeaRequest[]; levels: Record<string, Level>; ui: MktUi }

const MAX_PIECES = 1000, MAX_CAMPAIGNS = 60, MAX_REQ = 200, MAX_TITLE = 160, MAX_HOOK = 220, MAX_SCRIPT = 8000, MAX_NOTES = 4000, MAX_SHOTS = 40;
export const blank = (): MktState => ({ campaigns: [], pieces: [], requests: [], levels: {}, ui: { sel: '', cmp: false, all: false } });
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\r/g, '').trim().slice(0, n) : '');
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const date = (v: unknown): string => (isDate(v) ? v : '');
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const DAY = 86400000;
export const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10);
export const dayNum = (d: string): number => Math.floor(Date.parse(d + 'T00:00:00Z') / DAY);
export const addDays = (d: string, n: number): string => dayOf(Date.parse(d + 'T00:00:00Z') + n * DAY);
export const formatOf = (v: unknown): Format | null => { const k = String(v ?? '').trim().toLowerCase(); return (FORMATS as string[]).includes(k) ? (k as Format) : FORMAT_ALIAS[k] ?? null; };
export const platformOf = (v: unknown): Platform | null => PLATFORM_ALIAS[String(v ?? '').trim().toLowerCase()] ?? null;
const platformsOf = (v: unknown): Platform[] => { const a = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : []; const out: Platform[] = []; for (const x of a) { const p = platformOf(x); if (p && !out.includes(p)) out.push(p); } return out; };
const statusOf = (v: unknown): MStatus | null => { const k = String(v ?? '').trim().toLowerCase(); const en: Record<string, MStatus> = { proposed: 'proposé', idea: 'idée', idee: 'idée', scripted: 'script', shot: 'tourné', filmed: 'tourné', tourne: 'tourné', edited: 'monté', monte: 'monté', scheduled: 'programmé', programme: 'programmé', published: 'publié', publie: 'publié', abandoned: 'abandonné', dropped: 'abandonné', abandonne: 'abandonné' }; return (STATUSES as string[]).includes(k) ? (k as MStatus) : en[k] ?? null; };
const num = (v: unknown): number | null => { const n = typeof v === 'string' ? Number(v.replace(/[\s ]/g, '').replace(',', '.')) : typeof v === 'number' ? v : NaN; return Number.isFinite(n) && n >= 0 && n <= 1e11 ? Math.round(n) : null; };
const metricsOf = (v: unknown): Metrics | null => { if (!v || typeof v !== 'object') return null; const r = v as Record<string, unknown>; const m = {} as Metrics; let any = false; for (const k of METRICS) { const n = num(r[k]); m[k] = n ?? 0; if (n !== null) any = true; } return any ? m : null; };
export const styleOf = (v: unknown): string => clip(v, 40).replace(/[^\p{L}\p{N} _.'’+-]/gu, '').trim();
let seq = 0;
const newId = (p: string, now: number): string => `${p}${now.toString(36).slice(-5)}${(seq++).toString(36)}`;

/* ---------- lecture / écriture ---------- */
export function parse(text: string | null): MktState {
  const s = blank(); if (!text) return s;
  let raw: Record<string, unknown>; try { const j = JSON.parse(text) as unknown; if (!j || typeof j !== 'object') return s; raw = j as Record<string, unknown>; } catch { return s; }
  const ids = new Set<string>();
  if (Array.isArray(raw.campaigns)) for (const c of raw.campaigns as Record<string, unknown>[]) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string') continue; const name = clip(c.name, 80); if (!name || ids.has(c.id)) continue; ids.add(c.id);
    s.campaigns.push({ id: c.id.slice(0, 40), name, goal: clip(c.goal, 400), audience: clip(c.audience, 400), message: clip(c.message, 400), by: clip(c.by, 40) || HUMAN, created: Number(c.created) || 0 });
    if (s.campaigns.length >= MAX_CAMPAIGNS) break;
  }
  if (Array.isArray(raw.pieces)) for (const r of raw.pieces as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || ids.has(r.id)) continue;
    const hook = clip(r.hook, MAX_HOOK), title = clip(r.title, MAX_TITLE) || hook.slice(0, MAX_TITLE); if (!title) continue;
    const st = statusOf(r.status) ?? 'idée'; ids.add(r.id);
    s.pieces.push({ id: r.id.slice(0, 40), title, hook, format: formatOf(r.format) ?? 'autre', platforms: platformsOf(r.platforms), script: clip(r.script, MAX_SCRIPT), shots: Array.isArray(r.shots) ? (r.shots as unknown[]).map((x) => clip(x, 300)).filter(Boolean).slice(0, MAX_SHOTS) : [], status: st,
      planned: date(r.planned), published: date(r.published), link: safeLink(r.link), metrics: metricsOf(r.metrics), metricsBy: clip(r.metricsBy, 40), notes: clip(r.notes, MAX_NOTES), campaign: clip(r.campaign, 40), montage: clip(r.montage, 120), snap: parseSnap(r.snap), style: styleOf(r.style), pub: parseDraft(r.pub),
      by: clip(r.by, 40) || HUMAN, acceptedBy: clip(r.acceptedBy, 40), request: clip(r.request, 40), created: Number(r.created) || 0, updated: Number(r.updated) || 0 });
    if (s.pieces.length >= MAX_PIECES) break;
  }
  if (Array.isArray(raw.requests)) for (const q of raw.requests as Record<string, unknown>[]) {
    if (!q || typeof q !== 'object' || typeof q.id !== 'string') continue; const t = clip(q.text, 600); if (!t) continue;
    s.requests.push({ id: q.id.slice(0, 40), text: t, by: clip(q.by, 40) || HUMAN, t: Number(q.t) || 0, done: q.done === true, answers: Math.max(0, Math.floor(Number(q.answers) || 0)) });
  }
  s.requests = s.requests.slice(-MAX_REQ);
  if (raw.levels && typeof raw.levels === 'object') for (const [k, v] of Object.entries(raw.levels as Record<string, unknown>).slice(0, 100)) { const n = styleOf(k), lv = levelOf(v); if (n && lv) s.levels[n] = lv; }
  return s;
}
const canonPiece = (p: Piece): Piece => ({ id: p.id, title: p.title, hook: p.hook, format: p.format, platforms: p.platforms, script: p.script, shots: p.shots, status: p.status, planned: p.planned, published: p.published, link: p.link, metrics: p.metrics ? Object.fromEntries(METRICS.map((k) => [k, (p.metrics as Metrics)[k]])) as Metrics : null, metricsBy: p.metricsBy, notes: p.notes, campaign: p.campaign, montage: p.montage, snap: p.snap, style: p.style, pub: p.pub, by: p.by, acceptedBy: p.acceptedBy, request: p.request, created: p.created, updated: p.updated });
/** Écriture stable : ordre des clés fixe, l'état d'interface (sélection, comparaison) n'est jamais enregistré. */
export const serialize = (s: MktState): string => JSON.stringify({ v: 1, campaigns: s.campaigns.map((c) => ({ id: c.id, name: c.name, goal: c.goal, audience: c.audience, message: c.message, by: c.by, created: c.created })), pieces: s.pieces.map(canonPiece), requests: s.requests.map((r) => ({ id: r.id, text: r.text, by: r.by, t: r.t, done: r.done, answers: r.answers })), levels: Object.fromEntries(Object.entries(s.levels).sort(([a], [b]) => a.localeCompare(b))) }, null, 1);
function safeLink(v: unknown): string { const l = clip(v, 500); return /^https?:\/\/[^\s"'<>]+$/i.test(l) ? l : ''; }

/* ---------- logique pure ---------- */
export const views = (p: Piece): number => p.metrics?.views ?? 0;
export const engagement = (p: Piece): number => { const m = p.metrics; if (!m || !m.views) return 0; return (m.likes + m.comments + m.shares + m.saves) / m.views; };
/** Date sur l'axe du temps : publication, sinon date prévue. */
export const whenOf = (p: Piece): string => (p.status === 'publié' ? p.published || p.planned : p.planned);
export type HookType = 'question' | 'pov' | 'tuto' | 'contre-pied' | 'chiffre' | 'histoire' | 'affirmation';
export const HOOK_LABEL: Record<HookType, string> = { question: 'Question', pov: 'POV', tuto: 'Tuto / astuce', 'contre-pied': 'Contre-pied', chiffre: 'Chiffre', histoire: 'Histoire', affirmation: 'Affirmation' };
export function hookType(h: string): HookType {
  const s = h.trim().toLowerCase();
  if (/^pov\b/.test(s)) return 'pov';
  if (/\?\s*$|\?/.test(s)) return 'question';
  if (/^(comment|voici comment|astuce|tuto|\d+\s+(façons|astuces|étapes|outils|raccourcis))/.test(s)) return 'tuto';
  if (/\b(arr[êe]tez|stop|personne ne|n'utilise|jamais|erreur|mythe|faux|oublie|j'ai arrêté)\b/.test(s)) return 'contre-pied';
  if (/\d/.test(s)) return 'chiffre';
  if (/^(j'ai|je |on a |hier|il y a|quand j)/.test(s)) return 'histoire';
  return 'affirmation';
}
export const median = (a: number[]): number => { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : Math.round((b[m - 1] + b[m]) / 2); };
export const kfmt = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)} k` : String(n)).replace('.', ',');
export interface Group { key: string; label: string; n: number; median: number; total: number; eng: number }
export function published(s: MktState, now: number, days = 0): Piece[] {
  const t = dayNum(dayOf(now)); return s.pieces.filter((p) => p.status === 'publié' && (!days || (whenOf(p) && t - dayNum(whenOf(p)) < days && t - dayNum(whenOf(p)) >= 0)));
}
export function groupBy(ps: Piece[], key: (p: Piece) => string[], label: (k: string) => string): Group[] {
  const m = new Map<string, Piece[]>(); for (const p of ps) for (const k of key(p)) (m.get(k) ?? m.set(k, []).get(k) as Piece[]).push(p);
  return [...m].map(([k, a]) => ({ key: k, label: label(k), n: a.length, median: median(a.map(views)), total: a.reduce((x, p) => x + views(p), 0), eng: a.reduce((x, p) => x + engagement(p), 0) / a.length })).sort((a, b) => b.median - a.median || b.n - a.n || a.key.localeCompare(b.key));
}
export interface Compare { byFormat: Group[]; byPlatform: Group[]; byHook: Group[]; byCampaign: Group[]; n: number }
export function compare(s: MktState, now: number, days = 0): Compare {
  const ps = published(s, now, days).filter((p) => p.metrics); const cname = (id: string): string => s.campaigns.find((c) => c.id === id)?.name ?? 'Sans campagne';
  return { n: ps.length, byFormat: groupBy(ps, (p) => [p.format], (k) => FORMAT_LABEL[k as Format] ?? k), byPlatform: groupBy(ps, (p) => (p.platforms.length ? p.platforms : ['autre']), (k) => PLATFORM_LABEL[k as Platform] ?? k), byHook: groupBy(ps, (p) => [hookType(p.hook)], (k) => HOOK_LABEL[k as HookType] ?? k), byCampaign: groupBy(ps, (p) => [p.campaign || ''], cname) };
}
export interface Gap { from: string; to: string; days: number; future: boolean }
export interface Cadence { today: string; weeks: number[]; next: Piece | null; gapSoon: boolean; gaps: Gap[]; thisWeek: { published: number; planned: number; pending: number } }
const ACTIVE: MStatus[] = ['idée', 'script', 'tourné', 'monté', 'programmé'];
/** Cadence de publication : publications par semaine (8 dernières, la plus ancienne d'abord), prochain contenu prévu, trous de plus de 3 jours, alerte si rien n'est prévu dans les 3 jours. */
export function cadence(s: MktState, now: number, weeksBack = 8): Cadence {
  const today = dayOf(now), t = dayNum(today); const weeks = new Array(weeksBack).fill(0) as number[];
  const pubDays = new Set<number>();
  for (const p of s.pieces) if (p.status === 'publié' && whenOf(p)) { const d = dayNum(whenOf(p)); const age = t - d; if (age >= 0 && age < weeksBack * 7) weeks[weeksBack - 1 - Math.floor(age / 7)]++; if (d <= t) pubDays.add(d); }
  const upcoming = s.pieces.filter((p) => ACTIVE.includes(p.status) && p.planned && dayNum(p.planned) >= t).sort((a, b) => a.planned.localeCompare(b.planned) || a.id.localeCompare(b.id));
  const next = upcoming[0] ?? null;
  const gapSoon = !pubDays.has(t) && !upcoming.some((p) => dayNum(p.planned) - t <= 2);
  const gaps: Gap[] = []; const days = [...pubDays].filter((d) => t - d < weeksBack * 7).sort((a, b) => a - b);
  for (let i = 1; i < days.length; i++) if (days[i] - days[i - 1] > 3) gaps.push({ from: dayOf(days[i - 1] * DAY), to: dayOf(days[i] * DAY), days: days[i] - days[i - 1], future: false });
  const fut = [...new Set(upcoming.map((p) => dayNum(p.planned)))].sort((a, b) => a - b); const last = days.length ? days[days.length - 1] : t;
  const chain = [last, ...fut.filter((d) => d > last)];
  for (let i = 1; i < chain.length; i++) if (chain[i] - chain[i - 1] > 3) gaps.push({ from: dayOf(chain[i - 1] * DAY), to: dayOf(chain[i] * DAY), days: chain[i] - chain[i - 1], future: chain[i] > t });
  if (!fut.length && t - last >= 0) gaps.push({ from: dayOf(last * DAY), to: dayOf((t + 3) * DAY), days: t + 3 - last, future: true });
  const wk = (d: string): boolean => { const x = dayNum(d) - t; return x >= 0 && x < 7; };
  return { today, weeks, next, gapSoon, gaps, thisWeek: { published: s.pieces.filter((p) => p.status === 'publié' && whenOf(p) && t - dayNum(whenOf(p)) < 7 && t - dayNum(whenOf(p)) >= 0).length, planned: upcoming.filter((p) => wk(p.planned)).length, pending: s.pieces.filter((p) => p.status === 'proposé').length } };
}

/* ---------- rapport pour les agents ---------- */
export function report(s: MktState, now: number, period = 28): string {
  const days = Math.max(7, Math.min(365, Math.round(period) || 28)); const c = compare(s, now, days), cad = cadence(s, now);
  const ps = published(s, now, days); const L: string[] = [`Marketing report — last ${days} days (${dayOf(now)})`];
  if (!ps.length) L.push('No published piece in this period yet.');
  else {
    const tot = ps.reduce((a, p) => a + views(p), 0); L.push(`Published: ${ps.length} pieces, ${kfmt(tot)} views total, median ${kfmt(median(ps.map(views)))} per piece${c.n < ps.length ? ` (${ps.length - c.n} without metrics yet)` : ''}.`);
    const line = (g: Group): string => `  - ${g.label}: ${g.n} piece${g.n > 1 ? 's' : ''}, median ${kfmt(g.median)} views, engagement ${(g.eng * 100).toFixed(1)}%`;
    if (c.byFormat.length) L.push('By format (best first):', ...c.byFormat.map(line));
    if (c.byPlatform.length) L.push('By platform:', ...c.byPlatform.map(line));
    if (c.byHook.length) L.push('By hook type:', ...c.byHook.map(line));
    if (c.byCampaign.length > 1) L.push('By campaign:', ...c.byCampaign.map(line));
    const top = ps.filter((p) => p.metrics).sort((a, b) => views(b) - views(a)).slice(0, 3);
    if (top.length) L.push('Top pieces:', ...top.map((p) => `  - ${p.id} "${p.hook || p.title}" (${FORMAT_LABEL[p.format]}, ${p.platforms.map((x) => PLATFORM_LABEL[x]).join('+') || '?'}) ${kfmt(views(p))} views${p.notes ? ` — learning: ${p.notes.slice(0, 140)}` : ''}`));
    const flop = ps.filter((p) => p.metrics).sort((a, b) => views(a) - views(b))[0]; if (flop && ps.length > 3) L.push(`Weakest: ${flop.id} "${flop.hook || flop.title}" ${kfmt(views(flop))} views.`);
    L.push(...editStats(ps.filter((p) => p.metrics && p.snap).map((p) => ({ id: p.id, views: views(p), snap: p.snap as Snap }))));
    const noM = ps.filter((p) => !p.metrics); if (noM.length) L.push(`Missing metrics (use content_metrics): ${noM.map((p) => p.id).join(', ')}.`);
  }
  L.push(`Cadence (published per week, oldest first): ${cad.weeks.join(' · ')}.`);
  const past = cad.gaps.filter((g) => !g.future); if (past.length) L.push(`Gaps of more than 3 days without publishing: ${past.map((g) => `${g.from} → ${g.to} (${g.days} d)`).join(', ')}.`);
  L.push(cad.next ? `Next planned: ${cad.next.planned} ${cad.next.id} "${cad.next.hook || cad.next.title}" (${STATUS_LABEL[cad.next.status]}).` : 'Nothing planned ahead.');
  if (cad.gapSoon) L.push('ALERT: nothing planned in the next 3 days. Propose ready-to-shoot ideas (content_add) — the human schedules them.');
  const pend = s.pieces.filter((p) => p.status === 'proposé').length, open = s.requests.filter((r) => !r.done); if (pend) L.push(`${pend} proposal(s) waiting for the human.`); if (open.length) L.push(`Open idea requests from the human: ${open.map((r) => `${r.id} "${r.text.slice(0, 120)}"`).join('; ')}.`);
  return L.join('\n');
}

/* ---------- outils MCP ---------- */
export const TOOLS = ['content_list', 'content_add', 'content_update', 'content_metrics', 'content_link', 'style_report', 'publish_prepare', 'publish_read', 'campaign_set', 'campaign_list', 'content_ideas_request', 'marketing_inbox', 'marketing_report'];
const ok = (text: string, dirty = false): ToolOut => ({ text, isError: false, dirty });
const err = (text: string): ToolOut => ({ text, isError: true, dirty: false });
const findPiece = (s: MktState, id: unknown): Piece | undefined => (typeof id === 'string' ? s.pieces.find((p) => p.id === id.trim()) : undefined);
const campaignRef = (s: MktState, v: unknown): string | null => { const k = clip(v, 80); if (!k) return ''; const c = s.campaigns.find((x) => x.id === k) ?? s.campaigns.find((x) => x.name.toLowerCase() === k.toLowerCase()); return c ? c.id : null; };
function pieceLine(s: MktState, p: Piece): string {
  const c = s.campaigns.find((x) => x.id === p.campaign); const d = whenOf(p);
  return `${p.id} · ${p.status} · ${p.platforms.join('+') || '-'} · ${FORMAT_LABEL[p.format]}${d ? ` · ${d}` : ''} · "${p.hook}" — ${p.title}${c ? ` [${c.name}]` : ''}${p.metrics ? ` · ${kfmt(p.metrics.views)} views` : ''}${p.by !== HUMAN ? ` · by ${p.by}` : ''}`;
}
function inboxText(s: MktState, now: number): string {
  const open = s.requests.filter((r) => !r.done), pend = s.pieces.filter((p) => p.status === 'proposé'), cad = cadence(s, now);
  const rej = s.pieces.filter((p) => p.status === 'abandonné' && p.by !== HUMAN && p.notes.startsWith('Refusé')).slice(-5);
  const L = [open.length ? `Idea requests from the human (answer with content_add, request=<id>):\n${open.map((r) => `  - ${r.id} (${dayOf(r.t)}, ${r.answers} answer${r.answers > 1 ? 's' : ''}): ${r.text}`).join('\n')}` : 'No open idea request.'];
  L.push(pend.length ? `${pend.length} proposal(s) waiting for the human: ${pend.map((p) => p.id).join(', ')}.` : 'No proposal waiting.');
  if (rej.length) L.push(`Recently rejected (learn from it): ${rej.map((p) => `"${p.hook}"`).join('; ')}.`);
  if (cad.gapSoon) L.push('Alert: nothing planned in the next 3 days.');
  return L.join('\n');
}
/** Ce que chaque niveau de confiance autorise à l'IA. La publication et la programmation restent à l'humain à tous les niveaux. */
export const LEVEL_RULE: Record<Level, string> = {
  un_par_un: 'ONE BY ONE: prepare a single piece of this style, then wait for the human to validate each step (script, edit, caption) before the next piece.',
  lot: 'BATCH: you may prepare several pieces of this style (up to 5), each with its measures and checks, and ask for ONE validation session. Publishing and scheduling stay the human\'s clicks.',
  exceptions: 'EXCEPTIONS ONLY: prepare pieces of this style that pass every Brief check and bring the human only the doubtful ones, while still listing everything you prepared. Publishing and scheduling stay the human\'s clicks.',
};
export const levelFor = (s: MktState, style: string): Level => s.levels[style] ?? 'un_par_un';
export function styleReport(s: MktState, now: number): string {
  const names = [...new Set([...s.pieces.map((p) => p.style).filter(Boolean), ...Object.keys(s.levels)])].sort();
  if (!names.length) return 'No style yet. Give pieces a style (content_add / content_update with style, e.g. "face caméra punchy"): a style is a way of making videos that the human can trust more as it proves itself. Without a style a piece is handled ONE BY ONE.';
  const pub = published(s, now, 0).filter((p) => p.metrics), all = median(pub.map(views));
  const L = [`Styles and trust levels (only the human changes a level, in the piece's sheet). Overall median ${kfmt(all)} views over ${pub.length} published piece(s) with metrics.`];
  for (const n of names) {
    const ps = s.pieces.filter((p) => p.style === n), pb = pub.filter((p) => p.style === n), lv = levelFor(s, n), md = median(pb.map(views));
    let hint = '';
    if (pb.length >= 5 && md >= all && lv !== 'exceptions') hint = ' → enough published pieces at or above the overall median: you may SUGGEST to the human to raise the level (their decision).';
    else if (pb.length >= 5 && md < all * 0.5 && lv !== 'un_par_un') hint = ' → results well under the overall median: you may suggest lowering the level.';
    else if (pb.length < 5) hint = ` → ${pb.length} of 5 published pieces needed before suggesting a change.`;
    L.push(`- "${n}": level ${LEVEL_LABEL[lv]}; ${ps.length} piece(s), ${pb.length} published with metrics${pb.length ? `, median ${kfmt(md)} views` : ''}${hint}`, `    Rule: ${LEVEL_RULE[lv]}`);
  }
  const none = s.pieces.filter((p) => !p.style && p.status !== 'abandonné').length; if (none) L.push(`${none} piece(s) without style: handled one by one.`);
  return L.join('\n');
}
export function handle(s: MktState, tool: string, args: Record<string, unknown>, client0: string, now: number): ToolOut {
  const by = agentName(safeClient(client0));
  switch (tool) {
    case 'content_list': {
      const st = args.status === undefined || args.status === '' ? null : statusOf(args.status); if (args.status && !st) return err(`Unknown status. Use one of: ${STATUSES.join(', ')}.`);
      const pl = args.platform ? platformOf(args.platform) : null; if (args.platform && !pl) return err(`Unknown platform. Use: ${PLATFORMS.join(', ')}.`);
      const cp = args.campaign ? campaignRef(s, args.campaign) : ''; if (cp === null) return err('Unknown campaign (see campaign_list).');
      const list = s.pieces.filter((p) => (st ? p.status === st : p.status !== 'abandonné') && (!pl || p.platforms.includes(pl)) && (!cp || p.campaign === cp))
        .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (whenOf(b) || '').localeCompare(whenOf(a) || '') || a.id.localeCompare(b.id));
      const lim = Math.max(1, Math.min(200, Number(args.limit) || 80));
      const head = inboxText(s, now);
      return ok(`${head}\n\n${list.length} piece(s)${list.length > lim ? ` (first ${lim})` : ''}:\n${list.slice(0, lim).map((p) => pieceLine(s, p)).join('\n') || '(none)'}`);
    }
    case 'content_add': {
      const hook = clip(args.hook, MAX_HOOK), title = clip(args.title, MAX_TITLE) || hook.slice(0, MAX_TITLE);
      if (!hook) return err('hook is required (the first 3 seconds, one sentence).'); if (!title) return err('title is required.');
      const fmt = args.format === undefined ? 'autre' : formatOf(args.format); if (!fmt) return err(`Unknown format. Use: ${FORMATS.join(', ')} (or talking-head, screen-recording, edit, trend).`);
      const plats = platformsOf(args.platform ?? args.platforms); if (!plats.length) return err(`platform is required: an array of ${PLATFORMS.join(', ')}.`);
      const cp = campaignRef(s, args.campaign); if (cp === null) return err('Unknown campaign (see campaign_list or create it with campaign_set).');
      if (args.planned !== undefined && args.planned !== '' && !isDate(args.planned)) return err('planned must be YYYY-MM-DD.');
      if (s.pieces.length >= MAX_PIECES) return err('Too many pieces in this workspace.');
      const rq = typeof args.request === 'string' ? s.requests.find((r) => r.id === args.request) : undefined; if (args.request && !rq) return err('Unknown request id (see marketing_inbox).');
      const p: Piece = { id: newId('c', now), title, hook, format: fmt, platforms: plats, script: clip(args.script, MAX_SCRIPT), shots: shotsOf(args.shots), status: 'proposé', planned: date(args.planned), published: '', link: '', metrics: null, metricsBy: '', notes: clip(args.notes, MAX_NOTES), campaign: cp, montage: clip(args.montage, 120), snap: null, style: styleOf(args.style), pub: null, by, acceptedBy: '', request: rq?.id ?? '', created: now, updated: now };
      s.pieces.push(p); if (rq) rq.answers++;
      return ok(`Proposed ${p.id} "${p.hook}". It waits for the human in the "À valider" strip; you cannot accept it yourself.${p.style ? `\nStyle "${p.style}": ${LEVEL_RULE[levelFor(s, p.style)]}` : ''}`, true);
    }
    case 'content_update': {
      const p = findPiece(s, args.id); if (!p) return err('Unknown id (see content_list).');
      const changed: string[] = [];
      if (args.published !== undefined || args.link !== undefined) return err('published and link are set by the human when they publish.');
      if (args.status !== undefined) {
        const st = statusOf(args.status); if (!st) return err(`Unknown status. Use: ${AGENT_STAGES.join(', ')}.`);
        if (HUMAN_ONLY.includes(st)) return err(`Only the human can set "${st}". Tell them it is ready instead.`);
        if (st === 'proposé') return err('Use content_add to propose a new idea.');
        if (p.status === 'proposé' && st !== 'abandonné') return err('This idea is waiting for the human: only they can accept it. You may withdraw it (status abandonné) or edit its text.');
        if (p.status === 'publié' || p.status === 'programmé') return err(`This piece is ${p.status}: only the human can change its status.`);
        if (st !== p.status) { p.status = st; changed.push('status'); }
      }
      if (args.title !== undefined) { const v = clip(args.title, MAX_TITLE); if (!v) return err('title cannot be empty.'); p.title = v; changed.push('title'); }
      if (args.hook !== undefined) { const v = clip(args.hook, MAX_HOOK); if (!v) return err('hook cannot be empty.'); p.hook = v; changed.push('hook'); }
      if (args.format !== undefined) { const f = formatOf(args.format); if (!f) return err(`Unknown format. Use: ${FORMATS.join(', ')}.`); p.format = f; changed.push('format'); }
      if (args.platform !== undefined || args.platforms !== undefined) { const pl = platformsOf(args.platform ?? args.platforms); if (!pl.length) return err('platform must list at least one platform.'); p.platforms = pl; changed.push('platform'); }
      if (args.script !== undefined) { p.script = clip(args.script, MAX_SCRIPT); changed.push('script'); }
      if (args.shots !== undefined) { p.shots = shotsOf(args.shots); changed.push('shots'); }
      if (args.notes !== undefined) { p.notes = clip(args.notes, MAX_NOTES); changed.push('notes'); }
      if (args.montage !== undefined) { p.montage = clip(args.montage, 120); changed.push('montage'); }
      if (args.style !== undefined) { p.style = styleOf(args.style); changed.push('style'); }
      if (args.campaign !== undefined) { const c = campaignRef(s, args.campaign); if (c === null) return err('Unknown campaign.'); p.campaign = c; changed.push('campaign'); }
      if (args.planned !== undefined) { if (args.planned !== '' && !isDate(args.planned)) return err('planned must be YYYY-MM-DD.'); if (p.status === 'programmé' || p.status === 'publié') return err('The date of a scheduled or published piece is the human\'s.'); p.planned = date(args.planned); changed.push('planned'); }
      if (!changed.length) return err('Nothing to update: pass at least one field.');
      p.updated = now; return ok(`Updated ${p.id}: ${changed.join(', ')}.${p.style ? `\nStyle "${p.style}": ${LEVEL_RULE[levelFor(s, p.style)]}` : ''}`, true);
    }
    case 'content_metrics': {
      const p = findPiece(s, args.id); if (!p) return err('Unknown id (see content_list).'); if (p.status !== 'publié') return err('Metrics are for published pieces only.');
      const m: Metrics = p.metrics ? { ...p.metrics } : { views: 0, likes: 0, comments: 0, shares: 0, saves: 0, follows: 0 }; const got: string[] = [];
      for (const k of METRICS) if (args[k] !== undefined) { const n = num(args[k]); if (n === null) return err(`${k} must be a number ≥ 0.`); m[k] = n; got.push(`${k}=${n}`); }
      if (!got.length) return err(`Pass at least one of: ${METRICS.join(', ')}.`);
      p.metrics = m; p.metricsBy = by; p.updated = now; return ok(`Metrics of ${p.id}: ${got.join(', ')} (engagement ${(engagement(p) * 100).toFixed(1)}%).`, true);
    }
    case 'content_link': {
      const p = findPiece(s, args.id); if (!p) return err('Unknown id (see content_list).');
      const sn = parseSnap(args._snap); if (!sn) return err('The film could not be measured (is the piece linked to a film, and is the workspace on disk?).');
      p.snap = sn; p.updated = now; return ok(`Linked ${p.id} to ${snapText(sn)}. It is kept with this piece: once published with metrics, the report compares the edit measures with the results.`, true);
    }
    case 'campaign_set': {
      const name = clip(args.name, 80); const ex = typeof args.id === 'string' && args.id ? s.campaigns.find((c) => c.id === args.id) : name ? s.campaigns.find((c) => c.name.toLowerCase() === name.toLowerCase()) : undefined;
      if (typeof args.id === 'string' && args.id && !ex) return err('Unknown campaign id.');
      if (!ex && !name) return err('name is required.');
      if (ex) { if (name) ex.name = name; for (const k of ['goal', 'audience', 'message'] as const) if (args[k] !== undefined) ex[k] = clip(args[k], 400); return ok(`Campaign ${ex.id} "${ex.name}" updated.`, true); }
      if (s.campaigns.length >= MAX_CAMPAIGNS) return err('Too many campaigns.');
      const c: Campaign = { id: newId('k', now), name, goal: clip(args.goal, 400), audience: clip(args.audience, 400), message: clip(args.message, 400), by, created: now }; s.campaigns.push(c);
      return ok(`Campaign ${c.id} "${c.name}" created.`, true);
    }
    case 'campaign_list': {
      if (!s.campaigns.length) return ok('No campaign yet (campaign_set creates one).');
      return ok(s.campaigns.map((c) => { const ps = s.pieces.filter((p) => p.campaign === c.id && p.status !== 'abandonné'); const pub = ps.filter((p) => p.status === 'publié'); return `${c.id} · ${c.name} · ${ps.length} piece(s), ${pub.length} published, ${kfmt(pub.reduce((a, p) => a + views(p), 0))} views\n  goal: ${c.goal || '-'}\n  audience: ${c.audience || '-'}\n  key message: ${c.message || '-'}`; }).join('\n'));
    }
    case 'content_ideas_request': {
      const t = clip(args.text, 600); if (!t) return err('text is required: what the human wants ideas about.');
      const r: IdeaRequest = { id: newId('q', now), text: t, by, t: now, done: false, answers: 0 }; s.requests.push(r); s.requests = s.requests.slice(-MAX_REQ);
      return ok(`Request ${r.id} noted and shown to the human. Answer it with content_add (request="${r.id}").`, true);
    }
    case 'marketing_inbox': return ok(inboxText(s, now));
    case 'style_report': return ok(styleReport(s, now));
    case 'publish_read': { const p = findPiece(s, args.id); if (!p) return err('Unknown id (see content_list).'); return ok(p.pub ? draftText(p.id, p.pub) : `No publication prepared for ${p.id}: use publish_prepare.`); }
    case 'publish_prepare': {
      const p = findPiece(s, args.id); if (!p) return err('Unknown id (see content_list).');
      if (p.status === 'proposé' || p.status === 'abandonné') return err('Only an accepted piece can be prepared for publication.');
      const pr = args._probe as { duration?: unknown; width?: unknown; height?: unknown; size?: unknown; video?: unknown } | undefined;
      if (!pr || typeof pr !== 'object') return err('The video file could not be read (is it an exported video of the workspace?).');
      const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      const d = prepareDraft(args, { duration: n(pr.duration), width: n(pr.width), height: n(pr.height), size: n(pr.size), video: pr.video === true }, by, now, p.pub); if (typeof d === 'string') return err(d);
      p.pub = d; if (!p.platforms.includes(PROFILES[d.network].platform)) p.platforms = [...p.platforms, PROFILES[d.network].platform]; p.updated = now;
      return ok(draftText(p.id, d), true);
    }
    case 'marketing_report': { const per = typeof args.period === 'number' ? args.period : parseInt(String(args.period ?? '28'), 10); return ok(report(s, now, Number.isFinite(per) ? per : 28)); }
  }
  return err(`Unknown tool ${tool}.`);
}
function shotsOf(v: unknown): string[] { const a = Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : []; return a.map((x) => clip(x, 300).replace(/^[-*•]\s*/, '')).filter(Boolean).slice(0, MAX_SHOTS); }

/* ---------- actions de l'humain (clics) ---------- */
export function action(s: MktState, act: string, arg: string, now: number, input: string): boolean {
  const p = s.pieces.find((x) => x.id === arg); let f: Record<string, string> = {}; try { const j = input ? (JSON.parse(input) as unknown) : {}; if (j && typeof j === 'object') f = j as Record<string, string>; } catch { /* rien */ }
  switch (act) {
    case 'pub_state': {
      if (!p || !p.pub) return false; const d = parseDraft({ ...p.pub, ...f, file: p.pub.file }); if (!d) return false;
      p.pub = { ...p.pub, state: d.state, publishId: d.publishId || p.pub.publishId, postId: d.postId || p.pub.postId, error: d.error, privacy: d.privacy || p.pub.privacy, caption: d.caption || p.pub.caption, aigc: d.aigc, brandOrganic: d.brandOrganic, brandContent: d.brandContent, disableComment: d.disableComment, disableDuet: d.disableDuet, disableStitch: d.disableStitch, publishedAt: d.state === 'published' ? now : p.pub.publishedAt };
      if (d.state === 'published') { const pf = PROFILES[p.pub.network].platform; if (!p.platforms.includes(pf)) p.platforms = [...p.platforms, pf]; setStatus(p, 'publié', now); }
      p.updated = now; return true;
    }
    case 'pub_metrics': { if (!p) return false; const m: Record<string, unknown> = {}; for (const k of METRICS) m[k] = f[k] ?? p.metrics?.[k] ?? 0; const mm = metricsOf(m); if (!mm) return false; p.metrics = mm; p.metricsBy = 'TikTok'; p.updated = now; return true; }
    case 'pub_clear': { if (!p || !p.pub || p.pub.state === 'sending' || p.pub.state === 'published') return false; p.pub = null; p.updated = now; return true; }
    case 'sel': s.ui.sel = s.pieces.some((x) => x.id === arg) ? arg : ''; return false;
    case 'close': s.ui.sel = ''; return false;
    case 'cmp': s.ui.cmp = !s.ui.cmp; return false;
    case 'all': s.ui.all = !s.ui.all; return false;
    case 'ok': if (!p || p.status !== 'proposé') return false; p.status = 'idée'; p.acceptedBy = HUMAN; p.updated = now; return true;
    case 'no': if (!p || p.status !== 'proposé') return false; p.status = 'abandonné'; p.notes = `Refusé par ${HUMAN}.${p.notes ? ' ' + p.notes : ''}`; p.updated = now; if (s.ui.sel === p.id) s.ui.sel = ''; return true;
    case 'next': { if (!p) return false; const i = BOARD.indexOf(p.status); if (i < 0 || i >= BOARD.length - 1) return false; return setStatus(p, BOARD[i + 1], now); }
    case 'move': { const i = arg.lastIndexOf('|'); const q = s.pieces.find((x) => x.id === arg.slice(0, i)); const st = statusOf(arg.slice(i + 1)); if (!q || !st || i < 0) return false; return setStatus(q, st, now); }
    case 'add': {
      const hook = clip(f.hook, MAX_HOOK); if (!hook || s.pieces.length >= MAX_PIECES) return false;
      const plats = PLATFORMS.filter((x) => f[`p_${x}`] === 'true'); const id = newId('c', now);
      s.pieces.push({ id, title: clip(f.title, MAX_TITLE) || hook.slice(0, MAX_TITLE), hook, format: formatOf(f.format) ?? 'face-camera', platforms: plats.length ? plats : ['tiktok', 'reels', 'shorts'], script: '', shots: [], status: 'idée', planned: date(f.planned), published: '', link: '', metrics: null, metricsBy: '', notes: '', campaign: campaignRef(s, f.campaign) ?? '', montage: '', snap: null, style: '', pub: null, by: HUMAN, acceptedBy: HUMAN, request: '', created: now, updated: now });
      return true;
    }
    case 'ask': { const t = clip(f.text, 600); if (!t) return false; s.requests.push({ id: newId('q', now), text: t, by: HUMAN, t: now, done: false, answers: 0 }); s.requests = s.requests.slice(-MAX_REQ); return true; }
    case 'req-done': { const r = s.requests.find((x) => x.id === arg); if (!r) return false; r.done = true; return true; }
    case 'del': { if (!p) return false; s.pieces = s.pieces.filter((x) => x !== p); if (s.ui.sel === p.id) s.ui.sel = ''; return true; }
    case 'save': {
      if (!p) return false;
      const hook = clip(f.hook, MAX_HOOK); if (hook) p.hook = hook; const title = clip(f.title, MAX_TITLE); if (title) p.title = title;
      const fm = formatOf(f.format); if (fm) p.format = fm;
      if (PLATFORMS.some((x) => `p_${x}` in f)) { const pl = PLATFORMS.filter((x) => f[`p_${x}`] === 'true'); if (pl.length) p.platforms = pl; }
      if ('planned' in f) p.planned = date(f.planned); if ('published' in f) p.published = date(f.published); if ('link' in f) p.link = safeLink(f.link);
      if ('script' in f) p.script = clip(f.script, MAX_SCRIPT); if ('shots' in f) p.shots = shotsOf(f.shots); if ('notes' in f) p.notes = clip(f.notes, MAX_NOTES); if ('montage' in f) p.montage = clip(f.montage, 120);
      if ('style' in f) p.style = styleOf(f.style);
      if (p.style && 'level' in f) { const lv = levelOf(f.level); if (lv && lv !== 'un_par_un') s.levels[p.style] = lv; else if (lv) delete s.levels[p.style]; }
      if ('campaign' in f) p.campaign = campaignRef(s, f.campaign) ?? p.campaign;
      if (METRICS.some((k) => `m_${k}` in f)) { const m: Record<string, unknown> = {}; for (const k of METRICS) m[k] = f[`m_${k}`]; const mm = metricsOf(m); if (mm) { p.metrics = mm; p.metricsBy = HUMAN; } }
      p.updated = now; return true;
    }
    case 'sample': { if (s.pieces.length || s.campaigns.length) return false; const x = sample(now); s.campaigns = x.campaigns; s.pieces = x.pieces; s.requests = x.requests; return true; }
  }
  return false;
}
function setStatus(p: Piece, st: MStatus, now: number): boolean {
  if (p.status === st) return false;
  if (p.status === 'proposé' && st !== 'abandonné') p.acceptedBy = HUMAN;
  p.status = st; if (st === 'publié' && !p.published) p.published = dayOf(now); if (st === 'programmé' && !p.planned) p.planned = addDays(dayOf(now), 1); p.updated = now; return true;
}

/* ---------- exemple réaliste : créateur solo qui fait connaître son logiciel ---------- */
export function sample(now: number): { campaigns: Campaign[]; pieces: Piece[]; requests: IdeaRequest[] } {
  const today = dayOf(now); let r = 1234567; const rnd = (): number => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
  const campaigns: Campaign[] = [
    { id: 'k-lancement', name: 'Lancement bêta', goal: '200 inscrits à la bêta avant la fin du trimestre', audience: 'Développeurs indépendants qui codent avec des agents IA', message: 'Tes agents IA travaillent ensemble, tu gardes la main.', by: HUMAN, created: now },
    { id: 'k-coulisses', name: 'Coulisses du build', goal: 'Gagner 1 000 abonnés en construisant en public', audience: 'Créateurs tech, indie hackers', message: 'Un logiciel construit seul, avec des IA, en direct.', by: HUMAN, created: now },
    { id: 'k-astuces', name: 'Astuces IA', goal: 'Être la référence « IA + organisation »', audience: 'Utilisateurs d\'Obsidian et de Claude', message: 'Des gestes simples qui font gagner une heure par jour.', by: 'claude-code', created: now },
  ];
  const H: [string, string, Format, Platform[], string, number][] = [
    ['Mes 3 agents IA codent pendant que je dors', 'Agents la nuit', 'ecran', ['tiktok', 'reels', 'shorts'], 'k-coulisses', 9],
    ['Arrête de copier-coller tes notes dans ChatGPT', 'Stop copier-coller', 'face-camera', ['tiktok', 'reels'], 'k-astuces', 8],
    ['POV : ton IA te demande la permission avant de modifier ta note', 'POV permission', 'tendance', ['tiktok'], 'k-lancement', 7],
    ['Comment j\'ai relié Claude à mon Obsidian en 2 minutes', 'Claude + Obsidian', 'ecran', ['shorts', 'tiktok'], 'k-astuces', 6],
    ['J\'ai laissé deux IA travailler sur le même code', 'Deux IA, un code', 'montage', ['tiktok', 'reels', 'shorts'], 'k-coulisses', 9],
    ['Pourquoi ton second cerveau ne sert à rien ?', 'Second cerveau inutile', 'face-camera', ['reels', 'tiktok'], 'k-astuces', 5],
    ['Jour 41 à construire mon logiciel seul', 'Jour 41', 'face-camera', ['tiktok'], 'k-coulisses', 4],
    ['5 raccourcis Obsidian que personne n\'utilise', '5 raccourcis', 'ecran', ['shorts', 'reels'], 'k-astuces', 7],
    ['Mon IA a trouvé 12 contradictions dans mes notes', '12 contradictions', 'ecran', ['tiktok', 'reels', 'shorts'], 'k-lancement', 8],
    ['On m\'a dit que c\'était impossible sans serveur', 'Sans serveur', 'face-camera', ['tiktok'], 'k-coulisses', 5],
    ['La bêta ouvre lundi : voici ce qu\'elle fait', 'Annonce bêta', 'montage', ['tiktok', 'reels', 'shorts'], 'k-lancement', 7],
    ['Avant / après : mon vault rangé par une IA', 'Avant après', 'montage', ['reels', 'tiktok'], 'k-astuces', 8],
    ['Ce bug m\'a coûté 3 jours', 'Bug 3 jours', 'face-camera', ['tiktok', 'shorts'], 'k-coulisses', 6],
    ['Tu codes encore seul en 2026 ?', 'Seul en 2026', 'tendance', ['tiktok', 'reels'], 'k-lancement', 6],
    ['Comment donner une mémoire à Claude', 'Mémoire Claude', 'ecran', ['shorts', 'tiktok', 'reels'], 'k-astuces', 8],
    ['Le moment où l\'IA a refusé de supprimer mes fichiers', 'Refus IA', 'montage', ['tiktok', 'reels'], 'k-lancement', 7],
    ['Combien me coûte vraiment mon équipe d\'IA', 'Coût IA', 'face-camera', ['tiktok', 'shorts'], 'k-coulisses', 6],
    ['Erreur n°1 avec les agents IA', 'Erreur n°1', 'face-camera', ['reels', 'shorts'], 'k-astuces', 6],
    ['Je montre mon écran pendant 60 secondes, sans couper', '60 s sans couper', 'ecran', ['tiktok'], 'k-coulisses', 5],
    ['Ce que 100 bêta-testeurs m\'ont appris', '100 bêta-testeurs', 'face-camera', ['tiktok', 'reels', 'shorts'], 'k-lancement', 7],
  ];
  const pieces: Piece[] = []; const base = { script: '', shots: [] as string[], link: '', metricsBy: HUMAN, montage: '', snap: null as Snap | null, style: '', pub: null as Draft | null, request: '', created: now, updated: now };
  // 20 publiés sur 8 semaines, avec un trou de 6 jours il y a 3 semaines
  const offs = [-55, -52, -49, -46, -43, -41, -38, -35, -33, -30, -27, -24, -18, -15, -12, -10, -8, -6, -4, -2];
  H.forEach(([hook, title, format, platforms, campaign, q], i) => {
    const v = Math.round(Math.pow(10, 2.3 + q * 0.22 + rnd() * 0.5 + i * 0.01)); const er = 0.035 + rnd() * 0.06 + (format === 'ecran' ? 0.02 : 0);
    const likes = Math.round(v * er * 0.72), comments = Math.round(v * er * 0.06), shares = Math.round(v * er * 0.1), saves = Math.round(v * er * 0.12), follows = Math.round(v * (0.002 + rnd() * 0.006));
    const d = addDays(today, offs[i]);
    pieces.push({ ...base, id: `c${String(i + 1).padStart(2, '0')}`, title, hook, format, platforms, campaign, status: 'publié', planned: d, published: d, link: `https://www.tiktok.com/@demo/video/${7300000000 + i * 7919}`, metrics: { views: v, likes, comments, shares, saves, follows }, notes: q >= 8 ? 'Accroche visuelle forte dès la 1re seconde ; à refaire en variante.' : q <= 4 ? 'Trop lent à démarrer, personne ne reste après 2 s.' : '', by: i % 3 === 0 ? 'claude-code' : HUMAN, acceptedBy: HUMAN });
  });
  pieces[0].script = 'Plan 1 : écran noir, « 3 h du matin ».\nPlan 2 : capture des trois agents qui travaillent.\nPlan 3 : moi au réveil, café, je valide.'; pieces[0].shots = ['Écran noir + horloge', 'Capture : trois terminaux', 'Face caméra au réveil']; pieces[0].montage = 'agents-nuit-v2';
  const P = (id: string, hook: string, title: string, format: Format, platforms: Platform[], campaign: string, status: MStatus, plannedOff: number | null, by = HUMAN, extra: Partial<Piece> = {}): void => {
    pieces.push({ ...base, id, title, hook, format, platforms, campaign, status, planned: plannedOff === null ? '' : addDays(today, plannedOff), published: '', link: '', metrics: null, metricsBy: '', notes: '', by, acceptedBy: status === 'proposé' ? '' : HUMAN, ...extra });
  };
  P('c21', 'J\'ai demandé à 3 IA d\'écrire la même fonction', '3 IA, une fonction', 'montage', ['tiktok', 'reels', 'shorts'], 'k-coulisses', 'programmé', 4, HUMAN, { script: 'Accroche : les trois écrans côte à côte.\nRévélation : laquelle passe les tests.\nCTA : « la bêta est en bio ».', shots: ['Trois écrans côte à côte', 'Zoom sur les tests verts', 'Face caméra : verdict'], montage: 'trois-ia' });
  P('c22', 'Pourquoi je refuse que l\'IA publie à ma place', 'L\'IA ne publie pas', 'face-camera', ['reels', 'tiktok'], 'k-lancement', 'programmé', 6);
  P('c23', 'Mon tableau de bord marketing tient sur un écran', 'Tableau marketing', 'ecran', ['shorts', 'tiktok'], 'k-astuces', 'monté', 9, 'claude-code', { montage: 'dashboard-marketing' });
  P('c24', 'POV : tu valides 5 idées de vidéos en 10 secondes', 'POV validation', 'tendance', ['tiktok', 'reels'], 'k-lancement', 'monté', 11);
  P('c25', 'Le jour où mon agent a contredit mon autre agent', 'Agents en désaccord', 'face-camera', ['tiktok'], 'k-coulisses', 'tourné', null);
  P('c26', 'Comment j\'écris 10 scripts de vidéo en 15 minutes', '10 scripts', 'ecran', ['shorts', 'reels'], 'k-astuces', 'script', 13, 'claude-code', { script: 'Accroche : chrono à l\'écran.\n1. Je demande 10 idées.\n2. Je garde 3.\n3. Script en 3 temps : accroche, preuve, appel.' });
  P('c27', 'Ce que personne ne dit sur le « build in public »', 'Build in public', 'face-camera', ['tiktok', 'reels'], 'k-coulisses', 'idée', null);
  P('c28', 'Ton vault Obsidian est en désordre ? Regarde ça', 'Vault en désordre', 'ecran', ['reels', 'shorts'], 'k-astuces', 'proposé', null, 'claude-code', { script: 'Avant : 400 notes en vrac (capture).\nPendant : l\'IA propose un rangement.\nAprès : je valide en un clic.', request: 'q-obsidian' });
  P('c29', '4 signes que tu as besoin d\'un agent IA', '4 signes', 'face-camera', ['tiktok', 'shorts'], 'k-lancement', 'proposé', null, 'claude-code', { request: 'q-obsidian' });
  P('c30', 'POV : ton IA range tes notes pendant que tu dors', 'POV rangement', 'tendance', ['tiktok', 'reels'], 'k-astuces', 'proposé', null, 'codex');
  P('c31', 'Mon setup complet pour coder avec 3 IA', 'Setup 3 IA', 'ecran', ['shorts'], 'k-coulisses', 'abandonné', null, 'codex', { notes: 'Refusé par Vous. Trop proche de « Agents la nuit ».' });
  const requests: IdeaRequest[] = [{ id: 'q-obsidian', text: 'Des idées pour les utilisateurs d\'Obsidian qui débutent avec l\'IA, ton simple, format court.', by: HUMAN, t: now - 2 * DAY, done: false, answers: 2 }];
  return { campaigns, pieces, requests };
}

/* ---------- disposition 3D (pure, déterministe) ---------- */
export interface Pt3 { id: string; piece: string; x: number; y: number; z: number; r: number; kind: 'pub' | 'pipe' | 'echo'; platform: Platform; campaign: string; format: Format }
export interface Layout3 { points: Pt3[]; lanes: { platform: Platform; z: number }[]; xOf: (d: string) => number; minX: number; maxX: number; backlogX: number; yOfViews: (v: number) => number; vTicks: number[]; gaps: Gap[]; today: string }
export const LANE_GAP = 3.6, X_PER_DAY = 0.3, MIN_D = 0.95;
export const STAGE_Y: Partial<Record<MStatus, number>> = { proposé: 0.5, idée: 1.25, script: 2, tourné: 2.75, monté: 3.5, programmé: 4.25 };
export function layout3(s: MktState, now: number): Layout3 {
  const today = dayOf(now), t = dayNum(today); const xOf = (d: string): number => (dayNum(d) - t) * X_PER_DAY;
  const lanes = PLATFORMS.map((platform, i) => ({ platform, z: ((PLATFORMS.length - 1) / 2 - i) * LANE_GAP }));
  const laneZ = (p: Platform): number => (lanes.find((l) => l.platform === p) as { z: number }).z;
  const live = s.pieces.filter((p) => p.status !== 'abandonné');
  const pubV = live.filter((p) => p.status === 'publié' && views(p) > 0).map(views);
  const lo = Math.log10(Math.max(10, Math.min(...pubV, 1e9) || 100)), hi = Math.log10(Math.max(100, ...pubV));
  const span = Math.max(0.5, hi - lo); const yOfViews = (v: number): number => 5.6 + 9 * Math.max(0, Math.min(1.15, (Math.log10(Math.max(1, v)) - lo) / span));
  const vTicks = [100, 1e3, 1e4, 1e5, 1e6].filter((v) => Math.log10(v) >= lo - 0.2 && Math.log10(v) <= hi + 0.2);
  const dated = live.map(whenOf).filter(Boolean).map((d) => xOf(d)); const minX = Math.min(-7 * X_PER_DAY * 2, ...dated), maxX = Math.max(7 * X_PER_DAY, ...dated);
  const backlogX = maxX + 2.5;
  const order = live.slice().sort((a, b) => (whenOf(a) || '9999').localeCompare(whenOf(b) || '9999') || a.id.localeCompare(b.id));
  const pts: Pt3[] = []; let backlogN = 0;
  const place = (q: Pt3): void => {
    const z0 = q.z, y0 = q.y; const dz = [0, 0.75, -0.75, 1.5, -1.5];
    for (let k = 0; k < 400; k++) {
      q.z = z0 + dz[k % dz.length]; q.y = y0 + Math.floor(k / dz.length) * 0.7;
      if (!pts.some((o) => Math.hypot(o.x - q.x, o.y - q.y, o.z - q.z) < MIN_D)) break;
    }
    pts.push(q);
  };
  for (const p of order) {
    const d = whenOf(p); const main = p.platforms[0] ?? 'autre'; const pub = p.status === 'publié';
    const x = d ? xOf(d) : backlogX + (backlogN++ % 4) * 1; const y = pub ? (views(p) ? yOfViews(views(p)) : 5) : STAGE_Y[p.status] ?? 1;
    const r = pub ? 0.3 + Math.min(0.2, engagement(p) * 2.2) : 0.32;
    place({ id: p.id, piece: p.id, x, y, z: laneZ(main), r, kind: pub ? 'pub' : 'pipe', platform: main, campaign: p.campaign, format: p.format });
    const at = pts[pts.length - 1];
    for (const pl of p.platforms.slice(1)) place({ id: `${p.id}@${pl}`, piece: p.id, x: at.x, y: at.y, z: laneZ(pl), r: 0.13, kind: 'echo', platform: pl, campaign: p.campaign, format: p.format });
  }
  return { points: pts, lanes, xOf, minX, maxX, backlogX, yOfViews, vTicks, gaps: cadence(s, now).gaps, today };
}

/* ---------- vues ---------- */
const ORANGE = '#ff8a1f';
const fmtDay = (d: string, today: string): string => { if (!d) return ''; const k = dayNum(d) - dayNum(today); if (k === 0) return 'auj.'; if (k === 1) return 'demain'; if (k === -1) return 'hier'; const dt = new Date(d + 'T00:00:00Z'); return `${['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'][dt.getUTCDay()]} ${dt.getUTCDate()}/${dt.getUTCMonth() + 1}`; };
const badges = (p: Piece): string => p.platforms.map((x) => `<span class="pk-mkt-badge" title="${esc(PLATFORM_LABEL[x])}">${esc(PLATFORM_BADGE[x])}</span>`).join('');
const P = 'marketing';
function summary(s: MktState, now: number): string {
  const c = cadence(s, now); const n = c.next;
  const nextTxt = n ? `<button class="pk-mkt-next" ${pk(P, 'sel', n.id)}><span class="cap">Prochain · ${esc(fmtDay(n.planned, c.today))} · ${esc(STATUS_LABEL[n.status])}</span><b>${esc(n.hook || n.title)}</b></button>` : '<div class="pk-mkt-next"><span class="cap">Prochain</span><b>Rien de prévu</b></div>';
  const alert = c.gapSoon ? `<div class="pk-mkt-alert"><i class="adot"></i>Rien de prévu dans les 3 prochains jours${n ? ` : le prochain contenu est ${esc(fmtDay(n.planned, c.today))}` : ''}. Programme une idée prête ou demandes-en à l'IA.</div>` : '';
  const num = (v: number, l: string, hot = false): string => `<div class="pk-mkt-num${hot ? ' hot' : ''}"><b>${v}</b><span class="cap">${l}</span></div>`;
  const max = Math.max(1, ...c.weeks);
  const spark = `<div class="pk-mkt-spark" title="Publications par semaine (8 dernières)">${c.weeks.map((w, i) => `<i style="height:${Math.round(4 + (w / max) * 26)}px" class="${w === 0 ? 'zero' : ''}" title="S-${c.weeks.length - 1 - i} : ${w}"></i>`).join('')}<span class="cap">8 sem.</span></div>`;
  return `<section class="pk-mkt-top"><div class="pk-mkt-q"><div class="cap">Cette semaine</div><div class="pk-mkt-title">Quoi publier cette semaine ?</div></div>${num(c.thisWeek.published, 'publiés 7 j')}${num(c.thisWeek.planned, 'prévus 7 j', c.thisWeek.planned === 0)}${num(c.thisWeek.pending, 'à valider', c.thisWeek.pending > 0)}${nextTxt}${spark}</section>${alert}`;
}
function validation(s: MktState): string {
  const pend = s.pieces.filter((p) => p.status === 'proposé'); if (!pend.length) return '';
  const card = (p: Piece): string => `<div class="pk-mkt-vcard"><button class="pk-mkt-vbody" ${pk(P, 'sel', p.id)}><span class="cap">${esc(p.by)} propose · ${esc(FORMAT_LABEL[p.format])}</span><b>${esc(p.hook)}</b><span class="pk-mkt-meta">${badges(p)}${p.script ? '<span class="cap">script prêt</span>' : ''}</span></button><div class="pk-mkt-yn"><button class="pk-mkt-yes" title="Accepter l'idée" aria-label="Accepter" ${pk(P, 'ok', p.id)}>✓</button><button class="pk-mkt-no" title="Refuser" aria-label="Refuser" ${pk(P, 'no', p.id)}>✗</button></div></div>`;
  return `<section class="pk-mkt-val"><div class="pk-mkt-sh"><span class="cap">À valider · ${pend.length} idée${pend.length > 1 ? 's' : ''} proposée${pend.length > 1 ? 's' : ''} par l'IA</span><span class="cap">✓ accepter · ✗ refuser</span></div><div class="pk-mkt-vrow">${pend.map(card).join('')}</div></section>`;
}
function week(s: MktState, now: number): string {
  const today = dayOf(now); const cells: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, i); const items = s.pieces.filter((p) => p.status !== 'abandonné' && p.status !== 'proposé' && whenOf(p) === d);
    const empty = !items.length && i < 3;
    cells.push(`<div class="pk-mkt-day${i === 0 ? ' today' : ''}${empty ? ' gap' : ''}"><span class="cap">${esc(fmtDay(d, today))}</span>${items.map((p) => `<button ${pk(P, 'sel', p.id)} class="pk-mkt-dot${p.status === 'publié' ? ' pub' : p.status === 'programmé' ? ' prog' : ''}" title="${esc(p.hook)}">${esc(p.hook.length > 34 ? p.hook.slice(0, 33) + '…' : p.hook)}</button>`).join('')}${empty ? '<span class="pk-mkt-hole">rien de prévu</span>' : ''}</div>`);
  }
  return `<section class="pk-mkt-week">${cells.join('')}</section>`;
}
function card(p: Piece, sel: string, today: string): string {
  const d = whenOf(p); const nxt = BOARD.indexOf(p.status); const late = p.status !== 'publié' && p.planned && dayNum(p.planned) < dayNum(today);
  return `<div class="pk-mkt-card${sel === p.id ? ' on' : ''}"><button class="pk-mkt-cbody" ${pk(P, 'sel', p.id)}><b>${esc(p.hook || p.title)}</b><span class="pk-mkt-meta">${badges(p)}${d ? `<span class="pk-mkt-date${late ? ' late' : ''}">${esc(fmtDay(d, today))}</span>` : ''}${p.metrics ? `<span class="pk-mkt-views">${esc(kfmt(p.metrics.views))}</span>` : ''}${p.by !== HUMAN ? '<span class="pk-mkt-ai" title="Proposé par un agent">IA</span>' : ''}</span></button>${nxt >= 0 && nxt < BOARD.length - 1 ? `<button class="pk-mkt-adv" title="Passer à « ${esc(STATUS_LABEL[BOARD[nxt + 1]])} »" ${pk(P, 'next', p.id)}>›</button>` : ''}</div>`;
}
function board(s: MktState, now: number): string {
  const today = dayOf(now); const sel = s.ui.sel;
  const cols = BOARD.map((st) => {
    let items = s.pieces.filter((p) => p.status === st);
    items = st === 'publié' ? items.sort((a, b) => whenOf(b).localeCompare(whenOf(a))) : items.sort((a, b) => (a.planned || '9999').localeCompare(b.planned || '9999') || a.id.localeCompare(b.id));
    const lim = st === 'publié' && !s.ui.all ? 6 : 99; const more = items.length - lim;
    return `<div class="pk-mkt-col"><div class="pk-mkt-ch"><span class="cap">${esc(STATUS_LABEL[st])}</span><span class="cap">${items.length}</span></div>${items.slice(0, lim).map((p) => card(p, sel, today)).join('') || '<div class="pk-mkt-none">—</div>'}${more > 0 ? `<button class="pk-mkt-more cap" ${pk(P, 'all')}>+ ${more} autres</button>` : st === 'publié' && s.ui.all && items.length > 6 ? `<button class="pk-mkt-more cap" ${pk(P, 'all')}>réduire</button>` : ''}</div>`;
  });
  const ab = s.pieces.filter((p) => p.status === 'abandonné').length;
  return `<section class="pk-mkt-board">${cols.join('')}</section>${ab ? `<div class="cap" style="text-transform:none">${ab} contenu${ab > 1 ? 's' : ''} abandonné${ab > 1 ? 's' : ''} ou refusé${ab > 1 ? 's' : ''} (visibles par les agents pour apprendre).</div>` : ''}`;
}
function forms(s: MktState): string {
  const open = s.requests.filter((r) => !r.done);
  const reqs = open.length ? `<div class="pk-mkt-reqs">${open.map((r) => `<span class="pk-mkt-req"><span class="cap">Demande à l'IA${r.answers ? ` · ${r.answers} réponse${r.answers > 1 ? 's' : ''}` : ' · en attente'}</span>${esc(r.text)}<button title="Clore la demande" ${pk(P, 'req-done', r.id)}>✓ clore</button></span>`).join('')}</div>` : '';
  return `<section class="pk-mkt-forms"><div class="cap" style="text-transform:none">Une idée, une demande ? Dis-le à ton IA dans le chat : elle l’ajoute ici et tu valides. Ce qui vaut pour toutes les vidéos va dans les consignes, en bas de page.</div></section>${reqs}`;
}
export function compareHtml(s: MktState, now: number): string {
  const c = compare(s, now); if (!c.n) return '<div class="pk-mkt-cmp"><div class="cap">Comparer</div><div class="empty" style="padding:8px 0">Pas encore de chiffres : renseigne les vues des contenus publiés.</div></div>';
  const block = (title: string, gs: Group[]): string => { const max = Math.max(1, ...gs.map((g) => g.median)); return `<div class="pk-mkt-cb"><div class="cap">${esc(title)}</div>${gs.slice(0, 6).map((g, i) => `<div class="pk-mkt-bar${i === 0 ? ' best' : ''}"><span>${esc(g.label)}</span><i style="width:${Math.max(3, Math.round((g.median / max) * 100))}%"></i><b>${esc(kfmt(g.median))}</b><span class="cap">${g.n} · ${(g.eng * 100).toFixed(1)}%</span></div>`).join('')}</div>`; };
  return `<div class="pk-mkt-cmp"><div class="cap" style="text-transform:none">Vues médianes par contenu publié (${c.n}) · nombre · engagement</div>${block('Accroches', c.byHook)}${block('Formats', c.byFormat)}${block('Plateformes', c.byPlatform)}${s.campaigns.length > 1 ? block('Campagnes', c.byCampaign) : ''}</div>`;
}
export function detail(s: MktState, now: number, inline = false): string {
  const p = s.pieces.find((x) => x.id === s.ui.sel); if (!p) return '';
  const today = dayOf(now); const camp = s.campaigns.find((c) => c.id === p.campaign);
  const opt = (v: string, l: string, on: boolean): string => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;
  const statusBtns = (p.status === 'proposé' ? `<button class="btn fill" ${pk(P, 'ok', p.id)}>✓ Accepter l'idée</button><button class="btn" ${pk(P, 'no', p.id)}>✗ Refuser</button>` : STATUSES.filter((x) => x !== 'proposé').map((x) => `<button class="pk-mkt-st${p.status === x ? ' on' : ''}" ${pk(P, 'move', `${p.id}|${x}`)}>${esc(STATUS_LABEL[x])}</button>`).join(''));
  const pub = p.status === 'publié';
  const m = p.metrics; const metrics = pub ? `<div class="cap">Chiffres${p.metricsBy ? ` · saisis par ${esc(p.metricsBy)}` : ''}${m ? ` · engagement ${(engagement(p) * 100).toFixed(1)} %` : ''}</div><div class="pk-mkt-mgrid">${METRICS.map((k) => `<label><span class="cap">${esc(METRIC_LABEL[k])}</span><input name="m_${k}" inputmode="numeric" value="${m ? m[k] : ''}"></label>`).join('')}</div><div class="pk-mkt-2"><label><span class="cap">Publié le</span><input type="date" name="published" value="${esc(p.published)}"></label><label><span class="cap">Lien</span><input name="link" value="${esc(p.link)}" placeholder="https://…"></label></div>` : '';
  const by = `${p.by === HUMAN ? 'Ajouté par toi' : `Proposé par ${esc(p.by)}`}${p.acceptedBy && p.by !== HUMAN ? ` · accepté par ${esc(p.acceptedBy)}` : ''}${p.request ? ' · en réponse à une demande' : ''}`;
  return `<aside class="pk-mkt-drawer${inline ? ' inline' : ''}" data-pk-form><div class="pk-mkt-dh"><span class="cap">${esc(STATUS_LABEL[p.status])} · ${esc(p.id)}</span><button class="pk-mkt-x" aria-label="Fermer" ${pk(P, 'close')}>✕</button></div>
    <label><span class="cap">Accroche (3 premières secondes)</span><textarea name="hook" rows="2" class="pk-mkt-hook">${esc(p.hook)}</textarea></label>
    <label><span class="cap">Titre</span><input name="title" value="${esc(p.title)}"></label>
    <div class="pk-mkt-sts">${statusBtns}</div>
    ${p.status === 'proposé' ? '' : `<div class="btns"><button class="btn fill" ${pk(P, 'montage', p.id)}>▶ Monter cette vidéo</button></div>`}
    <div class="pk-mkt-2"><label><span class="cap">Format</span><select name="format">${FORMATS.map((f) => opt(f, FORMAT_LABEL[f], p.format === f)).join('')}</select></label><label><span class="cap">${pub ? 'Prévu le' : 'Date prévue'}</span><input type="date" name="planned" value="${esc(p.planned)}"></label></div>
    <div class="pk-mkt-plats">${PLATFORMS.map((x) => `<label><input type="checkbox" name="p_${x}"${p.platforms.includes(x) ? ' checked' : ''}>${esc(PLATFORM_LABEL[x])}</label>`).join('')}</div>
    <div class="pk-mkt-2"><label><span class="cap">Campagne</span><select name="campaign">${opt('', '—', !p.campaign)}${s.campaigns.map((c) => opt(c.id, c.name, c.id === p.campaign)).join('')}</select></label><label><span class="cap">Montage Studio (nom)</span><input name="montage" value="${esc(p.montage)}" placeholder="ex. trois-ia"></label></div>
    <div class="pk-mkt-2"><label><span class="cap">Style (une façon de faire)</span><input name="style" value="${esc(p.style)}" maxlength="40" placeholder="ex. face caméra punchy"></label><label><span class="cap">Confiance dans ce style</span><select name="level" ${p.style ? '' : 'disabled'}>${LEVELS.map((l) => opt(l, LEVEL_LABEL[l], levelFor(s, p.style || '') === l)).join('')}</select></label></div>
    ${p.pub ? `<div class="pk-mkt-pub"><span class="cap">Publication ${esc(PROFILES[p.pub.network].label)} · ${esc(p.pub.state === 'published' ? 'publiée' : p.pub.state === 'failed' ? 'échec' : p.pub.state === 'sending' ? 'envoi…' : 'préparée')}${p.pub.by ? ` par ${esc(p.pub.by)}` : ''}</span><div>${esc(p.pub.file)} · ${Math.round(p.pub.duration)} s</div><div class="pk-mkt-cap">${esc(p.pub.caption.slice(0, 160))}${p.pub.caption.length > 160 ? '…' : ''}</div>${p.pub.error ? `<div class="pk-mkt-err">${esc(p.pub.error)}</div>` : ''}<div class="btns">${p.pub.state === 'published' ? (p.pub.network === 'tiktok' ? `<button class="btn" ${pk(P, 'tiktok-sync', p.id)}>↻ Actualiser les chiffres</button>` : '') : `<button class="btn fill" ${pk(P, 'tiktok', p.id)}>${p.pub.network !== 'tiktok' ? '📦 Ouvrir le dossier à publier…' : p.pub.state === 'sending' ? '↻ Vérifier l\'envoi' : '▶ Publier sur TikTok…'}</button>${p.pub.state === 'sending' ? '' : `<button class="btn" ${pk(P, 'pub_clear', p.id)}>Écarter</button>`}`}</div></div>` : ''}
    ${camp && camp.message ? `<div class="pk-mkt-msg"><span class="cap">Message clé · ${esc(camp.name)}</span>${esc(camp.message)}</div>` : ''}
    <label><span class="cap">Script</span><textarea name="script" rows="5">${esc(p.script)}</textarea></label>
    <label><span class="cap">Plans à tourner (un par ligne)</span><textarea name="shots" rows="3">${esc(p.shots.join('\n'))}</textarea></label>
    ${metrics}
    <label><span class="cap">Notes et leçons</span><textarea name="notes" rows="2">${esc(p.notes)}</textarea></label>
    <div class="cap" style="text-transform:none">${by}${p.planned && !pub ? ` · prévu ${esc(fmtDay(p.planned, today))}` : ''}</div>
    <div class="btns"><button class="btn fill" ${pk(P, 'save', p.id)}>Enregistrer</button><button class="btn" ${pk(P, 'del', p.id)}>Supprimer</button></div></aside>`;
}
export function view2d(s: MktState, ctx: PlugCtx): string {
  if (!s.pieces.length && !s.campaigns.length) return `<div class="pk-mkt">${forms(s)}<div class="panel pk-mkt-emptyp"><div style="font-size:20px;font-weight:600">Aucun contenu pour l'instant.</div><div class="cap" style="text-transform:none">Note une idée ci-dessus, ou demandes-en à l'IA : tes agents proposent, tu valides d'un clic, puis chaque vidéo avance d'idée à publiée.</div><div class="btns"><button class="btn" ${pk(P, 'sample')}>Charger un exemple (30 vidéos sur 8 semaines)</button></div></div></div>`;
  return `<div class="pk-mkt">${summary(s, ctx.now)}${validation(s)}${week(s, ctx.now)}${forms(s)}${s.ui.cmp ? compareHtml(s, ctx.now) : ''}<div class="pk-mkt-bar2"><button class="pk-mkt-link cap" ${pk(P, 'cmp')}>${s.ui.cmp ? 'Masquer la comparaison' : 'Comparer : ce qui marche'}</button></div>${board(s, ctx.now)}${detail(s, ctx.now)}</div>`;
}
export function view3d(s: MktState, ctx: PlugCtx): string {
  const c = cadence(s, ctx.now); const d = s.ui.sel ? detail(s, ctx.now, true) : '';
  return `<div class="pk-mkt pk-mkt-3dwrap">${c.gapSoon ? `<div class="pk-mkt-alert"><i class="adot"></i>Rien de prévu dans les 3 prochains jours : le trou est en orange sur l'axe du temps.</div>` : ''}<div class="pk-mkt-stage"><div id="pk3d" class="pk3d"></div>${d ? `<div class="pk-mkt-over">${d}</div>` : ''}<div class="pk-mkt-hint cap">Glisser = tourner · molette = zoom · clic = détail · double-clic = tout voir</div></div><div class="pk-mkt-under">${legend()}<button class="pk-mkt-link cap" ${pk(P, 'cmp')}>${s.ui.cmp ? 'Masquer la comparaison' : 'Comparer : ce qui marche'}</button></div>${s.ui.cmp ? compareHtml(s, ctx.now) : ''}</div>`;
}
function legend(): string {
  return `<div class="pk-mkt-legend"><div class="pk-mkt-lg"><span>→</span>temps · <span>↑</span>vues (log)</div><div class="pk-mkt-lg"><span>≡</span>une allée par plateforme</div><div class="pk-mkt-lg"><span>◇</span>contour = pas encore publié</div><div class="pk-mkt-lg"><span><i class="sdot"></i></span>face caméra · ■ écran · ◆ montage · ▲ tendance</div><div class="pk-mkt-lg"><span>—</span>une couleur par campagne</div><div class="pk-mkt-lg"><span style="color:${ORANGE}">━</span>plus de 3 jours sans publier</div></div>`;
}

registerPlugin<MktState>({
  id: 'marketing', label: 'Contenus', env: 'studio', about: 'Vidéos courtes : l\'IA propose, tu valides et publies', store: 'marketing.json',
  blank, parse, serialize, tools: TOOLS, handle, view2d, view3d, action,
  mount3d: (host, s, act) => mountMarketing(host, s, act),
});
