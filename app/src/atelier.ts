/** Méthode du Studio : chaîne de production, annuaire des modèles, banque d'idées, fiches de personnages.
 *  Pur : tout est gardé dans `atelier.json` du dossier du Studio. Aucun score n'est inventé : un modèle n'a de note que si on l'a testé et noté ici. */

export const ATELIER_FILE = 'atelier.json';
const MAX_IDEAS = 500, MAX_CHARS = 60, MAX_RATES = 200;
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const slug = (s: string): string => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
type Out = { text: string; isError: boolean; dirty?: boolean };
const ok = (text: string, dirty = false): Out => ({ text, isError: false, dirty });
const bad = (text: string): Out => ({ text, isError: true });

/* ---------- chaîne de production ---------- */
export interface Step { id: string; label: string; input: string; output: string; check: string; tools: string }
export const CHAIN: Step[] = [
  { id: 'idee', label: 'Idée', input: 'un sujet, une niche, un résultat attendu', output: 'une idée notée dans la banque (idea_bank)', check: "l'idée a un angle et un public", tools: 'idea_bank' },
  { id: 'recherche', label: 'Recherche', input: "l'idée", output: 'tendances en références, faits sourcés dans le vault, médias libres avec licence', check: 'chaque fait a une source ; chaque média une licence (media_source)', tools: 'reference_add, search_notes, media_source' },
  { id: 'script', label: 'Script', input: 'la recherche', output: 'un texte parlé avec accroche dans les 3 premières secondes', check: 'durée lue = durée visée du réseau (video_deliver)', tools: 'video_deliver' },
  { id: 'storyboard', label: 'Storyboard', input: 'le script', output: 'la planche du Studio : un plan par carte, avec son croquis, puis sa première image et son clip', check: 'chaque ligne du script a un plan dessiné', tools: 'storyboard_set, storyboard_read' },
  { id: 'tournage', label: 'Tournage ou génération', input: 'le storyboard, les fiches de personnages', output: 'des rushes dans le dossier du Studio', check: 'un personnage réel ne sert qu\'avec un consentement enregistré (character)', tools: 'character, model_pick' },
  { id: 'derush', label: 'Dérush', input: 'les rushes', output: 'les coupes proposées avec leur raison', check: "aucun mot coupé, aucun saut visible ; l'humain valide", tools: 'video_derush, audio_inspect' },
  { id: 'montage', label: 'Montage', input: 'les plans gardés', output: 'un film avec sous-titres, musique, étalonnage', check: 'video_check et video_view relus', tools: 'video_edit, video_captions' },
  { id: 'verification', label: 'Vérification', input: 'le film', output: 'un rapport de contrôle', check: 'format, durée, loudness, zones sûres du réseau', tools: 'video_check, video_deliver, video_measures' },
  { id: 'publication', label: 'Publication', input: 'le film validé', output: 'un contenu prêt (légende, hashtags)', check: "l'humain exporte et publie lui-même", tools: 'publish_prepare, content_add' },
];
export function chainText(step?: string): Out {
  if (step) { const s = CHAIN.find((x) => x.id === fold(step)); if (!s) return bad(`unknown step "${step}". Steps: ${CHAIN.map((x) => x.id).join(', ')}`); return ok(`${s.label}\nin: ${s.input}\nout: ${s.output}\ncheck: ${s.check}\ntools: ${s.tools}`); }
  return ok(`PRODUCTION CHAIN (each step has an input, an output and a check; do not skip the check):\n${CHAIN.map((s, i) => `${i + 1}. ${s.id} — ${s.label}: ${s.output}. Check: ${s.check}. Tools: ${s.tools}`).join('\n')}`);
}

