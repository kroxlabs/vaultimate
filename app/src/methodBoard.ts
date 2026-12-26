/** Le tableau de blocs d'une méthode : le moteur de gestes est celui des schémas (schemaCanvas), ici on dessine des cartes et on dépose des blocs. */
import { mount2d, type Canvas2d, type CanvasModel } from './schemaCanvas';
import type { Box } from './schemaLayout';
import { BLOCKS } from './methodTemplates';
import { blockIcon, boardUi, boxesOf, CARD_H, CARD_W, cardHtml, flowPath } from './methodView';
import { openRun, type Method, type MState } from './plugins/methodes';
import { esc } from './plugins/rapports';

type Act = (action: string, arg: string, input?: string) => void;

export class MethodBoard {
  private host = document.createElement('div');
  private canvas: Canvas2d | null = null;
  private act: Act = () => undefined;
  private s: MState | null = null;
  private m: Method | null = null;
  private auto = false;
  private drag: { id: string; x: number; y: number; ghost: HTMLElement | null } | null = null;
  constructor(private redraw: () => void) {
    this.host.className = 'mb-host';
    document.addEventListener('pointerdown', (ev) => {
      const b = (ev.target as Element).closest?.<HTMLElement>('[data-mb-block]'); if (!b || ev.button !== 0) return;
      this.drag = { id: b.dataset.mbBlock!, x: ev.clientX, y: ev.clientY, ghost: null }; ev.preventDefault();
    });
    window.addEventListener('pointermove', (ev) => {
      const d = this.drag; if (!d) return;
      if (!d.ghost) { if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return; const b = BLOCKS.find((x) => x.id === d.id)!; d.ghost = document.createElement('div'); d.ghost.className = 'mb-ghost'; d.ghost.innerHTML = `${blockIcon(b.icon)}<b>${esc(b.label)}</b>`; (document.getElementById('app') ?? document.body).append(d.ghost); }
      d.ghost.style.left = `${ev.clientX}px`; d.ghost.style.top = `${ev.clientY}px`;
    });
    window.addEventListener('pointerup', (ev) => {
      const d = this.drag; if (!d) return; this.drag = null; const moved = !!d.ghost; d.ghost?.remove();
      if (!moved) this.append(d.id);
      else { const r = this.host.getBoundingClientRect(); if (this.canvas && ev.clientX > r.left && ev.clientX < r.right && ev.clientY > r.top && ev.clientY < r.bottom) { const [x, y] = this.canvas.at(ev.clientX, ev.clientY); this.drop(d.id, x - CARD_W / 2, y - CARD_H / 2, x, y); } }
    });
    // Au clavier, un bloc choisi s'ajoute à la suite.
    document.addEventListener('keydown', (ev) => {
      const t = ev.target as HTMLElement, b = t.closest?.<HTMLElement>('[data-mb-block]');
      if (b && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); this.append(b.dataset.mbBlock!); return; }
      if (!this.host.isConnected || !(ev.ctrlKey || ev.metaKey) || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      const k = ev.key.toLowerCase(); if (k === 'z' || k === 'y') { ev.preventDefault(); this.act(k === 'y' || ev.shiftKey ? 'redo' : 'undo', ''); }
    });
  }
  get dragging(): boolean { return !!this.drag; }
  private boxes(): Map<string, Box> { return this.m ? boxesOf(this.m.nodes, this.m.edges).boxes : new Map(); }
  private places(): Record<string, [number, number]> { return Object.fromEntries([...this.boxes().values()].map((b) => [b.id, [b.x, b.y] as [number, number]])); }
  private put(id: string, at: [number, number], more: object): void { const b = BLOCKS.find((x) => x.id === id); if (b) this.act('block', '', JSON.stringify({ all: this.places(), at, label: b.label, kind: b.kind, note: b.note, ...more })); }
  /** À la suite du bloc choisi, sinon au bout de la chaîne. */
  private append(id: string): void {
    const m = this.m, boxes = this.boxes(); if (!m || !this.s) return;
    const ends = m.nodes.filter((n) => !m.edges.some((e) => e.from === n.id)), after = m.nodes.find((n) => n.id === this.s!.ui.sel) ?? ends[ends.length - 1] ?? m.nodes[m.nodes.length - 1], b = after && boxes.get(after.id);
    let at: [number, number] = b ? [b.x + b.w + 46, b.y] : [40, 40];
    while ([...boxes.values()].some((o) => Math.abs(o.x - at[0]) < o.w && Math.abs(o.y - at[1]) < o.h)) at = [at[0], at[1] + CARD_H + 24];
    this.put(id, at, { after: after?.id });
  }
  private drop(id: string, x: number, y: number, px: number, py: number): void {
    const m = this.m, boxes = this.boxes(); if (!m) return;
    const near = m.edges.map((e) => { const a = boxes.get(e.from), b = boxes.get(e.to); if (!a || !b) return { e, d: 1e9 }; const p = flowPath(a, b); return { e, d: Math.hypot(p.lx - px, p.ly - py) }; }).sort((a, b) => a.d - b.d)[0];
    this.put(id, [x, y], near && near.d < 45 ? { edge: `${near.e.from}~${near.e.to}` } : {});
  }
  /** Ce qui est tapé dans le panneau du bloc est gardé quand on en choisit un autre. */
  private keep(): void {
    const f = document.querySelector<HTMLElement>('[data-mb-edit]'); if (!f || !this.m?.nodes.some((n) => n.id === f.dataset.mbEdit)) return;
    const fields = [...f.querySelectorAll<HTMLInputElement>('[name]')]; if (!fields.some((x) => (x.tagName === 'SELECT' ? !(x as unknown as HTMLSelectElement).selectedOptions[0]?.defaultSelected : x.value !== x.defaultValue))) return;
    this.act('edit', f.dataset.mbEdit!, JSON.stringify(Object.fromEntries(fields.map((x) => [x.name, x.value]))));
  }
  private draw = (c: CanvasModel, boxes: Map<string, Box>): string => {
    const m = this.m; if (!m) return ''; const run = openRun(m), out: string[] = [];
    for (const e of m.edges) {
      const a = boxes.get(e.from), b = boxes.get(e.to); if (!a || !b) continue;
      const p = flowPath(a, b), id = `${e.from}~${e.to}`, sel = c.sel === `e:${id}`, lit = !!run?.states[e.to] && (run.states[e.from] === 'done' || run.states[e.from] === 'skip');
      out.push(`<g data-e="${esc(id)}" class="sc-edge"><path d="${p.d}" fill="none" stroke="transparent" stroke-width="18"/><path d="${p.d}" fill="none" stroke="currentColor" stroke-opacity="${sel || lit ? 1 : 0.4}" stroke-width="${sel ? 3.2 : lit ? 2.2 : 1.6}" marker-end="url(#sc-ar)"/>${e.label ? `<text x="${p.lx}" y="${p.ly + 4}" text-anchor="middle" class="mb-el">${esc(e.label)}</text>` : ''}</g>`);
    }
    for (const n of m.nodes) {
      const b = boxes.get(n.id); if (!b) continue;
      out.push(`<g data-n="${esc(n.id)}" class="sc-node" transform="translate(${b.x} ${b.y})"><title>${esc(n.label)}</title><foreignObject width="${b.w}" height="${b.h}">${cardHtml(n, c.sel === `n:${n.id}`, run, m.comments.filter((x) => x.node === n.id).length)}</foreignObject>
        <circle data-h="${esc(n.id)}" cx="${b.w}" cy="${b.h / 2}" r="16" fill="transparent" class="sc-handle"/><circle data-h="${esc(n.id)}" cx="${b.w}" cy="${b.h / 2}" r="6" class="sc-handle mb-out"><title>Tire vers un autre bloc pour les relier</title></circle></g>`);
    }
    return out.join('');
  };
  mount(slot: HTMLElement, s: MState, act: Act): void {
    const m = s.reports.find((x) => x.id === s.open); if (!m) { this.hide(); return; }
    const other = this.m?.id !== m.id; this.s = s; this.m = m; this.act = act; if (other) boardUi.edge = '';
    slot.append(this.host);
    this.canvas ??= mount2d(this.host, {
      select: (sel) => {
        this.keep(); const cur = this.s!.ui.sel;
        boardUi.edge = sel?.startsWith('e:') ? sel.slice(2) : ''; const id = sel?.startsWith('n:') ? sel.slice(2) : '';
        if (id !== cur) this.act('sel', id); else this.redraw();
      },
      move: (id, x, y) => this.act('place', id, JSON.stringify({ all: { ...this.places(), [id]: [x, y] } })),
      link: (from, to) => this.act('link', from, JSON.stringify({ to })),
      add: (x, y) => this.act('block', '', JSON.stringify({ all: this.places(), at: [Math.round(x - CARD_W / 2), Math.round(y - CARD_H / 2)], label: 'Nouvelle étape', kind: 'step' })),
      remove: (sel) => { if (sel.startsWith('n:')) this.act('del', sel.slice(2)); else { boardUi.edge = ''; this.act('unlink', sel.slice(2)); } },
    });
    if (boardUi.edge && !m.edges.some((e) => `${e.from}~${e.to}` === boardUi.edge)) boardUi.edge = '';
    const { boxes, w, h } = boxesOf(m.nodes, m.edges), run = openRun(m);
    this.canvas.set({ type: 'flux', nodes: m.nodes as unknown as CanvasModel['nodes'], edges: [], lay: { type: 'flux', boxes, w, h, lanes: [], clusters: [], ticks: [], lane0: 0 }, sel: s.ui.sel ? `n:${s.ui.sel}` : boardUi.edge ? `e:${boardUi.edge}` : null, sig: JSON.stringify([m.nodes, m.edges, m.comments.length, run?.states, run?.gates]), fitKey: m.id, draw: this.draw, empty: 'Glisse un premier bloc ici.' });
    // Tout voir à l'ouverture, et après « Ranger ».
    const auto = m.nodes.every((n) => n.x === undefined); if (other || (auto && !this.auto)) requestAnimationFrame(() => this.canvas?.fit(true)); this.auto = auto;
  }
  hide(): void { if (this.host.isConnected) this.host.remove(); this.m = null; }
}
