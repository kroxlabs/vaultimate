/** Le sélecteur à flèches, comme le /model de Claude Code : une liste, ↑↓ pour se déplacer, Entrée pour choisir, Échap pour renoncer.
 *  La logique (touches, dessin) est pure ; seul `runPicker` touche au terminal, et reçoit ses touches et son écran. */
import type { Theme } from './ui';

export interface Item { label: string; hint?: string; current?: boolean }
export interface PickerState { index: number; count: number; done: 'pick' | 'cancel' | null }
export interface Key { name?: string; sequence?: string; ctrl?: boolean }

export const startAt = (items: Item[]): PickerState => ({ index: Math.max(0, items.findIndex((i) => i.current)), count: items.length, done: null });

/** La touche suivante : ↑↓ (ou k/j) bougent en boucle, 1-9 sautent, Entrée choisit, Échap, q ou Ctrl+C renoncent. */
export function pickerKey(s: PickerState, k: Key): PickerState {
  if (s.done) return s;
  const n = s.count;
  if (!n) return { ...s, done: 'cancel' };
  if (k.name === 'up' || k.name === 'k') return { ...s, index: (s.index + n - 1) % n };
  if (k.name === 'down' || k.name === 'j' || k.name === 'tab') return { ...s, index: (s.index + 1) % n };
  if (k.name === 'home') return { ...s, index: 0 };
  if (k.name === 'end') return { ...s, index: n - 1 };
  if (k.name === 'return' || k.name === 'enter') return { ...s, done: 'pick' };
  if (k.name === 'escape' || k.name === 'q' || (k.ctrl && (k.name === 'c' || k.name === 'd'))) return { ...s, done: 'cancel' };
  const d = /^[1-9]$/.test(k.sequence ?? '') ? Number(k.sequence) - 1 : -1;
  if (d >= 0 && d < n) return { ...s, index: d, done: n <= 9 ? 'pick' : null };
  return s;
}

/** Le dessin : un titre, les lignes (la ligne choisie en encre avec ❯, la courante marquée ●), et l'aide des touches. */
export function renderPicker(t: Theme, title: string, items: Item[], index: number, rows = 12): string[] {
  const first = Math.min(Math.max(0, index - Math.floor(rows / 2)), Math.max(0, items.length - rows));
  const shown = items.slice(first, first + rows);
  const L = [`${t.ink('◆')} ${t.bold(t.ink(title))}`, ''];
  if (first > 0) L.push(`    ${t.faint(`↑ ${first} de plus`)}`);
  shown.forEach((it, k) => {
    const at = first + k === index;
    const num = items.length <= 9 ? `${first + k + 1}. ` : '';
    const mark = it.current ? t.mint('●') : ' ';
    const line = `${at ? t.amber('❯') : ' '} ${mark} ${at ? t.ink(num + it.label) : t.soft(num + it.label)}${it.hint ? `  ${t.mute(it.hint)}` : ''}`;
    L.push(`  ${line}`);
  });
  if (first + shown.length < items.length) L.push(`    ${t.faint(`↓ ${items.length - first - shown.length} de plus`)}`);
  L.push('', t.faint('  ↑↓ choisir · Entrée valider · Échap annuler'));
  return L;
}

export interface PickerIo {
  /** Abonne le sélecteur aux touches ; renvoie la fonction qui désabonne et rend le terminal tel qu'il était. */
  keys: (on: (k: Key) => void) => () => void;
  write: (s: string) => void;
}

/** Affiche la liste et attend un choix. Renvoie l'indice choisi, ou null si la personne renonce. Redessine sur place. */
export function runPicker(t: Theme, title: string, items: Item[], io: PickerIo): Promise<number | null> {
  return new Promise((resolve) => {
    let s = startAt(items);
    let height = 0;
    const draw = (): void => {
      const lines = renderPicker(t, title, items, s.index);
      io.write(`${height ? `\x1b[${height}A\r\x1b[J` : ''}${lines.join('\n')}\n`);
      height = lines.length;
    };
    draw();
    const off = io.keys((k) => {
      s = pickerKey(s, k);
      if (!s.done) return draw();
      off();
      // La liste se replie : le choix, lui, reste dans la conversation.
      io.write(`\x1b[${height}A\r\x1b[J`);
      resolve(s.done === 'pick' ? s.index : null);
    });
  });
}