/* ---------- annuaire des modèles ---------- */
export type Cost = 'free' | 'low' | 'mid' | 'high';
export interface Model { task: string; name: string; where: 'local' | 'api'; cost: Cost; note: string; consent?: boolean }
const COST_RANK: Record<Cost, number> = { free: 0, low: 1, mid: 2, high: 3 };
/** Candidats connus, sans prix ni score : ils changent vite. À confirmer par la veille et par nos propres essais (`model_pick` action rate). */
export const MODELS: Model[] = [
  { task: 'derush', name: 'ffmpeg + video_derush', where: 'local', cost: 'free', note: 'silences, écrans figés : déjà dans le Studio, sans GPU' },
  { task: 'transcription', name: 'Whisper (API)', where: 'api', cost: 'low', note: 'mots horodatés ; aussi possible par le client IA via audio_inspect (excerpt)' },
  { task: 'transcription', name: 'Whisper petit modèle (CPU)', where: 'local', cost: 'free', note: 'lent sans GPU, qualité moindre sur le bruit' },
  { task: 'voix', name: 'Synthèse vocale par API (ElevenLabs, OpenAI TTS)', where: 'api', cost: 'low', note: 'voix inventée ou voix de l\'utilisateur' },
  { task: 'clone-voix', name: 'Clonage de voix par API (ElevenLabs)', where: 'api', cost: 'mid', note: 'seulement avec consentement de la personne', consent: true },
  { task: 'lipsync', name: 'Lipsync par API (Sync, HeyGen)', where: 'api', cost: 'mid', note: 'corriger une prise ou doubler ; consentement si personne réelle', consent: true },
  { task: 'avatar', name: 'Avatar parlant par API (HeyGen, Synthesia)', where: 'api', cost: 'high', note: "l'avatar de l'utilisateur ou un personnage inventé", consent: true },
  { task: 'face-swap', name: 'Échange de visage par API', where: 'api', cost: 'mid', note: 'acteurs consentants uniquement ; jamais un tiers', consent: true },
  { task: 'video-generee', name: 'Vidéo générée par API (Runway, Kling, Veo)', where: 'api', cost: 'high', note: 'plans courts ; coût par seconde, à compter' },
  { task: 'image-anime', name: 'Image vers vidéo par API (Runway, Kling, Veo, Luma)', where: 'api', cost: 'high', note: "anime le contenu d'une photo (eau, cheveux, regard) ; consentement si une personne réelle y figure ; sinon photo_animate suffit (mouvement de caméra, gratuit)", consent: true },
  { task: 'decoupe', name: 'Détourage du sujet par API (remove.bg, SAM)', where: 'api', cost: 'low', note: "isoler un sujet pour le placer sur un autre fond ; une personne réelle : seulement la sienne ou avec consentement", consent: true },
  { task: 'profondeur', name: 'Carte de profondeur par API (Depth Anything)', where: 'api', cost: 'low', note: 'pour une parallaxe 2,5D (couches à vitesses différentes) : pas encore branchée dans le Studio' },
  { task: 'image', name: 'Image générée par API (Flux, gpt-image)', where: 'api', cost: 'low', note: 'affiches, fonds, visages de personnages inventés' },
  { task: '3d', name: 'Scène three.js dans le Studio', where: 'local', cost: 'free', note: 'pilotée par l\'IA, rendue dans la timeline' },
  { task: '3d', name: 'Modèle 3D généré par API (Meshy, Tripo)', where: 'api', cost: 'mid', note: 'un objet, à retoucher ; Blender (MCP) pour le lourd' },
  { task: 'musique', name: 'Musique générée par API', where: 'api', cost: 'mid', note: 'lire la licence avant publication ; noter la provenance (media_source)' },
  { task: 'musique', name: 'Musique libre de droits', where: 'local', cost: 'free', note: 'licence gardée dans la provenance' },
];
export interface Rate { task: string; name: string; score: number; note: string; date: string; by: string }
export interface Atelier { ideas: Idea[]; characters: Character[]; rates: Rate[] }
export const emptyAtelier = (): Atelier => ({ ideas: [], characters: [], rates: [] });
export const TASKS = [...new Set(MODELS.map((m) => m.task))];

