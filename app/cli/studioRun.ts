/** La partie de `vaultimate studio` qui parle à l'application (la lecture de la ligne et la construction du film sont dans studio.ts, pures). */
import { readFileSync } from 'node:fs';
import type { App } from './client';
import { FILM_ID, STUDIO_USAGE, UsageError, buildFilm, parseCall, parseFilm, type Json, type Step } from './studio';
import type { ToolDef } from './loop';

const STUDIO_TOOL = /^(video|audio|voice|music|character|rush|photo|media|sfx|reference|poster|studio|element|model|da|publish|marker|diagram)_/;
export type Say = (line: string) => void;

const firstSentence = (text: string): string => { const m = /^(.{20,200}?[.!?])(\s|$)/s.exec(text.replace(/\s+/g, ' ').trim()); return m ? m[1]! : text.replace(/\s+/g, ' ').trim().slice(0, 160); };

export function listTools(tools: ToolDef[], word = ''): string[] {
  const w = word.toLowerCase();
  return tools.filter((t) => STUDIO_TOOL.test(t.name) && (!w || t.name.includes(w) || t.description.toLowerCase().includes(w))).map((t) => `${t.name} — ${firstSentence(t.description)}`);
}

export function helpTool(tools: ToolDef[], name: string): string[] {
  const t = tools.find((x) => x.name === name);
  if (!t) return [`Outil « ${name} » inconnu (vaultimate studio list).`];
  const schema = t.inputSchema as { properties?: Record<string, { type?: string; enum?: unknown[]; description?: string }>; required?: string[] };
  const props = Object.entries(schema.properties ?? {}).map(([k, v]) => `  ${k}${schema.required?.includes(k) ? ' (obligatoire)' : ''} : ${v.type ?? ''}${v.enum ? ` ${v.enum.join('|')}` : ''}${v.description ? ` — ${firstSentence(v.description)}` : ''}`);
  return [t.name, t.description, '', 'Réglages :', ...(props.length ? props : ['  aucun'])];
}

/** La durée d'un fichier du Studio, lue dans le rapport de rush_check (« chemin : video · 12.3 s · … »). */
async function durationFrom(app: App, path: string): Promise<number | null> {
  const r = await app.call('rush_check', { path }).catch(() => null);
  const m = r && !r.isError ? /·\s*(\d+(?:\.\d+)?)\s*s\s*·/.exec(r.text) : null;
  return m ? Number(m[1]) : null;
}

function wordsFrom(file: string): unknown {
  let data: unknown;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new UsageError(`-captions : « ${file} » n'est pas un JSON lisible (${e instanceof Error ? e.message : String(e)}). Attendu : la liste de mots de video_transcribe [{w, t, end}].`); }
  const list = Array.isArray(data) ? data : (data as { words?: unknown } | null)?.words;
  if (!Array.isArray(list) || !list.length) throw new UsageError('-captions : le fichier doit contenir une liste de mots [{w, t, end}] (ou {words: [...]}).');
  return list;
}

const filmIdOf = (text: string): string | null => /^(v[0-9a-z]+) "/m.exec(text)?.[1] ?? null;
const put = (value: unknown, id: string): unknown => (value === FILM_ID ? id : Array.isArray(value) ? value.map((x) => put(x, id)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value as Json).map(([k, v]) => [k, put(v, id)])) : value);

/** Joue les étapes l'une après l'autre ; s'arrête à la première erreur. Rend le code de sortie. */
export async function runSteps(app: Pick<App, 'call'>, steps: Step[], say: Say): Promise<number> {
  let id = '';
  for (const step of steps) {
    say(`$ ${step.tool}`);
    const r = await app.call(step.tool, put(step.args, id) as Json);
    say(r.text + (r.images ? `\n[${r.images} image(s) rendue(s) par l'application : à regarder dans la fenêtre ou avec video_view]` : ''));
    if (r.isError) return 1;
    if (step.makes) { id = filmIdOf(r.text) ?? ''; if (!id) { say('Le film a été créé mais son identifiant est introuvable dans la réponse : arrêt.'); return 1; } }
  }
  return 0;
}

export async function runStudio(argv: string[], app: App, say: Say): Promise<number> {
  try {
    const [head, ...rest] = argv;
    if (!head || head === 'help' && !rest.length || head === '--help' || head === '-h') { say(STUDIO_USAGE); return 0; }
    if (head === 'list') { for (const l of listTools(await app.tools(true), rest[0])) say(l); return 0; }
    if (head === 'help') { for (const l of helpTool(await app.tools(true), rest[0]!)) say(l); return 0; }
    if (head.startsWith('-')) {
      const film = parseFilm(argv);
      const words = film.captions ? wordsFrom(film.captions) : undefined;
      const known = new Map<string, number | null>();
      const lengths = await Promise.all(film.inputs.map(async (i) => [i.path, await durationFrom(app, i.path)] as const));
      for (const [p, d] of lengths) known.set(p, d);
      return await runSteps(app, await buildFilm(film, async (p) => known.get(p) ?? null, words), say);
    }
    const call = parseCall(argv);
    return await runSteps(app, [{ tool: call.tool, args: call.args }], say);
  } catch (e) {
    if (e instanceof UsageError) { say(e.message); return 2; }
    throw e;
  }
}
