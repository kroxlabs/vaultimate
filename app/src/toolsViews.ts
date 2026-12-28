/** Vues du plugin Outils : visualisation de données et modèles (templates). */
import { locale } from './i18n';
import { banLabel } from './bans';
import { daList, type Da } from './da';
import { bars, isNumeric, stats, VISU_EXT, type VisuState } from './visu';
import { renderTemplate, varsOf, type TemplateState } from './templates';
import type { Entry } from './dev';
import { allElements, allTags, filterElements, groupElements, ORIGINS, originLabel, TYPES, typeLabel, type Element, type ElementState, type Enter, type TexteSpec, type TransSpec, type VerreSpec } from './elements';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const f = (n: number): string => (Math.abs(n) >= 1000 ? n.toLocaleString(locale(), { maximumFractionDigits: 0 }) : n.toLocaleString(locale(), { maximumFractionDigits: 2 }));
const head = (cap: string, title: string): string => `<div class="fhead"><div><div class="cap">${cap}</div><div class="h1" style="font-size:34px">${title}</div></div></div>`;

export function visuView(v: VisuState, entries: Entry[] | null, canDisk: boolean, notice: string): string {
  if (!canDisk) return `<div class="cmd">${head('Outils · visualisation', 'Visualisation')}<div class="empty">Disponible pour un espace qui est un dossier sur disque (pas la démonstration).</div></div>`;
  const files = (entries ?? []).filter((e) => !e.d && VISU_EXT.test(e.p)).slice(0, 80);
  const list = files.length ? files.map((e) => `<button class="chip" data-visu-file="${esc(e.p)}" aria-pressed="${v.file === e.p}">${esc(e.p)}</button>`).join('') : `<div class="empty" style="padding:0">${entries ? 'Aucun fichier CSV, TSV ou JSON dans cet espace.' : 'Lecture du dossier…'}</div>`;
  const t = v.table;
  let body = v.loading ? '<div class="cap">Lecture…</div>' : v.error ? `<div class="err"><i class="adot"></i>${esc(v.error)}</div>` : '';
  if (t && !v.loading && !v.error) {
    if (!t.cols.length) body = '<div class="empty">Ce fichier ne contient pas de tableau lisible (JSON : tableau d\'objets attendu).</div>';
    else {
      const nums = t.cols.map((_, i) => i).filter((i) => isNumeric(t, i));
      const y = nums.includes(v.y) ? v.y : nums[0] ?? -1, x = Math.min(v.x, t.cols.length - 1);
      const sel = (name: string, cur: number, ids: number[]): string => `<select data-visu-axis="${name}" aria-label="${name === 'x' ? 'Étiquettes' : 'Valeurs'}">${ids.map((i) => `<option value="${i}"${i === cur ? ' selected' : ''}>${esc(t.cols[i])}</option>`).join('')}</select>`;
      const st = y >= 0 ? stats(t, y) : null, b = y >= 0 ? bars(t, x, y) : [];
      const max = Math.max(1e-9, ...b.map((r) => Math.abs(r.v)));
      const chart = b.length ? `<div class="bars">${b.map((r) => `<div class="bar"><span class="bl" title="${esc(r.label)}">${esc(r.label.slice(0, 22))}</span><i style="width:${Math.max(1, Math.round(Math.abs(r.v) / max * 100))}%"></i><span class="mono">${f(r.v)}</span></div>`).join('')}</div>` : '';
      body = `<div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))"><div class="kpi"><div class="cap">Lignes</div><div class="kn mono">${f(t.rows.length)}</div><div class="cap ks">${t.truncated ? 'tronqué (2000 max)' : 'toutes lues'}</div></div><div class="kpi"><div class="cap">Colonnes</div><div class="kn mono">${t.cols.length}</div><div class="cap ks">${nums.length} numériques</div></div>${st ? `<div class="kpi"><div class="cap">Somme</div><div class="kn mono">${f(st.sum)}</div><div class="cap ks">moyenne ${f(st.mean)}</div></div><div class="kpi"><div class="cap">Min / max</div><div class="kn mono" style="font-size:22px">${f(st.min)} / ${f(st.max)}</div><div class="cap ks">${esc(t.cols[y])}</div></div>` : ''}</div>
        ${y >= 0 ? `<div class="tform"><span class="cap" style="align-self:center">Étiquettes</span>${sel('x', x, t.cols.map((_, i) => i))}<span class="cap" style="align-self:center">Valeurs</span>${sel('y', y, nums)}</div><div class="panel">${chart || '<div class="cap">Aucune valeur numérique à tracer.</div>'}</div>` : '<div class="cap">Aucune colonne numérique : pas de graphique, tableau seulement.</div>'}
        <div class="panel" style="overflow:auto"><table class="tbl"><thead><tr>${t.cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.slice(0, 40).map((r) => `<tr>${r.map((c) => `<td>${esc(c.slice(0, 60))}</td>`).join('')}</tr>`).join('')}</tbody></table>${t.rows.length > 40 ? `<div class="cap" style="margin-top:8px">40 premières lignes sur ${f(t.rows.length)}</div>` : ''}</div>`;
    }
  }
  return `<div class="cmd">${head('Outils · visualisation', 'Visualisation de données')}${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}<div class="chips" style="padding:0">${list}</div>${body}
    <div class="cap" style="text-transform:none;letter-spacing:.03em">Lecture seule. Les fichiers secrets (.env, clés) ne sont pas lisibles.</div></div>`;
}

