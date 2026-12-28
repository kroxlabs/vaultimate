/** Écran Diagrammes : liste à gauche, feuille au centre, réglages à droite. L'IA modifie directement, on peut annuler. */
import { readStore, saveLater } from './disk';
import { addLink, arrange, bounds, DIAGRAM_TOOLS, diagramTool, drawing, field, freeName, kindOf, KINDS, newDiagram, node, parseDiagrams, removeNode, size, STATUS, svgFile, uid, type Diagram, type DNode, type Kind, type Shape, type ToolResult } from './diagram';
import { candidates, generate, toMermaid, toPlantUml, toSql } from './diagramIO';
import { pdfFromJpeg, slug } from './poster';
import { copy, toast } from './toast';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
interface Pick { kind: Kind; files: string[]; on: Set<string>; filter: string; busy: boolean }
interface Doc {
  root: string; disk: boolean; list: Diagram[]; sel: string; item: string;
  views: Map<string, { x: number; y: number; z: number }>; undo: string[]; redo: string[];
  loading: Promise<void> | null; ai: { by: string; depth: number } | null; error: string; pick: Pick | null;
}
type Drag =
  | { mode: 'node'; id: string; sx: number; sy: number; ox: number; oy: number; before: string; moved: boolean }
  | { mode: 'pan'; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { mode: 'link'; from: string };

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SOURCE_HINT: Record<Kind, string> = { bdd: 'Fichiers SQL, schéma Prisma, ou notes avec un bloc sql / mermaid.', classes: 'Fichiers TypeScript, JavaScript, Java, C# ou Python.', fonctionnel: 'Notes avec des phrases « En tant que …, je veux … ».', features: 'Notes : les titres et les listes deviennent un arbre.' };
const b64 = (u: Uint8Array): string => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

export class DiagramEditor {
  readonly element = document.createElement('div');
  private docs = new Map<string, Doc>();
  private doc: Doc | null = null;
  private drag: Drag | null = null;
  private clipboard: DNode | null = null;

  constructor(private invoke: Invoke | undefined) {
    this.element.className = 'dg';
    this.element.tabIndex = -1;
    this.element.addEventListener('click', (e) => this.onClick(e));
    this.element.addEventListener('change', (e) => this.onChange(e));
    this.element.addEventListener('input', (e) => this.onInput(e));
    this.element.addEventListener('keydown', (e) => this.onKey(e));
    this.element.addEventListener('pointerdown', (e) => this.onDown(e));
    this.element.addEventListener('pointermove', (e) => this.onMove(e));
    this.element.addEventListener('pointerup', (e) => this.onUp(e));
    this.element.addEventListener('pointercancel', (e) => this.onUp(e));
    this.element.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    new ResizeObserver(() => this.sheet()).observe(this.element);
  }

  /* ---------- chargement et enregistrement ---------- */
  private open(root: string, disk: boolean): Doc {
    let d = this.docs.get(root);
    if (!d) { d = { root, disk, list: [], sel: '', item: '', views: new Map(), undo: [], redo: [], loading: null, ai: null, error: '', pick: null }; this.docs.set(root, d); }
    if (!d.loading) {
      const doc = d;
      doc.loading = (async () => {
        if (!doc.disk || !this.invoke) return;
        try { doc.list = parseDiagrams(await readStore(this.invoke, root, 'diagrams.json')); doc.sel = doc.list[0]?.id ?? ''; }
        catch (e) { doc.error = `Lecture des diagrammes impossible : ${String(e)}`; }
      })();
    }
    return d;
  }
  private save(d: Doc): void {
    if (!d.disk || !this.invoke || d.error) return;
    saveLater(this.invoke, d.root, 'diagrams.json', () => JSON.stringify(d.list), (m) => toast(false, m), 250);
  }
  mount(slot: HTMLElement, root: string, disk: boolean): void {
    const changed = this.doc?.root !== root;
    const d = this.open(root, disk);
    this.doc = d; slot.append(this.element);
    if (changed) { this.draw(); void d.loading?.then(() => { if (this.doc === d) this.draw(); }); }
    else this.sheet();
  }
  /** Appel d'un agent (MCP) : appliqué tout de suite, annulable d'un clic. */
  async tool(root: string, disk: boolean, tool: string, args: Record<string, unknown>, client?: string): Promise<ToolResult> {
    if (!DIAGRAM_TOOLS.includes(tool)) return { text: 'unknown tool', isError: true, dirty: false };
    const d = this.open(root, disk); await d.loading;
    if (d.error) return { text: d.error, isError: true, dirty: false };
    const before = this.snapshot(d);
    const r = diagramTool(d.list, tool, args);
    if (r.dirty) {
      this.push(d, before);
      d.sel = r.id!; d.item = ''; d.pick = null; d.views.delete(r.id!);
      d.ai = { by: client || 'Un agent', depth: d.undo.length };
      this.save(d);
      if (this.doc === d) this.draw();
      toast(true, `${d.ai.by} a modifié un diagramme.`);
    }
    return r;
  }

  /* ---------- historique ---------- */
  private current(d: Doc | null = this.doc): Diagram | undefined { return d?.list.find((x) => x.id === d.sel); }
  private snapshot(d: Doc): string { return JSON.stringify({ list: d.list, sel: d.sel }); }
  private push(d: Doc, state: string): void { d.undo.push(state); if (d.undo.length > 60) d.undo.shift(); d.redo = []; }
  private change(fn: () => void): void {
    const d = this.doc!; const before = this.snapshot(d);
    fn();
    if (this.snapshot(d) !== before) { this.push(d, before); d.ai = null; this.save(d); }
    this.draw();
  }
  private travel(from: 'undo' | 'redo'): void {
    const d = this.doc!; const state = d[from].pop(); if (!state) return;
    d[from === 'undo' ? 'redo' : 'undo'].push(this.snapshot(d));
    const s = JSON.parse(state) as { list: Diagram[]; sel: string };
    d.list = s.list; d.sel = s.sel; d.item = ''; d.ai = null; this.save(d); this.draw();
  }

  /* ---------- dessin ---------- */
  private draw(): void {
    const d = this.doc; if (!d) return;
    const g = this.current(d);
    const had = this.element.contains(document.activeElement);
    const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.dgKey;
    const list = d.list.map((x) => `<button class="dg-item" data-dg="select" data-arg="${x.id}" aria-pressed="${x.id === d.sel && !d.pick}"><b translate="no">${esc(x.name)}</b><small>${kindOf(x.kind).label}</small></button>`).join('');
    const kinds = KINDS.map((k) => `<button data-dg="new" data-arg="${k.id}">${k.label}</button>`).join('');
    const bar = g && !d.pick ? `
      ${kindOf(g.kind).shapes.map(([s, label]) => `<button class="btn fill" data-dg="add" data-arg="${s}">+ ${label}</button>`).join('')}
      <button data-dg="arrange">Ranger</button><button data-dg="fit">Tout voir</button>
      <button class="dg-ic" data-dg="undo" title="Annuler (Ctrl+Z)" aria-label="Annuler" ${d.undo.length ? '' : 'disabled'}>↶</button><button class="dg-ic" data-dg="redo" title="Rétablir (Ctrl+Y)" aria-label="Rétablir" ${d.redo.length ? '' : 'disabled'}>↷</button>
      <span class="dg-grow"></span><span class="dg-label">Exporter</span>
      <button data-dg="export" data-arg="png">PNG</button><button data-dg="export" data-arg="pdf">PDF</button>${g.kind === 'bdd' ? '<button data-dg="export" data-arg="sql">SQL</button>' : ''}<button data-dg="export" data-arg="mmd">Mermaid</button><button data-dg="export" data-arg="puml">PlantUML</button>` : '';
    const center = d.pick ? this.pickView(d.pick) : g ? `<svg class="dg-sheet" data-dg-sheet role="img" aria-label="${esc(g.name)}"></svg>${g.nodes.length ? '' : '<p class="dg-empty">Ajoute un élément avec le bouton « + » ci-dessus, ou demande à ton IA.</p>'}`
      : `<div class="dg-start"><h3>Quel diagramme ?</h3><div>${kinds}</div><p>Ou demande à ton IA : « fais le schéma de base de données de ce projet ».</p><button class="btn" data-dg="from">Générer depuis mes fichiers</button></div>`;
    this.element.innerHTML = `
      <div class="dg-side"><div class="dg-new"><span class="dg-label">Nouveau</span>${kinds}<button class="btn" data-dg="from">Depuis mes fichiers</button></div><div class="dg-list">${list || '<p class="dg-hint">Aucun diagramme.</p>'}</div></div>
      <div class="dg-bar">${bar}</div>
      <div class="dg-view">${d.error ? `<p class="dg-empty">${esc(d.error)}</p>` : ''}${d.ai ? `<div class="dg-ai" role="status"><b>${esc(d.ai.by)}</b> a modifié ce diagramme. <button class="btn" data-dg="undo-ai">Annuler</button><button class="btn fill" data-dg="keep">Garder</button></div>` : ''}${center}</div>
      <div class="dg-props">${g && !d.pick ? this.props(g, d.item) : ''}</div>`;
    this.sheet();
    if (focusKey) {
      const next = this.element.querySelector<HTMLElement>(`[data-dg-key="${focusKey}"]`);
      next?.focus(); if (next instanceof HTMLInputElement) next.select();
    }
    if (had && !this.element.contains(document.activeElement)) this.element.focus({ preventScroll: true });
  }
  private props(g: Diagram, item: string): string {
    const n = g.nodes.find((x) => x.id === item), l = g.links.find((x) => x.id === item);
    const name = (id: string): string => esc(g.nodes.find((x) => x.id === id)?.name ?? '');
    const kinds = kindOf(g.kind).links;
    if (l) return `<b>${name(l.from)} → ${name(l.to)}</b>
      <label>Type de lien<select data-dg-prop="kind" data-dg-key="kind">${kinds.map(([k, t]) => `<option value="${k}" ${k === l.kind ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Texte<input data-dg-prop="label" data-dg-key="label" value="${esc(l.label)}"></label>
      <button data-dg="reverse">Inverser le sens</button><button data-dg="remove">Supprimer le lien</button>`;
    if (!n) return `<label>Nom du diagramme<input data-dg-prop="title" data-dg-key="title" value="${esc(g.name)}"></label><p class="dg-hint">Clique un élément pour le modifier. Pour relier, tire le rond orange vers un autre élément.</p><button data-dg="delete-diagram">Supprimer ce diagramme</button>`;
    const rows = n.shape === 'table' || n.shape === 'class' ? `<span class="dg-label">${n.shape === 'table' ? 'Champs' : 'Attributs'}</span>
      ${n.fields.map((f, i) => `<div class="dg-field"><input data-dg-field="${i}:name" data-dg-key="f${i}n" value="${esc(f.name)}" aria-label="Nom" placeholder="nom"><input data-dg-field="${i}:type" data-dg-key="f${i}t" value="${esc(f.type)}" aria-label="Type" placeholder="type">${n.shape === 'table' ? `<select data-dg-field="${i}:key" data-dg-key="f${i}k" aria-label="Clé">${[['', '—'], ['pk', 'PK'], ['fk', 'FK'], ['uq', 'UQ']].map(([k, t]) => `<option value="${k}" ${k === f.key ? 'selected' : ''}>${t}</option>`).join('')}</select>` : ''}<button class="dg-ic" data-dg="del-field" data-arg="${i}" aria-label="Retirer ${esc(f.name)}">×</button></div>`).join('')}
      <button data-dg="add-field">+ ${n.shape === 'table' ? 'Champ' : 'Attribut'}</button>
      ${n.shape === 'class' ? `<label>Méthodes (une par ligne)<textarea data-dg-prop="methods" data-dg-key="methods" rows="4">${esc(n.methods.join('\n'))}</textarea></label>` : ''}` : '';
    const status = n.shape === 'feature' ? `<label>État<select data-dg-prop="status" data-dg-key="status">${STATUS.map(([k, t]) => `<option value="${k}" ${k === n.status ? 'selected' : ''}>${t}</option>`).join('')}</select></label><button data-dg="child">+ Sous-fonction</button>` : '';
    const mine = g.links.filter((x) => x.from === n.id || x.to === n.id);
    const others = g.nodes.filter((x) => x.id !== n.id);
    return `<label>Nom<input data-dg-prop="name" data-dg-key="name" value="${esc(n.name)}"></label>${rows}${status}
      ${others.length ? `<label>Relier à<select data-dg-prop="linkto" data-dg-key="linkto"><option value="">Choisir…</option>${others.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      ${mine.map((x) => `<button class="dg-linkrow" data-dg="select-item" data-arg="${x.id}">${name(x.from)} → ${name(x.to)} · ${kinds.find((k) => k[0] === x.kind)?.[1] ?? ''}</button>`).join('')}
      <button data-dg="duplicate">Dupliquer</button><button data-dg="remove">Supprimer</button>`;
  }
  private pickView(p: Pick): string {
    const shown = p.files.filter((f) => f.toLowerCase().includes(p.filter.toLowerCase())).slice(0, 200);
    return `<div class="dg-pick"><h3>Générer depuis mes fichiers</h3>
      <div class="dg-kinds">${KINDS.map((k) => `<button data-dg="pick-kind" data-arg="${k.id}" aria-pressed="${k.id === p.kind}">${k.label}</button>`).join('')}</div>
      <p class="dg-hint">${SOURCE_HINT[p.kind]}</p>
      <input data-dg-filter data-dg-key="filter" value="${esc(p.filter)}" placeholder="Filtrer les fichiers…" aria-label="Filtrer les fichiers">
      <div class="dg-files">${p.busy ? '<p class="dg-hint">Lecture du dossier…</p>' : shown.map((f) => `<label><input type="checkbox" data-dg-file="${esc(f)}" ${p.on.has(f) ? 'checked' : ''}> ${esc(f)}</label>`).join('') || '<p class="dg-hint">Aucun fichier de ce type dans ce dossier.</p>'}</div>
      <div class="dg-actions"><button class="btn fill" data-dg="generate" ${p.on.size && !p.busy ? '' : 'disabled'}>Générer (${p.on.size})</button><button class="btn" data-dg="cancel-pick">Fermer</button></div></div>`;
  }
  private view(d: Doc, g: Diagram, svg: SVGSVGElement): { x: number; y: number; z: number } {
    let v = d.views.get(g.id);
    if (!v) { const b = bounds(g), r = svg.getBoundingClientRect(); const z = Math.min(1.2, Math.max(0.2, Math.min((r.width || 800) / b.w, (r.height || 500) / b.h))); v = { z, x: b.x - ((r.width || 800) / z - b.w) / 2, y: b.y - ((r.height || 500) / z - b.h) / 2 }; if (r.width) d.views.set(g.id, v); }
    return v;
  }
  /** Redessine la feuille seule (pendant un glisser, le reste ne bouge pas). */
  private sheet(extra = ''): void {
    const d = this.doc, g = this.current(); const svg = this.element.querySelector<SVGSVGElement>('[data-dg-sheet]');
    if (!d || !g || !svg) return;
    const v = this.view(d, g, svg), r = svg.getBoundingClientRect();
    svg.setAttribute('viewBox', `${v.x} ${v.y} ${(r.width || 800) / v.z} ${(r.height || 500) / v.z}`);
    const n = g.nodes.find((x) => x.id === d.item);
    const handle = n ? `<circle data-handle="${n.id}" cx="${n.x + size(n).w}" cy="${n.y + size(n).h / 2}" r="${8 / Math.min(1, v.z)}" fill="#e8590c" stroke="#fff" stroke-width="2" style="cursor:crosshair"><title>Tirer pour relier</title></circle>` : '';
    svg.innerHTML = drawing(g, d.item) + handle + extra;
  }
  private point(e: { clientX: number; clientY: number }): [number, number] {
    const svg = this.element.querySelector<SVGSVGElement>('[data-dg-sheet]')!, r = svg.getBoundingClientRect(), v = this.view(this.doc!, this.current()!, svg);
    return [v.x + (e.clientX - r.left) / v.z, v.y + (e.clientY - r.top) / v.z];
  }
  private nodeAt(x: number, y: number): DNode | undefined { return [...(this.current()?.nodes ?? [])].reverse().find((n) => x >= n.x && y >= n.y && x <= n.x + size(n).w && y <= n.y + size(n).h); }

  /* ---------- souris ---------- */
  private onDown(e: PointerEvent): void {
    const t = e.target as Element, svg = t.closest('[data-dg-sheet]'); const d = this.doc, g = this.current();
    if (!svg || !d || !g || e.button > 1) return;
    e.preventDefault(); this.element.focus({ preventScroll: true });
    (document.activeElement as HTMLElement | null)?.blur?.(); this.element.focus({ preventScroll: true });
    try { this.element.setPointerCapture(e.pointerId); } catch { /* pointeur synthétique */ }
    const handle = t.closest('[data-handle]'), hit = t.closest('[data-node]'), link = t.closest('[data-link]');
    if (handle) { this.drag = { mode: 'link', from: handle.getAttribute('data-handle')! }; return; }
    if (hit && e.button === 0) {
      const n = g.nodes.find((x) => x.id === hit.getAttribute('data-node'))!;
      this.drag = { mode: 'node', id: n.id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, before: this.snapshot(d), moved: false };
      if (d.item !== n.id) { d.item = n.id; this.draw(); }
      return;
    }
    if (link && e.button === 0) { d.item = link.getAttribute('data-link')!; this.draw(); return; }
    const v = this.view(d, g, svg as SVGSVGElement);
    this.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: v.x, oy: v.y, moved: false };
  }
  private onMove(e: PointerEvent): void {
    const k = this.drag, d = this.doc, g = this.current(); if (!k || !d || !g) return;
    const svg = this.element.querySelector<SVGSVGElement>('[data-dg-sheet]'); if (!svg) return;
    const v = this.view(d, g, svg);
    if (k.mode === 'link') {
      const n = g.nodes.find((x) => x.id === k.from)!, [x, y] = this.point(e);
      this.sheet(`<path d="M${n.x + size(n).w} ${n.y + size(n).h / 2}L${x} ${y}" stroke="#e8590c" stroke-width="2" stroke-dasharray="6 4" fill="none" pointer-events="none"/>`);
      return;
    }
    const dx = e.clientX - k.sx, dy = e.clientY - k.sy;
    if (!k.moved && Math.hypot(dx, dy) < 3) return;
    k.moved = true;
    if (k.mode === 'pan') { v.x = k.ox - dx / v.z; v.y = k.oy - dy / v.z; }
    else { const n = g.nodes.find((x) => x.id === k.id)!; n.x = Math.round((k.ox + dx / v.z) / 5) * 5; n.y = Math.round((k.oy + dy / v.z) / 5) * 5; }
    this.sheet();
  }
  private onUp(e: PointerEvent): void {
    const k = this.drag, d = this.doc, g = this.current(); this.drag = null;
    if (!k || !d || !g) return;
    if (k.mode === 'link') {
      const [x, y] = this.point(e), target = this.nodeAt(x, y);
      if (target) this.change(() => { const l = addLink(g, k.from, target.id); if (l) d.item = l.id; });
      else this.sheet();
    } else if (k.mode === 'node' && k.moved) { this.push(d, k.before); d.ai = null; this.save(d); this.draw(); }
    else if (k.mode === 'pan' && !k.moved && d.item) { d.item = ''; this.draw(); }
  }
  private onWheel(e: WheelEvent): void {
    const svg = (e.target as Element).closest<SVGSVGElement>('[data-dg-sheet]'); const d = this.doc, g = this.current();
    if (!svg || !d || !g) return;
    e.preventDefault();
    const v = this.view(d, g, svg), [x, y] = this.point(e);
    const z = Math.min(2.5, Math.max(0.15, v.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    v.x = x - ((x - v.x) * v.z) / z; v.y = y - ((y - v.y) * v.z) / z; v.z = z;
    this.sheet();
  }

  /* ---------- boutons, champs, clavier ---------- */
  private add(shape: Shape, parent?: DNode): void {
    const d = this.doc!, g = this.current()!;
    const label = kindOf(g.kind).shapes.find((s) => s[0] === shape)?.[1] ?? 'Élément';
    this.change(() => {
      const n = node({ name: freeName(g, label), shape, fields: shape === 'table' ? [{ name: 'id', type: 'INTEGER', key: 'pk' }] : [] }, g.kind);
      const svg = this.element.querySelector<SVGSVGElement>('[data-dg-sheet]')!, r = svg.getBoundingClientRect(), v = this.view(d, g, svg);
      n.x = Math.round(parent ? parent.x + size(parent).w + 70 : v.x + r.width / v.z / 2 - size(n).w / 2);
      n.y = Math.round(parent ? parent.y : v.y + r.height / v.z / 2 - size(n).h / 2);
      while (g.nodes.some((o) => Math.abs(o.x - n.x) < 30 && Math.abs(o.y - n.y) < 30)) { n.x += parent ? 0 : 30; n.y += parent ? 55 : 30; }
      g.nodes.push(n); if (parent) addLink(g, parent.id, n.id);
      d.item = n.id;
    });
    const input = this.element.querySelector<HTMLInputElement>('[data-dg-prop="name"]'); input?.focus(); input?.select();
  }
  private remove(): void {
    const d = this.doc!, g = this.current(); if (!g || !d.item) return;
    this.change(() => { if (g.nodes.some((n) => n.id === d.item)) removeNode(g, d.item); else g.links = g.links.filter((l) => l.id !== d.item); d.item = ''; });
  }
  private paste(): void {
    const d = this.doc!, g = this.current(), c = this.clipboard; if (!g || !c || !kindOf(g.kind).shapes.some((s) => s[0] === c.shape)) return;
    this.change(() => { const n: DNode = { ...(JSON.parse(JSON.stringify(c)) as DNode), id: uid('n'), name: freeName(g, c.name), x: c.x + 30, y: c.y + 30 }; g.nodes.push(n); d.item = n.id; c.x = n.x; c.y = n.y; });
  }
  private onClick(e: MouseEvent): void {
    const b = (e.target as Element).closest<HTMLElement>('[data-dg]'); const d = this.doc;
    if (!b || !d) return;
    const act = b.dataset.dg!, arg = b.dataset.arg ?? '', g = this.current();
    const n = g?.nodes.find((x) => x.id === d.item);
    if (act === 'new') { this.change(() => { const k = arg as Kind; const x = newDiagram(k, `${kindOf(k).label} ${d.list.filter((y) => y.kind === k).length + 1}`); d.list.unshift(x); d.sel = x.id; d.item = ''; d.pick = null; }); return; }
    if (act === 'select') { d.sel = arg; d.item = ''; d.pick = null; d.ai = null; this.draw(); return; }
    if (act === 'select-item') { d.item = arg; this.draw(); return; }
    if (act === 'from') { void this.startPick(g?.kind ?? 'bdd'); return; }
    if (act === 'pick-kind') { void this.startPick(arg as Kind); return; }
    if (act === 'cancel-pick') { d.pick = null; this.draw(); return; }
    if (act === 'generate') { void this.runPick(); return; }
    if (act === 'undo' || act === 'redo') { this.travel(act); return; }
    if (act === 'undo-ai') { const depth = d.ai!.depth; while (d.undo.length >= depth && d.undo.length) this.travel('undo'); toast(true, 'Modification de l’IA annulée.'); return; }
    if (act === 'keep') { d.ai = null; this.draw(); return; }
    if (!g) return;
    if (act === 'add') this.add(arg as Shape);
    else if (act === 'child' && n) this.add('feature', n);
    else if (act === 'arrange') { this.change(() => arrange(g)); d.views.delete(g.id); this.sheet(); }
    else if (act === 'fit') { d.views.delete(g.id); this.sheet(); }
    else if (act === 'remove') this.remove();
    else if (act === 'duplicate' && n) { this.clipboard = JSON.parse(JSON.stringify(n)) as DNode; this.paste(); }
    else if (act === 'reverse') this.change(() => { const l = g.links.find((x) => x.id === d.item); if (l) [l.from, l.to] = [l.to, l.from]; });
    else if (act === 'add-field' && n) { this.change(() => { n.fields.push({ name: `champ_${n.fields.length + 1}`, type: n.shape === 'table' ? 'VARCHAR(255)' : 'string', key: '' }); }); const input = this.element.querySelector<HTMLInputElement>(`[data-dg-field="${n.fields.length - 1}:name"]`); input?.focus(); input?.select(); }
    else if (act === 'del-field' && n) this.change(() => { n.fields.splice(Number(arg), 1); });
    else if (act === 'delete-diagram') { this.change(() => { d.list = d.list.filter((x) => x.id !== g.id); d.sel = d.list[0]?.id ?? ''; }); toast(true, 'Diagramme supprimé. Ctrl+Z pour le récupérer.'); }
    else if (act === 'export') void this.export(arg);
  }
  private onChange(e: Event): void {
    const t = e.target as HTMLInputElement; const d = this.doc; if (!d) return;
    if (d.pick && t.dataset.dgFile !== undefined) { if (t.checked) d.pick.on.add(t.dataset.dgFile); else d.pick.on.delete(t.dataset.dgFile); const b = this.element.querySelector<HTMLButtonElement>('[data-dg="generate"]'); if (b) { b.disabled = !d.pick.on.size; b.textContent = `Générer (${d.pick.on.size})`; } return; }
    const g = this.current(); if (!g) return;
    const n = g.nodes.find((x) => x.id === d.item), l = g.links.find((x) => x.id === d.item);
    const prop = t.dataset.dgProp, f = t.dataset.dgField;
    // Le navigateur déplace le focus juste après « change » : on redessine une fois qu'il est arrivé.
    const apply = (): void => {
      if (f && n) { const [i, key] = f.split(':'); this.change(() => { n.fields[Number(i)] = field({ ...n.fields[Number(i)], [key]: t.value }); }); return; }
      if (prop === 'title') this.change(() => { g.name = t.value.trim().slice(0, 80) || g.name; });
      else if (prop === 'name' && n) { const name = t.value.trim().slice(0, 80); if (name && g.nodes.some((x) => x !== n && x.name.toLowerCase() === name.toLowerCase())) { toast(false, `« ${name} » existe déjà.`); this.draw(); } else this.change(() => { n.name = name || n.name; }); }
      else if (prop === 'methods' && n) this.change(() => { n.methods = t.value.split('\n').map((s) => s.trim().slice(0, 80)).filter(Boolean).slice(0, 40); });
      else if (prop === 'status' && n) this.change(() => { n.status = t.value; });
      else if (prop === 'linkto' && n && t.value) this.change(() => { const x = addLink(g, n.id, t.value); if (x) d.item = x.id; });
      else if (prop === 'kind' && l) this.change(() => { l.kind = t.value; });
      else if (prop === 'label' && l) this.change(() => { l.label = t.value.slice(0, 60); });
    };
    window.setTimeout(apply, 0);
  }
  private onInput(e: Event): void {
    const t = e.target as HTMLInputElement; const p = this.doc?.pick;
    if (p && t.dataset.dgFilter !== undefined) { p.filter = t.value; const at = t.selectionStart; this.draw(); const next = this.element.querySelector<HTMLInputElement>('[data-dg-filter]'); next?.focus(); next?.setSelectionRange(at, at); }
  }
  private onKey(e: KeyboardEvent): void {
    const d = this.doc; if (!d) return;
    if ((e.target as Element).closest('input, textarea, select')) { if (e.key === 'Enter' && (e.target as Element).tagName === 'INPUT') (e.target as HTMLInputElement).blur(); return; }
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    const n = this.current()?.nodes.find((x) => x.id === d.item);
    if (mod && key === 'z') this.travel(e.shiftKey ? 'redo' : 'undo');
    else if (mod && key === 'y') this.travel('redo');
    else if (mod && key === 'c' && n) this.clipboard = JSON.parse(JSON.stringify(n)) as DNode;
    else if (mod && key === 'v') this.paste();
    else if (key === 'delete' || key === 'backspace') this.remove();
    else if (key === 'escape') { d.item = ''; this.draw(); }
    else if (n && key.startsWith('arrow')) this.change(() => { n.x += key === 'arrowleft' ? -10 : key === 'arrowright' ? 10 : 0; n.y += key === 'arrowup' ? -10 : key === 'arrowdown' ? 10 : 0; });
    else return;
    e.preventDefault();
  }

  /* ---------- génération depuis les fichiers ---------- */
  /** Demandé depuis l'IDE : génère tout de suite avec les fichiers évidents ; s'il n'y en a pas, la liste reste ouverte pour choisir. */
  async fromProject(kind: Kind): Promise<void> {
    const d = this.doc; if (!d) return;
    await d.loading;
    if (this.doc !== d || d.error) return;
    await this.startPick(kind);
    const p = d.pick; if (this.doc !== d || !p) return;
    if (!p.on.size) p.files.filter((f) => /(spec|fonction|feature|stor|besoin|roadmap|readme)[^/]*\.md$/i.test(f)).slice(0, 20).forEach((f) => p.on.add(f));
    if (p.on.size) await this.runPick();
    else { this.draw(); toast(false, p.files.length ? 'Choisis les fichiers à utiliser.' : `Aucun fichier utilisable dans ce dossier. ${SOURCE_HINT[kind]}`); }
  }
  private async startPick(kind: Kind): Promise<void> {
    const d = this.doc!;
    const pick: Pick = { kind, files: [], on: new Set(), filter: '', busy: true };
    d.pick = pick; d.ai = null; this.draw();
    try {
      if (!d.disk || !this.invoke) throw new Error('disponible dans l’application, sur un dossier de ton ordinateur');
      const tree = (await this.invoke('dev_tree', { path: d.root })) as { entries: { p: string; d: boolean; s: number }[] };
      pick.files = candidates(kind, tree.entries.filter((x) => !x.d && x.s < 200_000).map((x) => x.p));
      // Le code et les schémas sont cochés d'office ; les notes se choisissent.
      if (kind === 'bdd' || kind === 'classes') pick.files.slice(0, 60).forEach((f) => pick.on.add(f));
    } catch (e) { toast(false, `Lecture du dossier impossible : ${String(e)}`); }
    pick.busy = false;
    if (this.doc === d && d.pick === pick) this.draw();
  }
  private async runPick(): Promise<void> {
    const d = this.doc!, p = d.pick; if (!p || !this.invoke || !p.on.size) return;
    p.busy = true; this.draw();
    const files: { path: string; text: string }[] = []; let skipped = 0;
    for (const path of [...p.on].slice(0, 150)) {
      try { files.push({ path, text: (await this.invoke('dev_read', { root: d.root, path })) as string }); } catch { skipped++; }
    }
    p.busy = false;
    const first = files[0]?.path.split('/').pop()?.replace(/\.\w+$/, '') ?? '';
    const g = generate(p.kind, `${kindOf(p.kind).label}${files.length === 1 ? ` · ${first}` : ''}`, files);
    if (!g.nodes.length) { toast(false, `Rien trouvé dans ces fichiers. ${SOURCE_HINT[p.kind]}`); this.draw(); return; }
    this.change(() => { d.list.unshift(g); d.sel = g.id; d.item = ''; d.pick = null; });
    toast(true, `Diagramme créé : ${g.nodes.length} éléments${skipped ? ` (${skipped} fichiers illisibles ignorés)` : ''}.`);
  }

  /* ---------- export ---------- */
  private async raster(g: Diagram, type: 'image/png' | 'image/jpeg'): Promise<{ bytes: Uint8Array; w: number; h: number }> {
    const { svg, w, h } = svgFile(g);
    const img = new Image();
    await new Promise<void>((ok, ko) => { img.onload = () => ok(); img.onerror = () => ko(new Error('image impossible')); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
    const k = Math.min(2, 6000 / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const raw = atob(c.toDataURL(type, 0.94).split(',')[1]);
    return { bytes: Uint8Array.from(raw, (x) => x.charCodeAt(0)), w: c.width, h: c.height };
  }
  private async export(kind: string): Promise<void> {
    const d = this.doc!, g = this.current(); if (!g) return;
    if (!g.nodes.length) { toast(false, 'Le diagramme est vide.'); return; }
    try {
      const text = kind === 'sql' ? toSql(g) : kind === 'mmd' ? toMermaid(g) : kind === 'puml' ? toPlantUml(g) : '';
      let bytes: Uint8Array;
      if (text) bytes = new TextEncoder().encode(text);
      else if (kind === 'png') bytes = (await this.raster(g, 'image/png')).bytes;
      else { const r = await this.raster(g, 'image/jpeg'); bytes = pdfFromJpeg(r.bytes, r.w, r.h); }
      if (text) copy(text, 'Copié : tu peux le coller.');
      if (!d.disk || !this.invoke) { if (!text) toast(false, 'L’export en fichier marche dans l’application.'); return; }
      const where = (await this.invoke('diagram_export', { root: d.root, file: `${slug(g.name)}.${kind}`, data: b64(bytes) })) as string;
      toast(true, `${text ? 'Copié et enregistré' : 'Enregistré'} : ${where}`);
    } catch (e) { toast(false, `Export impossible : ${String(e)}`); }
  }
}
