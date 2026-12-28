/** Plugin Revue de travail : après une session, l'agent déclare ce qu'il a changé (fichiers + pourquoi), les tests lancés, ses hypothèses et ce qu'il n'a pas fait ; l'humain voit tout sur un seul écran, avec ce qui n'est pas vérifié en orange, et accepte ou refuse chaque point. Modèle pur + vues ; la 3D passe par kit3d. */
import { registerPlugin, pk, type PlugCtx, type ToolOut, type Scene3 } from '../kit';
import { HUMAN, agentName, safeClient } from '../project';
import { mount3 } from '../scenes3d';
import type { Graph3, P3, L3 } from '../kit3d';

export type ItemKind = 'file' | 'test' | 'assumption' | 'todo';
export type Verdict = 'pending' | 'accepted' | 'refused';
export type TestResult = 'pass' | 'fail' | 'skip' | 'unknown';
export interface RItem { id: string; kind: ItemKind; text: string; note: string; result: TestResult; covers: string[]; verdict: Verdict; comment: string; by: string; t: number }
export interface Review { id: string; title: string; by: string; created: number; seen: boolean; items: RItem[] }
export interface VState { reviews: Review[]; open: string; ui: { sel: string; err: string; confirm: string } }

const MAX_REVIEWS = 100, MAX_ITEMS = 300;
const KIND_LIMIT: Record<ItemKind, number> = { file: 150, test: 60, assumption: 40, todo: 40 };
export const KIND_FR: Record<ItemKind, string> = { file: 'Fichier', test: 'Test', assumption: 'Hypothèse', todo: 'Pas fait' };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
const one = (v: unknown, n: number): string => clip(v, n).replace(/\s+/g, ' ');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
let seq = 0;
const newId = (p: string, now: number): string => `${p}${now.toString(36)}${(seq++).toString(36)}`;
const KINDS: ItemKind[] = ['file', 'test', 'assumption', 'todo'];
const VERDICTS: Verdict[] = ['pending', 'accepted', 'refused'];
export const normPath = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/').trim();

/** Résultat d'un test écrit librement par l'agent (« passed », « OK », « 3 failures », true…). */
export function resultOf(v: unknown): TestResult {
  if (v === true) return 'pass'; if (v === false) return 'fail';
  const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/\b0\s*(failed|failures?|failing|errors?)\b/g, '') : '';
  if (/^(pass|passed|ok|green|success|succès|réussi|vert|✓|true)\b/.test(s) || /^\d+\s*(passed|pass|ok)\b(?!.*fail)/.test(s)) return 'pass';
  if (/(fail|échec|echec|error|erreur|red|rouge|ko|✗|broken|false)/.test(s)) return 'fail';
  if (/^(skip|skipped|ignor|pending|todo|not run|non lancé)/.test(s)) return 'skip';
  return 'unknown';
}

/* ---------- lecture / écriture ---------- */
function pItem(r: unknown): RItem | null {
  const o = obj(r); const id = one(o.id, 40), text = one(o.text, 400); const kind = KINDS.includes(o.kind as ItemKind) ? (o.kind as ItemKind) : null;
  if (!id || !text || !kind) return null;
  return { id, kind, text, note: clip(o.note, 600), result: (['pass', 'fail', 'skip', 'unknown'] as string[]).includes(String(o.result)) ? (o.result as TestResult) : 'unknown', covers: arr(o.covers).map((x) => normPath(one(x, 300))).filter(Boolean).slice(0, 40), verdict: VERDICTS.includes(o.verdict as Verdict) ? (o.verdict as Verdict) : 'pending', comment: clip(o.comment, 1000), by: one(o.by, 40), t: num(o.t) };
}
export const blank = (): VState => ({ reviews: [], open: '', ui: { sel: '', err: '', confirm: '' } });
export function parse(text: string | null): VState {
  const s = blank(); if (!text) return s;
  try {
    const j = obj(JSON.parse(text)); const seen = new Set<string>();
    for (const r of arr(j.reviews)) {
      const o = obj(r); const id = one(o.id, 40), title = one(o.title, 200); if (!id || !title || seen.has(id)) continue; seen.add(id);
      const ids = new Set<string>(); const items = arr(o.items).map(pItem).filter((x): x is RItem => !!x && !ids.has(x.id) && !!ids.add(x.id)).slice(0, MAX_ITEMS);
      s.reviews.push({ id, title, by: one(o.by, 40) || 'agent', created: num(o.created), seen: o.seen === true, items });
      if (s.reviews.length >= MAX_REVIEWS) break;
    }
    const open = one(j.open, 40); s.open = seen.has(open) ? open : '';
  } catch { /* illisible : à vide */ }
  return s;
}
export const serialize = (s: VState): string => JSON.stringify({ v: 1, open: s.open, reviews: s.reviews }, null, 1);

