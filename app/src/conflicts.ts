/** Conflits : tous au même endroit, un bouton par réponse. Pur, sans disque.
 *  Rien n'est écrit sans accord : choisir une valeur montre l'avant et l'après, puis on applique. */

export interface Candidate { value: string; where: string; detail: string; path: string; line: number }
export interface Conflict { space: string; spaceLabel: string; key: string; slot: number; thing: string; attr: string; candidates: Candidate[] }

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export const conflictId = (c: Conflict): string => `${c.space}|${c.key}|${c.slot}`;

/** `open` : le conflit dont on a choisi la réponse ; `preview` : son aperçu avant / après. */
export function conflictsView(list: Conflict[], open: string, preview: string, showSpace: boolean): string {
  const head = `<div class="fhead"><div><div class="cap">${list.length ? `<span class="flag"><i class="adot"></i>${list.length} à régler</span>` : '<i class="sdot"></i>Tout est réglé'}</div><div class="h1" style="font-size:34px">Conflits</div></div></div>`;
  if (!list.length) return `<div class="cmd">${head}<div class="cf-done"><div class="big">Tes notes disent toutes la même chose.</div><div class="cap">Si deux notes se contredisent, la question apparaît ici.</div></div>${preview}</div>`;
  const cards = list.map((c, i) => {
    const id = conflictId(c), chosen = id === open;
    return `<div class="cf${chosen ? ' on' : ''}">
      <div class="cf-q"><span class="cf-n">${i + 1}</span><div><b>${esc(c.thing)}</b><div class="cap">${esc(c.attr)}${showSpace ? ` · ${esc(c.spaceLabel)}` : ''} : quelle est la bonne valeur ?</div></div></div>
      <div class="cf-c">${c.candidates.map((v, k) => `<div class="cf-v"><button class="cf-pick" data-cf="${esc(id)}|${k}"><span class="cf-val">${esc(v.value)}</span><span class="cap">${esc(v.detail)}</span></button><button class="proof" data-cfnote="${esc(c.space)}|${esc(v.path)}|${v.line}">${esc(v.where)}</button></div>`).join('')}
        <form class="cf-v cf-other" data-cfother="${esc(id)}"><input name="v" placeholder="Autre valeur" aria-label="Autre valeur pour ${esc(c.thing)}"><button class="btn" type="submit">Choisir</button></form></div>
      ${chosen ? preview : ''}</div>`;
  }).join('');
  return `<div class="cmd">${head}<div class="cap" style="max-width:70ch">Choisis la bonne valeur. Tu vois ce qui change dans tes notes, tu appliques, et tu peux annuler.</div>${list.some((c) => conflictId(c) === open) ? '' : preview}${cards}</div>`;
}
