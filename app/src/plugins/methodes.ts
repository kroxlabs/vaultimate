/** Plugin Méthodes : avant un gros travail, l'IA dessine sa façon de réfléchir ; l'humain la corrige et la garde ;
 *  elle resert la fois suivante, les étapes s'allument pendant le travail et les leçons s'ajoutent à la fin.
 *  Le schéma et son éditeur sont ceux des Rapports. Modèle pur + vue. */
import { t as tr } from '../i18n';
import { registerPlugin, pk, type PlugCtx, type ToolOut } from '../kit';
import { HUMAN, agentName, safeClient } from '../project';
import { boardHtml, homeHtml } from '../methodView';
import { TEMPLATES } from '../methodTemplates';
import { act as actFlow, blank as blankFlow, diffFlow, diffLines, esc, flowFromArgs, kindOf, KIND_FR, parse as parseFlow, type FEdge, type FNode, type Report, type RState } from './rapports';

const P = 'methodes';
export type StepState = 'doing' | 'done' | 'skip';
/** Réponse de l'humain à une étape « Ton accord » ; `heard` : l'IA l'a reçue. */
export interface Gate { ok: boolean; word: string; t: number; heard: boolean }
/** Ce que l'IA a déclaré en avançant : l'étape, l'état et sa raison. */
export interface Did { step: string; state: StepState; why: string; t: number }
export interface Run { job: string; by: string; t: number; states: Record<string, StepState>; closed: boolean; gates: Record<string, Gate>; log: Did[] }
export interface Lesson { id: string; text: string; by: string; t: number }
/** Une méthode a la forme d'un rapport (schéma, version de l'IA, commentaires) : l'éditeur est le même. */
export type Method = Report & {
  kept: boolean; replaces: string; runs: Run[]; lessons: Lesson[];
  /** La note liée : son chemin, son texte à la dernière synchronisation, et ce que le schéma donnait alors. */
  note: string; noted: string; gen: string; remarks: string;
  /** Dernière correction humaine, et dernière fois que l'IA a reçu la méthode. */
  touched: number; readAt: number;
};
export interface MState extends RState { reports: Method[] }

const MAX_BOXES = 10, MAX_LABEL = 32;
const MAX_METHODS = 60, MAX_RUNS = 10, MAX_LESSONS = 30, MAX_LOG = 60, MAX_UNDO = 60;
const one = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isState = (v: unknown): v is StepState => v === 'doing' || v === 'done' || v === 'skip';
let seq = 0;
const newId = (p: string, now: number): string => `${p}${now.toString(36)}${(seq++).toString(36)}`;

export const blank = (): MState => ({ ...blankFlow(), reports: [] });
export function parse(text: string | null): MState {
  const s = blank(); if (!text) return s;
  try {
    const raw = arr(obj(JSON.parse(text)).reports).map(obj);
    const flow = parseFlow(text);
    s.open = flow.open;
    s.reports = flow.reports.slice(0, MAX_METHODS).map((r) => {
      const o = raw.find((x) => x.id === r.id) ?? {};
      const runs = arr(o.runs).map(obj).map((x) => ({ job: one(x.job, 120), by: one(x.by, 40), t: num(x.t), closed: x.closed === true, states: Object.fromEntries(Object.entries(obj(x.states)).filter((e): e is [string, StepState] => isState(e[1]))),
        gates: Object.fromEntries(Object.entries(obj(x.gates)).map(([k, g]) => { const v = obj(g); return [k, { ok: v.ok === true, word: one(v.word, 600), t: num(v.t), heard: v.heard === true }]; })),
        log: arr(x.log).map(obj).flatMap((l): Did[] => (isState(l.state) && one(l.step, 40) ? [{ step: one(l.step, 40), state: l.state, why: one(l.why, 300), t: num(l.t) }] : [])).slice(-MAX_LOG) })).filter((x) => x.job).slice(-MAX_RUNS);
      const lessons = arr(o.lessons).map(obj).map((x) => ({ id: one(x.id, 40), text: one(x.text, 400), by: one(x.by, 40), t: num(x.t) })).filter((x) => x.id && x.text).slice(-MAX_LESSONS);
      const long = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 40_000) : '');
      return { ...r, kept: o.kept === true, replaces: one(o.replaces, 40), runs, lessons, note: one(o.note, 200), noted: long(o.noted), gen: long(o.gen), remarks: long(o.remarks), touched: num(o.touched), readAt: num(o.readAt) };
    });
  } catch { /* fichier illisible : on repart à vide */ }
  return s;
}
export const serialize = (s: MState): string => JSON.stringify({ v: 1, open: s.open, reports: s.reports }, null, 1);