/* ---------- preuve : ce qui est vérifié par un test réussi ---------- */
const GENERIC = new Set(['index', 'main', 'mod', 'lib', 'test', 'tests', 'app', 'util', 'utils', 'types', 'readme', 'package']);
const stem = (p: string): string => { const b = normPath(p).split('/').pop() ?? ''; return b.replace(/\.(test|spec)\./, '.').replace(/\.[^.]+$/, '').toLowerCase(); };
/** Un test couvre un fichier s'il le cite dans `covers` (chemin exact ou dossier parent, `*` = tout), ou si son nom contient le nom du fichier (3 lettres au moins). */
export function covers(t: RItem, path: string): boolean {
  const p = normPath(path).toLowerCase();
  if (t.covers.some((c) => { const x = c.toLowerCase().replace(/\/$/, ''); return x === '*' || x === p || p.startsWith(x + '/'); })) return true;
  const st = stem(path); return st.length >= 3 && !GENERIC.has(st) && t.text.toLowerCase().includes(st);
}
export type Evidence = 'tested' | 'failing' | 'none';
export function evidence(r: Review, f: RItem): Evidence {
  const ts = r.items.filter((t) => t.kind === 'test' && covers(t, f.text));
  return ts.some((t) => t.result === 'fail') ? 'failing' : ts.some((t) => t.result === 'pass') ? 'tested' : 'none';
}
/** « Non vérifié » : fichiers sans test réussi qui les couvre (ou avec un test en échec), tests non réussis, hypothèses. */
export function unverified(r: Review): RItem[] {
  return r.items.filter((i) => (i.kind === 'file' && evidence(r, i) !== 'tested') || (i.kind === 'test' && i.result !== 'pass') || i.kind === 'assumption');
}
export const isUnverified = (r: Review, i: RItem): boolean => (i.kind === 'file' && evidence(r, i) !== 'tested') || (i.kind === 'test' && i.result !== 'pass') || i.kind === 'assumption';
export function tally(r: Review): { pending: number; accepted: number; refused: number; unverified: number; files: number; tests: number; passed: number } {
  const c = { pending: 0, accepted: 0, refused: 0, unverified: unverified(r).length, files: 0, tests: 0, passed: 0 };
  for (const i of r.items) { c[i.verdict]++; if (i.kind === 'file') c.files++; if (i.kind === 'test') { c.tests++; if (i.result === 'pass') c.passed++; } }
  return c;
}
export function status(r: Review): { text: string; tone: 'bad' | 'warn' | 'ok' | 'new' } {
  const c = tally(r);
  if (c.refused) return { text: `${c.refused} refusé${c.refused > 1 ? 's' : ''} · à reprendre`, tone: 'bad' };
  if (!r.seen) return { text: 'à relire', tone: 'new' };
  if (c.pending) return { text: `${c.pending} à trancher`, tone: 'warn' };
  return { text: 'accepté', tone: 'ok' };
}
export const newest = (s: VState): Review[] => s.reviews.slice().sort((a, b) => b.created - a.created || (a.id < b.id ? 1 : -1));
export function byFolder(files: RItem[]): { folder: string; files: RItem[] }[] {
  const m = new Map<string, RItem[]>();
  for (const f of files) { const p = normPath(f.text); const i = p.lastIndexOf('/'); const k = i < 0 ? '(racine)' : p.slice(0, i); (m.get(k) ?? m.set(k, []).get(k) as RItem[]).push(f); }
  return [...m].map(([folder, fs]) => ({ folder, files: fs })).sort((a, b) => a.folder.localeCompare(b.folder));
}