export function templatesView(s: TemplateState, notice: string): string {
  const cur = s.items.find((t) => t.id === s.sel) ?? null;
  const vars = cur ? varsOf(cur.body) : [];
  const out = cur ? renderTemplate(cur.body, s.values) : null;
  const items = s.items.map((t) => `<div class="row"><button class="chip" data-tpl-sel="${esc(t.id)}" aria-pressed="${s.sel === t.id}">${esc(t.name)}</button><span class="cap" style="text-transform:none">${t.by !== 'Vous' ? '<i class="gdot"></i>' + esc(t.by) : ''}</span><button class="mv" data-tpl-del="${esc(t.id)}" aria-label="Supprimer" title="Supprimer">×</button></div>`).join('');
  return `<div class="cmd">${head('Outils · modèles', 'Templates')}${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="cgrid"><div class="panel"><div class="cap">Modèles · ${s.items.length}</div>${items || '<div class="cap">Aucun modèle. Crées-en un ci-contre, ou laisse un agent le faire (template_save).</div>'}</div>
    <form class="panel" data-tpl-form style="display:flex;flex-direction:column;gap:8px"><div class="cap">Nouveau modèle · variables entre {{doubles accolades}}</div><input name="name" placeholder="Nom (ex. Compte rendu)" aria-label="Nom" maxlength="80" required class="inp"><textarea name="body" rows="6" placeholder="Bonjour {{client}},&#10;Voici le point du {{date}}…" aria-label="Contenu" class="inp" required></textarea><button class="btn fill" type="submit">Enregistrer</button></form></div>
    ${cur && out ? `<div class="panel"><div class="cap">Remplir « ${esc(cur.name)} »</div>${vars.length ? `<div class="tform">${vars.map((v) => `<input data-tpl-val="${esc(v)}" placeholder="${esc(v)}" aria-label="${esc(v)}" value="${esc(s.values[v] ?? '')}">`).join('')}</div>` : '<div class="cap">Ce modèle n\'a pas de variable.</div>'}
      <pre class="out" id="tplout">${esc(out.text)}</pre>${out.missing.length ? `<div class="cap flag">Valeurs manquantes : ${out.missing.map(esc).join(', ')}</div>` : ''}<button class="btn" data-tpl-copy>Copier le résultat</button></div>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.03em">Les agents utilisent tes modèles et en proposent, sans remplacer les tiens.</div></div>`;
}

