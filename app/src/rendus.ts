/** Rendus visage, voix, vidéo générée, 3D : le garde-fou avant tout appel payant.
 *  Pur. Le Studio ne détient aucune clé et n'appelle aucune API lui-même : l'IA exécute, mais seulement après trois contrôles gardés ici :
 *  1) le consentement des personnes réelles (fiches `character`), 2) le coût estimé annoncé puis accepté par l'humain, 3) le résultat rangé comme « généré ».
 *  Le journal des coûts (`rendus.json`) sert de compteur, pour refacturer plus tard. */
import { MODELS, characterReady, type Atelier } from './atelier';

export const RENDUS_FILE = 'rendus.json';
export const RENDU_TOOLS = ['render_job'];
const MAX_JOBS = 1000;
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
type Out = { text: string; isError: boolean; dirty?: boolean; generated?: { path: string; source: string } };
const ok = (text: string, dirty = false): Out => ({ text, isError: false, dirty });
const bad = (text: string): Out => ({ text, isError: true });
const money = (n: number): string => (Math.round(n * 100) / 100).toString();

/** Tâches qui touchent un visage ou une voix : une personne réelle n'y entre qu'avec un consentement. */
export const FACE_VOICE = ['clone-voix', 'lipsync', 'avatar', 'face-swap', 'voix', 'image-anime', 'decoupe'];
export type JobState = 'proposé' | 'accepté' | 'refusé' | 'fait' | 'échec';
export interface Job { id: string; task: string; model: string; characters: string[]; input: string; estimate: number; currency: string; basis: string; state: JobState; said: string; cost: number | null; out: string; note: string; by: string; t: number }
export interface Rendus { jobs: Job[] }
export const emptyRendus = (): Rendus => ({ jobs: [] });

export function spent(r: Rendus): Record<string, number> {
  const o: Record<string, number> = {};
  for (const j of r.jobs) if (j.state === 'fait' && j.cost !== null) o[j.currency] = Math.round(((o[j.currency] ?? 0) + j.cost) * 100) / 100;
  return o;
}
export const spentText = (r: Rendus): string => { const s = Object.entries(spent(r)); return s.length ? s.map(([c, v]) => `${money(v)} ${c}`).join(', ') : 'nothing yet'; };
const line = (j: Job): string => `${j.id} [${j.state}] ${j.task} · ${j.model}${j.characters.length ? ` · ${j.characters.join(', ')}` : ''} — estimate ${money(j.estimate)} ${j.currency}${j.cost !== null ? `, real ${money(j.cost)}` : ''}${j.out ? ` → ${j.out}` : ''}`;

function propose(r: Rendus, a: Atelier, args: Record<string, unknown>, by: string, now: number): Out {
  const task = fold(clip(args.task, 40)), models = MODELS.filter((m) => m.task === task);
  if (!models.length) return bad(`unknown task "${clip(args.task, 40)}" (model_pick lists them)`);
  const model = clip(args.model, 120) || models[0]!.name, m = models.find((x) => x.name === model);
  if (!m) return bad(`unknown model for ${task}: ${models.map((x) => x.name).join(' | ')}`);
  if (m.where === 'local' && m.cost === 'free') return bad(`${m.name} runs on this machine for free: no render job to approve`);
  const ids = (Array.isArray(args.characters) ? args.characters : []).filter((c): c is string => typeof c === 'string').map((c) => clip(c, 60)).slice(0, 10);
  for (const id of ids) {
    const c = a.characters.find((x) => x.id === id); if (!c) return bad(`unknown character "${id}" (character {action:"list"})`);
    const why = characterReady(c); if (why) return bad(`REFUSED: ${why}`);
  }
  if (FACE_VOICE.includes(task) && !ids.length && args.invented !== true) return bad(`${task} touches a face or a voice: give the character ids (their consent is checked), or invented:true if there is no real person in it (invented character, landscape, object)`);
  const est = Number(args.estimate);
  if (!Number.isFinite(est) || est < 0) return bad('estimate is required: the cost you expect, as a number (0 if free), taken from the provider\'s current price page, not guessed');
  const currency = clip(args.currency, 5).toUpperCase() || 'EUR', basis = clip(args.basis, 200);
  if (est > 0 && !basis) return bad('basis is required with a cost: how you computed it (price per second x duration, with the price page)');
  if (r.jobs.length >= MAX_JOBS) return bad('too many render jobs');
  let n = r.jobs.length + 1; while (r.jobs.some((j) => j.id === `r${n}`)) n++;
  const j: Job = { id: `r${n}`, task, model: m.name, characters: ids, input: clip(args.input, 400), estimate: est, currency, basis, state: 'proposé', said: '', cost: null, out: '', note: clip(args.note, 300), by, t: now };
  r.jobs.push(j);
  return ok(`Render ${j.id} proposed: ${m.name}, estimate ${money(est)} ${currency}${basis ? ` (${basis})` : ''}. NOTHING is paid yet. Tell the human the cost, and only if they say yes in the chat call render_job {action:"approve", id:"${j.id}", said:"<their words>"}. Total spent so far: ${spentText(r)}.`, true);
}