/* ---------- outils MCP ---------- */
const stamp = (t: number): string => (t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '?');
function split(s: string): [string, string] { const m = s.match(/^(.+?)\s+(?:—|–|-|:)\s+(.+)$/); return m ? [m[1].trim(), m[2].trim()] : [s.trim(), '']; }
export function itemsFromArgs(a: Record<string, unknown>, by: string, now: number): { items: RItem[]; warn: string[] } {
  const items: RItem[] = []; const warn: string[] = []; let n = 0;
  const push = (kind: ItemKind, text: string, note: string, extra: Partial<RItem> = {}): void => {
    if (!text) return; if (items.filter((i) => i.kind === kind).length >= KIND_LIMIT[kind]) { warn.push(`too many ${kind} items, extra ignored`); return; }
    if (kind === 'file' && items.some((i) => i.kind === 'file' && i.text === text)) return;
    items.push({ id: `i${++n}`, kind, text, note, result: 'unknown', covers: [], verdict: 'pending', comment: '', by, t: now, ...extra });
  };
  for (const x of arr(a.files_changed ?? a.files)) {
    if (typeof x === 'string') { const [p, w] = split(x); push('file', normPath(p).slice(0, 300), w.slice(0, 300)); continue; }
    const o = obj(x); push('file', normPath(one(o.path ?? o.file, 300)), one(o.why ?? o.reason ?? o.note, 300));
  }
  for (const x of arr(a.tests_run ?? a.tests)) {
    if (typeof x === 'string') { const m = x.match(/^(.+?)\s*(?::|—|–|=>|->)\s*([^:—–]+)$/); const name = (m ? m[1] : x).trim().slice(0, 300); push('test', name, '', { result: resultOf(m ? m[2] : '') }); continue; }
    const o = obj(x); const name = one(o.name ?? o.command ?? o.test, 300);
    push('test', name, clip(o.output ?? o.note ?? o.details, 600), { result: resultOf(o.result ?? o.status ?? o.passed), covers: arr(o.covers ?? o.files).map((y) => normPath(one(y, 300))).filter(Boolean).slice(0, 40) });
  }
  for (const x of arr(a.assumptions)) push('assumption', typeof x === 'string' ? one(x, 400) : one(obj(x).text, 400), typeof x === 'string' ? '' : one(obj(x).why, 300));
  for (const x of arr(a.not_done ?? a.todo)) push('todo', typeof x === 'string' ? one(x, 400) : one(obj(x).text ?? obj(x).what, 400), typeof x === 'string' ? '' : one(obj(x).why ?? obj(x).reason, 300));
  return { items, warn };
}
export function readText(r: Review): string {
  const c = tally(r); const line = (i: RItem): string => `- [${i.id}] ${i.kind} ${i.text}${i.kind === 'test' ? ` (${i.result})` : ''}${i.comment ? ` | user comment: ${i.comment}` : ''}`;
  const pick = (v: Verdict): RItem[] => r.items.filter((i) => i.verdict === v);
  const un = unverified(r);
  return [
    `REVIEW ${r.id} "${r.title}" (declared by ${r.by}, ${stamp(r.created)})`,
    `User verdicts: ${c.refused} refused, ${c.accepted} accepted, ${c.pending} pending. ${r.seen ? 'Seen by the user.' : 'NOT YET SEEN by the user.'}`,
    '', '== REFUSED BY THE USER (fix or revert these first) ==', ...(pick('refused').length ? pick('refused').map(line) : ['(none)']),
    '', '== ACCEPTED BY THE USER ==', ...(pick('accepted').length ? pick('accepted').map(line) : ['(none)']),
    '', '== NO VERDICT YET (do not treat as approved) ==', ...(pick('pending').length ? pick('pending').map(line) : ['(none)']),
    '', '== NOT VERIFIED (declared without passing test evidence) ==', ...(un.length ? un.map((i) => `- ${i.kind} ${i.text}${i.kind === 'file' && evidence(r, i) === 'failing' ? ' (a covering test FAILS)' : ''}`) : ['(none)']),
  ].join('\n');
}
export function handle(s: VState, tool: string, a: Record<string, unknown>, client: string, now: number): ToolOut {
  const who = agentName(safeClient(client));
  const ok = (text: string, dirty = false): ToolOut => ({ text, isError: false, dirty }), bad = (text: string): ToolOut => ({ text, isError: true, dirty: false });
  switch (tool) {
    case 'review_submit': {
      const title = one(a.title ?? a.task, 200); if (!title) return bad('title (or task) is required.');
      const { items, warn } = itemsFromArgs(a, who, now);
      if (!items.length) return bad('Nothing to review: give files_changed, tests_run, assumptions or not_done.');
      const r: Review = { id: newId('v', now), title, by: who, created: now, seen: false, items };
      s.reviews.push(r); if (s.reviews.length > MAX_REVIEWS) s.reviews.splice(0, s.reviews.length - MAX_REVIEWS);
      const c = tally(r);
      return ok(`Review ${r.id} saved: ${c.files} file(s), ${c.tests} test(s) (${c.passed} passed), ${c.unverified} item(s) not verified. Only the user accepts or refuses items, in Vaultimate (Projet > Revue de travail). Later call review_read {"id":"${r.id}"} to get their verdicts and comments.${warn.length ? `\nWarnings: ${[...new Set(warn)].join('; ')}.` : ''}`, true);
    }
    case 'review_list': {
      const rows = newest(s).slice(0, 50);
      return ok(rows.length ? rows.map((r) => { const c = tally(r); return `${r.id} ${stamp(r.created)} by ${r.by}: ${r.title} | ${c.refused} refused, ${c.accepted} accepted, ${c.pending} pending, ${c.unverified} not verified`; }).join('\n') : 'No review. Submit one with review_submit at the end of a work session.');
    }
    case 'review_read': {
      const id = one(a.id, 40); const r = id ? s.reviews.find((x) => x.id === id) : newest(s)[0];
      return r ? ok(readText(r)) : bad(id ? `Unknown review id "${id}" (see review_list).` : 'No review yet.');
    }
    default: return bad(`unknown tool: ${tool}`);
  }
}

