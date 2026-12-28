/** Vue Fonctionnalités : la scène 3D (montée ailleurs dans #fx3d) et le panneau de détail du point sélectionné. Pur : données → HTML. */
import { find, progress, statusOf, FLABEL, FSTATUS, countLeaves, type FNode } from './features';
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export function crumbsOf(root: FNode, path: string): { path: string; title: string }[] {
  const out = [{ path: '', title: root.title }]; let cur = root, acc = '';
  for (const id of path.split('/').filter(Boolean)) { const n = cur.children.find((c) => c.id === id); if (!n) break; acc = acc ? `${acc}/${id}` : id; out.push({ path: acc, title: n.title }); cur = n; }
  return out;
}
const bar = (p: number): string => `<span class="hbar" style="display:block;height:6px"><i style="width:${Math.round(p * 100)}%"></i></span>`;
export function featuresView(root: FNode, path: string, saved: boolean, notice = ''): string {
  const n = find(root, path) ?? root; const st = statusOf(n); const p = progress(n);
  const crumbs = crumbsOf(root, path).map((c, i, a) => `<button data-feat-go="${esc(c.path)}" style="all:unset;cursor:pointer;text-decoration:${i === a.length - 1 ? 'none' : 'underline'};font-weight:${i === a.length - 1 ? 700 : 400}" translate="no">${esc(c.title)}</button>`).join(' › ');
  const kids = n.children.map((c) => { const s = statusOf(c); return `<button class="tr" data-feat-go="${esc(path ? path + '/' + c.id : c.id)}"><span class="ar">${s === 'fait' ? '●' : s === 'a-faire' ? '○' : s === 'bloque' ? '▲' : '◐'}</span><span translate="no">${esc(c.title)}</span><span class="cap tsz">${FLABEL[s]} · ${Math.round(progress(c) * 100)}%</span></button>`; }).join('');
  const leaf = !n.children.length;
  const setters = leaf ? `<div class="cap">Changer l'état</div><div class="btns">${FSTATUS.map((s) => `<button class="btn${n.status === s ? ' fill' : ''}" data-feat-set="${s}">${FLABEL[s]}</button>`).join('')}</div>` : '';
  return `<div class="cmd x3d ftv"><div class="fhead"><div><div class="cap">Ce qui est fait et ce qui reste</div><div class="h1" style="font-size:34px">Fonctionnalités</div></div><div class="cap" style="max-width:46ch;text-transform:none">Clique un point pour zoomer et voir ses sous-points. Double-clic dans le vide ou le fil d'Ariane pour remonter. Glisser = tourner, molette = zoom.</div></div>${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="cgrid" style="grid-template-columns:minmax(0,3fr) minmax(280px,1.2fr);align-items:start">
      <div class="panel" style="padding:0;min-width:0"><div id="fx3d" style="position:relative;height:min(68vh,640px);background:#000"></div></div>
      <div class="panel" style="gap:10px"><div class="cap" style="text-transform:none">${crumbs}</div>
        <div style="font-size:22px;font-weight:600" translate="no">${esc(n.title)}</div>
        <div class="cap">${FLABEL[st]} · ${Math.round(p * 100)} % · ${countLeaves(n)} point${countLeaves(n) > 1 ? 's' : ''}${n.tested ? ' · testé' : ''}</div>${bar(p)}
        ${n.note ? `<div style="font-size:14px;line-height:1.55;color:var(--soft)">${esc(n.note)}</div>` : ''}
        ${setters}${kids ? `<div class="cap">Sous-points (${n.children.length})</div><div>${kids}</div>` : ''}
        <div class="cap" style="text-transform:none">${saved ? 'Enregistré dans le projet. Tes IA le lisent et le tiennent à jour.' : root.children.length ? 'Non enregistré : il le sera à ta première modification.' : 'Rien ici pour l’instant. Ajoute une fonctionnalité, ou demande à ton IA de décrire celles du projet.'}</div>
      </div></div></div>`;
}
