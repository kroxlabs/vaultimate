/** Conduit la carte d'un projet : monte le dessin, suit les gestes, garde les places et les noms, passe la main à une IA pour détailler. */
import { currentLang, LANG_NAME } from './i18n';
import { buildMap, findBox, mapFiles, type CodeMap, type Source } from './codeMap';
import { mount2d, type Canvas2d } from './schemaCanvas';
import type { Box } from './schemaLayout';
import { answer, askOf, askText, mapBlank, mapText, parseKeep, posKeyOf, propose, prune, serializeKeep, type Detailer, type LayerAsk, type MapKeep } from './mapStore';
import { crumbs, drawLayer, layerSvg, screenBlank, sidePanel, type Drawn, type MapScreen } from './mapView';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
export const KEEP_FILE = 'carte.json';
export interface MapHost { /** Les IA à qui demander, la locale comprise quand il y en a une. */ detailers(): Detailer[]; /** Confie le travail à une IA qui répondra par l'outil. */ send(to: Detailer, title: string, text: string): void; space(root: string): string; /** La carte devient un schéma que l'utilisateur retouche. */ copy(root: string): void; error(text: string): void }
interface One { root: string; map: CodeMap | null; keep: MapKeep; scr: MapScreen; drawn: Drawn | null; saved: string }