import { duration, exportCuts, timecode, total, type MontageState } from './montage';
export function montageView(m: MontageState, entries: Entry[] | null, notice: string): string {
  const media = (entries ?? []).filter((e) => !e.d && /\.(mp4|mov|mkv|webm|avi|wav|mp3|flac|png|jpe?g)$/i.test(e.p)).slice(0, 100);
  const sum = total(m.cuts) || 1;
  const strip = m.cuts.length ? `<div class="tlstrip">${m.cuts.map((c) => `<i class="${c.status === 'proposé' ? 'prop' : ''}" style="flex:${Math.max(1, Math.round(duration(c) / sum * 1000))}" title="${esc(c.src)} ${timecode(c.start)}-${timecode(c.end)}"></i>`).join('')}</div>` : '';
  const rows = m.cuts.map((c, i) => `<div class="cut${c.status === 'proposé' ? ' prop' : ''}" draggable="true" data-drag="cut|${esc(c.id)}" data-drop="cut|${esc(c.id)}"><span class="mono">${String(i + 1).padStart(2, '0')}</span><div style="min-width:0"><div class="tt">${esc(c.label || c.src)}</div><div class="cap" style="text-transform:none;letter-spacing:.03em">${esc(c.src)}${c.by !== 'Vous' ? ' · <i class="gdot"></i>' + esc(c.by) : ''} · ${c.status}</div></div>
    <input data-cut-t="${esc(c.id)}|start" value="${timecode(c.start)}" aria-label="Début" class="tc"><input data-cut-t="${esc(c.id)}|end" value="${timecode(c.end)}" aria-label="Fin" class="tc"><span class="mono">${timecode(duration(c))}</span>
    <span class="tb">${c.status === 'proposé' ? `<button class="mv" data-cut-ok="${esc(c.id)}" title="Valider" aria-label="Valider">✓</button>` : ''}<button class="mv" data-cut-mv="${esc(c.id)}|-1" aria-label="Monter" title="Monter">↑</button><button class="mv" data-cut-mv="${esc(c.id)}|1" aria-label="Descendre" title="Descendre">↓</button><button class="mv" data-cut-del="${esc(c.id)}" aria-label="Supprimer" title="Supprimer">×</button></span></div>`).join('');
  const nProp = m.cuts.filter((c) => c.status === 'proposé').length;
  return `<div class="cmd">${head('Outils · montage', 'Montage : proposition et retouche')}${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div class="kpi"><div class="cap">Coupes</div><div class="kn mono">${m.cuts.length}</div><div class="cap ks">${m.cuts.length - nProp} validées</div></div><div class="kpi${nProp ? ' bad' : ''}"><div class="cap">À relire</div><div class="kn mono">${nProp}</div><div class="cap ks">proposées par un agent</div></div><div class="kpi"><div class="cap">Durée</div><div class="kn mono" style="font-size:24px">${timecode(total(m.cuts))}</div><div class="cap ks">toutes coupes</div></div></div>
    ${strip}<div class="panel">${rows || '<div class="cap">Aucune coupe. Ajoutes-en ci-dessous, ou laisse un agent proposer un montage (montage_propose).</div>'}${nProp ? '<button class="btn" data-cut-ok="all" style="margin-top:10px">Tout valider</button>' : ''}</div>
    <form class="tform" data-cut-form><input name="src" list="media" placeholder="Fichier source" aria-label="Source" required><datalist id="media">${media.map((e) => `<option value="${esc(e.p)}">`).join('')}</datalist><input name="start" placeholder="Début 0:00" aria-label="Début" style="max-width:120px" required><input name="end" placeholder="Fin 0:10" aria-label="Fin" style="max-width:120px" required><input name="label" placeholder="Nom (facultatif)" aria-label="Nom" maxlength="80"><button class="btn fill" type="submit">Ajouter</button></form>
    ${m.cuts.some((c) => c.status === 'validé') ? `<div class="panel"><div class="cap">Liste de coupes validées</div><pre class="out" id="cutout">${esc(exportCuts(m.cuts))}</pre><button class="btn" data-cut-copy>Copier la liste</button></div>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.03em">Les propositions d’un agent restent en pointillé jusqu’à ton accord.</div></div>`;
}