export function renduTool(r: Rendus, a: Atelier, args: Record<string, unknown>, by: string, now: number): Out {
  const action = clip(args.action, 12) || 'list';
  if (action === 'list') return ok(r.jobs.length ? `RENDER JOBS (spent: ${spentText(r)}):\n${r.jobs.slice(-40).map(line).join('\n')}` : 'No render job yet: render_job {action:"propose", task, model, characters, estimate, basis}.');
  if (action === 'propose') return propose(r, a, args, by, now);
  const j = r.jobs.find((x) => x.id === clip(args.id, 20)); if (!j) return bad(`unknown job "${clip(args.id, 20)}" (render_job {action:"list"})`);
  if (action === 'approve') {
    if (j.state !== 'proposé') return bad(`job ${j.id} is "${j.state}", not waiting for approval`);
    const said = clip(args.said, 300); if (!said) return bad('said is required: copy the human\'s words saying yes to this cost. Never approve on your own.');
    for (const id of j.characters) { const c = a.characters.find((x) => x.id === id); const why = c ? characterReady(c) : 'character removed'; if (why) return bad(`REFUSED: ${why}`); }
    j.state = 'accepté'; j.said = said;
    return ok(`Job ${j.id} approved (estimate ${money(j.estimate)} ${j.currency}). You may run it; then report the real cost with render_job {action:"report", id, cost, out}.`, true);
  }
  if (action === 'refuse') { if (j.state === 'fait') return bad('already done'); j.state = 'refusé'; j.note = clip(args.note, 300) || j.note; return ok(`Job ${j.id} cancelled.`, true); }
  if (action === 'report') {
    if (j.state !== 'accepté') return bad(`job ${j.id} is "${j.state}": it must be approved by the human before anything is run`);
    if (args.failed === true) { j.state = 'échec'; j.cost = Number.isFinite(Number(args.cost)) && Number(args.cost) >= 0 ? Number(args.cost) : 0; j.note = clip(args.note, 300) || j.note; return ok(`Job ${j.id} marked failed (cost counted: ${money(j.cost)} ${j.currency}).`, true); }
    const cost = Number(args.cost); if (!Number.isFinite(cost) || cost < 0) return bad('cost is required: what it really cost (0 if free)');
    const out = clip(args.out, 300); if (!out) return bad('out is required: the file in the Studio folder (or failed:true)');
    j.state = 'fait'; j.cost = cost; j.out = out;
    const o = ok(`Job ${j.id} done: ${money(cost)} ${j.currency} (estimate ${money(j.estimate)}). Total spent: ${spentText(r)}.${cost > j.estimate * 1.2 + 0.01 ? ' The real cost is more than 20% above the estimate: tell the human.' : ''}`, true);
    o.generated = { path: out, source: `${j.model} (render ${j.id})` };
    return o;
  }
  return bad('action must be list, propose, approve, refuse or report');
}

export function parseRendus(text: string | null | undefined): Rendus {
  if (!text) return emptyRendus();
  let raw: unknown; try { raw = JSON.parse(text); } catch { throw new Error(`${RENDUS_FILE} is unreadable`); }
  const arr = isObj(raw) && Array.isArray(raw.jobs) ? raw.jobs.filter(isObj) : [];
  const states: JobState[] = ['proposé', 'accepté', 'refusé', 'fait', 'échec'];
  return { jobs: arr.filter((x) => clip(x.id, 20) && MODELS.some((m) => m.task === x.task)).slice(0, MAX_JOBS).map((x) => ({ id: clip(x.id, 20), task: clip(x.task, 40), model: clip(x.model, 120), characters: (Array.isArray(x.characters) ? x.characters : []).filter((c): c is string => typeof c === 'string').slice(0, 10), input: clip(x.input, 400), estimate: Math.max(0, Number(x.estimate) || 0), currency: clip(x.currency, 5) || 'EUR', basis: clip(x.basis, 200), state: states.includes(x.state as JobState) ? (x.state as JobState) : 'proposé', said: clip(x.said, 300), cost: x.cost === null || x.cost === undefined || !Number.isFinite(Number(x.cost)) ? null : Math.max(0, Number(x.cost)), out: clip(x.out, 300), note: clip(x.note, 300), by: clip(x.by, 40), t: Number(x.t) || 0 })) };
}
export const serializeRendus = (r: Rendus): string => JSON.stringify({ v: 1, ...r }, null, 1);

/** Marque posée dans les métadonnées de l'export quand le film contient du contenu généré (provenance « generated »). */
export const GENERATED_MARK = 'Contenu en partie généré par IA';
export const generatedMark = (origins: (string | null)[]): string | undefined => (origins.includes('generated') ? GENERATED_MARK : undefined);

/** Mots gardés dans le journal quand l'humain approuve avec le bouton de l'écran Rendus (et non par la bouche de l'IA). */
export const humanSaid = (now: number): string => `Approuvé par l'utilisateur avec le bouton, le ${new Date(now).toISOString().slice(0, 16).replace('T', ' à ')}`;
export const waitingJobs = (r: Rendus): Job[] => r.jobs.filter((j) => j.state === 'proposé');
