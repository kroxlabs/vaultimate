/** La carte d'un projet à l'écran : une couche à la fois, son fil d'Ariane, et à côté ce que l'on regarde, avec la preuve de chaque lien. Pur : données → texte. */
import { t as tr } from './i18n';
import { layerOf, sums, type CodeMap, type LayerLink, type MapLayer, type MLink, type MNode } from './codeMap';
import { mainLinks, routes, settle, type MBox, type MEdge } from './mapLayout';
import { nameOf, noteOf, posKeyOf, type Detailer, type MapKeep } from './mapStore';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export const BW = 236, BH = 84;
const fit = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
export const KIND: Record<MNode['kind'], string> = { projet: 'Projet', partie: 'Partie', module: 'Module', fichier: 'Fichier', page: 'Page', service: 'Service', donnée: 'Données', action: 'Action', automatisme: 'Automatisme', fonction: 'Fonction', forme: 'Forme de données', groupe: 'Groupe' };
export interface MapScreen { at: string; sel: string; /** Tous les traits, même ceux qu'un autre chemin dit déjà. */ all: boolean; busy: string; msg: string; pick: boolean }
export const screenBlank = (): MapScreen => ({ at: '', sel: '', all: false, busy: '', msg: '', pick: false });

/** Un nom de fichier, de fonction ou donné par une personne reste tel quel ; seuls les groupes portent nos mots. */
const own = (n: MNode): string => (n.kind === 'groupe' ? '' : ' translate="no"');
/** Un groupe de contenus dit combien il en tient. */
const held = (m: CodeMap, id: string): number => (m.kids.get(id) ?? []).reduce((t, k) => t + (k.startsWith('g:') ? held(m, k) : 1), 0);
const about = (m: CodeMap, n: MNode): string => [KIND[n.kind], sums(n), n.id.startsWith('g:') ? `${held(m, n.id)} éléments` : ''].filter(Boolean).join(' · ');
/** Deux lignes au plus, coupées entre les mots. */
function wrap(s: string, n: number): string[] { const out = ['']; for (const w of s.split(' ')) { const cur = out.at(-1)!; if (!cur || cur.length + w.length + 1 <= n) out[out.length - 1] = cur ? `${cur} ${w}` : w; else if (out.length === 2) { out[1] = fit(`${out[1]} ${w}`, n); if (!out[1]!.endsWith('…')) out[1] += '…'; break; } else out.push(w); } return out.map((x) => fit(x, n)); }

export interface Drawn { layer: MapLayer; boxes: Map<string, MBox>; w: number; h: number; main: LayerLink[] }
/** Place une couche : là où elle était si on la connaît, sinon au mieux. */
export function drawLayer(map: CodeMap, keep: MapKeep, at: string): Drawn | null {
  const layer = layerOf(map, at); if (!layer) return null; const main = mainLinks(layer.nodes.map((n) => n.id), layer.links);
  const p = settle(layer.nodes.map((n) => ({ id: n.id, w: BW, h: BH })), main as MEdge[], keep.pos[posKeyOf(at)]); return { layer, boxes: p.boxes, w: p.w, h: p.h, main };
}
export function layerSvg(map: CodeMap, keep: MapKeep, d: Drawn, boxes: Map<string, MBox>, scr: MapScreen): string {
  const near = new Set<string>([scr.sel]), head = (id: string, c: string): string => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto"><path d="M0 1L10 5L0 9z" fill="${c}"/></marker>`, touches = (l: LayerLink): boolean => l.from === scr.sel || l.to === scr.sel, shown = scr.all ? d.layer.links : [...d.main, ...d.layer.links.filter((l) => touches(l) && !d.main.includes(l))];
  for (const l of shown) if (touches(l)) { near.add(l.from); near.add(l.to); }
  const way = routes(boxes, shown), out: string[] = [`<defs>${head('cm-ar', 'var(--ink)')}${head('cm-ars', '#ff8a1f')}</defs>`];
  // Les traits du choix passent au-dessus des autres.
  for (const l of [...shown].sort((a, b) => Number(touches(a)) - Number(touches(b)))) {
    const r = way.get(`${l.from}>${l.to}`); if (!r) continue; const on = touches(l), far = !!scr.sel && !on;
    out.push(`<g class="cm-l${on ? ' on' : ''}${far ? ' far' : ''}" data-e="${esc(`${l.from}>${l.to}`)}"><path d="${r.d}" fill="none" stroke="transparent" stroke-width="12"/><path d="${r.d}" fill="none" stroke="currentColor" stroke-width="${Math.min(3, 1.2 + Math.log2(l.n) * 0.35).toFixed(1)}" marker-end="url(#${on ? 'cm-ars' : 'cm-ar'})"/>${on && l.n > 1 ? `<text x="${r.lx}" y="${r.ly}" class="cm-n">${l.n}</text>` : ''}</g>`);
  }
  for (const n of d.layer.nodes) {
    const b = boxes.get(n.id); if (!b) continue; const kids = map.kids.get(n.id)?.length ?? 0, said = tr(noteOf(keep, n)), name = n.kind === 'groupe' ? tr(nameOf(keep, n)) : nameOf(keep, n), foot = tr(about(map, n) + (n.id.startsWith('c:') ? ` · ligne ${n.line}` : ''));
    const lines = said ? wrap(said, 36) : [];
    out.push(`<g class="cm-b k-${n.kind}${scr.sel === n.id ? ' on' : ''}${scr.sel && !near.has(n.id) ? ' far' : ''}" data-n="${esc(n.id)}" transform="translate(${b.x} ${b.y})"><title translate="no">${esc(name)}${said ? `\n${esc(said)}` : ''}${kids ? `\n${esc(tr('Double-clic : ouvrir'))}` : ''}</title>${kids ? `<rect class="cm-under" x="5" y="5" width="${b.w}" height="${b.h}" rx="10"/>` : ''}<rect class="cm-r" width="${b.w}" height="${b.h}" rx="10"/><text x="14" y="${lines.length ? 23 : 36}" class="cm-t" translate="no">${esc(fit(name, 27))}</text>${lines.map((t, i) => `<text x="14" y="${41 + i * 14}" class="cm-d">${esc(t)}</text>`).join('')}<text x="14" y="${lines.length ? 73 : 56}" class="cm-f">${esc(fit(foot, 40))}</text>${keep.asks[n.id] ? `<circle cx="${b.w - 14}" cy="14" r="5" class="cm-ask"><title>Un nom ou un résumé attend ton avis</title></circle>` : ''}</g>`);
  }
  return out.join('');
}