/* ---------- les étapes « Ton accord » ---------- */
/** Les accords demandés et pas encore donnés. */
export function gatesAsked(s: MState): { method: Method; run: Run; node: FNode }[] {
  return s.reports.flatMap((method) => method.runs.filter((r) => !r.closed).flatMap((run) => method.nodes.filter((n) => n.kind === 'approval' && run.states[n.id] === 'doing' && !run.gates[n.id]).map((node) => ({ method, run, node }))));
}
/** L'accord qui manque avant cette étape : elle n'est atteignable qu'en passant par lui. */
export function gateBefore(m: Method, run: Run | undefined, step: string): FNode | null {
  const shut = new Set(m.nodes.filter((n) => n.kind === 'approval' && n.id !== step && !run?.gates[n.id]?.ok).map((n) => n.id)); if (!shut.size) return null;
  const walk = (from: string[], stop: (id: string) => boolean): Set<string> => { const seen = new Set<string>(), todo = [...from]; while (todo.length) { const id = todo.pop()!; if (seen.has(id) || stop(id)) continue; seen.add(id); for (const e of m.edges) if (e.from === id) todo.push(e.to); } return seen; };
  const roots = m.nodes.filter((n) => !m.edges.some((e) => e.to === n.id)).map((n) => n.id), start = roots.length ? roots : m.nodes.slice(0, 1).map((n) => n.id);
  if (walk(start, (id) => shut.has(id)).has(step)) return null;
  return m.nodes.find((n) => shut.has(n.id) && walk([n.id], (id) => id !== n.id && shut.has(id)).has(step)) ?? null;
}
/** La réponse à un accord que l'IA n'a pas encore reçue. */
export function gateAnswer(m: Method): { step: string; job: string; ok: boolean; word: string } | null {
  for (const run of m.runs) if (!run.closed) for (const [id, g] of Object.entries(run.gates)) if (!g.heard) { g.heard = true; return { step: m.nodes.find((n) => n.id === id)?.label ?? id, job: run.job, ok: g.ok, word: g.word }; }
  return null;
}

export const openRun = (m: Method): Run | undefined => [...m.runs].reverse().find((r) => !r.closed);
/** Les travaux en cours, pour « En direct ». */
export function currentRuns(s: MState): { method: string; job: string; doing: string; done: number; total: number }[] {
  return s.reports.flatMap((m) => m.runs.filter((r) => !r.closed).map((r) => ({
    method: m.title, job: r.job, total: m.nodes.length, done: m.nodes.filter((n) => r.states[n.id] === 'done' || r.states[n.id] === 'skip').length,
    doing: m.nodes.filter((n) => r.states[n.id] === 'doing').map((n) => n.label).join(', '),
  })));
}
const stepsText = (m: Method): string[] => {
  const label = (id: string): string => m.nodes.find((n) => n.id === id)?.label ?? id;
  return m.nodes.map((n) => { const out = m.edges.filter((e) => e.from === n.id).map((e) => `${label(e.to)}${e.label ? ` (${e.label})` : ''}`); return `- [${n.id}] ${n.label} (${n.kind}${n.by === HUMAN ? ', added by the user' : ''})${out.length ? ` -> ${out.join(', ')}` : ''}${n.kind === 'approval' ? ' — STOP HERE until the user agrees: method_step doing, then report_wait' : ''}${n.note ? `\n    ${n.note.replace(/\s*\n\s*/g, ' ')}` : ''}`; });
};
export function readText(m: Method): string {
  const changes = diffLines(diffFlow(m.base, m), m.base.nodes, m.nodes, 'en');
  const run = openRun(m);
  return [
    `METHOD ${m.id} "${m.title}" — ${m.kept ? 'KEPT by the user: follow it' : 'PROPOSED, not kept yet: wait for the user before starting'}`,
    `For: ${m.summary || '(not said)'}`,
    '', '== STEPS (the current version wins) ==', ...stepsText(m),
    '', "== WHAT THE USER CHANGED ==", ...(changes.length ? changes.map((l) => `- ${l}`) : ['(no change)']),
    '', '== USER COMMENTS ==', ...(m.comments.length ? m.comments.map((c) => `- on "${m.nodes.find((n) => n.id === c.node)?.label ?? c.node}": ${c.text}`) : ['(none)']),
    '', '== LESSONS FROM EARLIER WORK (apply them) ==', ...(m.lessons.length ? m.lessons.map((l) => `- ${l.text}`) : ['(none yet)']),
    ...(m.remarks ? ['', "== USER REMARKS (from the method's note) ==", m.remarks] : []),
    ...(m.remark ? ['', "== USER'S NOTE ==", m.remark] : []),
    ...(run ? ['', `== IN PROGRESS: ${run.job} ==`, ...m.nodes.filter((n) => run.states[n.id]).map((n) => `- ${run.states[n.id]}: ${n.label}`)] : []),
  ].join('\n');
}

