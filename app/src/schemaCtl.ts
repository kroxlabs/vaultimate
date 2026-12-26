/** Pilotage de l'environnement Schématisation dans la fenêtre : monte la vue 2D ou 3D, traduit les gestes en modifications du modèle, lance les générations (notes en mémoire, code lu sur le disque). main.ts lui fournit l'espace courant et ses fonctions de rendu et d'enregistrement. */
import { addComment, addNode, AUTO, clearLayer, clearPos, edgesOf, isSType, KINDS_OF, linkIds, mergeGenerated, nodesOf, posKey, removeEdge, removeNode, setPos, snapshot, statsText, typeOf, updateEdge, updateNode, type GenSource, type Layer, type SchemaState, type SType } from './schema';
import { codeCandidates, generate } from './schemaGen';
import { layout, layout3d, NODE_H, nodeW } from './schemaLayout';
import { mount2d, type Canvas2d } from './schemaCanvas';
import { mount3d } from './scenes3d';
import type { Scene3d } from './schemaScene';
import type { SchemaCtx } from './schemaViews';

export interface SchSpace { schema: SchemaState; files: Map<string, string>; source: string; notice: string }
type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
export interface SchHost { cur(): SchSpace; layer(): Layer | undefined; render(): void; save(sp: SchSpace): void; invoke?: Invoke; canDisk(sp: SchSpace): boolean }
const HUMAN = 'Vous';

/** Notes et dossiers proposés comme sources. */
export function sourcesOf(files: Map<string, string>): { notes: string[]; folders: string[] } {
  const notes = [...files.keys()].filter((p) => /\.md$/i.test(p)).sort();
  const folders = new Set<string>(); for (const p of notes) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/')); }
  return { notes, folders: [...folders].sort() };
}
/** Modèle prêt à dessiner pour une couche : nœuds, liens, positions (calculées, ou posées à la main). */
export function modelOf(s: SchemaState, layer: Layer): { type: SType; nodes: ReturnType<typeof nodesOf>; edges: ReturnType<typeof edgesOf>; lay: ReturnType<typeof layout>; sig: string } {
  const type = typeOf(s, layer), nodes = nodesOf(s, layer), edges = edgesOf(s, layer), k = posKey(layer, type);
  const fixed = new Map<string, [number, number]>(); for (const n of nodes) { const p = n.pos?.[k]; if (p) fixed.set(n.id, p); }
  const lay = layout(type, nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, group: n.group, order: n.order })), edges, fixed);
  const sig = JSON.stringify([type, nodes.map((n) => [n.id, n.label, n.kind, n.by, n.group, n.order, n.comments?.length, n.pos?.[k]]), edges.map((e) => [e.id, e.from, e.to, e.label, e.by, e.comments?.length])]);
  return { type, nodes, edges, lay, sig };
}