export function pickModel(a: Atelier, taskIn: unknown, priority: unknown): Out {
  const task = fold(clip(taskIn, 40)), list = MODELS.filter((m) => m.task === task);
  if (!list.length) return bad(`unknown task "${clip(taskIn, 40)}". Tasks: ${TASKS.join(', ')}`);
  const rateOf = (m: Model): Rate | undefined => a.rates.filter((r) => r.task === m.task && r.name === m.name).sort((x, y) => y.date.localeCompare(x.date))[0];
  const by = priority === 'cost' ? 'cost' : 'quality';
  const sorted = [...list].sort((x, y) => by === 'cost' ? COST_RANK[x.cost] - COST_RANK[y.cost] : (rateOf(y)?.score ?? -1) - (rateOf(x)?.score ?? -1) || COST_RANK[y.cost] - COST_RANK[x.cost]);
  const cheapest = [...list].sort((x, y) => COST_RANK[x.cost] - COST_RANK[y.cost])[0]!;
  const line = (m: Model): string => { const r = rateOf(m); return `${m.name} [${m.where}, cost ${m.cost}] ${m.note}${m.consent ? ' — NEEDS the consent of any real person (character)' : ''}. ${r ? `Our test ${r.date}: ${r.score}/10${r.note ? ` (${r.note})` : ''}.` : 'Not tested by us yet.'}`; };
  const top = sorted[0]!, alt = cheapest.name !== top.name ? cheapest : sorted[1];
  return ok(`TASK ${task} (priority ${by}):\nBEST: ${line(top)}${alt ? `\nCHEAPER/ALTERNATIVE: ${line(alt)}` : ''}\nNames and prices change fast: confirm the current offer before paying, and record a test with model_pick {action:"rate", task, name, score:0-10, note}. API calls cost tokens: tell the human the estimated cost first.`);
}
export function rateModel(a: Atelier, args: Record<string, unknown>, by: string, now: number): Out {
  const task = fold(clip(args.task, 40)), name = clip(args.name, 120), m = MODELS.find((x) => x.task === task && x.name === name);
  if (!m) return bad(`unknown model: use the exact "task" and "name" from model_pick (${TASKS.join(', ')})`);
  const score = Number(args.score); if (!Number.isFinite(score) || score < 0 || score > 10) return bad('score must be a number from 0 to 10');
  a.rates.push({ task, name, score: Math.round(score * 10) / 10, note: clip(args.note, 300), date: new Date(now).toISOString().slice(0, 10), by });
  a.rates = a.rates.slice(-MAX_RATES);
  return ok(`Noted ${name}: ${score}/10 for ${task}.`, true);
}