export class MapCtl {
  readonly element = document.createElement('div');
  host: MapHost = { detailers: () => [], send: () => undefined, space: () => '', copy: () => undefined, error: () => undefined };
  private all = new Map<string, One>();
  private one: One | null = null;
  private canvas: Canvas2d | null = null;
  private timer = 0;
  constructor(private invoke: Invoke | undefined) {
    this.element.className = 'cm'; this.element.innerHTML = '<div class="cm-top"></div><div class="cm-canvas"></div><div class="cm-panel"></div>';
    this.element.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-cm]'); if (b) this.act(b.dataset.cm!, b.dataset.arg ?? ''); });
  }
  private get(root: string): One { let o = this.all.get(root); if (!o) { o = { root, map: null, keep: mapBlank(), scr: screenBlank(), drawn: null, saved: '' }; this.all.set(root, o); } return o; }

  /** Construit la carte d'après les textes lus ; ce que l'utilisateur a gardé est relu une fois. */
  async load(root: string, name: string, sources: Source[]): Promise<CodeMap> {
    const o = this.get(root); if (!o.saved && this.invoke) { try { const t = (await this.invoke('store_get', { root, name: KEEP_FILE })) as string | null; o.keep = parseKeep(t); o.saved = serializeKeep(o.keep); } catch { /* premier passage */ } }
    o.map = buildMap(name, sources); prune(o.keep, o.map); if (!o.map.nodes.has(o.scr.at)) o.scr.at = ''; o.drawn = null; if (this.one === o) this.draw(); return o.map;
  }
  static files = mapFiles;
  has(root: string): boolean { return !!this.all.get(root)?.map; }
  /** Une couche en texte, pour une IA. */
  text(root: string, at: string): { text: string; isError: boolean } {
    const o = this.get(root); if (!o.map) return { text: 'The map is not ready.', isError: true };
    const n = findBox(o.map, at); return n ? { text: mapText(o.map, o.keep, n.id), isError: false } : { text: `Nothing called "${at}" on the map. Call project_structure without "at" to see the top level.`, isError: true };
  }
  /** Noms et résumés proposés par une IA. */
  offer(root: string, items: unknown, by: string): { kept: string[]; unknown: string[] } { const o = this.get(root); if (!o.map) return { kept: [], unknown: [] }; const r = propose(o.keep, o.map, items, by); if (r.kept.length) { o.scr.busy = ''; o.scr.msg = ''; this.save(o); if (this.one === o) this.draw(); } return r; }
  /** Va à une case (depuis un fichier ouvert, par exemple). */
  show(root: string, ref: string): boolean { const o = this.get(root), n = o.map && findBox(o.map, ref); if (!n) return false; o.scr.at = n.parent; o.scr.sel = n.id; o.drawn = null; return true; }

  mount(slot: HTMLElement, root: string): void { this.one = this.get(root); if (this.element.parentElement !== slot) slot.append(this.element); this.draw(); }
  private save(o: One): void { window.clearTimeout(this.timer); this.timer = window.setTimeout(() => { const t = serializeKeep(o.keep); if (t === o.saved || !this.invoke) return; void this.invoke('store_put', { root: o.root, name: KEEP_FILE, text: t }).then(() => { o.saved = t; }, (e) => this.host.error(`Enregistrement impossible : ${String(e)}`)); }, 500); }
  private go(at: string): void { const o = this.one!; o.scr = { ...o.scr, at, sel: '', all: false, msg: '', pick: false }; o.drawn = null; this.draw(); }

  draw(): void {
    const o = this.one; if (!o?.map) return; const map = o.map, s = o.scr;
    if (!o.drawn) {
      o.drawn = drawLayer(map, o.keep, s.at); if (!o.drawn) { s.at = ''; o.drawn = drawLayer(map, o.keep, '')!; }
      // Retenues dès la première vue : si le code change ensuite, le dessin bouge le moins possible.
      const p: Record<string, [number, number]> = {}; for (const b of o.drawn.boxes.values()) p[b.id] = [b.x, b.y]; const k = posKeyOf(s.at); if (o.drawn.boxes.size && JSON.stringify(o.keep.pos[k]) !== JSON.stringify(p)) { o.keep.pos[k] = p; this.save(o); }
    }
    const d = o.drawn; this.element.querySelector('.cm-top')!.innerHTML = crumbs(o.keep, d.layer.trail);
    const panel = this.element.querySelector('.cm-panel')!, open = [...panel.querySelectorAll('details[open] summary span')].map((x) => x.textContent); panel.innerHTML = sidePanel(map, o.keep, d, s, this.host.detailers());
    for (const x of panel.querySelectorAll('details')) if (open.includes(x.querySelector('summary span')?.textContent ?? '')) x.open = true;
    this.canvas ??= mount2d(this.element.querySelector<HTMLElement>('.cm-canvas')!, {
      select: (sel) => { const x = this.one!; if (sel?.startsWith('e:')) { x.scr.sel = sel.slice(2).split('>')[0]!; } else x.scr.sel = sel?.slice(2) ?? ''; x.scr.pick = false; this.draw(); },
      open: (id) => { if (this.one!.map!.kids.get(id)?.length) this.go(id); return true; },
      move: (id, x, y) => { const c = this.one!, b = c.drawn?.boxes.get(id); if (!b) return; b.x = x; b.y = y; (c.keep.pos[posKeyOf(c.scr.at)] ??= {})[id] = [x, y]; this.save(c); this.draw(); },
      link: () => undefined, add: () => undefined, remove: () => undefined,
    });
    const boxes = d.boxes as Map<string, Box>; this.canvas.set({ type: 'archi', nodes: d.layer.nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, layers: ['etat'], by: '', note: '' })), edges: [], lay: { type: 'archi', boxes, w: d.w, h: d.h, lanes: [], clusters: [], ticks: [], lane0: 0 }, sel: s.sel ? `n:${s.sel}` : null, sig: JSON.stringify([[...boxes.values()], s.all, o.keep.names, Object.keys(o.keep.asks)]), fitKey: `${o.root}|${s.at}`, minFit: 0.68, draw: (_m, bx) => layerSvg(map, o.keep, d, bx, s), empty: 'Rien de plus à l’intérieur : ouvre le fichier pour lire son contenu.' });
  }

  private act(what: string, arg: string): void {
    const o = this.one; if (!o?.map) return; const s = o.scr, layer = o.drawn?.layer.nodes.map((n) => n.id) ?? [];
    if (what === 'at') { this.go(arg); return; }
    if (what === 'copy') { this.host.copy(o.root); return; }
    if (what === 'sel') s.sel = arg;
    else if (what === 'see') { if (layer.includes(arg)) s.sel = arg; else if (this.show(o.root, arg)) s.all = false; }
    else if (what === 'all') s.all = !s.all;
    else if (what === 'yes' || what === 'no') { answer(o.keep, [arg], what === 'yes'); this.save(o); }
    else if (what === 'yes-all' || what === 'no-all') { answer(o.keep, layer, what === 'yes-all'); this.save(o); }
    else if (what === 'detail') { s.pick = !s.pick; s.msg = ''; }
    else if (what === 'ask') { const to = this.host.detailers().find((x) => x.id === arg), ask = askOf(o.map, o.keep, s.at); s.pick = false; if (to && ask) void this.detail(o, to, ask); }
    this.draw();
  }
  private async detail(o: One, to: Detailer, ask: LayerAsk): Promise<void> {
    if (!to.run) { this.host.send(to, `Détailler « ${ask.title} »`, askText(ask, this.host.space(o.root), LANG_NAME[currentLang()])); o.scr.msg = `Demandé à ${to.label}. Ses propositions arriveront ici, à valider.`; this.draw(); return; }
    o.scr.busy = `${to.label} lit cette partie…`; this.draw();
    try { const r = this.offer(o.root, await to.run(ask), to.label); o.scr.msg = r.kept.length ? '' : 'Rien de nouveau à proposer.'; } catch (e) { o.scr.msg = `Impossible de détailler : ${String(e instanceof Error ? e.message : e)}`; }
    o.scr.busy = ''; if (this.one === o) this.draw();
  }
}