/* ---------- actions de l'humain ---------- */
const input = (raw: string): Record<string, string> => { try { const o = JSON.parse(raw) as unknown; return o && typeof o === 'object' ? (o as Record<string, string>) : {}; } catch { return {}; } };
export function act(s: VState, action: string, arg: string, now: number, raw: string): boolean {
  s.ui.err = ''; const confirming = s.ui.confirm; s.ui.confirm = '';
  if (action === 'open') { s.ui.sel = ''; const r = s.reviews.find((x) => x.id === arg); if (!r) return false; const ch = s.open !== r.id || !r.seen; s.open = r.id; r.seen = true; return ch; }
  if (action === 'close') { s.ui.sel = ''; const ch = !!s.open; s.open = ''; return ch; }
  const r = s.reviews.find((x) => x.id === s.open); if (!r) return false;
  const it = r.items.find((i) => i.id === arg);
  const set = (i: RItem, v: Verdict): boolean => { if (i.verdict === v) return false; i.verdict = v; i.by = HUMAN; i.t = now; return true; };
  switch (action) {
    case 'sel': s.ui.sel = s.ui.sel === arg || !it ? '' : arg; return false;
    case 'ok': return it ? set(it, it.verdict === 'accepted' ? 'pending' : 'accepted') : false;
    case 'ko': if (!it) return false; s.ui.sel = it.id; return set(it, it.verdict === 'refused' ? 'pending' : 'refused');
    case 'comment': { if (!it) return false; const c = clip(input(raw).comment, 1000); if (c === it.comment) return false; it.comment = c; it.by = HUMAN; it.t = now; return true; }
    case 'okall': { let ch = false; for (const i of r.items) if (i.verdict === 'pending' && !isUnverified(r, i) && i.kind !== 'todo') ch = set(i, 'accepted') || ch; if (!ch) s.ui.err = 'Rien de vérifié à accepter : tranche les points restants un par un.'; return ch; }
    case 'remove': { if (confirming !== r.id) { s.ui.confirm = r.id; return false; } s.reviews = s.reviews.filter((x) => x.id !== r.id); s.open = ''; s.ui.sel = ''; return true; }
    default: return false;
  }
}

