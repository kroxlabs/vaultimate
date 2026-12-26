/** Compacter une conversation (la résumer pour libérer la mémoire du modèle) et basculer vers une autre connexion quand une limite est atteinte. Pur. */
import { flatten, type Msg } from './turn';
import type { Conn } from './client';
import type { LimitNote } from './limits';

const MAX_TRANSCRIPT = 40_000;

/** La conversation en texte pour qu'un modèle la résume : appels d'outils réduits à une ligne, début et fin gardés si c'est trop long. */
export function transcript(messages: Msg[]): string {
  const flat = flatten(messages, 500).map((m) => `${m.role === 'user' ? 'Utilisateur' : 'Assistant'} : ${typeof m.content === 'string' ? m.content : ''}`).join('\n\n');
  if (flat.length <= MAX_TRANSCRIPT) return flat;
  const half = Math.floor(MAX_TRANSCRIPT / 2);
  return `${flat.slice(0, half)}\n\n[… ${flat.length - MAX_TRANSCRIPT} caractères omis au milieu …]\n\n${flat.slice(-half)}`;
}

export function summaryPrompt(messages: Msg[], focus = ''): string {
  return [
    'Résume la conversation ci-dessous pour qu\'elle puisse continuer sans rien perdre d\'important.',
    'Garde : ce que l\'utilisateur veut, les décisions prises, les faits trouvés avec leur note source (chemin et ligne), les notes lues ou modifiées, ce qui reste à faire.',
    'Réponds uniquement avec le résumé, en français, sans préambule, en moins de 400 mots. N\'appelle aucun outil.',
    focus.trim() ? `Insiste sur : ${focus.trim()}` : '',
    '', 'Conversation :', transcript(messages),
  ].filter((l, i) => l !== '' || i > 3).join('\n');
}

/** La conversation après compactage : le résumé, puis les derniers échanges tels quels (en texte, pour tenir sur n'importe quel service). */
export function compacted(messages: Msg[], summary: string, keep = 2): Msg[] {
  const flat = flatten(messages);
  let tail = flat.slice(-keep);
  while (tail.length && tail[0].role !== 'user') tail = tail.slice(1);
  return [
    { role: 'user', content: `Résumé de notre conversation jusqu'ici (écrit pour continuer sans la relire) :\n${summary.trim()}` },
    { role: 'assistant', content: 'Compris, je reprends à partir de ce résumé.' },
    ...tail,
  ];
}

/** Une limite qu'un autre service peut contourner : quota, crédits, surcharge, trop de requêtes. Pas la mémoire pleine (le même historique ne tiendrait pas ailleurs sans /compact). */
export const switchable = (lim: LimitNote | null): boolean => !!lim && ['quota', 'credits', 'surcharge', 'taux'].includes(lim.kind);

/** Les connexions vers lesquelles basculer : les autres, utilisables pour discuter, les clés d'abord (leur limite est celle du service, pas du compte). */
export function alternatives(conns: Conn[], current: Conn | null, usable: (c: Conn) => boolean, isAccount: (c: Conn) => boolean): Conn[] {
  const ok = conns.filter((c) => usable(c) && c.name !== current?.name);
  return [...ok.filter((c) => !isAccount(c)), ...ok.filter(isAccount)];
}

export interface FallbackDeps {
  conns: Conn[]; current: Conn | null; usable: (c: Conn) => boolean; isAccount: (c: Conn) => boolean;
  choose: (title: string, items: { label: string; hint?: string }[]) => Promise<number | null>;
  out: (t: string) => void;
}
/** Une limite est atteinte : propose les autres connexions. Renvoie celle que l'utilisateur choisit, ou null (rester, annuler, rien d'autre de disponible, limite qu'un autre service ne contourne pas). */
export async function fallbackChoice(failure: string, d: FallbackDeps, note: LimitNote | null): Promise<Conn | null> {
  if (!switchable(note)) return null;
  const others = alternatives(d.conns, d.current, d.usable, d.isAccount).slice(0, 6);
  if (!others.length) { d.out('  Aucune autre connexion utilisable pour continuer (voir /modele).'); return null; }
  const k = await d.choose(`${note!.title}. Continuer ailleurs ?`, [...others.map((c) => ({ label: c.name, hint: `${d.isAccount(c) ? 'compte' : c.provider}${c.model ? ` · ${c.model}` : ''}` })), { label: 'Rester ici', hint: 'attendre la reprise' }]);
  return k === null || k >= others.length ? null : others[k];
}
