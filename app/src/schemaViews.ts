/** Vues du plugin Schématisation : barre (type, 2D/3D), zone de dessin (montée ailleurs dans #sc-canvas), détail de la sélection, génération, changements à transmettre à l'agent, écart état actuel / objectif. Pur : données → HTML. */
import { locale, t as tr } from './i18n';
import { AUTO, behind, contentOf, gap, KINDS_OF, LAYER_LABEL, nodesOf, openAt, pathOf, STYPE_LABEL, viewOf, STYPES, typeOf, type Layer, type SchemaState, type SComment, type SType } from './schema';
import { diff, diffCount } from './schemaDiff';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const clock = (t: number): string => (t ? new Date(t).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const who = (by: string): string => (by === 'Vous' ? 'toi' : by === AUTO ? 'la génération automatique' : `l'agent ${by}`);
const SRC_LABEL = { note: 'Une note', folder: 'Un dossier de notes', code: 'Le code du projet' } as const;
const TYPE_HINT: Record<SType, string> = { flux: 'de gauche à droite, une colonne par étape', archi: 'de haut en bas : points d\'entrée en haut, fondations en bas', carte: 'un amas par groupe, le plus relié au centre', sequence: 'un couloir par acteur, le temps de gauche à droite' };
export interface SchemaCtx { notes: string[]; folders: string[]; canCode: boolean }

function thread(cs: SComment[] | undefined, target: string): string {
  const list = (cs ?? []).map((c) => `<div class="sc-c${c.by === 'Vous' ? '' : ' ag'}"><span class="cap">${esc(c.by === 'Vous' ? 'Vous' : c.by)} · ${clock(c.at)}</span><div>${esc(c.text)}</div></div>`).join('');
  return `<div class="cap">Commentaires pour l'agent${cs?.length ? ` · ${cs.length}` : ''}</div>${list}<form class="tform" data-sc-form="cmt" data-target="${esc(target)}"><input name="text" placeholder="Ex. : j'imagine que ça passe par là" aria-label="Commentaire" maxlength="500" required style="flex:1;min-width:180px"><button class="btn" type="submit">Commenter</button></form>`;
}
function inspector(s: SchemaState, layer: Layer, type: SType): string {
  const sel = s.ui.sel, at = openAt(s, layer), nodes = viewOf(s, layer, at).nodes;
  if (sel?.startsWith('n:')) {
    const n = s.nodes.find((x) => x.id === sel.slice(2));
    if (n) {
      const all = nodesOf(s, layer), content = contentOf(s, layer, n.id), no = new Set([n.id, ...content.map((x) => x.id)]), places = all.filter((x) => !no.has(x.id)).map((x) => ({ id: x.id, text: pathOf(s, layer, x.id).map((p) => p.label).join(' › ') })).sort((a, b) => a.text.localeCompare(b.text, 'fr')).slice(0, 400);
      const kinds = [...new Set([...KINDS_OF[type], n.kind])];
      return `<div class="panel sc-insp"><div class="cap">Élément sélectionné · ajouté par ${esc(who(n.by))}${n.edited ? ' · modifié par toi (protégé des régénérations)' : ''}</div>
        <form class="sc-grid" data-sc-form="node" data-id="${esc(n.id)}"><label>Nom<input id="sc-name" name="label" value="${esc(n.label)}" maxlength="80" required></label><label>Sorte<select name="kind">${kinds.map((k) => `<option value="${esc(k)}"${k === n.kind ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
        <label>${type === 'sequence' ? 'Couloir (acteur)' : 'Groupe'}<input name="group" value="${esc(n.group ?? '')}" maxlength="80"></label>${type === 'sequence' ? `<label>Ordre dans le temps<input name="order" type="number" step="1" value="${typeof n.order === 'number' ? n.order : ''}"></label>` : ''}<label class="wide">Rangé dans<select name="inside"><option value="">Premier niveau</option>${places.map((p) => `<option value="${esc(p.id)}"${p.id === n.inside ? ' selected' : ''}>${esc(p.text)}</option>`).join('')}</select></label><label class="wide">Note<input name="note" value="${esc(n.note)}" maxlength="300"></label>
        <div class="btns wide"><button class="btn fill" type="submit">Enregistrer</button><button class="btn" type="button" data-sc="open:${esc(n.id)}">${content.length ? `Ouvrir · ${content.length} dedans` : 'Ouvrir et remplir'}</button><button class="btn" type="button" data-node-del="${esc(n.id)}">${content.length ? `Retirer avec son contenu (${content.length})` : 'Retirer de la couche'}</button><button class="btn" type="button" data-sc="desel">Fermer</button></div></form>
        ${thread(n.comments, `n:${n.id}`)}</div>`;
    }
  }
  if (sel?.startsWith('e:~')) {
    const list = behind(s, layer, sel.slice(2)), name = (id: string): string => s.nodes.find((n) => n.id === id)?.label ?? '?';
    if (list.length) return `<div class="panel sc-insp"><div class="cap">${list.length} lien${list.length > 1 ? 's' : ''} entre les contenus de ces deux cases</div>${list.slice(0, 30).map((e) => `<div class="row"><span>${esc(name(e.from))} → ${esc(name(e.to))}${e.label ? ` · ${esc(e.label)}` : ''}</span></div>`).join('')}${list.length > 30 ? `<div class="cap">… et ${list.length - 30} de plus</div>` : ''}<div class="btns"><button class="btn" type="button" data-sc="desel">Fermer</button></div></div>`;
  }
  if (sel?.startsWith('e:')) {
    const e = s.edges.find((x) => x.id === sel.slice(2));
    if (e) {
      const opt = (cur: string): string => nodes.map((n) => `<option value="${esc(n.id)}"${n.id === cur ? ' selected' : ''}>${esc(n.label)}</option>`).join('');
      return `<div class="panel sc-insp"><div class="cap">Lien sélectionné · ajouté par ${esc(who(e.by))}</div>
        <form class="sc-grid" data-sc-form="edge" data-id="${esc(e.id)}"><label>De<select name="from">${opt(e.from)}</select></label><label>Vers<select name="to">${opt(e.to)}</select></label><label class="wide">Nom du lien<input name="label" value="${esc(e.label)}" maxlength="60"></label>
        <div class="btns wide"><button class="btn fill" type="submit">Enregistrer</button><button class="btn" type="button" data-edge-del="${esc(e.id)}">Supprimer le lien</button><button class="btn" type="button" data-sc="desel">Fermer</button></div></form>
        ${thread(e.comments, `e:${e.id}`)}</div>`;
    }
  }
  const opts = nodes.map((n) => `<option>${esc(n.label)}</option>`).join('');
  return `<div class="panel"><div class="cap">Ajouter à la main</div>
    <form class="tform" data-sn-form="${layer}" data-inside="${esc(at)}"><input name="label" placeholder="Nouvel élément…" aria-label="Nom" maxlength="80" required style="flex:1;min-width:160px"><select name="kind" aria-label="Sorte">${KINDS_OF[type].map((k) => `<option value="${k}">${k}</option>`).join('')}</select><button class="btn fill" type="submit">Ajouter</button></form>
    <form class="tform" data-se-form="${layer}"><select name="from" aria-label="De">${opts}</select><select name="to" aria-label="Vers">${opts}</select><input name="label" placeholder="Nom du lien (facultatif)" aria-label="Lien" maxlength="60" style="flex:1;min-width:120px"><button class="btn fill" type="submit"${nodes.length < 2 ? ' disabled' : ''}>Relier</button></form>
    <div class="cap" style="text-transform:none;letter-spacing:.02em">Clique un élément ou un lien du schéma pour le renommer, le relier ailleurs ou le commenter.</div></div>`;
}
function genPanel(s: SchemaState, layer: Layer, ctx: SchemaCtx): string {
  const u = s.ui, src = s.src[layer];
  const list = u.gen === 'note' ? ctx.notes : u.gen === 'folder' ? ctx.folders : [];
  const ph = u.gen === 'note' ? 'Chemin de la note (ex. process/commande.md)' : u.gen === 'folder' ? 'Dossier (vide = tout l\'espace)' : 'Sous-dossier (vide = tout le projet)';
  const off = u.gen === 'code' && !ctx.canCode;
  return `<div class="panel"><div class="cap">Générer un premier jet · sans IA</div>
    <div class="seg sc-src" role="group" aria-label="Source">${(['note', 'folder', 'code'] as const).map((k) => `<button type="button" data-sc="src:${k}" aria-pressed="${u.gen === k}">${tr(SRC_LABEL[k]).toUpperCase()}</button>`).join('')}</div>
    <form class="tform" data-sc-form="gen"><input name="path" list="sc-paths" value="${esc(u.genPath)}" placeholder="${esc(ph)}" aria-label="Source" ${u.gen === 'note' ? 'required' : ''} style="flex:1;min-width:200px"><datalist id="sc-paths">${list.slice(0, 400).map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
      <select name="type" aria-label="Type">${['auto', ...STYPES].map((t) => `<option value="${t}"${u.genType === t ? ' selected' : ''}>${t === 'auto' ? 'Type : deviné' : STYPE_LABEL[t as SType]}</option>`).join('')}</select>
      <button class="btn fill" type="submit"${u.busy || off ? ' disabled' : ''}>${u.busy ? 'Analyse…' : 'Générer'}</button></form>
    ${list.length || u.gen !== 'code' ? `<div class="sc-pick">${(u.genPath.trim() ? list.filter((p) => p.toLowerCase().includes(u.genPath.trim().toLowerCase())) : list).slice(0, 10).map((p) => `<button type="button" class="sc-pk" data-sc="gen:${u.gen}:${esc(p)}"${u.busy ? ' disabled' : ''}><span>${esc(p || '(tout l\'espace)')}</span><i>Schématiser →</i></button>`).join('') || '<div class="cap">Aucune correspondance : tape pour filtrer.</div>'}</div>` : ''}
    ${off ? '<div class="cap" style="text-transform:none">Le code se lit sur le disque : ouvre un dossier réel dans l\'application de bureau.</div>' : ''}
    ${src ? `<div class="row"><span style="font-size:13px">Source actuelle : ${esc(SRC_LABEL[src.kind].toLowerCase())} ${esc(src.path || '(tout)')}</span><button class="btn" data-sc="regen"${u.busy ? ' disabled' : ''} style="min-height:34px;padding:0 12px;font-size:11px">Regénérer</button></div>` : ''}
    ${u.msg ? `<div style="font-size:13px;color:var(--soft)">${esc(u.msg)}</div>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.02em">Depuis une note, un dossier ou du code. Régénérer garde tes modifications.</div></div>`;
}
function diffPanel(s: SchemaState, layer: Layer): string {
  const d = diff(s, layer), n = diffCount(d), b = s.baseline;
  const items: string[] = [
    ...d.comments.map((c) => `<span class="sc-tag hot">Commentaire</span> ${esc(c.on)} : « ${esc(c.text)} »`),
    ...d.added.map((x) => `<span class="sc-tag">Ajout</span> ${esc(x.label)}${x.by !== 'Vous' ? ` <span class="cap">(${esc(x.by)})</span>` : ''}`),
    ...d.removed.map((x) => `<span class="sc-tag hot">Retrait</span> ${esc(x.label)}`),
    ...d.renamed.map((x) => `<span class="sc-tag">Renommé</span> ${esc(x.from)} → ${esc(x.to)}`),
    ...d.retyped.map((x) => `<span class="sc-tag">Sorte</span> ${esc(x.label)} : ${esc(x.from)} → ${esc(x.to)}`),
    ...d.regrouped.map((x) => `<span class="sc-tag">Groupe</span> ${esc(x.label)} : ${esc(x.from || '—')} → ${esc(x.to || '—')}`),
    ...d.edgesAdded.map((x) => `<span class="sc-tag">Lien +</span> ${esc(x.text)}`),
    ...d.edgesRemoved.map((x) => `<span class="sc-tag hot">Lien −</span> ${esc(x.text)}`),
    ...d.relinked.map((x) => `<span class="sc-tag">Lien déplacé</span> ${esc(x.before)} ⇒ ${esc(x.after)}`),
  ];
  return `<div class="panel"><div class="cap">Tes changements pour l'agent · ${n}</div>
    <div class="cap" style="text-transform:none;letter-spacing:.02em">${b ? `Depuis ${b.by === AUTO ? 'la génération' : `la dernière lecture par ${esc(b.by)}`} (${clock(b.at)}).` : 'Aucun point de référence encore : tout compte comme nouveau.'} L'agent les reçoit avec schema_diff ; ta version fait foi.</div>
    ${items.length ? `<div class="sc-diff">${items.slice(0, 14).map((x) => `<div>${x}</div>`).join('')}${items.length > 14 ? `<div class="cap">… et ${items.length - 14} de plus</div>` : ''}</div>` : '<div style="font-size:13px;color:var(--soft)">Rien de neuf depuis ce point.</div>'}
    ${n ? '<button class="btn" data-sc="seen" style="min-height:34px;padding:0 12px;font-size:11px;align-self:flex-start">Repartir de l\'état actuel</button>' : ''}</div>`;
}

/** Où l'on est dans la carte : chaque étage est un bouton, et ce qui relie la case au reste. */
function crumbs(s: SchemaState, layer: Layer): string {
  const at = openAt(s, layer); if (!at) return '';
  const path = pathOf(s, layer, at), up = path.length > 1 ? path[path.length - 2]!.id : '', v = viewOf(s, layer, at), name = (id: string): string => s.nodes.find((n) => n.id === id)?.label ?? '?';
  const side = (to: boolean): string => { const l = [...new Set(v.out.filter((o) => o.to === to).map((o) => name(o.other)))]; return l.length ? `<span>${to ? 'Utilise' : 'Utilisé par'} : ${esc(l.slice(0, 5).join(', '))}${l.length > 5 ? ` et ${l.length - 5} de plus` : ''}</span>` : ''; };
  return `<nav class="sc-path" aria-label="Où tu es dans la carte"><button type="button" class="btn" data-sc="open:${esc(up)}">Retour</button><button type="button" class="sc-step" data-sc="open:">Carte entière</button>${path.map((n, i) => `<i aria-hidden="true">›</i>${i === path.length - 1 ? `<b aria-current="page">${esc(n.label)}</b>` : `<button type="button" class="sc-step" data-sc="open:${esc(n.id)}">${esc(n.label)}</button>`}`).join('')}</nav>${v.out.length ? `<div class="sc-out">${side(true)}${side(false)}</div>` : ''}`;
}

export function schemaView(s: SchemaState, layer: Layer, notice: string, ctx: SchemaCtx = { notes: [], folders: [], canCode: false }): string {
  const type = typeOf(s, layer), g = layer === 'objectif' ? gap(s) : null;
  const list = (t: string, a: string[], bad = false): string => (a.length ? `<div class="cap${bad ? ' flag' : ''}" style="margin-top:6px">${t} · ${a.length}</div>${a.slice(0, 12).map((x) => `<div class="row"><span>${esc(x)}</span></div>`).join('')}` : '');
  const sub = layer === 'etat' ? 'Ce qui existe aujourd\'hui' : layer === 'objectif' ? 'Ce qu\'on veut atteindre' : 'Comment les choses circulent';
  const n = nodesOf(s, layer).length, e = s.edges.filter((x) => x.layer === layer).length;
  return `<div class="cmd sch${s.ui.mode === '3d' ? ' x3d' : ''}"><div class="fhead"><div><div class="cap">Schématisation · ${sub}</div><div class="h1" style="font-size:34px">${LAYER_LABEL[layer]}</div></div>
      <div class="seg" role="group" aria-label="Vue" style="margin:0"><button data-sc="mode:2d" aria-pressed="${s.ui.mode === '2d'}">2D</button><button data-sc="mode:3d" aria-pressed="${s.ui.mode === '3d'}">3D</button></div></div>
    ${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="sc-types" role="group" aria-label="Type de schéma">${STYPES.map((t) => `<button data-sc="type:${t}" aria-pressed="${t === type}">${esc(STYPE_LABEL[t])}</button>`).join('')}<span class="cap sc-hint">${esc(TYPE_HINT[type])} · ${n} élément${n > 1 ? 's' : ''}, ${e} lien${e > 1 ? 's' : ''}</span></div>
    ${crumbs(s, layer)}
    <div class="panel" style="padding:0"><div id="sc-canvas" class="sc-canvas"></div></div>
    <div class="cap sc-help">${s.ui.mode === '2d' ? 'Glisser le fond : déplacer la vue · molette : zoom · glisser un élément : le placer · poignée orange (ou Maj + glisser) : relier · double-clic sur une case : l\'ouvrir · double-clic dans le vide : ajouter · Suppr : retirer' : 'Glisser : tourner · molette : zoom · clic sur un élément : zoom et détail · double-clic dans le vide : tout voir'}${s.ui.mode === '2d' ? ' · <button class="sc-lnk" data-sc="relayout">réorganiser</button>' : ''} · <button class="sc-lnk${s.ui.clr ? ' hot' : ''}" data-sc="clear">${s.ui.clr ? 'confirmer : effacer la couche' : 'effacer la couche'}</button></div>
    <div class="cgrid" style="align-items:start">${inspector(s, layer, type)}<div style="display:flex;flex-direction:column;gap:18px;min-width:0">${genPanel(s, layer, ctx)}${diffPanel(s, layer)}</div></div>
    ${g ? `<div class="panel"><div class="cap">Écart avec l'état actuel</div>${g.addNodes.length + g.dropNodes.length + g.addEdges.length + g.dropEdges.length ? list('À créer', [...g.addNodes, ...g.addEdges]) + list('À retirer', [...g.dropNodes, ...g.dropEdges], true) : '<div class="cap">Aucun écart : l\'objectif est atteint, ou l\'un des deux schémas est vide.</div>'}</div>` : ''}
    ${layer === 'objectif' ? `<button class="btn" data-sn-copy>Copier l'état actuel comme point de départ</button>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.03em">Trait plein : toi · gris : généré · pointillé : agent · orange : commentaire.</div></div>`;
}
