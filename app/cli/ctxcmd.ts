/** Les commandes qui modifient le contexte du modèle : /contexte epingler|liberer|retirer|consigne|texte|editer|actualiser, et /notes. */
import { flatten } from './turn';
import { buildGraph, dropNote, fetchNote, renderGraph, systemWith, type Pinned } from './notes';
import { notesTouched, fmt, approx } from './context';
import * as store from './store';
import type { Env, State } from './commands';

/** Garde ce qui doit durer d'une session à l'autre : la connexion, les familles d'outils, la consigne et les notes épinglées. */
export function savePrefs(s: State, env: Env): void {
  store.writePrefs(env.storeDir, { connection: s.conn?.name, model: s.conn?.model || undefined, on: s.on, extra: s.extra || undefined, pins: s.pinned.map((p) => p.path) });
}

const call = (env: Env) => async (name: string, args: Record<string, unknown>) => env.app.call(name, args);
const say = (env: Env, t: string, err = false): void => env.out(err ? `✗ ${t}` : t);

/** Les notes épinglées qu'on ne peut plus lire sont retirées en le disant ; les autres sont relues. */
export async function refreshPins(s: State, env: Env): Promise<string[]> {
  const gone: string[] = [];
  const next: Pinned[] = [];
  for (const p of s.pinned) {
    const r = await env.app.call('read_note', { path: p.path }).catch(() => null);
    if (r && !r.isError && r.text.trim()) next.push({ path: p.path, text: r.text }); else gone.push(p.path);
  }
  s.pinned = next;
  return gone;
}

/** Recharge, au démarrage, les notes dont les chemins sont dans les préférences. */
export async function loadPins(s: State, env: Env, paths: string[]): Promise<void> {
  s.pinned = paths.slice(0, 20).map((path) => ({ path, text: '' }));
  const gone = await refreshPins(s, env);
  if (gone.length) env.out(`(notes épinglées introuvables, retirées : ${gone.join(', ')})`);
}