export function crumbs(keep: MapKeep, trail: MNode[]): string {
  const up = trail.at(-2);
  return `<nav class="cm-path" aria-label="Où tu es dans la carte">${up ? `<button class="btn" data-cm="at" data-arg="${esc(up.id)}">Retour</button>` : ''}${trail.map((n, i) => `${i ? '<i aria-hidden="true">›</i>' : ''}${i === trail.length - 1 ? `<b aria-current="page"${own(n)}>${esc(nameOf(keep, n))}</b>` : `<button data-cm="at" data-arg="${esc(n.id)}"${own(n)}>${esc(nameOf(keep, n))}</button>`}`).join('')}</nav>`;
}
const HOW: Record<MLink['how'], string> = { import: 'utilise', appel: 'appelle', donnée: 'lit ou écrit' };
function proofs(l: LayerLink): string {
  return `<ul class="cm-proof">${l.proofs.slice(0, 12).map((p) => `<li><button data-ide="file" data-arg="${esc(p.from)}" data-line="${p.line}" title="Ouvrir ${esc(p.from)} à la ligne ${p.line}"><span translate="no">${esc(p.from.split('/').slice(-2).join('/'))}</span>, ligne ${p.line}</button> <span>${HOW[p.how]} ${esc(p.name || p.to.split('/').pop()!)}</span></li>`).join('')}${l.proofs.length > 12 ? `<li><span>… et ${l.proofs.length - 12} de plus</span></li>` : ''}</ul>`;
}
function links(map: CodeMap, keep: MapKeep, title: string, list: LayerLink[], end: 'from' | 'to'): string {
  if (!list.length) return '';
  return `<section><h4>${title} <i>${list.length}</i></h4>${list.slice(0, 14).map((l) => { const n = map.nodes.get(l[end])!; return `<details><summary><span${own(n)}>${esc(keep.names[n.id]?.label || (n.id.startsWith('d:') ? n.file : n.label))}</span><i>${l.n}</i></summary>${proofs(l)}<button class="cm-go" data-cm="see" data-arg="${esc(n.id)}">Voir sur la carte</button></details>`; }).join('')}${list.length > 14 ? `<p>… et ${list.length - 14} de plus</p>` : ''}</section>`;
}
function asking(map: CodeMap, keep: MapKeep, ids: string[]): string {
  const wait = ids.filter((i) => keep.asks[i]); if (!wait.length) return '';
  return `<section class="cm-asks"><h4>À valider <i>${wait.length}</i></h4>${wait.map((i) => { const a = keep.asks[i]!, n = map.nodes.get(i)!; return `<div class="cm-one"><b translate="no">${esc(a.label || nameOf(keep, n))}</b>${a.label && a.label !== nameOf(keep, n) ? `<small>au lieu de « ${esc(nameOf(keep, n))} »</small>` : ''}${a.note ? `<p>${esc(a.note)}</p>` : ''}<div class="btns"><button class="btn" data-cm="yes" data-arg="${esc(i)}">Garder</button><button class="btn" data-cm="no" data-arg="${esc(i)}">Refuser</button></div></div>`; }).join('')}${wait.length > 1 ? `<div class="btns"><button class="btn fill" data-cm="yes-all">Tout garder</button><button class="btn" data-cm="no-all">Tout refuser</button></div>` : ''}<small>Proposé par ${esc([...new Set(wait.map((i) => keep.asks[i]!.by))].join(', '))}. Rien ne change avant ton accord.</small></section>`;
}
/** « Détailler » : qui demander. Une IA de ton abonnement, ou une IA installée sur l'ordinateur. */
export function detailBox(scr: MapScreen, who: Detailer[], n: number): string {
  if (!n) return ''; if (scr.busy) return `<p class="cm-wait" role="status">${esc(scr.busy)}</p>`;
  if (!scr.pick) return `<button class="btn" data-cm="detail" aria-expanded="false">Détailler</button>`;
  return `<div class="cm-who" role="group" aria-label="Qui doit détailler ?">${who.length ? `<p>Qui doit nommer et résumer ces ${n} parties ?</p>${who.map((w) => `<button class="btn" data-cm="ask" data-arg="${esc(w.id)}">${esc(w.label)}<small>${w.local ? 'sur ton ordinateur' : esc(w.how ?? 'ton abonnement')}</small></button>`).join('')}` : '<p>Aucune IA n’est connectée. Ajoute-la dans « Mes IA », puis reviens ici. La carte, elle, marche sans IA.</p>'}<button class="cm-go" data-cm="detail">Annuler</button></div>`;
}
export function sidePanel(map: CodeMap, keep: MapKeep, d: Drawn, scr: MapScreen, who: Detailer[]): string {
  const l = d.layer, picked = scr.sel ? map.nodes.get(scr.sel) : undefined, msg = scr.msg ? `<p class="cm-wait" role="status">${esc(scr.msg)}</p>` : '';
  const head = (n: MNode): string => `<header><h3${own(n)}>${esc(nameOf(keep, n))}</h3>${nameOf(keep, n) !== n.label ? `<small${own(n)}>${esc(n.label)}</small>` : ''}${noteOf(keep, n) ? `<p>${esc(noteOf(keep, n))}</p>` : ''}<small>${esc(about(map, n))}</small></header>`;
  if (picked) {
    const kids = map.kids.get(picked.id)?.length ?? 0, isFile = picked.kind === 'fichier' || picked.id.startsWith('c:') || picked.id.startsWith('g:');
    return `<aside class="cm-side">${msg}${head(picked)}<div class="btns">${kids ? `<button class="btn fill" data-cm="at" data-arg="${esc(picked.id)}">Ouvrir</button>` : ''}${isFile ? `<button class="btn" data-ide="file" data-arg="${esc(picked.file)}" data-line="${picked.line}">Voir le fichier</button>` : ''}<button class="btn" data-cm="sel" data-arg="">Fermer</button></div>
      ${asking(map, keep, [picked.id])}${links(map, keep, 'Utilise', l.links.filter((x) => x.from === picked.id), 'to')}${links(map, keep, 'Utilisé par', l.links.filter((x) => x.to === picked.id), 'from')}${l.links.some((x) => x.from === picked.id || x.to === picked.id) ? '' : '<p>Aucun lien relevé avec ses voisines.</p>'}</aside>`;
  }
  const hidden = l.links.length - d.main.length, isFile = l.at.kind === 'fichier' || l.at.id.startsWith('g:');
  return `<aside class="cm-side">${msg}${head(l.at)}${isFile ? `<div class="btns"><button class="btn" data-ide="file" data-arg="${esc(l.at.file)}" data-line="${l.at.line}">Voir le fichier</button></div>` : ''}${detailBox(scr, who, l.nodes.length)}${asking(map, keep, l.nodes.map((n) => n.id))}
    ${hidden ? `<p>${scr.all ? 'Tous les liens sont dessinés.' : `${hidden} lien${hidden > 1 ? 's' : ''} de plus, déjà dit${hidden > 1 ? 's' : ''} par un autre chemin.`} <button class="cm-go" data-cm="all">${scr.all ? 'Simplifier' : 'Tout dessiner'}</button></p>` : ''}
    ${links(map, keep, 'Utilise ailleurs', l.uses, 'to')}${links(map, keep, 'Utilisé par', l.usedBy, 'from')}
    ${l.at.id === '' && map.outside.length ? `<section><h4>Bibliothèques <i>${map.outside.length}</i></h4><p>${esc(map.outside.slice(0, 14).map((x) => x.name).join(', '))}${map.outside.length > 14 ? '…' : ''}</p></section>` : ''}
    ${l.at.id === '' && map.unread.length ? `<section><h4>Pas lus <i>${map.unread.length}</i></h4><p>Trop gros ou illisibles : leur contenu manque à la carte. ${esc(map.unread.slice(0, 5).join(', '))}${map.unread.length > 5 ? '…' : ''}</p></section>` : ''}
    ${l.at.id === '' ? '<p><button class="cm-go" data-cm="copy">En faire un schéma à retoucher</button></p>' : ''}
    <p class="cm-help">Clique une case pour voir ses liens et leurs preuves. Double-clic : l’ouvrir. Tu peux la déplacer, sa place est gardée.</p></aside>`;
}
