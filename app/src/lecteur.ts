/** Vue « Lecteur et repères » : voir la vidéo, poser des repères sur la timeline, lire la réponse de l'IA. HTML pur ; l'élément <video> est fourni par l'appelant (il survit aux rendus). */
import { MKINDS, MKIND_LABEL, openCount, sorted, type MarkerState } from './markers';
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export const clockT = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
export const KIND_COLOR: Record<string, string> = { retravailler: '#ff5a3c', titre: '#ffb020', coupe: '#7fb3ff', note: '#9a9a9a' };
export function lecteurHtml(v: MarkerState, desktop: boolean): string {
  if (!v.src) return `<div class="cmd"><div class="fhead"><div><div class="cap">Studio montage</div><div class="h1" style="font-size:34px">Lecteur et repères</div></div></div>
    <div class="panel lec-empty"><svg viewBox="0 0 160 90" width="220" height="124" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="10" y="12" width="140" height="52" rx="3"/><path d="M68 26l28 12-28 12z" fill="currentColor"/><path d="M10 78h140" opacity=".5"/><path d="M45 72v12M100 72v12" stroke="#ff5a3c" stroke-width="3"/></svg>
      <b style="font-size:20px">Regarde ta vidéo et marque ce qui doit être retravaillé</b>
      <span style="color:var(--soft);max-width:60ch;line-height:1.6">Ouvre un mp4. Clique « Marquer ici » sur un passage à reprendre, ajoute un titre à poser sur l'image, ou une coupe. L'IA lit tes repères et te répond ; tu décides.</span>
      ${desktop ? '<button class="btn fill" data-vid-open>Ouvrir une vidéo…</button>' : '<div class="cap">Disponible dans l\'application de bureau.</div>'}</div></div>`;
  const ms = sorted(v.markers, v.src), open = openCount(v.markers, v.src);
  const name = v.src.split(/[\\/]/).pop() ?? v.src;
  const list = ms.map((m) => `<div class="lec-m${m.id === v.sel ? ' on' : ''}${m.done ? ' done' : ''}">
    <button class="lec-mt" data-vid-seek="${m.t0}" data-vid-id="${esc(m.id)}"><i style="background:${KIND_COLOR[m.kind]}"></i><span class="mono">${clockT(m.t0)}${m.t1 > m.t0 ? '–' + clockT(m.t1) : ''}</span><b>${esc(MKIND_LABEL[m.kind])}</b><span>${esc(m.text) || '<em style="color:var(--soft)">sans commentaire</em>'}</span></button>
    ${m.reply ? `<div class="lec-r"><span class="cap">Réponse de ${esc(m.replyBy)}</span>${esc(m.reply)}</div>` : ''}
    <div class="btns" style="gap:6px"><button class="ht" data-vid-done="${esc(m.id)}">${m.done ? 'Rouvrir' : 'FAIT ✓'}</button><button class="ht" data-vid-del="${esc(m.id)}">Supprimer</button></div></div>`).join('');
  return `<div class="cmd lec"><div class="fhead"><div><div class="cap">Studio montage · ${esc(name)}</div><div class="h1" style="font-size:30px">Lecteur et repères</div></div>
      <div class="btns"><span class="badge">${open} à retravailler</span><button class="btn" data-vid-open>Changer de vidéo</button></div></div>
    <div class="lec-grid"><div class="lec-left">
      <div class="lec-stage" id="vslot"></div>
      <div class="lec-tl" id="vtl" role="slider" aria-label="Position dans la vidéo" tabindex="0"><div class="lec-play" id="vplay"></div>${ms.map((m) => `<i class="lec-tick${m.id === v.sel ? ' on' : ''}" data-vid-seek="${m.t0}" data-vid-id="${esc(m.id)}" data-t0="${m.t0}" data-t1="${m.t1}" style="background:${KIND_COLOR[m.kind]}" title="${esc(MKIND_LABEL[m.kind])} : ${esc(m.text)}"></i>`).join('')}</div>
      <div class="cap" id="vtime">0:00.0</div>
      <div class="panel"><div class="seg" role="group" aria-label="Type de repère">${MKINDS.map((k) => `<button type="button" data-vid-kind="${k}" aria-pressed="${v.kind === k}">${esc(MKIND_LABEL[k])}</button>`).join('')}</div>
        <div class="tform"><input id="vtext" placeholder="${v.kind === 'titre' ? 'Texte du titre à afficher…' : v.kind === 'coupe' ? 'Quoi couper ?' : 'Qu\'est-ce qui ne va pas ?'}" aria-label="Commentaire du repère" style="flex:1;min-width:200px">
          ${v.kind === 'titre' ? '<select id="vpos" aria-label="Position du titre"><option value="bas">En bas</option><option value="centre">Au centre</option><option value="haut">En haut</option></select>' : ''}
          <button class="btn fill" data-vid-mark>${v.t0 === null ? 'Marquer ici (M)' : 'Fin de la plage (M)'}</button>
          ${v.t0 === null ? '<button class="btn" data-vid-range>Commencer une plage</button>' : `<button class="btn" data-vid-range-cancel>Annuler (début ${clockT(v.t0)})</button>`}</div></div>
    </div><div class="lec-right"><div class="cap">Repères · ${ms.length}</div>${list || '<div class="cap" style="text-transform:none">Aucun repère. Lance la lecture puis « Marquer ici ».</div>'}
      <div class="cap" style="text-transform:none;letter-spacing:.02em">Les IA lisent ces repères avec marker_list et répondent avec marker_reply ; rien n'est modifié dans la vidéo.</div></div></div></div>`;
}
