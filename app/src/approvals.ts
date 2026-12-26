/** Demandes d'accord : une action d'IA qui attend ton oui. Rien ne s'exécute avant ; l'accord vaut pour cette action seulement. Pur : sans DOM. */
import { act } from './shell';

export interface Ask { id: string; t: number; agent: string; tool: string; args: Record<string, unknown>; client: string; /** Pourquoi on te demande. */ why: string; title: string; lines: string[]; space: string; state: 'wait' | 'yes' | 'no'; word: string; result: { text: string; isError: boolean } | null }
const KEEP = 40, OLD = 2 * 3600_000;
let seq = 0;

/** Ce que l'IA veut faire, en mots simples : seuls les champs connus sont montrés, le reste est annoncé. */
const FIELDS: [string, string][] = [['title', 'Titre'], ['name', 'Nom'], ['label', 'Nom'], ['path', 'Fichier'], ['id', 'Référence'], ['task', 'Travail'], ['start', 'Jour'], ['time_start', 'De'], ['time_end', 'À'], ['due', 'Échéance'], ['status', 'État'], ['estimate', 'Prix estimé'], ['currency', 'Monnaie'], ['text', 'Texte'], ['note', 'Note'], ['notes', 'Notes']];
const WORDS: Record<string, string> = { remove: 'supprimer', delete: 'supprimer', approve: 'accepter le rendu', add: 'ajouter', update: 'modifier', save: 'enregistrer', todo: 'à faire', doing: 'en cours', blocked: 'bloquée', done: 'faite', replace: 'remplacer' };
export function details(args: Record<string, unknown>): string[] {
  const out: string[] = [], seen = new Set(['space', 'action']);
  for (const [k, label] of FIELDS) { const v = args[k]; if (typeof v !== 'string' && typeof v !== 'number') continue; const s = String(v).trim(); seen.add(k); if (s) out.push(`${label} : ${(WORDS[s] ?? s).replace(/\s+/g, ' ').slice(0, 180)}`); }
  for (const [k, v] of Object.entries(args)) if (Array.isArray(v) && v.length) { seen.add(k); out.push(`${v.length} élément${v.length > 1 ? 's' : ''}${v.every((x) => typeof x === 'string') ? ` : ${(v as string[]).slice(0, 4).join(', ').slice(0, 160)}${v.length > 4 ? '…' : ''}` : ''}`); }
  const rest = Object.keys(args).filter((k) => !seen.has(k)).length;
  if (rest) out.push(`et ${rest} autre${rest > 1 ? 's' : ''} réglage${rest > 1 ? 's' : ''}`);
  return out.slice(0, 9);
}
export function addAsk(list: Ask[], v: Pick<Ask, 'agent' | 'tool' | 'args' | 'client' | 'why' | 'title' | 'space'>, now: number): Ask {
  // La même demande, encore en attente, n'est pas posée deux fois.
  const key = JSON.stringify(v.args), same = list.find((a) => a.state === 'wait' && a.agent === v.agent && a.tool === v.tool && a.space === v.space && JSON.stringify(a.args) === key); if (same) return same;
  const a: Ask = { ...v, args: structuredClone(v.args), id: `ok${now.toString(36)}${(seq++).toString(36)}`, t: now, lines: details(v.args), state: 'wait', word: '', result: null };
  list.unshift(a);
  for (let i = list.length - 1; i >= 0 && list.length > KEEP; i--) if (list[i].state !== 'wait') list.splice(i, 1);
  return a;
}
/** Une demande de plus de deux heures ne s'accepte plus : la situation a pu changer. */
export const waiting = (list: Ask[], now: number): Ask[] => list.filter((a) => a.state === 'wait' && now - a.t < OLD);
export function answer(list: Ask[], id: string, yes: boolean, word: string, now: number): Ask | null {
  const a = waiting(list, now).find((x) => x.id === id); if (!a) return null; a.state = yes ? 'yes' : 'no'; a.word = word.trim().slice(0, 600); return a;
}
export const refusal = (a: Ask): string => `The user said NO to this action (${a.tool}).${a.word ? ` Their words: "${a.word}".` : ''} Do not try it another way; continue without it or ask them.`;
export const pendingText = (a: Ask): string => `Waiting for the user's agreement (${a.id}). Nothing is done yet. Call report_wait with id ${a.id}: if they agree, Vaultimate does this action and gives you its result. Do not repeat the call.`;

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
/** La carte de « À toi » : mêmes boutons que les autres demandes. */
export const askCard = (a: Ask): { id: string; title: string; note: string; body: string; actions: string } => ({
  id: a.id, title: `${a.agent} ${a.title}`, note: `${a.why}${a.space ? `, dans ${a.space}` : ''}.`, body: a.lines.length ? `<ul>${a.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : '',
  actions: act(`data-ok-ask="${esc(a.id)}|oui"`, 'Autoriser', true) + act(`data-ok-ask="${esc(a.id)}|non"`, 'Refuser'),
});