export function handle(s: MState, tool: string, a: Record<string, unknown>, client: string, now: number): ToolOut {
  const who = agentName(safeClient(client));
  const ok = (text: string, dirty = false): ToolOut => ({ text, isError: false, dirty }), bad = (text: string): ToolOut => ({ text, isError: true, dirty: false });
  const find = (): Method | undefined => s.reports.find((x) => x.id === one(a.id, 40));
  const unknown = `Unknown method id (see method_list).`;
  switch (tool) {
    case 'method_list':
      return ok(s.reports.length ? s.reports.map((m) => `${m.id} ${m.kept ? 'kept' : 'proposed'} "${m.title}": ${m.summary || ''} (${m.nodes.length} steps, ${m.lessons.length} lesson(s))`).join('\n') : 'No method yet. For a big piece of work, draw one with method_propose.');
    case 'method_read': { const m = find(); if (!m) return bad(unknown); m.readAt = now; return ok(readText(m), true); }
    case 'method_propose': {
      const title = one(a.title, 200); if (!title) return bad('title is required.');
      const f = flowFromArgs(a, who); if (f.nodes.length < 2) return bad('give at least two steps (nodes).');
      // Une méthode se lit d'un coup d'œil. Si l'humain en a fait une plus longue, l'IA peut garder sa taille.
      const most = Math.max(MAX_BOXES, find()?.nodes.length ?? 0), long = f.nodes.filter((n) => n.label.length > MAX_LABEL && !find()?.nodes.some((o) => o.label === n.label));
      if (f.nodes.length > most) return bad(`Too many steps: the user reads this at a glance. Give ${most} at most.`);
      if (long.length) return bad(`Labels too long (${MAX_LABEL} characters at most, 1 to 4 words): ${long.map((n) => n.label).join(' | ')}`);
      if (s.reports.length >= MAX_METHODS) return bad(`${MAX_METHODS} methods already: the user must remove one.`);
      const old = find();
      const m: Method = {
        id: newId('m', now), title, summary: one(a.when, 300), source: '', by: who, created: now, updated: now, seen: false, ask: true,
        nodes: f.nodes, edges: f.edges, base: { nodes: f.nodes.map((n) => ({ ...n })), edges: f.edges.map((e) => ({ ...e })) },
        comments: [], decisions: [], doubts: [], tested: [], kept: false, replaces: old?.id ?? '', runs: [], lessons: old ? old.lessons.map((l) => ({ ...l })) : [],
        note: '', noted: '', gen: '', remarks: old?.remarks ?? '', touched: 0, readAt: now,
      };
      s.reports.push(m);
      return ok(`Method ${m.id} proposed. Ask the user to look at it in Vaultimate (Méthodes), then wait: they correct it and keep it. Read it again with method_read before starting.${f.warn.length ? `\nWarnings: ${f.warn.join('; ')}.` : ''}`, true);
    }
    case 'method_step': {
      const m = find(); if (!m) return bad(unknown);
      if (!m.kept) return bad('The user has not kept this method yet: wait for them.');
      const job = one(a.job, 120); if (!job) return bad('job is required.');
      const want = one(a.step, 120).toLowerCase(); const n = m.nodes.find((x) => x.id.toLowerCase() === want || x.label.toLowerCase() === want);
      if (!n) return bad(`Unknown step. Steps: ${m.nodes.map((x) => x.id).join(', ')}.`);
      if (!isState(a.state)) return bad('state must be doing, done or skip.');
      let run = m.runs.find((r) => !r.closed && r.job === job);
      if (!run) { run = { job, by: who, t: now, states: {}, closed: false, gates: {}, log: [] }; m.runs.push(run); if (m.runs.length > MAX_RUNS) m.runs.shift(); }
      const why = one(a.why, 300), gate = gateBefore(m, run, n.id);
      const ask = (g: FNode): void => { delete run!.gates[g.id]; run!.states[g.id] = 'doing'; run!.t = m.updated = now; };
      if (gate && a.state !== 'skip') {
        if (run.states[gate.id] !== 'doing') { ask(gate); return { text: `Not yet: "${gate.label}" needs the user's agreement first. They are being asked now: call report_wait with ${m.id}, then continue.`, isError: true, dirty: true }; }
        return bad(run.gates[gate.id] ? `The user did not agree at "${gate.label}"${run.gates[gate.id].word ? `: "${run.gates[gate.id].word}"` : ''}. Correct the work, then ask again: method_step on "${gate.label}" with state doing.` : `Not yet: the user has not answered "${gate.label}". Call report_wait with ${m.id}.`);
      }
      if (n.kind === 'approval' && !run.gates[n.id]?.ok) {
        if (a.state !== 'doing') return bad(`Only the user can pass "${n.label}". Use state doing, then report_wait with ${m.id}.`);
        ask(n); run.log.push({ step: n.id, state: 'doing', why, t: now });
        return ok(`The user is asked: "${n.label}". Call report_wait with ${m.id} and wait for the answer before the next step.`, true);
      }
      run.states[n.id] = a.state; run.t = now; m.updated = now;
      run.log.push({ step: n.id, state: a.state, why, t: now }); if (run.log.length > MAX_LOG) run.log.shift();
      const changed = m.touched > m.readAt;
      if (changed) m.readAt = now;
      return ok(`${job}: "${n.label}" is ${a.state}.${changed ? `\n\nTHE USER CHANGED THE METHOD since you last read it. Follow this version:\n${readText(m)}` : ''}`, true);
    }
    case 'method_result': {
      const m = find(); if (!m) return bad(unknown);
      const job = one(a.job, 120); const run = m.runs.find((r) => !r.closed && r.job === job);
      const text = one(a.lesson, 400); if (!run && !text) return bad('nothing to record: no work in progress with that name and no lesson.');
      if (run) run.closed = true;
      if (text) { m.lessons.push({ id: newId('l', now), text, by: who, t: now }); if (m.lessons.length > MAX_LESSONS) m.lessons.shift(); }
      m.updated = now;
      return ok(`Recorded.${text ? ' The lesson will be given with the method next time.' : ''}`, true);
    }
    default: return bad(`unknown tool: ${tool}`);
  }
}