export function schemaCtl(h: SchHost) {
  let c2: Canvas2d | null = null, c3: Scene3d | null = null, host: HTMLDivElement | null = null, key = '', mode = '', gens = 0, editNext = false;
  const S = (): SchemaState => h.cur().schema, L = (): Layer => h.layer() ?? 'etat';
  const change = (): void => { h.save(h.cur()); h.render(); };
  const hide = (): void => { c2?.dispose(); c3?.dispose(); c2 = null; c3 = null; host?.remove(); host = null; key = ''; mode = ''; };
  const select = (sel: string | null, edit = false): void => { const s = S(); if (s.ui.sel === sel && !edit) return; s.ui.sel = sel; editNext = edit; h.render(); };
  function mount(): void {
    const slot = document.getElementById('sc-canvas'); if (!slot) { hide(); return; }
    const sp = h.cur(), s = sp.schema, layer = L(), k = `${sp.source}|${layer}`;
    if (key !== k || mode !== s.ui.mode) {
      hide(); key = k; mode = s.ui.mode; host = document.createElement('div'); host.style.cssText = 'position:absolute;inset:0';
      slot.append(host);
      try {
        if (mode === '3d') c3 = mount3d(host, (sel) => select(sel));
        else c2 = mount2d(host, {
          select,
          move: (id, x, y) => { setPos(S(), id, L(), x, y); change(); },
          link: (a, b) => { const r = linkIds(S(), a, b, L(), HUMAN, Date.now()); h.cur().notice = typeof r === 'string' ? r : ''; if (typeof r !== 'string') S().ui.sel = `e:${r.id}`; change(); },
          add: (x, y) => { const s0 = S(), t = typeOf(s0, L()); let i = 1, label = 'Nouvel élément'; while (s0.nodes.some((n) => n.label.toLowerCase() === label.toLowerCase())) label = `Nouvel élément ${++i}`; const r = addNode(s0, { label, kind: KINDS_OF[t][t === 'flux' ? 1 : 0], layer: L(), by: HUMAN }, Date.now()); if (typeof r === 'string') { h.cur().notice = r; h.render(); return; } setPos(s0, r.id, L(), x - nodeW(label) / 2, y - NODE_H / 2); s0.ui.sel = `n:${r.id}`; editNext = true; change(); },
          remove: (sel) => { if (sel.startsWith('n:')) removeNode(S(), sel.slice(2), L()); else removeEdge(S(), sel.slice(2)); change(); },
        });
      } catch { slot.textContent = 'La 3D n\'est pas disponible sur cet appareil (WebGL). Repasse en 2D.'; host = null; return; }
    } else if (host && host.parentElement !== slot) slot.append(host);
    const m = modelOf(s, layer);
    if (c2) c2.set({ ...m, sel: s.ui.sel, fitKey: `${gens}` });
    if (c3) c3.set({ ...m, sel: s.ui.sel, pos: layout3d(m.type, m.nodes, m.edges, m.lay, new Set(m.nodes.filter((n) => n.pos?.[posKey(layer, m.type)]).map((n) => n.id))) });
    if (editNext) { editNext = false; const el = document.getElementById('sc-name') as HTMLInputElement | null; if (el) { el.focus(); el.select(); } }
  }
  /** Lit les fichiers source du projet sur le disque (au plus 400, 8 à la fois). */
  async function readCode(sp: SchSpace, prefix: string): Promise<{ path: string; text: string }[] | string> {
    if (!h.invoke || !h.canDisk(sp)) return 'The code is read from disk: open a real folder in the desktop app.';
    const tree = (await h.invoke('dev_tree', { path: sp.source })) as { entries: { p: string; d: boolean; s: number }[] };
    const paths = codeCandidates(tree.entries, prefix), out: { path: string; text: string }[] = [];
    for (let i = 0; i < paths.length; i += 8) {
      const got = await Promise.all(paths.slice(i, i + 8).map(async (p) => { try { return { path: p, text: (await (h.invoke as Invoke)('dev_read', { root: sp.source, path: p })) as string }; } catch { return null; } }));
      for (const g of got) if (g) out.push(g);
    }
    return out;
  }
  /** Génère et fusionne dans la couche ; renvoie un résumé (ou une erreur, isError). */
  async function run(sp: SchSpace, layer: Layer, src: GenSource, force?: SType): Promise<{ text: string; isError: boolean; fr: string }> {
    let code: { path: string; text: string }[] | undefined;
    if (src.kind === 'code') { const c = await readCode(sp, src.path); if (typeof c === 'string') return { text: c, isError: true, fr: 'Le code se lit sur le disque : ouvre un dossier réel dans l\'application de bureau.' }; code = c; }
    const g = generate(src, { files: sp.files, code }, force);
    if (typeof g === 'string') return { text: g, isError: true, fr: g.replace(/^Unknown note/, 'Note inconnue').replace(/^No note under/, 'Aucune note sous').replace(/^No source file.*$/, 'Aucun fichier source (ts, js, py, rs, go) trouvé.') };
    const st = mergeGenerated(sp.schema, layer, g, Date.now()); gens++;
    return { text: `${g.summary}\nMerged into layer ${layer} as ${g.type}: ${st.added} added, ${st.updated} updated, ${st.kept} kept as the user edited them, ${st.removed} removed (gone from the source), ${st.edgesAdded} links added, ${st.skipped} skipped (deleted by the user or limit reached). Generated items are marked "auto". Call schema_read to see the result.`, isError: false, fr: `${statsText(st)}.` };
  }
  async function uiGenerate(src: GenSource, force?: SType): Promise<void> {
    const sp = h.cur(), s = sp.schema, layer = L(); if (s.ui.busy) return;
    s.ui.busy = true; s.ui.msg = src.kind === 'code' ? 'Lecture des fichiers source…' : ''; h.render();
    try { const r = await run(sp, layer, src, force); s.ui.msg = r.fr; if (!r.isError) { s.ui.sel = null; h.save(sp); } }
    catch (e) { s.ui.msg = `Génération impossible : ${String(e)}`; }
    s.ui.busy = false; if (sp === h.cur()) h.render();
  }
  function act(v: string): void {
    const s = S(), layer = L(), [a, b] = v.split(':');
    if (a !== 'clear' && s.ui.clr) s.ui.clr = false;
    if (a === 'mode' && (b === '2d' || b === '3d')) { s.ui.mode = b; h.render(); return; }
    if (a === 'type' && isSType(b)) { s.types[layer] = b; change(); return; }
    if (a === 'src' && (b === 'note' || b === 'folder' || b === 'code')) { if (s.ui.gen !== b) { s.ui.gen = b; s.ui.genPath = ''; } h.render(); return; }
    if (a === 'gen' && (b === 'note' || b === 'folder' || b === 'code')) { const path = v.split(':').slice(2).join(':'); S().ui.gen = b; S().ui.genPath = path; void uiGenerate({ kind: b, path }); return; }
    if (a === 'regen') { const src = s.src[layer]; if (src) void uiGenerate(src, typeOf(s, layer)); return; }
    if (a === 'seen') { s.baseline = snapshot(s, Date.now(), HUMAN); change(); return; }
    if (a === 'relayout') { clearPos(s, layer); change(); return; }
    if (a === 'clear') {
      if (!s.ui.clr) { s.ui.clr = true; s.ui.msg = 'Effacer cette couche retire tous ses éléments et ses liens. Clique encore sur « effacer la couche » pour confirmer.'; h.render(); return; }
      const r = clearLayer(s, layer); s.ui.msg = `Couche effacée : ${r.nodes} élément(s), ${r.edges} lien(s).`; change(); return;
    }
    if (a === 'desel') { select(null); }
  }
  function submit(f: HTMLFormElement): void {
    const fd = new FormData(f), sp = h.cur(), s = sp.schema, kind = f.dataset.scForm, str = (k: string): string => String(fd.get(k) ?? '');
    if (kind === 'gen') { const t = str('type'); s.ui.genPath = str('path').trim(); s.ui.genType = isSType(t) ? t : 'auto'; void uiGenerate({ kind: s.ui.gen, path: s.ui.genPath }, isSType(t) ? t : undefined); return; }
    let r: unknown = null;
    if (kind === 'node') { const o = str('order'); r = updateNode(s, f.dataset.id ?? '', { label: str('label'), kind: str('kind'), group: str('group'), note: str('note'), ...(o !== '' && fd.has('order') ? { order: Number(o) } : {}) }, HUMAN); }
    else if (kind === 'edge') r = updateEdge(s, f.dataset.id ?? '', { from: str('from'), to: str('to'), label: str('label') }, HUMAN);
    else if (kind === 'cmt') r = addComment(s, f.dataset.target ?? '', str('text'), HUMAN, Date.now());
    sp.notice = typeof r === 'string' ? r : ''; if (typeof r === 'string') h.render(); else change();
  }
  return { mount, hide, act, submit, run, ctx: (sp: SchSpace): SchemaCtx => ({ ...sourcesOf(sp.files), canCode: !!h.invoke && h.canDisk(sp) }), AUTO };
}
