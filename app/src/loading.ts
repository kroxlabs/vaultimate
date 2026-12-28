/** Écran de chargement des travaux longs (préparation, ouverture, installation) : il couvre l'application et bloque les clics
 *  tant que le travail dure, pour ne rien empiler par-dessus. Plusieurs travaux à la fois : le dernier lancé est affiché. */
export interface Screen { title: string; detail: string }
export interface Surface { show(s: Screen | null): void; paint(): Promise<void> }

export function createLoading(surface: Surface) {
  const running: Screen[] = [];
  const draw = (): void => surface.show(running[running.length - 1] ?? null);
  return async function loading<T>(title: string, detail: string, task: () => Promise<T>): Promise<T> {
    const screen = { title, detail };
    running.push(screen); draw();
    // L'écran doit être peint avant que le travail commence, sinon un calcul lourd le retarde jusqu'à la fin.
    await surface.paint();
    try { return await task(); } finally { running.splice(running.indexOf(screen), 1); draw(); }
  };
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export const loadingView = (s: Screen): string => `<img src="vaultimate.svg" alt=""><i class="spin"></i><span translate="no">${esc(s.title)}</span><small>${esc(s.detail)}</small>`;

/** Branchement dans la page (absent des tests). */
export function domLoading(): ReturnType<typeof createLoading> {
  let box: HTMLElement | null = null;
  return createLoading({
    show(s) {
      if (!box) {
        box = document.createElement('div'); box.className = 'splash loading'; box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-live', 'polite'); box.tabIndex = -1;
        box.addEventListener('keydown', (e) => { e.preventDefault(); e.stopPropagation(); });
        document.body.appendChild(box);
      }
      box.hidden = !s;
      if (s) { box.innerHTML = loadingView(s); box.setAttribute('aria-label', s.title); box.focus(); }
    },
    paint: () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 0))),
  });
}