/* ---------- vues ---------- */
const P = 'revue';
const ago = (t: number, now: number): string => { const m = Math.max(0, Math.round((now - t) / 60000)); return !t ? '' : m < 1 ? 'à l\'instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };
const MARK: Record<Verdict, string> = { pending: '○', accepted: '✓', refused: '✗' };
function evChip(r: Review, i: RItem): string {
  if (i.kind === 'file') { const e = evidence(r, i); return e === 'tested' ? '<span class="pk-revue-ev ok">testé</span>' : e === 'failing' ? '<span class="pk-revue-ev bad">test en échec</span>' : '<span class="pk-revue-ev warn">non vérifié</span>'; }
  if (i.kind === 'test') return i.result === 'pass' ? '<span class="pk-revue-ev ok">réussi</span>' : i.result === 'fail' ? '<span class="pk-revue-ev bad">échec</span>' : `<span class="pk-revue-ev warn">${i.result === 'skip' ? 'non lancé' : 'résultat inconnu'}</span>`;
  if (i.kind === 'assumption') return '<span class="pk-revue-ev warn">supposé</span>';
  return '';
}
function row(r: Review, i: RItem, sel: string): string {
  const open = sel === i.id;
  const main = i.kind === 'file' ? `<span class="mono pk-revue-path">${esc(normPath(i.text).split('/').pop() ?? i.text)}</span>` : `<span class="pk-revue-tx">${esc(i.text)}</span>`;
  return `<div class="pk-revue-it v-${i.verdict}${open ? ' on' : ''}${isUnverified(r, i) ? ' un' : ''}">
    <button class="pk-revue-rb" ${pk(P, 'sel', i.id)} aria-expanded="${open}"><span class="pk-revue-mk">${MARK[i.verdict]}</span>${main}${i.note ? `<span class="pk-revue-why">${esc(i.note)}</span>` : ''}${evChip(r, i)}${i.comment ? '<span class="pk-revue-cmi" title="commenté">“”</span>' : ''}</button>
    <span class="pk-revue-acts"><button class="pk-revue-v ok${i.verdict === 'accepted' ? ' on' : ''}" ${pk(P, 'ok', i.id)} aria-label="Accepter" title="Accepter">✓</button><button class="pk-revue-v ko${i.verdict === 'refused' ? ' on' : ''}" ${pk(P, 'ko', i.id)} aria-label="Refuser" title="Refuser">✗</button></span>
    ${open ? detail(r, i) : ''}</div>`;
}
function detail(r: Review, i: RItem): string {
  const tests = i.kind === 'file' ? r.items.filter((t) => t.kind === 'test' && covers(t, i.text)) : [];
  const files = i.kind === 'test' ? r.items.filter((f) => f.kind === 'file' && covers(i, f.text)) : [];
  return `<div class="pk-revue-det" data-pk-form>
    ${i.kind === 'file' ? `<div class="mono pk-revue-full">${esc(i.text)}</div>` : ''}
    ${i.kind === 'file' ? `<div class="cap" style="text-transform:none">${tests.length ? `Tests qui le couvrent : ${tests.map((t) => `${esc(t.text)} (${t.result === 'pass' ? 'réussi' : t.result === 'fail' ? 'échec' : 'inconnu'})`).join(', ')}` : 'Aucun test déclaré ne couvre ce fichier.'}</div>` : ''}
    ${i.kind === 'test' ? `<div class="cap" style="text-transform:none">${files.length ? `Couvre : ${files.map((f) => esc(f.text)).join(', ')}` : 'Ne couvre aucun fichier déclaré.'}</div>${i.note ? `<pre class="pk-revue-out">${esc(i.note)}</pre>` : ''}` : ''}
    <div class="pk-revue-row"><input class="inp" name="comment" value="${esc(i.comment)}" placeholder="${i.verdict === 'refused' ? 'Pourquoi ? Que faut-il faire à la place ?' : 'Un commentaire pour l\'agent…'}" maxlength="1000"><button class="btn${i.verdict === 'refused' ? ' fill' : ''}" ${pk(P, 'comment', i.id)}>Enregistrer</button></div></div>`;
}
function listHtml(s: VState, now: number): string {
  return `<div class="pk-revue-list">${newest(s).map((r) => { const st = status(r); return `<button class="pk-revue-li${r.id === s.open ? ' on' : ''}" ${pk(P, 'open', r.id)}><span class="pk-revue-lt" translate="no">${esc(r.title)}</span><span class="cap" style="text-transform:none;letter-spacing:.04em">${esc(r.by)} · ${esc(ago(r.created, now))}</span><span class="pk-revue-st t-${st.tone}">${esc(st.text)}</span></button>`; }).join('')}</div>`;
}
const EMPTY = `<div class="pk-revue-empty"><div style="font-size:20px;font-weight:600">Aucune revue pour l'instant.</div>
  <div>L’agent déclare ce qu’il a changé. Ce qui n’est <b style="color:#ff8a1f">pas vérifié</b> ressort : accepte ✓ ou refuse ✗.</div>
  <div class="cap" style="text-transform:none">Demande à l'agent : « termine par review_submit ».</div></div>`;
const section = (title: string, n: number, body: string, extra = ''): string => (n ? `<section class="pk-revue-sec"><div class="pk-revue-h">${title} <span class="cap">${n}</span>${extra}</div>${body}</section>` : '');
export function view2d(s: VState, ctx: PlugCtx): string {
  if (!s.reviews.length) return EMPTY;
  const left = `<div class="pk-revue-left"><div class="cap">Revues · ${s.reviews.length}</div>${listHtml(s, ctx.now)}</div>`;
  const r = s.reviews.find((x) => x.id === s.open);
  if (!r) return `<div class="pk-revue-grid">${left}<div class="pk-revue-pick">← Ouvre une revue : la plus récente est en haut.</div></div>`;
  const c = tally(r), un = unverified(r), st = status(r);
  const files = r.items.filter((i) => i.kind === 'file'), tests = r.items.filter((i) => i.kind === 'test'), asm = r.items.filter((i) => i.kind === 'assumption'), todo = r.items.filter((i) => i.kind === 'todo');
  const verifiedPending = r.items.filter((i) => i.verdict === 'pending' && !isUnverified(r, i) && i.kind !== 'todo').length;
  const kpi = (n: number | string, label: string, tone = ''): string => `<div class="kpi${tone ? ` pk-revue-k ${tone}` : ''}"><div class="kn">${n}</div><div class="cap ks">${label}</div></div>`;
  const others = s.reviews.filter((x) => x.id !== r.id && (!x.seen || tally(x).pending)).length;
  return `<div class="pk-revue-main pk-revue-page">
    <div class="pk-revue-back"><button class="pk-revue-lnk" ${pk(P, 'close', '')}>← Toutes les revues · ${s.reviews.length}</button>${others ? `<span class="pk-revue-st t-warn">${others} autre${others > 1 ? 's' : ''} à voir</span>` : ''}</div>
    <div class="pk-revue-title"><div><div style="font-size:26px;font-weight:600;line-height:1.2" translate="no">${esc(r.title)}</div><div class="cap" style="text-transform:none;letter-spacing:.04em">déclaré par ${esc(r.by)} · ${esc(ago(r.created, ctx.now))} · <span class="pk-revue-st t-${st.tone}">${esc(st.text)}</span></div></div>
      <div class="btns"><button class="pk-revue-lnk bad" ${pk(P, 'remove', r.id)}>${s.ui.confirm === r.id ? 'confirmer la suppression ?' : 'supprimer'}</button></div></div>
    ${s.ui.err ? `<div class="err"><i class="adot"></i>${esc(s.ui.err)}</div>` : ''}
    <div class="kpis pk-revue-kpis">${kpi(c.files, 'fichiers modifiés')}${kpi(`${c.passed}/${c.tests}`, 'tests réussis', c.passed < c.tests ? 'bad' : '')}${kpi(c.unverified, 'non vérifiés', c.unverified ? 'warn' : '')}${kpi(c.refused, 'refusés', c.refused ? 'bad' : '')}${kpi(c.pending, 'à trancher')}</div>
    <div class="pk-revue-cta"><button class="btn fill" ${pk(P, 'okall', r.id)}${verifiedPending ? '' : ' disabled'}>✓ Accepter tout ce qui est vérifié (${verifiedPending})</button><span class="cap" style="text-transform:none">Le reste (en orange) se tranche point par point : ✓ accepter, ✗ refuser + dire pourquoi.</span></div>
    ${un.length ? `<div class="pk-revue-warn"><div class="pk-revue-h" style="color:#ff8a1f">Non vérifié <span class="cap" style="color:#ff8a1f">${un.length}</span></div><div class="pk-revue-wl">${un.map((i) => `<button class="pk-revue-wi v-${i.verdict}" ${pk(P, 'sel', i.id)}><span class="pk-revue-wm">${MARK[i.verdict]}</span><span class="cap">${KIND_FR[i.kind]}</span> ${esc(i.kind === 'file' ? normPath(i.text) : i.text)}${i.kind === 'file' && evidence(r, i) === 'failing' ? ' <b style="color:#ff3b30">· test en échec</b>' : ''}</button>`).join('')}</div></div>` : '<div class="pk-revue-good">Tout ce qui est déclaré est couvert par un test réussi.</div>'}
    ${section('Fichiers modifiés', files.length, byFolder(files).map((g) => `<div class="pk-revue-fold"><div class="pk-revue-fh mono">${esc(g.folder)}/</div>${g.files.map((i) => row(r, i, s.ui.sel)).join('')}</div>`).join(''))}
    ${section('Tests lancés', tests.length, tests.map((i) => row(r, i, s.ui.sel)).join(''))}
    ${section('Hypothèses de l\'agent', asm.length, asm.map((i) => row(r, i, s.ui.sel)).join(''))}
    ${section('Pas fait', todo.length, todo.map((i) => row(r, i, s.ui.sel)).join(''), '<span class="cap" style="text-transform:none;margin-left:8px">✓ = d\'accord pour plus tard · ✗ = il faut le faire</span>')}
  </div>`;
}
function card(r: Review, i: RItem): string {
  return `<div class="pk-revue-card v-${i.verdict}${isUnverified(r, i) ? ' un' : ''}"><div class="cap">${KIND_FR[i.kind]} · ${i.verdict === 'accepted' ? 'accepté' : i.verdict === 'refused' ? 'refusé' : 'à trancher'}</div>
    <div class="${i.kind === 'file' ? 'mono pk-revue-path' : 'pk-revue-tx'}" style="white-space:normal;word-break:break-all">${esc(i.text)}</div>${i.note && i.kind !== 'test' ? `<div class="pk-revue-why" style="white-space:normal">${esc(i.note)}</div>` : ''}<div>${evChip(r, i)}</div>
    <div class="pk-revue-acts" style="padding:0"><button class="pk-revue-v ok${i.verdict === 'accepted' ? ' on' : ''}" ${pk(P, 'ok', i.id)} aria-label="Accepter">✓</button><button class="pk-revue-v ko${i.verdict === 'refused' ? ' on' : ''}" ${pk(P, 'ko', i.id)} aria-label="Refuser">✗</button></div>
    ${detail(r, i)}</div>`;
}
export function view3d(s: VState, ctx: PlugCtx): string {
  if (!s.reviews.length) return EMPTY;
  const r = s.reviews.find((x) => x.id === s.open) ?? newest(s)[0]; const i = r.items.find((x) => x.id === s.ui.sel); const c = tally(r);
  const leg = (col: string, t: string): string => `<span><span style="color:${col}"><i class="sdot"></i></span> ${t}</span>`;
  return `<div class="pk-revue-g3">
    <div class="panel" style="padding:0;min-width:0"><div id="pk3d" class="pk3d" style="position:relative;height:min(70vh,660px);background:#000"></div>
      <div class="cap pk-revue-leg">${leg('#f2f2f2', 'accepté')}${leg('#ff3b30', 'refusé')}${leg('#ff8a1f', 'non vérifié')}${leg('#6f6f6f', 'à trancher')}<span>· point sombre = dossier · glisser = tourner · clic = détail</span></div></div>
    <div class="pk-revue-side"><div style="font-size:20px;font-weight:600;line-height:1.2" translate="no">${esc(r.title)}</div>
      <div class="cap" style="text-transform:none">${esc(r.by)} · ${esc(ago(r.created, ctx.now))} · ${c.files} fichiers · ${c.unverified} non vérifiés · ${c.refused} refusés</div>
      ${s.ui.err ? `<div class="err"><i class="adot"></i>${esc(s.ui.err)}</div>` : ''}
      ${i ? card(r, i) : '<div class="cap" style="text-transform:none">Clique un point : le fichier s\'affiche ici, avec ✓ / ✗ et un commentaire.</div>'}
      <div class="cap" style="margin-top:8px">Revues</div>${listHtml(s, ctx.now)}</div></div>`;
}

/* ---------- 3D : carte de la revue ---------- */
export const VCOL = { accepted: 0xf2f2f2, refused: 0xff3b30, unverified: 0xff8a1f, pending: 0x6f6f6f, folder: 0x3a3a3a };
export function colorOf(r: Review, i: RItem): number { return i.verdict === 'accepted' ? VCOL.accepted : i.verdict === 'refused' ? VCOL.refused : isUnverified(r, i) ? VCOL.unverified : VCOL.pending; }
const cut = (t: string, n: number): string => (t.length > n ? t.slice(0, n - 1) + '…' : t);
/** Une rangée de dossiers face à la caméra de départ de kit3d ; au-dessus de chaque dossier, ses fichiers en colonne ; tout en haut les tests (reliés aux fichiers qu'ils couvrent) ; en bas les hypothèses et ce qui n'est pas fait. Un peu de profondeur pour le relief. Déterministe. */
export function graph3(r: Review | undefined): Graph3 {
  if (!r) return { points: [], links: [] };
  const points: P3[] = []; const links: L3[] = []; const groups = byFolder(r.items.filter((i) => i.kind === 'file'));
  const right = [Math.cos(0.6), -Math.sin(0.6)], depth = [Math.sin(0.6), Math.cos(0.6)];
  const at = (t: number, y: number, d: number): { x: number; y: number; z: number } => ({ x: t * right[0] + d * depth[0], y, z: t * right[1] + d * depth[1] });
  const COLW = 9, ROW = 2.4; const tallest = Math.max(1, ...groups.map((g) => g.files.length));
  groups.forEach((g, gi) => {
    const t = (gi - (groups.length - 1) / 2) * COLW, d = Math.cos(gi * 1.3) * 2, fid = `dir:${g.folder}`;
    points.push({ id: fid, label: `${cut(g.folder, 26)}/`, ...at(t, 0, d), color: VCOL.folder, size: 0.3 });
    g.files.forEach((f, fi) => {
      points.push({ id: f.id, label: cut(normPath(f.text).split('/').pop() ?? f.text, 24), ...at(t + (fi % 2 ? 0.6 : -0.6), 1.9 + fi * ROW, d + (fi % 2 ? 0.8 : -0.8)), color: colorOf(r, f), size: 0.42 });
      links.push({ from: fid, to: f.id });
    });
  });
  const tests = r.items.filter((i) => i.kind === 'test'), ty = 1.9 + tallest * ROW + 3.2, tw = Math.max(COLW * 0.9, (groups.length * COLW) / Math.max(1, tests.length));
  tests.forEach((x, i) => {
    points.push({ id: x.id, label: cut(x.text, 24), sub: x.result === 'pass' ? 'réussi' : x.result === 'fail' ? 'échec' : x.result === 'skip' ? 'non lancé' : '?', ...at((i - (tests.length - 1) / 2) * tw, ty + (i % 2) * 1.4, -2), color: colorOf(r, x), size: 0.5 });
    for (const f of r.items) if (f.kind === 'file' && covers(x, f.text)) links.push({ from: x.id, to: f.id });
  });
  const rest = r.items.filter((i) => i.kind === 'assumption' || i.kind === 'todo'), rw = Math.max(COLW * 0.9, (groups.length * COLW) / Math.max(1, rest.length));
  rest.forEach((x, i) => points.push({ id: x.id, label: cut(x.text, 22), sub: x.kind === 'todo' ? 'pas fait' : 'hypothèse', ...at((i - (rest.length - 1) / 2) * rw, -3.4 - (i % 2) * 1.5, 2), color: colorOf(r, x), size: 0.36 }));
  return { points, links };
}
function mount(host: HTMLElement, s0: VState, actFn: (action: string, arg: string) => void): Scene3 {
  let s = s0; const pick = (st: VState): Review | undefined => st.reviews.find((x) => x.id === st.open) ?? newest(st)[0];
  let rid = pick(s)?.id ?? '';
  const h = mount3(host, graph3(pick(s)), (id) => {
    if (!s.open && rid) actFn('open', rid);
    if (!id || id.startsWith('dir:')) { s.ui.sel = ''; actFn('sel', ''); return; }
    s.ui.sel = ''; actFn('sel', id);
  });
  return {
    update(next) { s = next as VState; const r = pick(s); h.set(graph3(r)); if ((r?.id ?? '') !== rid) { rid = r?.id ?? ''; h.focus(null); } },
    dispose() { h.dispose(); },
  };
}

registerPlugin<VState>({
  id: P, label: 'Revue de travail', env: 'projet', store: 'revue.json',
  about: 'Ce que l\'agent a changé, ce qui est vérifié, ce qui ne l\'est pas : tu tranches',
  blank, parse, serialize, tools: ['review_submit', 'review_read', 'review_list'], handle,
  view2d, view3d, mount3d: mount, action: act,
});
