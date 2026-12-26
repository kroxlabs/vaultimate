/** La ligne de saisie, comme celle de Claude Code : plusieurs lignes, historique, menu des commandes quand on tape « / », raccourcis avec « ? ».
 *  Une machine à états pure : une touche entre, un nouvel état (et peut-être une action) sort. Le terminal est ailleurs. */
import { matching, type CmdInfo } from './catalog';
import type { Key } from './keys';

export interface EditorState {
  text: string; cursor: number;
  /** Les messages envoyés, du plus ancien au plus récent. */
  history: string[];
  /** Position dans l'historique en le remontant (-1 : on écrit un nouveau message). */
  at: number; draft: string;
  /** Ligne choisie dans le menu des commandes. */
  menu: number;
  shortcuts: boolean;
  /** Un premier Ctrl+C a été pressé : le second quitte. */
  armed: boolean;
}
export type Action = 'submit' | 'exit' | null;
export interface Step { s: EditorState; action: Action }

export const fresh = (history: string[] = []): EditorState => ({ text: '', cursor: 0, history, at: -1, draft: '', menu: 0, shortcuts: false, armed: false });

/** Les commandes proposées : seulement quand le message est une commande en cours d'écriture (« /mo »), pas d'arguments, une seule ligne. */
export function menuItems(s: EditorState): CmdInfo[] {
  const m = /^\/([^\s]*)$/.exec(s.text);
  return m ? matching(m[1]) : [];
}

const isWord = (c: string): boolean => /[\p{L}\p{N}_]/u.test(c);
const lineStart = (t: string, i: number): number => t.lastIndexOf('\n', i - 1) + 1;
const lineEnd = (t: string, i: number): number => { const k = t.indexOf('\n', i); return k < 0 ? t.length : k; };
function wordBack(t: string, i: number): number { let k = i; while (k > 0 && !isWord(t[k - 1])) k--; while (k > 0 && isWord(t[k - 1])) k--; return k; }
function wordForward(t: string, i: number): number { let k = i; while (k < t.length && !isWord(t[k])) k++; while (k < t.length && isWord(t[k])) k++; return k; }

const edit = (s: EditorState, text: string, cursor: number): EditorState => ({ ...s, text, cursor, at: s.at, menu: 0, shortcuts: false, armed: false });
const insert = (s: EditorState, str: string): EditorState => edit(s, s.text.slice(0, s.cursor) + str + s.text.slice(s.cursor), s.cursor + str.length);

