/** « Ces fichiers sont-ils à toi ? » : au moment d'exporter, l'humain déclare l'origine des médias qui n'en ont pas.
 *  `<dialog>` natif posé hors de #app : il survit aux redessins de l'éditeur, que l'IA travaille ou non. */
import { missing, ORIGINS, type Origin, type Source } from './mediaSource';

export interface Declared { path: string; origin: Origin; source: string; author: string; license: string }
const LABEL: Record<Origin, string> = { own: 'À moi', licensed: 'Sous licence', third_party: 'D’une autre personne', generated: 'Fait par une IA' };
const FIELDS = [['source', 'Source (lien, référence ou outil)'], ['author', 'Auteur'], ['license', 'Licence ou autorisation']] as const;
/** Ce qui manque, dit à l'humain (les messages de `missing` sont écrits pour les IA). */
const needs = (d: Declared): string[] => missing({ ...d, note: '', by: '', t: 0 }).map((m) => FIELDS.find(([k]) => m.startsWith(k))?.[1] ?? m);

/** Résout avec les déclarations, ou `null` si l'humain annule. */
export function askOrigins(paths: string[], known: Source[]): Promise<Declared[] | null> {
  document.querySelector('dialog.vd-decl')?.remove();
  const box = document.createElement('dialog');
  box.className = 'vd-decl';
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = text; e.className = cls; return e; };
  const form = el('form'); form.method = 'dialog';
  const list = el('div', '', 'vd-decl-list');
  const rows = paths.map((path) => {
    const was = known.find((s) => s.path === path);
    const row = el('div', '', 'vd-decl-row');
    const name = el('span', path.split('/').pop() ?? path); name.title = path;
    const origin = el('select'); origin.setAttribute('aria-label', `Origine de ${path}`);
    for (const o of ORIGINS) { const opt = el('option', LABEL[o]); opt.value = o; origin.append(opt); }
    origin.value = was?.origin ?? 'own';
    const more = el('div', '', 'vd-decl-more');
    const inputs = FIELDS.map(([key, label]) => { const i = el('input'); i.placeholder = label; i.setAttribute('aria-label', `${label} : ${path}`); i.value = was?.[key] ?? ''; more.append(i); return i; });
    const sync = (): void => { more.hidden = origin.value === 'own'; };
    origin.addEventListener('change', sync); sync();
    row.append(name, origin, more); list.append(row);
    return (): Declared => ({ path, origin: origin.value as Origin, source: inputs[0]!.value.trim(), author: inputs[1]!.value.trim(), license: inputs[2]!.value.trim() });
  });
  const error = el('p', '', 'vd-decl-error'); error.setAttribute('role', 'alert');
  const cancel = el('button', 'Annuler', 'btn'); cancel.type = 'button';
  const ok = el('button', 'Confirmer et exporter', 'btn fill'); ok.type = 'submit';
  const bar = el('div', '', 'vd-decl-bar'); bar.append(cancel, ok);
  form.append(el('h2', 'Ces fichiers sont-ils à toi ?'), el('p', 'À préciser une fois avant d’exporter. Vaultimate garde ta réponse dans le dossier du Studio.'), list, error, bar);
  box.append(form);
  document.body.append(box);

  return new Promise((done) => {
    let result: Declared[] | null = null;
    cancel.addEventListener('click', () => box.close());
    form.addEventListener('submit', (e) => {
      const answers = rows.map((read) => read());
      const bad = answers.find((a) => needs(a).length);
      if (bad) { e.preventDefault(); error.textContent = `${bad.path.split('/').pop()} : ajoute ${needs(bad).join(', ')}.`; return; }
      result = answers;
    });
    box.addEventListener('close', () => { box.remove(); done(result); });
    box.showModal();
  });
}