/* ---------- banque d'idées ---------- */
export interface Idea { id: string; title: string; angle: string; network: string; score: number; refs: string[]; results: string; by: string; added: number }
export function ideaTool(a: Atelier, args: Record<string, unknown>, by: string, now: number): Out {
  const action = clip(args.action, 12) || 'list';
  if (action === 'list') {
    const q = fold(clip(args.query, 80)), list = a.ideas.filter((i) => !q || fold(`${i.title} ${i.angle} ${i.network}`).includes(q)).sort((x, y) => y.score - x.score);
    return ok(list.length ? `IDEAS (best first):\n${list.slice(0, 60).map((i) => `${i.id} [${i.score}/10] ${i.title}${i.network ? ` (${i.network})` : ''}${i.angle ? ` — ${i.angle}` : ''}${i.refs.length ? ` refs: ${i.refs.join(', ')}` : ''}${i.results ? ` RESULT: ${i.results}` : ''}`).join('\n')}` : 'No idea yet: idea_bank {action:"add", title, angle, network, score}.');
  }
  if (action === 'add') {
    const title = clip(args.title, 120); if (!title) return bad('title is required');
    if (a.ideas.length >= MAX_IDEAS) return bad('the idea bank is full: remove some');
    let id = slug(title) || 'idee'; for (let n = 2; a.ideas.some((i) => i.id === id); n++) id = `${slug(title) || 'idee'}-${n}`;
    const score = Number(args.score);
    a.ideas.push({ id, title, angle: clip(args.angle, 300), network: clip(args.network, 30), score: Number.isFinite(score) ? Math.min(10, Math.max(0, score)) : 5, refs: (Array.isArray(args.refs) ? args.refs : []).filter((r): r is string => typeof r === 'string').map((r) => clip(r, 60)).slice(0, 10), results: '', by, added: now });
    return ok(`Idea ${id} added.`, true);
  }
  const i = a.ideas.find((x) => x.id === clip(args.id, 60)); if (!i) return bad(`unknown idea "${clip(args.id, 60)}" (idea_bank {action:"list"})`);
  if (action === 'remove') { a.ideas = a.ideas.filter((x) => x !== i); return ok('Idea removed.', true); }
  if (action === 'update') {
    if (args.title !== undefined && clip(args.title, 120)) i.title = clip(args.title, 120);
    if (args.angle !== undefined) i.angle = clip(args.angle, 300);
    if (args.network !== undefined) i.network = clip(args.network, 30);
    if (args.score !== undefined && Number.isFinite(Number(args.score))) i.score = Math.min(10, Math.max(0, Number(args.score)));
    if (args.results !== undefined) i.results = clip(args.results, 600);
    if (Array.isArray(args.refs)) i.refs = args.refs.filter((r): r is string => typeof r === 'string').map((r) => clip(r, 60)).slice(0, 10);
    return ok(`Idea ${i.id} updated.`, true);
  }
  return bad('action must be list, add, update or remove');
}

/* ---------- personnages ---------- */
export interface Consent { who: string; date: string; scope: string; proof: string }
export interface Character { id: string; name: string; kind: 'inventé' | 'réel'; look: string; voice: string; style: string; face: string; model3d: string; consent?: Consent; by: string; updated: number }
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function characterReady(c: Character): string | null {
  if (c.kind === 'inventé') return null;
  const k = c.consent;
  if (!k || !k.who || !DATE.test(k.date) || !k.scope || !k.proof) return `"${c.name}" is a real person: record who consented, the date (YYYY-MM-DD), what for (scope) and where the proof is kept before using their face or voice`;
  return null;
}
export function characterTool(a: Atelier, args: Record<string, unknown>, by: string, now: number): Out {
  const action = clip(args.action, 12) || 'list';
  if (action === 'list') return ok(a.characters.length ? `CHARACTERS:\n${a.characters.map((c) => `${c.id} "${c.name}" (${c.kind}) ${characterReady(c) ? 'NOT USABLE: consent missing' : 'usable'}${c.look ? ` — ${c.look.slice(0, 80)}` : ''}`).join('\n')}` : 'No character yet: character {action:"save", name, kind:"inventé"|"réel", look, voice, style}.');
  const name = clip(args.name, 80), id = clip(args.id, 60) || slug(name);
  if (action === 'read') { const c = a.characters.find((x) => x.id === id); return c ? ok(`${JSON.stringify(c, null, 1)}\n${characterReady(c) ?? 'Usable.'}`) : bad(`unknown character "${id}"`); }
  if (action === 'remove') { const n = a.characters.length; a.characters = a.characters.filter((x) => x.id !== id); return a.characters.length < n ? ok('Character removed (its files stay).', true) : bad(`unknown character "${id}"`); }
  if (action !== 'save') return bad('action must be list, read, save or remove');
  const old = a.characters.find((x) => x.id === id);
  if (!name && !old) return bad('name is required');
  if (!old && a.characters.length >= MAX_CHARS) return bad('too many characters');
  const kind = args.kind === 'réel' || args.kind === 'reel' ? 'réel' : args.kind === 'inventé' || args.kind === 'invente' ? 'inventé' : old?.kind;
  if (!kind) return bad('kind is required: "inventé" (invented character) or "réel" (a real person, needs consent)');
  const k = isObj(args.consent) ? { who: clip(args.consent.who, 80), date: clip(args.consent.date, 10), scope: clip(args.consent.scope, 200), proof: clip(args.consent.proof, 200) } : old?.consent;
  const c: Character = { id: old?.id ?? id, name: name || old!.name, kind, look: args.look !== undefined ? clip(args.look, 600) : old?.look ?? '', voice: args.voice !== undefined ? clip(args.voice, 300) : old?.voice ?? '', style: args.style !== undefined ? clip(args.style, 300) : old?.style ?? '', face: args.face !== undefined ? clip(args.face, 300) : old?.face ?? '', model3d: args.model3d !== undefined ? clip(args.model3d, 300) : old?.model3d ?? '', ...(kind === 'réel' && k ? { consent: k } : {}), by, updated: now };
  if (old) Object.assign(old, c); else a.characters.push(c);
  const why = characterReady(c);
  return ok(`Character ${c.id} saved. ${why ?? 'Usable.'}`, true);
}

