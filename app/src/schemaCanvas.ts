/** Éditeur 2D du schéma (SVG) : déplacer la vue (glisser le fond, molette), déplacer un élément, tracer un lien depuis sa poignée, double-clic pour ajouter, Suppr pour retirer. L'élément persiste d'un rendu à l'autre : main le replace dans la page. Compatible CSP (pas d'eval, pas de ressource externe). */
import { AUTO, type SEdge, type SNode, type SType } from './schema';
import { edgePath, type Box, type Lay } from './schemaLayout';
import { mainLinks, routes } from './mapLayout';

export interface CanvasModel { type: SType; nodes: SNode[]; edges: SEdge[]; lay: Lay; sel: string | null; sig: string; fitKey?: string; /** Le plus petit zoom d'ouverture (0,8 sinon). */ minFit?: number; /** Nombre d'éléments dans chaque case qui s'ouvre. */ inner?: Map<string, number>;
  /** Un autre dessin que celui des schémas (les cartes d'une méthode) ; mêmes gestes. */ draw?: (m: CanvasModel, boxes: Map<string, Box>) => string; empty?: string }
export interface CanvasCb { select(sel: string | null, edit?: boolean): void; move(id: string, x: number, y: number): void; link(from: string, to: string): void; add(x: number, y: number): void; remove(sel: string): void; /** Double-clic : ouvre la case si elle a un contenu ; false = rien à ouvrir. */ open?(id: string): boolean }
export interface Canvas2d { /** Un point de l'écran, dans le repère du schéma. */ at(clientX: number, clientY: number): [number, number]; set(m: CanvasModel): void; fit(all?: boolean): void; dispose(): void }

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const NS = 'http://www.w3.org/2000/svg';
export const ORANGE = '#ff8a1f';
const fitText = (s: string, w: number, px = 7): string => { const n = Math.max(3, Math.floor((w - 20) / px)); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const ROUND = new Set(['début', 'fin', 'jalon', 'acteur', 'groupe']);
const DASH = new Set(['externe', 'source']);
export const DATE_HEAD = /^(\d{4}-\d{2}(?:-\d{2})?|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?)\s+/;

/** Le dessin d'un schéma en SVG (chaîne), sans interaction : partagé par l'éditeur et les tests. */
export function drawSchema(m: CanvasModel, boxes: Map<string, Box> = m.lay.boxes): string {
  const { lay, type } = m, out: string[] = [];
  for (const [i, l] of lay.lanes.entries()) out.push(`<rect x="0" y="${l.y}" width="${lay.w}" height="${l.h}" fill="currentColor" fill-opacity="${i % 2 ? 0 : 0.045}"/><line x1="0" x2="${lay.w}" y1="${l.y + l.h}" y2="${l.y + l.h}" stroke="currentColor" stroke-opacity=".18"/><text x="16" y="${l.y + l.h / 2 + 4}" class="sc-lane">${esc(fitText(l.label, lay.lane0 - 10, 7.5))}</text>`);
  if (lay.lanes.length) { const top = lay.lanes[0].y, bot = lay.lanes[lay.lanes.length - 1].y + lay.lanes[lay.lanes.length - 1].h; out.push(`<line x1="${lay.lane0 - 8}" x2="${lay.lane0 - 8}" y1="${top}" y2="${bot}" stroke="currentColor" stroke-opacity=".3"/>`); for (const t of lay.ticks) out.push(`<line x1="${t.x}" x2="${t.x}" y1="${top}" y2="${bot}" stroke="currentColor" stroke-opacity=".08" stroke-dasharray="2 4"/><text x="${t.x}" y="${top - 6}" text-anchor="middle" class="sc-tick">${esc(t.label)}</text>`); }
  for (const c of lay.clusters) out.push(`<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" fill="currentColor" fill-opacity=".03" stroke="currentColor" stroke-opacity=".22" stroke-dasharray="3 4"/><text x="${c.x + 12}" y="${c.y + 18}" class="sc-cl">${esc(fitText(c.label.toUpperCase(), c.w, 8))}</text>`);
  // Un lien résumé qu'un autre chemin dit déjà attend qu'on choisisse une de ses cases ; un vrai lien est toujours dessiné.
  const main = type === 'archi' ? new Set(mainLinks(m.nodes.map((n) => n.id), m.edges)) : null, near = m.sel?.startsWith('n:') ? m.sel.slice(2) : '';
  const shown = main ? m.edges.filter((e) => !e.id.startsWith('~') || main.has(e) || e.from === near || e.to === near || m.sel === `e:${e.id}`) : m.edges;
  const way = type === 'archi' ? routes(boxes, shown) : null; // les traits contournent les cases
  for (const e of shown) {
    const a = boxes.get(e.from), b = boxes.get(e.to); if (!a || !b) continue;
    const p = way?.get(`${e.from}>${e.to}`) ?? edgePath(type, a, b), sel = m.sel === `e:${e.id}`, auto = e.by === AUTO, human = e.by === 'Vous', nc = e.comments?.length ?? 0;
    out.push(`<g data-e="${esc(e.id)}" class="sc-edge"><path d="${p.d}" fill="none" stroke="transparent" stroke-width="12"/><path d="${p.d}" fill="none" stroke="${sel ? ORANGE : 'currentColor'}" stroke-opacity="${sel ? 1 : auto ? 0.42 : 0.85}" stroke-width="${sel ? 2.2 : 1.3}" ${!human && !auto ? 'stroke-dasharray="5 3"' : ''} marker-end="url(#${sel ? 'sc-ars' : 'sc-ar'})"/>${e.label ? `<text x="${p.lx}" y="${p.ly}" text-anchor="middle" class="sc-el">${esc(fitText(e.label, 160))}</text>` : ''}${nc ? `<circle cx="${p.lx}" cy="${p.ly + 8}" r="6" fill="${ORANGE}"/><text x="${p.lx}" y="${p.ly + 11.5}" text-anchor="middle" class="sc-badge">${nc}</text>` : ''}</g>`);
  }
  for (const n of m.nodes) {
    const b = boxes.get(n.id); if (!b) continue;
    const sel = m.sel === `n:${n.id}`, auto = n.by === AUTO, human = n.by === 'Vous', nc = n.comments?.length ?? 0, { w, h } = b;
    const stroke = sel ? ORANGE : 'currentColor', so = sel ? 1 : auto ? 0.45 : 0.95, sw = sel ? 2.2 : human ? 1.4 : 1.1;
    const dash = DASH.has(n.kind) || (!human && !auto) ? 'stroke-dasharray="5 3"' : '';
    const shape = n.kind === 'décision' ? `<path d="M10 0H${w - 10}L${w} ${h / 2}L${w - 10} ${h}H10L0 ${h / 2}Z"` : `<rect width="${w}" height="${h}" rx="${ROUND.has(n.kind) ? h / 2 : 2}"`;
    const dm = m.type === 'sequence' ? DATE_HEAD.exec(n.label) : null, main = dm ? n.label.slice(dm[0].length).trim() || n.label : n.label;
    const kids = m.inner?.get(n.id) ?? 0, sub = kids ? `${kids} dedans` : `${dm ? dm[1] : n.kind}${n.group && m.type !== 'carte' && m.type !== 'sequence' ? ' · ' + n.group.split('/').pop() : ''}${!human && !auto ? ' · ◆ ' + n.by : ''}`;
    out.push(`<g data-n="${esc(n.id)}" class="sc-node" transform="translate(${b.x} ${b.y})"><title>${esc(n.label)}${n.note ? '\n' + esc(n.note) : ''}${kids ? '\nDouble-clic : ouvrir' : ''}</title>${kids ? `<rect x="4" y="5" width="${w}" height="${h}" rx="4" fill="var(--bg)" stroke="currentColor" stroke-opacity=".35"/>` : ''}${shape} fill="var(--bg)" stroke="${stroke}" stroke-opacity="${so}" stroke-width="${sw}" ${dash}/>`
      + `${n.kind === 'donnée' ? `<line x1="7" x2="7" y1="7" y2="${h - 7}" stroke="currentColor" stroke-opacity=".5"/>` : ''}<text x="${w / 2}" y="20" text-anchor="middle" class="sc-nl"${auto ? ' fill-opacity=".8"' : ''}>${esc(fitText(main, w))}</text><text x="${w / 2}" y="35" text-anchor="middle" class="sc-nk">${esc(fitText(sub, w, 6.2))}</text>`
      + `${nc ? `<circle cx="${w - 2}" cy="2" r="8" fill="${ORANGE}"/><text x="${w - 2}" y="5.5" text-anchor="middle" class="sc-badge">${nc}</text>` : ''}${sel ? `<circle data-h="${esc(n.id)}" cx="${w + 9}" cy="${h / 2}" r="15" fill="transparent" class="sc-handle"/><circle data-h="${esc(n.id)}" cx="${w + 9}" cy="${h / 2}" r="6.5" fill="${ORANGE}" class="sc-handle"><title>Glisser vers un autre élément pour les relier</title></circle>` : ''}</g>`);
  }
  return out.join('');
}

export function mount2d(host: HTMLElement, cb: CanvasCb): Canvas2d {
  if (!host.style.position) host.style.position = 'relative'; host.style.overflow = 'hidden'; host.style.touchAction = 'none'; host.style.userSelect = 'none';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%'); svg.style.cssText = 'display:block;position:absolute;inset:0;color:var(--ink);cursor:grab';
  svg.innerHTML = `<defs><marker id="sc-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="currentColor" fill-opacity=".75"/></marker><marker id="sc-ars" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${ORANGE}"/></marker></defs><g class="sc-world"></g><line class="sc-temp" stroke="${ORANGE}" stroke-width="1.6" stroke-dasharray="4 3" visibility="hidden"/>`;
  const world = svg.querySelector('.sc-world') as SVGGElement, temp = svg.querySelector('.sc-temp') as SVGLineElement;
  const bar = document.createElement('div'); bar.className = 'sc-bar';
  bar.innerHTML = '<button type="button" data-z="in" title="Zoom avant">+</button><button type="button" data-z="out" title="Zoom arrière">−</button><button type="button" data-z="fit" title="Tout voir">Ajuster</button>';
  const empty = document.createElement('div'); empty.className = 'sc-empty';
  host.append(svg, bar, empty);
  let model: CanvasModel | null = null, boxes = new Map<string, Box>(), view = { x: 0, y: 0, k: 1 }, lastDims = '';
  const apply = (): void => { world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`); };
  const paint = (): void => { if (model) world.innerHTML = (model.draw ?? drawSchema)(model, boxes); };
  const fit = (all = false): void => {
    if (!model) return; const r = host.getBoundingClientRect(); const W = Math.max(200, r.width), H = Math.max(200, r.height);
    // tout voir si c'est lisible ; sinon taille lisible minimale, calé sur le début (en haut à gauche) et on se déplace
    const k = Math.max(all ? 0.15 : model.minFit ?? 0.8, Math.min(1.2, Math.min((W - 30) / Math.max(1, model.lay.w), (H - 50) / Math.max(1, model.lay.h))));
    const cw = model.lay.w * k, ch = model.lay.h * k;
    view = { k, x: cw <= W ? (W - cw) / 2 : 8, y: ch <= H ? Math.max(8, (H - ch) / 2) : 8 }; apply();
  };
  const toWorld = (ev: { clientX: number; clientY: number }): [number, number] => { const r = svg.getBoundingClientRect(); return [(ev.clientX - r.left - view.x) / view.k, (ev.clientY - r.top - view.y) / view.k]; };
  const hit = (x: number, y: number): string | null => { for (const b of [...boxes.values()].reverse()) if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.id; return null; };
  type Drag = { mode: 'pan' | 'node' | 'link' | 'edge'; id: string; sx: number; sy: number; ox: number; oy: number; moved: boolean; pid: number };
  let drag: Drag | null = null, raf = 0;
  svg.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const t = ev.target as Element, h = t.closest('[data-h]'), n = t.closest('[data-n]'), e = t.closest('[data-e]');
    const [wx, wy] = toWorld(ev);
    if (h || (n && ev.shiftKey)) { const id = (h ?? n)?.getAttribute(h ? 'data-h' : 'data-n') as string; const b = boxes.get(id); if (!b) return; drag = { mode: 'link', id, sx: ev.clientX, sy: ev.clientY, ox: b.x + b.w, oy: b.y + b.h / 2, moved: false, pid: ev.pointerId }; }
    else if (n) { const id = n.getAttribute('data-n') as string, b = boxes.get(id) as Box; drag = { mode: 'node', id, sx: ev.clientX, sy: ev.clientY, ox: wx - b.x, oy: wy - b.y, moved: false, pid: ev.pointerId }; }
    else if (e) drag = { mode: 'edge', id: e.getAttribute('data-e') as string, sx: ev.clientX, sy: ev.clientY, ox: 0, oy: 0, moved: false, pid: ev.pointerId };
    else drag = { mode: 'pan', id: '', sx: ev.clientX, sy: ev.clientY, ox: view.x, oy: view.y, moved: false, pid: ev.pointerId };
    svg.setPointerCapture(ev.pointerId); ev.preventDefault();
  });
  svg.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.pid) return;
    if (!drag.moved && Math.abs(ev.clientX - drag.sx) + Math.abs(ev.clientY - drag.sy) < 4) return;
    drag.moved = true; const [wx, wy] = toWorld(ev);
    if (drag.mode === 'pan') { view.x = drag.ox + ev.clientX - drag.sx; view.y = drag.oy + ev.clientY - drag.sy; apply(); svg.style.cursor = 'grabbing'; }
    else if (drag.mode === 'node') { const b = boxes.get(drag.id); if (b) { b.x = Math.round(wx - drag.ox); b.y = Math.round(wy - drag.oy); if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); } }
    else if (drag.mode === 'link') { const p = (v: number): string => String(v); const sx = drag.ox * view.k + view.x, sy = drag.oy * view.k + view.y; temp.setAttribute('x1', p(sx)); temp.setAttribute('y1', p(sy)); const r = svg.getBoundingClientRect(); temp.setAttribute('x2', p(ev.clientX - r.left)); temp.setAttribute('y2', p(ev.clientY - r.top)); temp.setAttribute('visibility', 'visible'); }
  });
  const up = (ev: PointerEvent): void => {
    if (!drag || ev.pointerId !== drag.pid) return; const d = drag; drag = null; svg.style.cursor = 'grab'; temp.setAttribute('visibility', 'hidden');
    if (d.mode === 'pan') { if (!d.moved) cb.select(null); return; }
    if (d.mode === 'edge') { if (!d.moved) cb.select(`e:${d.id}`); return; }
    if (d.mode === 'link') { const [wx, wy] = toWorld(ev); const to = hit(wx, wy); if (to && to !== d.id) cb.link(d.id, to); else if (!d.moved) cb.select(`n:${d.id}`); return; }
    if (d.moved) { const b = boxes.get(d.id); if (b) cb.move(d.id, b.x, b.y); } else cb.select(`n:${d.id}`);
  };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('dblclick', (ev) => { const n = (ev.target as Element).closest('[data-n]'); if (n) { const id = n.getAttribute('data-n')!; if (!cb.open?.(id)) cb.select(`n:${id}`, true); return; } if ((ev.target as Element).closest('[data-e]')) return; const [x, y] = toWorld(ev); cb.add(x, y); });
  svg.addEventListener('wheel', (ev) => { ev.preventDefault(); const r = svg.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top; const k = Math.max(0.15, Math.min(3, view.k * (ev.deltaY > 0 ? 0.9 : 1.11))); view.x = mx - (mx - view.x) * (k / view.k); view.y = my - (my - view.y) * (k / view.k); view.k = k; apply(); }, { passive: false });
  bar.addEventListener('click', (ev) => { const z = (ev.target as HTMLElement).closest<HTMLElement>('[data-z]')?.dataset.z; if (!z) return; ev.stopPropagation(); if (z === 'fit') { fit(true); return; } const r = svg.getBoundingClientRect(), mx = r.width / 2, my = r.height / 2, k = Math.max(0.15, Math.min(3, view.k * (z === 'in' ? 1.25 : 0.8))); view.x = mx - (mx - view.x) * (k / view.k); view.y = my - (my - view.y) * (k / view.k); view.k = k; apply(); });
  const onKey = (ev: KeyboardEvent): void => {
    if (!host.isConnected || !model?.sel) return; const t = ev.target as HTMLElement | null; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); cb.remove(model.sel); } else if (ev.key === 'Escape') cb.select(null);
  };
  window.addEventListener('keydown', onKey);
  let firstFit = true;
  const ro = new ResizeObserver(() => { if (firstFit && host.clientWidth) { firstFit = false; fit(); } }); ro.observe(host);
  return {
    set(m) {
      const dims = `${m.type}|${m.fitKey ?? ''}|${m.nodes.length ? 1 : 0}`; const changed = !model || model.sig !== m.sig || model.sel !== m.sel;
      model = m; boxes = new Map([...m.lay.boxes].map(([k, b]) => [k, { ...b }]));
      if (changed) paint();
      empty.textContent = m.nodes.length ? '' : m.empty ?? 'Rien ici pour l\'instant. Génère un premier jet (à droite), double-clique pour ajouter un élément, ou laisse un agent proposer.';
      empty.style.display = m.nodes.length ? 'none' : 'flex';
      if (dims !== lastDims) { lastDims = dims; if (host.clientWidth) fit(); else firstFit = true; }
    },
    at: (clientX, clientY) => toWorld({ clientX, clientY }),
    fit: (all = false) => fit(all),
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('keydown', onKey); host.textContent = ''; },
  };
}
