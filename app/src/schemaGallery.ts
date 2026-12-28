/** Galerie : tous les schémas de l'espace en un coup d'œil (miniatures), avec un bouton pour en créer depuis une note ou un dossier. */
import { modelOf } from './schemaCtl';
import { LAYER_LABEL, nodesOf, STYPE_LABEL, type Layer, type SchemaState } from './schema';
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const TAB: Record<Layer, string> = { etat: 'etat', objectif: 'objectif', flux: 'opflux' };
const WHAT: Record<Layer, string> = { etat: 'Ce qui existe aujourd\'hui.', objectif: 'Ce que tu veux atteindre.', flux: 'Qui fait quoi, dans quel ordre.' };

export function thumb(s: SchemaState, layer: Layer): string {
  const m = modelOf(s, layer, ''), L = m.lay;
  if (!m.nodes.length) return `<svg viewBox="0 0 200 110" class="gal-svg" aria-hidden="true"><text x="100" y="60" text-anchor="middle" fill="currentColor" opacity=".45" font-size="12">vide</text></svg>`;
  const w = Math.max(L.w, 10), h = Math.max(L.h, 10);
  const c = (id: string): [number, number] | null => { const b = L.boxes.get(id); return b ? [b.x + b.w / 2, b.y + b.h / 2] : null; };
  const lines = m.edges.map((e) => { const a = c(e.from), b = c(e.to); return a && b ? `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" opacity=".5"/>` : ''; }).join('');
  const boxes = [...L.boxes.values()].map((b) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${Math.min(6, b.h / 4)}" fill="currentColor" fill-opacity=".14"/>`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" class="gal-svg" fill="none" stroke="currentColor" stroke-width="${Math.max(1.5, w / 260)}" aria-hidden="true">${lines}${boxes}</svg>`;
}
export function galleryHtml(s: SchemaState, canGen: boolean): string {
  const layers: Layer[] = ['etat', 'objectif', 'flux'];
  const cards = layers.map((l) => {
    const m = modelOf(s, l, ''), all = nodesOf(s, l).length, src = s.src[l];
    return `<button class="gal-card" data-tab="${TAB[l]}">${thumb(s, l)}<b>${esc(LAYER_LABEL[l])}</b><span>${esc(WHAT[l])}</span>
      <span class="cap">${all} élément${all > 1 ? 's' : ''} · ${m.edges.length} lien${m.edges.length > 1 ? 's' : ''} · ${esc(STYPE_LABEL[m.type])}${src ? ` · depuis ${esc(src.path || 'tout l\'espace')}` : ''}</span><i>${m.nodes.length ? 'Ouvrir →' : 'Créer →'}</i></button>`;
  }).join('');
  return `<div class="cmd"><div class="fhead"><div><div class="cap">Schématisation</div><div class="h1" style="font-size:34px">Tous mes schémas</div></div></div>
    <div class="panel"><div class="cap">Créer un schéma en 2 clics</div>
      <div style="font-size:14px;line-height:1.5;color:var(--soft)">Ouvre une note, puis « SCHÉMATISER CETTE NOTE ». Ou choisis un dossier entier ci-dessous.</div>
      <div class="btns"><button class="btn fill" data-tab="notes">Choisir une note</button><button class="btn" data-tab="etat">Choisir un dossier ou du code</button>${canGen ? '' : ''}</div></div>
    <div class="gal-grid">${cards}</div></div>`;
}