/* ---------- fichier ---------- */
export function parseAtelier(text: string | null | undefined): Atelier {
  if (!text) return emptyAtelier();
  let raw: unknown; try { raw = JSON.parse(text); } catch { throw new Error(`${ATELIER_FILE} is unreadable`); }
  const r = isObj(raw) ? raw : {}, arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
  return {
    ideas: arr(r.ideas).filter((x) => clip(x.id, 60) && clip(x.title, 120)).slice(0, MAX_IDEAS).map((x) => ({ id: clip(x.id, 60), title: clip(x.title, 120), angle: clip(x.angle, 300), network: clip(x.network, 30), score: Math.min(10, Math.max(0, Number(x.score) || 0)), refs: (Array.isArray(x.refs) ? x.refs : []).filter((v): v is string => typeof v === 'string').slice(0, 10), results: clip(x.results, 600), by: clip(x.by, 40), added: Number(x.added) || 0 })),
    characters: arr(r.characters).filter((x) => clip(x.id, 60) && clip(x.name, 80)).slice(0, MAX_CHARS).map((x) => ({ id: clip(x.id, 60), name: clip(x.name, 80), kind: x.kind === 'réel' ? 'réel' : 'inventé', look: clip(x.look, 600), voice: clip(x.voice, 300), style: clip(x.style, 300), face: clip(x.face, 300), model3d: clip(x.model3d, 300), ...(isObj(x.consent) ? { consent: { who: clip(x.consent.who, 80), date: clip(x.consent.date, 10), scope: clip(x.consent.scope, 200), proof: clip(x.consent.proof, 200) } } : {}), by: clip(x.by, 40), updated: Number(x.updated) || 0 })),
    rates: arr(r.rates).slice(-MAX_RATES).map((x) => ({ task: clip(x.task, 40), name: clip(x.name, 120), score: Math.min(10, Math.max(0, Number(x.score) || 0)), note: clip(x.note, 300), date: clip(x.date, 10), by: clip(x.by, 40) })),
  };
}
export const serializeAtelier = (a: Atelier): string => JSON.stringify({ v: 1, ...a }, null, 1);

export const ATELIER_TOOLS = ['production_chain', 'model_pick', 'idea_bank', 'character'];
/** Un outil de la méthode. `a` est modifié sur place ; `dirty` dit s'il faut réécrire le fichier. */
export function atelierTool(a: Atelier, tool: string, args: Record<string, unknown>, by: string, now: number): Out {
  if (tool === 'production_chain') return chainText(typeof args.step === 'string' ? args.step : undefined);
  if (tool === 'model_pick') return args.action === 'rate' ? rateModel(a, args, by, now) : pickModel(a, args.task, args.priority);
  if (tool === 'idea_bank') return ideaTool(a, args, by, now);
  if (tool === 'character') return characterTool(a, args, by, now);
  return bad(`unknown tool ${tool}`);
}