const EDIT_HEAD = '# Contexte du modèle. Enregistre puis ferme l\'éditeur pour appliquer.\n# La consigne est envoyée au modèle avec chaque message. Une note épinglée par ligne (chemin dans le coffre).\n';
export const editFile = (s: State): string => `${EDIT_HEAD}\n## Consigne\n${s.extra}\n\n## Notes épinglées\n${s.pinned.map((p) => p.path).join('\n')}\n`;
export function parseEditFile(text: string): { extra: string; pins: string[] } {
  const body = text.split('\n').filter((l) => !/^#(?!#)/.test(l)).join('\n');
  const a = body.indexOf('## Consigne'); const b = body.indexOf('## Notes épinglées');
  const extra = a < 0 ? '' : body.slice(a + 11, b < 0 ? undefined : b).trim();
  const pins = b < 0 ? [] : body.slice(b + 18).split('\n').map((l) => l.replace(/^[-*]\s+/, '').trim()).filter(Boolean);
  return { extra, pins };
}

/** Traite /contexte <sous-commande>. Renvoie false si ce n'est pas une sous-commande d'édition (le panneau habituel s'affiche alors). */
export async function contextEdit(arg: string, s: State, env: Env): Promise<boolean> {
  const [sub0, ...rest] = arg.trim().split(/\s+/);
  const sub = (sub0 ?? '').toLowerCase(); const what = rest.join(' ').trim();
  if (!sub) return false;
  switch (sub) {
    case 'epingler': case 'épingler': case 'pin': {
      if (!what) { say(env, 'Usage : /contexte epingler <note>  (chemin ou nom, avec ou sans [[ ]])', true); return true; }
      const name = what.replace(/^\[\[|\]\]$/g, '');
      if (s.pinned.length >= 10) { say(env, 'Dix notes épinglées au plus : libères-en une avec /contexte liberer <note>.', true); return true; }
      const n = await fetchNote(call(env), name);
      if (!n) { say(env, `Note introuvable : « ${name} ».`, true); return true; }
      if (s.pinned.some((p) => p.path === n.path)) { say(env, `${n.path} est déjà épinglée.`); return true; }
      s.pinned.push(n); s.sentCtx = ''; savePrefs(s, env);
      env.out(`◉ ${n.path} épinglée (${fmt(approx(n.text.length))} jetons environ, envoyée avec chaque message).`);
      return true;
    }
    case 'liberer': case 'libérer': case 'unpin': case 'desepingler': {
      const k = s.pinned.findIndex((p) => p.path === what || p.path.replace(/\.md$/i, '').split('/').pop()!.toLowerCase() === what.replace(/^\[\[|\]\]$/g, '').toLowerCase());
      if (k < 0) { say(env, `Aucune note épinglée ne correspond à « ${what} ».`, true); return true; }
      const [gone] = s.pinned.splice(k, 1); s.sentCtx = ''; savePrefs(s, env);
      env.out(`${gone.path} n'est plus épinglée.`); return true;
    }
    case 'retirer': case 'drop': {
      if (!what) { say(env, 'Usage : /contexte retirer <note>  (une note déjà lue par le modèle)', true); return true; }
      if (s.session.id) { say(env, 'Avec un compte Claude, la conversation est gardée par Claude Code : /nouveau repart de zéro, ou change de connexion.', true); return true; }
      const hit = dropNote(s.conv.messages, what.replace(/^\[\[|\]\]$/g, ''));
      env.out(hit.length ? `${hit[0]} retirée du contexte : le modèle ne la voit plus dans l'historique (elle peut la relire).` : `Aucune lecture de « ${what} » dans la conversation. /notes liste ce qui est dedans.`);
      return true;
    }
    case 'consigne': {
      if (what === '-' || what === 'effacer') { s.extra = ''; s.sentCtx = ''; savePrefs(s, env); env.out('Consigne effacée.'); return true; }
      if (!what) { env.out(s.extra ? `Consigne : ${s.extra}` : 'Aucune consigne. /contexte consigne <texte> en ajoute une, envoyée au modèle avec chaque message.'); return true; }
      s.extra = what.slice(0, 2000); s.sentCtx = ''; savePrefs(s, env);
      env.out(`Consigne enregistrée (${fmt(approx(s.extra.length))} jetons environ).`); return true;
    }
    case 'actualiser': case 'refresh': {
      const gone = await refreshPins(s, env); s.sentCtx = ''; savePrefs(s, env);
      env.out(`${s.pinned.length} note${s.pinned.length > 1 ? 's' : ''} relue${s.pinned.length > 1 ? 's' : ''}.${gone.length ? ` Retirées (introuvables) : ${gone.join(', ')}.` : ''}`); return true;
    }
    case 'texte': case 'text': {
      const t = env.theme;
      const h = (x: string): string => (t ? t.bold(t.ink(x)) : x);
      const sys = systemWith(env.system, [s.extra, s.ext.instructions].filter(Boolean).join('\n\n'), s.pinned);
      env.out([h(`Consignes envoyées (${fmt(approx(sys.length))} jetons environ)`), sys, '', h(`Conversation (${s.conv.messages.length} messages)`),
        ...flatten(s.conv.messages, 400).map((m) => `${m.role === 'user' ? '›' : '‹'} ${String(m.content)}`)].join('\n'));
      return true;
    }
    case 'editer': case 'éditer': case 'edit': {
      if (!env.edit) { say(env, 'L\'édition demande un terminal interactif. Utilise /contexte consigne <texte> et /contexte epingler <note>.', true); return true; }
      const back = await env.edit(editFile(s)).catch((e: unknown) => { say(env, `Éditeur impossible : ${e instanceof Error ? e.message : String(e)}`, true); return null; });
      if (back === null) return true;
      const { extra, pins } = parseEditFile(back);
      s.extra = extra.slice(0, 2000);
      const keep = s.pinned.filter((p) => pins.includes(p.path)); const missing: string[] = [];
      for (const path of pins.slice(0, 10)) if (!keep.some((p) => p.path === path)) { const n = await fetchNote(call(env), path); if (n) keep.push(n); else missing.push(path); }
      s.pinned = keep; s.sentCtx = ''; savePrefs(s, env);
      env.out(`Contexte mis à jour : ${s.extra ? 'consigne' : 'pas de consigne'}, ${s.pinned.length} note${s.pinned.length > 1 ? 's' : ''} épinglée${s.pinned.length > 1 ? 's' : ''}.${missing.length ? ` Introuvables : ${missing.join(', ')}.` : ''}`);
      return true;
    }
    default: return false;
  }
}

/** /notes : le graphe des notes qui sont dans le contexte. */
export function notesGraph(s: State, env: Env): string {
  const g = buildGraph(s.conv.messages, notesTouched(s.conv).proposed, s.pinned);
  return env.theme ? renderGraph(env.theme, g, env.width ?? 80) : g.nodes.map((n) => `${n.epinglee ? '◉' : n.lue ? '●' : '◆'} ${n.path}`).join('\n') || 'Aucune note dans le contexte.';
}
