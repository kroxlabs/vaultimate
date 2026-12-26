/** Retour visuel commun : toute action lancée par un clic montre « Chargement… », puis « Terminé » ou « Échec ».
 *  Le bouton cliqué tourne et ignore les doubles clics. Les appels de fond (sans clic récent) restent silencieux. */
export type BusyState = 'idle' | 'load' | 'long' | 'ok' | 'fail';
export const BUSY_LABEL: Record<BusyState, string> = { idle: '', load: 'Chargement…', long: 'Toujours en cours, l’application travaille…', ok: 'Terminé', fail: 'Échec' };
export interface Timing { show: number; long: number; done: number; gesture: number; noteOk: number }
export const TIMING: Timing = { show: 180, long: 8000, done: 1600, gesture: 1500, noteOk: 700 };
type Invoke = (c: string, a?: Record<string, unknown>) => Promise<unknown>;
export interface Sink { state(s: BusyState): void; button(el: unknown, busy: boolean): void }

export function createBusy(sink: Sink, t: Timing = TIMING, now: () => number = () => Date.now()) {
  let pending = 0, failed = false, shownAt = 0, clickAt = -1e9, clicked: unknown = null;
  let showTimer: ReturnType<typeof setTimeout> | undefined, longTimer: ReturnType<typeof setTimeout> | undefined, doneTimer: ReturnType<typeof setTimeout> | undefined;
  const marked = new Set<unknown>();
  const settle = (): void => {
    clearTimeout(showTimer); clearTimeout(longTimer);
    for (const b of marked) sink.button(b, false); marked.clear();
    const took = shownAt ? now() - shownAt : 0;
    // Succès annoncé seulement si l'attente s'est vue ; un échec est toujours annoncé.
    if (failed || took >= t.noteOk) { sink.state(failed ? 'fail' : 'ok'); doneTimer = setTimeout(() => sink.state('idle'), t.done); }
    else sink.state('idle');
    shownAt = 0; failed = false;
  };
  return {
    click(el: unknown): void { clickAt = now(); clicked = el; },
    /** Une attente qui commence maintenant : à terminer avec `end(true|false)`. */
    begin(btn: unknown): (ok: boolean) => void {
      if (++pending === 1) {
        clearTimeout(doneTimer);
        showTimer = setTimeout(() => { shownAt = now(); sink.state('load'); longTimer = setTimeout(() => sink.state('long'), t.long); }, t.show);
      }
      const mark = setTimeout(() => { if (btn) { marked.add(btn); sink.button(btn, true); } }, t.show);
      let over = false;
      return (ok: boolean): void => { if (over) return; over = true; clearTimeout(mark); if (!ok) failed = true; if (--pending === 0) settle(); };
    },
    /** Un travail long fait de plusieurs appels (dérush, export…) : montré du début à la fin, sans que le geste initial compte. */
    work<T>(task: () => Promise<T>): Promise<T> {
      const end = this.begin(now() - clickAt <= t.gesture ? clicked : null);
      return task().then((r) => { end(true); return r; }, (e) => { end(false); throw e; });
    },
    track(invoke: Invoke): Invoke {
      return (cmd, args) => {
        if (now() - clickAt > t.gesture) return invoke(cmd, args);
        const end = this.begin(clicked);
        return invoke(cmd, args).then((r) => { end(true); return r; }, (e) => { end(false); throw e; });
      };
    },
  };
}

/** Branchement dans la page (absent des tests). */
export function domBusy(): ReturnType<typeof createBusy> {
  let box: HTMLElement | null = null;
  const el = (): HTMLElement => {
    if (box) return box;
    box = document.createElement('div'); box.id = 'busy'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
    box.innerHTML = '<i class="busy-bar"></i><span class="busy-pill"><i class="spin"></i><b></b></span>';
    document.body.appendChild(box); return box;
  };
  const b = createBusy({
    state(s) { const n = el(); n.dataset.state = s; n.querySelector('b')!.textContent = BUSY_LABEL[s]; },
    button(target, busy) { const n = target as HTMLElement; if (!n?.classList) return; n.classList.toggle('is-busy', busy); if (busy) n.setAttribute('aria-busy', 'true'); else n.removeAttribute('aria-busy'); },
  });
  document.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement | null)?.closest?.('button, [role="button"], [role="tab"], a, summary, [data-act], [data-pick]') as HTMLElement | null;
    // Double clic sur un bouton déjà au travail : ignoré.
    if (t?.classList.contains('is-busy')) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    b.click(t);
  }, true);
  return b;
}