/* ---------- éléments du Studio : bibliothèque triée ---------- */
/** Liste groupée par type puis catégorie (se redessine seule à la frappe de la recherche). */
export function elementsListView(s: ElementState): string {
  const shown = filterElements(allElements(s), { type: s.type, tag: s.tag, origin: s.origin, q: s.q });
  if (!shown.length) return '<div class="cap">Aucun élément ne correspond. Retire un filtre.</div>';
  return groupElements(shown).map((g) => `<div class="cap" style="margin-top:10px">${esc(g.label)} · ${g.count}</div>${g.cats.map((c) => `<div class="cap" style="text-transform:none;opacity:.7;margin:4px 0 2px">${esc(c.category)}</div>${c.items.map((e) => `<div class="row"><button class="chip" data-el-sel="${esc(e.id)}" aria-pressed="${s.sel === e.id}">${esc(e.name)}</button><span class="cap" style="text-transform:none">${e.origin === 'agent' ? '<i class="gdot"></i>créé par ' + esc(e.by) : e.origin === 'importe' ? 'importé' : e.origin === 'livre' ? 'livré' : ''}</span>${e.origin === 'livre' ? '' : `<button class="mv" data-el-del="${esc(e.id)}" aria-label="Supprimer" title="Supprimer (réservé à toi)">×</button>`}</div>`).join('')}`).join('')}`).join('');
}
const curveCss = (c: number[]): string => `cubic-bezier(${c.join(',')})`;
/** Aperçu de l'élément : le flou et le mot à mot se voient ici (CSS) ; l'export, lui, n'en rend pas encore tout. */
function elementPreview(e: Element): string {
  const fam = (n: string): string => ({ Inter: 'VA Sans', 'DM Mono': 'VA Mono', 'Bricolage Grotesque': 'VA Display' } as Record<string, string>)[n] ?? n;
  const anim = (en: Enter | undefined, txt: string, style: string): string => {
    if (!en) return `<span style="${style}">${esc(txt)}</span>`;
    const words = en.kind === 'flou-mot' ? txt.split(' ') : [txt];
    return words.map((w, i) => `<span class="el-w" style="${style};--b:${en.blur}px;--r:${en.rise}px;animation:el-in ${en.dur}s ${curveCss(en.curve)} ${(i * en.stagger).toFixed(2)}s both">${esc(w)}</span>`).join(' ');
  };
  if (e.type === 'texte' || e.type === 'animation') {
    const t = e.type === 'texte' ? (e.spec as TexteSpec) : null, en = t ? t.enter : (e.spec as Enter), st = t ? `font-family:'${fam(t.font.family)}';font-weight:${t.font.weight};color:${t.color};letter-spacing:${t.letterSpacing}em;line-height:${t.lineHeight};font-size:28px` : 'font-size:28px;color:#F4F4F2';
    return `<div class="el-pv" style="background:#0B0B0F">${anim(en, 'Une phrase qui arrive mot à mot', st)}</div>`;
  }
  if (e.type === 'verre') {
    const g = e.spec as VerreSpec;
    return `<div class="el-pv" style="background:linear-gradient(135deg,#2a2a33,#0B0B0F 60%,#3b3b46)"><span style="font-family:'${fam(g.label.font.family)}';font-weight:${g.label.font.weight};color:${g.label.color};font-size:18px;padding:12px 20px;border-radius:${g.radius}px;background:${g.fill};backdrop-filter:blur(${g.blur}px);-webkit-backdrop-filter:blur(${g.blur}px);border:${g.border.width}px solid ${g.border.color};box-shadow:0 ${g.shadow.y}px ${g.shadow.blur}px ${g.shadow.color}">Étiquette</span></div>`;
  }
  if (e.type === 'transition') {
    const t = e.spec as TransSpec, c = curveCss(t.curve);
    return `<div class="el-pv" style="background:#0B0B0F;position:relative;height:90px"><span class="el-tr" style="--b:${t.radius}px;animation:el-out ${t.dur}s ${c} .3s both;background:#F4F4F2"></span><span class="el-tr" style="--b:${t.radius}px;animation:el-in2 ${t.dur}s ${c} .3s both;background:#3a3a44"></span></div>`;
  }
  return '<div class="cap">Son : aperçu non disponible ici.</div>';
}
/** Directions artistiques : lecture seule pour l'humain (il les dicte dans le chat). */
export function daPanel(list: Da[]): string {
  const sample = (family: string | undefined, label: string): string => family ? `<span class="da-font" style="font-family:'${esc(({ Inter: 'VA Sans', 'DM Mono': 'VA Mono', 'Bricolage Grotesque': 'VA Display' } as Record<string, string>)[family] ?? family)}'">${esc(label)} : ${esc(family)}</span>` : '';
  const loud = (n: number): string => (n >= -15 ? 'réseaux sociaux' : n >= -18 ? 'un peu plus doux' : 'très doux');
  const card = (d: Da): string => `<div class="da-card"><div class="row" style="justify-content:space-between"><b>${esc(d.name)}</b><button class="mv" data-da-del="${esc(d.name)}" title="Supprimer" aria-label="Supprimer la direction ${esc(d.name)}">×</button></div>
    ${d.colors.length ? `<div class="da-colors">${d.colors.map((c) => `<i style="background:${esc(c)}" title="${esc(c)}"></i>`).join('')}</div>` : ''}
    ${sample(d.fonts.titre, 'Titres')}${sample(d.fonts.texte, 'Texte')}
    ${d.elements.length ? `<div class="cap" style="text-transform:none">Éléments : ${d.elements.map(esc).join(', ')}</div>` : ''}
    ${d.bpm || d.loudness !== undefined ? `<div class="cap" style="text-transform:none">${[d.bpm ? `Tempo ${d.bpm}` : '', d.loudness !== undefined ? `Son : ${loud(d.loudness)}` : ''].filter(Boolean).join(' · ')}</div>` : ''}
    ${d.bans.length ? `<div class="cap" style="text-transform:none">Jamais : ${d.bans.map((b) => esc(banLabel(b).toLowerCase())).join(', ')}</div>` : ''}
    ${d.notes ? `<div class="cap" style="text-transform:none">${esc(d.notes)}</div>` : ''}</div>`;
  return `<div class="panel" style="gap:8px"><div class="cap">Directions artistiques · ${list.length}</div>${list.length ? `<div class="da-grid">${list.map(card).join('')}</div>` : ''}<div class="cap" style="text-transform:none">Dis à ton IA, par exemple : « pour mon produit X, titres Bricolage, tempo calme, jamais de flash ». Elle l’écrit ici et choisit les éléments.</div></div>`;
}