/** Ce que la touche fait. `menu` : le menu est-il ouvert ? Il dépend du texte, donc il se recalcule ici. */
export function editorKey(s: EditorState, k: Key): Step {
  const items = menuItems(s);
  const open = items.length > 0;
  const keep = (n: EditorState): Step => ({ s: n, action: null });
  const calm = (n: EditorState): EditorState => ({ ...n, armed: false });

  if (k.name === 'paste') return keep(insert(s, k.text ?? ''));

  if (k.ctrl) {
    switch (k.name) {
      case 'c':
        if (s.text) return keep({ ...fresh(s.history) });
        return s.armed ? { s, action: 'exit' } : keep({ ...s, armed: true });
      case 'd': return s.text ? keep(calm(s)) : { s, action: 'exit' };
      case 'a': return keep(calm({ ...s, cursor: lineStart(s.text, s.cursor) }));
      case 'e': return keep(calm({ ...s, cursor: lineEnd(s.text, s.cursor) }));
      case 'u': { const a = lineStart(s.text, s.cursor); return keep(edit(s, s.text.slice(0, a) + s.text.slice(s.cursor), a)); }
      case 'k': return keep(edit(s, s.text.slice(0, s.cursor) + s.text.slice(lineEnd(s.text, s.cursor)), s.cursor));
      case 'w': { const a = wordBack(s.text, s.cursor); return keep(edit(s, s.text.slice(0, a) + s.text.slice(s.cursor), a)); }
      case 'j': case 'newline': return keep(insert(s, '\n'));
      case 'left': return keep(calm({ ...s, cursor: wordBack(s.text, s.cursor) }));
      case 'right': return keep(calm({ ...s, cursor: wordForward(s.text, s.cursor) }));
      case 'b': return keep(calm({ ...s, cursor: Math.max(0, s.cursor - 1) }));
      case 'f': return keep(calm({ ...s, cursor: Math.min(s.text.length, s.cursor + 1) }));
      case 'p': return editorKey(s, { name: 'up', sequence: '' });
      case 'n': return editorKey(s, { name: 'down', sequence: '' });
      default: return keep(calm(s));
    }
  }
  if (k.meta) {
    if (k.name === 'newline') return keep(insert(s, '\n'));
    if (k.name === 'b' || k.name === 'left') return keep(calm({ ...s, cursor: wordBack(s.text, s.cursor) }));
    if (k.name === 'f' || k.name === 'right') return keep(calm({ ...s, cursor: wordForward(s.text, s.cursor) }));
    if (k.name === 'backspace') { const a = wordBack(s.text, s.cursor); return keep(edit(s, s.text.slice(0, a) + s.text.slice(s.cursor), a)); }
    return keep(calm(s));
  }

  switch (k.name) {
    case 'newline': return keep(insert(s, '\n'));
    case 'return': {
      // Une barre oblique inversée en fin de ligne + Entrée : nouvelle ligne, comme dans Claude Code.
      if (s.cursor === s.text.length && s.text.endsWith('\\')) return keep(edit(s, `${s.text.slice(0, -1)}\n`, s.text.length));
      if (open) { const pick = items[Math.min(s.menu, items.length - 1)]; return { s: { ...s, text: `/${pick.name}`, cursor: pick.name.length + 1, menu: 0, armed: false }, action: 'submit' }; }
      return s.text.trim() ? { s: calm(s), action: 'submit' } : keep(calm(s));
    }
    case 'tab': {
      if (!open) return keep(calm(s));
      const pick = items[Math.min(s.menu, items.length - 1)];
      const text = `/${pick.name}${pick.arg ? ' ' : ''}`;
      return keep({ ...s, text, cursor: text.length, menu: 0, armed: false });
    }
    case 'backspace': return s.cursor ? keep(edit(s, s.text.slice(0, s.cursor - 1) + s.text.slice(s.cursor), s.cursor - 1)) : keep(calm(s));
    case 'delete': return s.cursor < s.text.length ? keep(edit(s, s.text.slice(0, s.cursor) + s.text.slice(s.cursor + 1), s.cursor)) : keep(calm(s));
    case 'left': return keep(calm({ ...s, cursor: Math.max(0, s.cursor - 1) }));
    case 'right': return keep(calm({ ...s, cursor: Math.min(s.text.length, s.cursor + 1) }));
    case 'home': return keep(calm({ ...s, cursor: lineStart(s.text, s.cursor) }));
    case 'end': return keep(calm({ ...s, cursor: lineEnd(s.text, s.cursor) }));
    case 'escape':
      if (s.shortcuts) return keep({ ...s, shortcuts: false });
      return s.text ? keep({ ...fresh(s.history) }) : keep(calm(s));
    case 'up': {
      if (open) return keep(calm({ ...s, menu: (s.menu + items.length - 1) % items.length }));
      const a = lineStart(s.text, s.cursor);
      if (a > 0) { const col = s.cursor - a; const pa = lineStart(s.text, a - 1); return keep(calm({ ...s, cursor: Math.min(pa + col, a - 1) })); }
      if (!s.history.length || s.at + 1 >= s.history.length) return keep(calm(s));
      const at = s.at + 1;
      const text = s.history[s.history.length - 1 - at];
      return keep({ ...s, at, draft: s.at < 0 ? s.text : s.draft, text, cursor: text.length, menu: 0, armed: false });
    }
    case 'down': {
      if (open) return keep(calm({ ...s, menu: (s.menu + 1) % items.length }));
      const b = lineEnd(s.text, s.cursor);
      if (b < s.text.length) { const col = s.cursor - lineStart(s.text, s.cursor); const nb = lineEnd(s.text, b + 1); return keep(calm({ ...s, cursor: Math.min(b + 1 + col, nb) })); }
      if (s.at < 0) return keep(calm(s));
      const at = s.at - 1;
      const text = at < 0 ? s.draft : s.history[s.history.length - 1 - at];
      return keep({ ...s, at, text, cursor: text.length, menu: 0, armed: false });
    }
    default: {
      const ch = k.sequence;
      if (!ch || [...ch].length !== 1 || ch < ' ') return keep(calm(s));
      if (ch === '?' && !s.text) return keep({ ...s, shortcuts: !s.shortcuts, armed: false });
      return keep(insert(s, ch));
    }
  }
}

/** Après l'envoi : la zone de saisie repart vide, avec le message en plus dans l'historique (sans doublon consécutif). */
export function sent(s: EditorState): EditorState {
  const t = s.text.trim();
  const history = t && s.history[s.history.length - 1] !== t ? [...s.history, t].slice(-200) : s.history;
  return fresh(history);
}