/** Échange deux étapes qui se suivent : les liens suivent, la chaîne reste entière. */
function swap(m: Method, a: string, b: string): void {
  const other = (id: string): string => (id === a ? b : id === b ? a : id);
  m.edges = m.edges.map((e) => ((e.from === a && e.to === b) ? e : { ...e, from: other(e.from), to: other(e.to), by: e.from === a || e.from === b || e.to === a || e.to === b ? HUMAN : e.by }));
  const i = m.nodes.findIndex((n) => n.id === a), j = m.nodes.findIndex((n) => n.id === b);
  [m.nodes[i], m.nodes[j]] = [m.nodes[j], m.nodes[i]];
}
/* ---------- annuler, rétablir ---------- */
const EDITS = ['block', 'edit', 'edgelabel', 'link', 'unlink', 'del', 'add', 'place', 'tidy', 'reset', 'earlier', 'later', 'rename', 'newnode'];
type Past = { back: string[]; ahead: string[] };
/** En mémoire seulement : rien de plus dans le fichier de l'utilisateur. */
const pasts = new WeakMap<MState, Map<string, Past>>();
const pastOf = (s: MState, id: string): Past => { const all = pasts.get(s) ?? new Map<string, Past>(); pasts.set(s, all); const p = all.get(id) ?? { back: [], ahead: [] }; all.set(id, p); return p; };
const snap = (m: Method): string => JSON.stringify([m.title, m.summary, m.nodes, m.edges, m.comments]);
export const canUndo = (s: MState): { undo: boolean; redo: boolean } => { const p = s.open ? pastOf(s, s.open) : null; return { undo: !!p?.back.length, redo: !!p?.ahead.length }; };
function travel(s: MState, m: Method, back: boolean, now: number): boolean {
  const p = pastOf(s, m.id), to = (back ? p.back : p.ahead).pop(); if (!to) return false;
  (back ? p.ahead : p.back).push(snap(m)); [m.title, m.summary, m.nodes, m.edges, m.comments] = JSON.parse(to) as [string, string, FNode[], FEdge[], Method['comments']];
  if (!m.nodes.some((n) => n.id === s.ui.sel)) s.ui.sel = ''; m.updated = m.touched = now; return true;
}
export function act(s: MState, action: string, arg: string, now: number, raw: string): boolean {
  const before = s.reports.find((x) => x.id === s.open), old = before && EDITS.includes(action) ? snap(before) : '';
  if (action === 'undo' || action === 'redo') return !!before && travel(s, before, action === 'undo', now);
  const changed = apply(s, action, arg, now, raw);
  const m = s.reports.find((x) => x.id === s.open);
  if (old && m && old !== snap(m)) { const p = pastOf(s, m.id); p.back.push(old); if (p.back.length > MAX_UNDO) p.back.shift(); p.ahead = []; }
  if (changed && m && !['open', 'close', 'keep', 'endrun', 'place', 'tidy', 'gateok', 'gateno', 'template', 'sendback'].includes(action)) m.touched = now;
  return changed;
}
const given = (raw: string): Record<string, unknown> => { try { return obj(JSON.parse(raw)); } catch { return {}; } };
/** Une méthode faite par l'humain : elle est à lui, donc gardée tout de suite. */
function own(s: MState, title: string, summary: string, nodes: FNode[], edges: FEdge[], now: number): boolean {
  if (s.reports.length >= MAX_METHODS) { s.ui.err = `${MAX_METHODS} méthodes au plus : supprime-en une.`; return false; }
  const names = new Set(s.reports.map((r) => r.title)); let name = title; for (let i = 2; names.has(name); i++) name = `${title} ${i}`;
  const m: Method = { id: newId('m', now), title: name, summary, source: '', by: HUMAN, created: now, updated: now, seen: true, ask: false, validated: 0, nodes, edges, base: { nodes: nodes.map((n) => ({ ...n })), edges: edges.map((e) => ({ ...e })) }, comments: [], decisions: [], doubts: [], tested: [], kept: true, replaces: '', runs: [], lessons: [], note: '', noted: '', gen: '', remarks: '', touched: now, readAt: 0 };
  s.reports.push(m); s.open = m.id; s.ui.sel = s.ui.err = ''; return true;
}
function apply(s: MState, action: string, arg: string, now: number, raw: string): boolean {
  const m = s.reports.find((x) => x.id === s.open);
  // « Valider » dans le grand schéma veut dire « garder la méthode ».
  if (action === 'validate') return apply(s, 'keep', arg, now, raw);
  if (action === 'keep') {
    if (!m || m.kept) return false;
    m.kept = true; m.ask = false; m.validated = now; m.updated = now;
    // La méthode gardée prend la place de celle qu'elle améliore, avec son histoire.
    const old = s.reports.find((x) => x.id === m.replaces);
    // La note de l'ancienne devient la sienne : elle sera réécrite avec la nouvelle version.
    if (old) { Object.assign(m, { runs: old.runs, note: old.note, noted: old.noted, remarks: old.remarks, gen: '' }); s.reports = s.reports.filter((x) => x !== old); }
    m.replaces = '';
    return true;
  }
  if (action === 'earlier' || action === 'later') {
    if (!m) return false;
    const links = m.edges.filter((e) => (action === 'earlier' ? e.to === arg : e.from === arg));
    if (links.length !== 1) return false;
    const [x, y] = [links[0].from, links[0].to];
    // La flèche entre les deux change de sens avec eux.
    swap(m, x, y); m.edges = m.edges.map((e) => (e.from === x && e.to === y ? { from: y, to: x, label: e.label, by: HUMAN } : e)); m.updated = now;
    return true;
  }
  if (action === 'unlesson') { if (!m) return false; const n = m.lessons.length; m.lessons = m.lessons.filter((l) => l.id !== arg); return n !== m.lessons.length; }
  if (action === 'template') {
    const t = TEMPLATES.find((x) => x.id === arg);
    if (!t) return own(s, tr('Nouvelle méthode'), '', [{ id: 'debut', label: tr('Première étape'), kind: 'step', note: '', by: HUMAN }], [], now);
    // La méthode devient celle de la personne : elle est écrite dans sa langue.
    return own(s, tr(t.title), tr(t.when), t.nodes.map((n) => ({ ...n, label: tr(n.label), note: tr(n.note ?? ''), by: HUMAN })), t.edges.map(([from, to, label = '']) => ({ from, to, label: tr(label), by: HUMAN })), now);
  }
  if (action === 'gateok' || action === 'gateno') {
    // `méthode~étape` : la réponse peut venir d'un autre écran que celui de la méthode.
    const [id, step] = arg.split('~'), hit = gatesAsked(s).find((g) => g.method.id === id && g.node.id === step); if (!hit) return false;
    const ok = action === 'gateok', word = one(given(raw).word, 600);
    hit.run.gates[step] = { ok, word, t: now, heard: false }; if (ok) hit.run.states[step] = 'done'; hit.run.t = hit.method.updated = now; return true;
  }
  if (!m && ['block', 'tidy', 'rename', 'edgelabel', 'edit'].includes(action)) return false;
  if (action === 'tidy') { for (const n of m!.nodes) { delete n.x; delete n.y; } return true; }
  if (action === 'rename') {
    const v = given(raw), title = one(v.title, 200); if (!title) { s.ui.err = 'Donne un nom à la méthode.'; return false; }
    if (title === m!.title && one(v.summary, 300) === m!.summary) return false;
    m!.title = title; m!.summary = one(v.summary, 300); m!.updated = now; return true;
  }
  if (action === 'edgelabel') { const [a, b] = arg.split('~'), e = m!.edges.find((x) => x.from === a && x.to === b), label = one(given(raw).label, 60); if (!e || e.label === label) return false; e.label = label; e.by = HUMAN; m!.updated = now; return true; }
  if (action === 'edit') {
    const v = given(raw), n = m!.nodes.find((x) => x.id === arg), note = typeof v.note === 'string' ? v.note.trim().slice(0, 600) : n?.note ?? '';
    const noted = !!n && !!one(v.label, 120) && n.note !== note; if (noted) { n!.note = note; m!.updated = now; }
    return actFlow(s, action, arg, now, raw) || noted;
  }
  if (action === 'block') {
    // Un bloc de la bibliothèque : posé là où on le lâche, sur une flèche (`edge`), ou à la suite d'une étape (`after`).
    const p = given(raw), label = one(p.label, 120) || 'Nouvelle étape', edge = m!.edges.find((e) => `${e.from}~${e.to}` === p.edge), n0 = m!.nodes.length;
    if (!actFlow(s, 'newnode', arg, now, raw)) { if (m!.nodes.length >= 60) s.ui.err = '60 étapes au plus.'; return false; }
    if (m!.nodes.length === n0) return false;
    const n = m!.nodes[n0]; n.label = label; n.kind = kindOf(p.kind); n.note = typeof p.note === 'string' ? p.note.slice(0, 600) : '';
    const link = (from: string, to: string, text = ''): void => { m!.edges.push({ from, to, label: text, by: HUMAN }); };
    if (edge) { m!.edges = m!.edges.filter((e) => e !== edge); link(edge.from, n.id, edge.label); link(n.id, edge.to); }
    else if (typeof p.after === 'string' && m!.nodes.some((x) => x.id === p.after)) link(p.after, n.id);
    return true;
  }
  if (action === 'endrun') { const r = m?.runs.find((x) => !x.closed && x.job === arg); if (!r) return false; r.closed = true; return true; }
  return actFlow(s, action, arg, now, raw);
}