export function elementsView(s: ElementState, notice: string): string {
  const all = allElements(s), cur = all.find((t) => t.id === s.sel) ?? null;
  const chips = (cur0: string, attr: string, items: readonly (readonly [string, string])[]): string => `<button class="chip" data-${attr}="" aria-pressed="${cur0 === ''}">Tous</button>${items.map(([id, l]) => `<button class="chip" data-${attr}="${esc(id)}" aria-pressed="${cur0 === id}">${esc(l)}</button>`).join('')}`;
  const tags = allTags(all).map((t) => [t, t] as const);
  const detail = cur
    ? `<div class="panel"><div class="cap">${esc(typeLabel(cur.type))} · ${esc(cur.category)} · ${esc(originLabel(cur.origin))}${cur.origin === 'agent' ? ' · créé par ' + esc(cur.by) : ''}${cur.license ? ' · licence ' + esc(cur.license) : ''}</div>
      <div class="h1" style="font-size:22px">${esc(cur.name)}</div>${elementPreview(cur)}
      <div class="btns"><button class="btn" data-el-replay="1">Rejouer l’aperçu</button></div>
      <div class="cap" style="text-transform:none">${cur.tags.length ? `Étiquettes : ${cur.tags.map(esc).join(', ')}. ` : ''}Demande à ton IA de l’utiliser dans un film : il y devient des morceaux normaux que tu modifies, déplaces ou supprimes.</div></div>`
    : '<div class="panel"><div class="cap" style="text-transform:none">Choisis un élément dans la liste pour voir son rendu.</div></div>';
  return `<div class="cmd">${head('Studio · bibliothèque', 'Éléments')}${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    ${daPanel(daList())}
    <div class="panel" style="gap:8px"><div class="cap">Type</div><div class="chips" style="padding:0">${chips(s.type, 'el-type', TYPES)}</div>
      <div class="cap">Origine</div><div class="chips" style="padding:0">${chips(s.origin, 'el-origin', ORIGINS)}</div>
      ${tags.length ? `<div class="cap">Étiquette</div><div class="chips" style="padding:0">${chips(s.tag, 'el-tag', tags)}</div>` : ''}
      <input data-el-q class="inp" placeholder="Rechercher" aria-label="Rechercher un élément" value="${esc(s.q)}"></div>
    <div class="cgrid"><div class="panel"><div class="cap">Bibliothèque · ${all.length}</div><div id="el-list">${elementsListView(s)}</div></div>${detail}</div>
    <div class="cap" style="text-transform:none;letter-spacing:.03em">Pour un nouvel élément, décris-le à ton IA dans le chat : il apparaît ici, marqué « créé par » elle, sans remplacer les tiens. Toi seul supprimes.</div></div>`;
}
