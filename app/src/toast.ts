/** Messages de réussite ou d'échec. Placés hors de #app pour survivre aux rendus.
 *  Une réussite disparaît seule ; un échec reste jusqu'à ce qu'on le ferme. */
export function toast(ok: boolean, text: string, action?: { label: string; run: () => void }): void {
  let box = document.getElementById('toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  for (const old of Array.from(box.children)) if ((old as HTMLElement).dataset.text === text) old.remove();
  const el = document.createElement('div');
  el.className = ok ? 'toast' : 'toast fail';
  el.dataset.text = text;
  el.setAttribute('role', ok ? 'status' : 'alert');
  const msg = document.createElement('span'); msg.textContent = `${ok ? '✓' : '✗'} ${text}`;
  const close = document.createElement('button'); close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', 'Fermer');
  close.addEventListener('click', () => el.remove());
  el.append(msg);
  if (action) { const b = document.createElement('button'); b.type = 'button'; b.textContent = action.label; b.addEventListener('click', () => { action.run(); el.remove(); }); el.append(b); }
  el.append(close);
  box.appendChild(el);
  if (ok) window.setTimeout(() => el.remove(), action ? 12000 : 4000);
  while (box.children.length > 3) box.firstElementChild?.remove();
}

/** Copie dans le presse-papiers et dit toujours ce qui s'est passé. */
export function copy(text: string, done: string): void {
  const fail = (): void => toast(false, 'Copie impossible : sélectionne le texte à la main.');
  if (!navigator.clipboard) { fail(); return; }
  void navigator.clipboard.writeText(text).then(() => toast(true, done), fail);
}