/* ---------- la note liée ---------- */
export const NOTE_DIR = 'Méthodes';
const REMARKS = '## Mes remarques';
const LEARNT = "## Ce qu'on a appris";
export const noteName = (title: string): string => title.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).trim() || 'Méthode';

/** Les étapes dans l'ordre de lecture : on suit les liens, les retours en arrière passent après. */
function ordered(m: Method): FNode[] {
  const out: FNode[] = []; const seen = new Set<string>();
  const visit = (n: FNode): void => {
    if (seen.has(n.id) || m.edges.some((e) => e.to === n.id && !seen.has(e.from) && m.nodes.findIndex((x) => x.id === e.from) < m.nodes.findIndex((x) => x.id === n.id))) return;
    seen.add(n.id); out.push(n);
    for (const e of m.edges.filter((x) => x.from === n.id)) { const next = m.nodes.find((x) => x.id === e.to); if (next) visit(next); }
  };
  for (const n of m.nodes) if (!m.edges.some((e) => e.to === n.id)) visit(n);
  for (const n of m.nodes) if (!seen.has(n.id)) { seen.add(n.id); out.push(n); }
  return out;
}
export function toNote(m: Method): string {
  const list = ordered(m); const at = new Map(list.map((n, i) => [n.id, i + 1]));
  const lines = list.map((n, i) => {
    const to = m.edges.filter((e) => e.from === n.id).map((e) => at.get(e.to) as number).sort((a, b) => a - b);
    const plain = (to.length === 1 && to[0] === i + 2) || (!to.length && i === list.length - 1);
    return `${i + 1}. ${n.label}${n.kind === 'step' ? '' : ` (${KIND_FR[n.kind].toLowerCase()})`}${plain ? '' : ` → ${to.length ? to.join(', ') : 'fin'}`}`;
  });
  return [
    '---', `methode: ${m.id}`, '---', `# ${m.title}`, '', ...(m.summary ? [`Pour : ${m.summary}`, ''] : []),
    '> Modifie la liste ou écris sous « Mes remarques » : le schéma suit. « → 3 » veut dire « puis l’étape 3 ».', '',
    ...lines, '', REMARKS, '', m.remarks, ...(m.lessons.length ? ['', LEARNT, '', ...m.lessons.map((l) => `- ${l.text}`)] : []), '',
  ].join('\n').replace(/\n{3,}/g, '\n\n');
}
const norm = (s: string): string => s.trim().toLowerCase();
/** Reporte sur la méthode ce que dit la note. Faux si la note n'a plus de liste (on ne détruit rien). */
export function fromNote(m: Method, text: string, now: number): boolean {
  const lines = text.replace(/\r/g, '').split('\n');
  const title = /^# +(.+)$/.exec(lines.find((l) => /^# +/.test(l)) ?? '')?.[1];
  const when = lines.find((l) => /^Pour\s*:/.test(l))?.replace(/^Pour\s*:/, '');
  let part: 'steps' | 'remarks' | 'learnt' = 'steps';
  const steps: { label: string; kind: FNode['kind']; to: number[] | null }[] = []; const remarks: string[] = []; const learnt: string[] = [];
  for (const line of lines) {
    if (norm(line) === norm(REMARKS)) { part = 'remarks'; continue; }
    if (norm(line) === norm(LEARNT)) { part = 'learnt'; continue; }
    if (part === 'remarks') { remarks.push(line); continue; }
    if (part === 'learnt') { const l = /^\s*[-*] +(.+)$/.exec(line)?.[1]; if (l) learnt.push(one(l, 400)); continue; }
    const step = /^\s*(?:\d+[.)]|[-*]) +(.+)$/.exec(line)?.[1];
    if (!step || steps.length >= 60) continue;
    const arrow = /\s*(?:→|->|=>)\s*((?:\d+[\s,]*)+|fin)\s*$/i.exec(step);
    let label = arrow ? step.slice(0, arrow.index) : step;
    const tag = /\s*\((choix|risque|donnée|externe|résultat|votre accord|ton accord)\)\s*$/i.exec(label);
    if (tag) label = label.slice(0, tag.index);
    label = one(label, 120);
    if (label) steps.push({ label, kind: tag ? kindOf(tag[1]) : 'step', to: arrow ? (arrow[1].match(/\d+/g) ?? []).map(Number) : null });
  }
  if (!steps.length) return false;
  // Une étape garde son identité par son nom, sinon par sa place (elle a été renommée).
  const free = ordered(m);
  const taken = new Map<number, FNode>();
  steps.forEach((s, i) => { const k = free.findIndex((n) => n && norm(n.label) === norm(s.label)); if (k >= 0) { taken.set(i, free[k]); free[k] = undefined as unknown as FNode; } });
  steps.forEach((_, i) => { if (!taken.has(i) && free[i]) { taken.set(i, free[i]); free[i] = undefined as unknown as FNode; } });
  let fresh = 0;
  const nodes: FNode[] = steps.map((s, i) => {
    const old = taken.get(i);
    if (!old) { let id = `t${++fresh}`; while (m.nodes.some((n) => n.id === id) || m.base.nodes.some((n) => n.id === id)) id = `t${++fresh}`; return { id, label: s.label, kind: s.kind, note: '', by: HUMAN }; }
    return { ...old, label: s.label, kind: s.kind };
  });
  const edges: FEdge[] = [];
  steps.forEach((s, i) => {
    for (const t of s.to ?? (i + 1 < steps.length ? [i + 2] : [])) {
      const to = nodes[t - 1]?.id; if (!to || to === nodes[i].id || edges.some((e) => e.from === nodes[i].id && e.to === to)) continue;
      edges.push(m.edges.find((e) => e.from === nodes[i].id && e.to === to) ?? { from: nodes[i].id, to, label: '', by: HUMAN });
    }
  });
  m.nodes = nodes; m.edges = edges;
  m.comments = m.comments.filter((c) => nodes.some((n) => n.id === c.node));
  if (title) m.title = one(title, 200);
  if (when !== undefined) m.summary = one(when, 300);
  m.remarks = remarks.join('\n').trim().slice(0, 4000);
  m.lessons = learnt.slice(-MAX_LESSONS).map((t) => m.lessons.find((l) => l.text === t) ?? { id: newId('l', now), text: t, by: HUMAN, t: now });
  m.updated = m.touched = now;
  return true;
}
/** Chemin de la note d'une méthode gardée : choisi une fois, sans prendre celui d'une autre. */
export function notePath(s: MState, m: Method): string {
  if (!m.note) {
    const base = `${NOTE_DIR}/${noteName(m.title)}`;
    m.note = s.reports.some((x) => x !== m && x.note === `${base}.md`) ? `${base} ${m.id.slice(-4)}.md` : `${base}.md`;
  }
  return m.note;
}
/** Accorde une méthode et sa note (`disk` : son texte, null si elle n'existe pas). Rend le texte à écrire, sinon null. */
export function syncNote(m: Method, disk: string | null, now: number): { write: string | null; changed: boolean } {
  const none = { write: null, changed: false };
  if (!m.kept) return none;
  const text = disk?.replace(/\r\n/g, '\n') ?? null;
  if (text === null && m.noted) return none; // la note a été retirée par l'utilisateur : on ne la recrée pas
  // Ce nom est déjà pris par une note qui n'est pas la sienne : on n'y touche pas, on en prend un autre.
  if (text !== null && !m.noted && !text.includes(`methode: ${m.id}`)) {
    const other = `${NOTE_DIR}/${noteName(m.title)} ${m.id.slice(-4)}.md`;
    if (m.note === other) return none;
    m.note = other;
    return { write: null, changed: true };
  }
  // Une note modifiée à la main l'emporte.
  if (text !== null && text !== m.noted) {
    if (!text.includes(`methode: ${m.id}`) && m.noted) return none;
    if (m.noted && fromNote(m, text, now)) { m.noted = text; m.gen = toNote(m); return { write: null, changed: true }; }
    if (m.noted) return none;
  }
  const out = toNote(m);
  if (out === m.gen && text !== null) return none;
  m.noted = m.gen = out;
  return { write: out, changed: true };
}

export function view2d(s: MState, ctx: PlugCtx): string {
  const m = s.reports.find((x) => x.id === s.open);
  return m ? boardHtml(s, m, ctx.now) : homeHtml(s);
}
/** « Tes corrections » : ce que l'humain a changé depuis la proposition de l'IA. */
export const corrections = (m: Method): string[] => (m.by === HUMAN ? [] : diffLines(diffFlow(m.base, m), m.base.nodes, m.nodes, 'fr'));

registerPlugin<MState>({
  id: P, label: 'Méthodes', env: 'methodes', store: 'methodes.json',
  about: 'Comment tes IA s\'y prennent : corrige, garde, réutilise',
  blank, parse, serialize, tools: ['method_list', 'method_read', 'method_propose', 'method_step', 'method_result'], handle, view2d, action: act,
});
