/** Vues du plugin Outils : visualisation de données et modèles (templates). */
import { locale } from './i18n';
import { banLabel } from './bans';
import { daList, type Da } from './da';
import { bars, isNumeric, stats, VISU_EXT, type VisuState } from './visu';
import { renderTemplate, varsOf, type TemplateState } from './templates';
import type { Entry } from './dev';
import { tuneLabel } from './elementStage';
import { allElements, filterElements, ORIGINS, TYPES, type Element, type ElementState, type Enter, type TexteSpec, type TransSpec, type VerreSpec } from './elements';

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
const EL_LABEL: Record<string, string> = { texte: 'Textes', animation: 'Animations de texte', transition: 'Passages', verre: 'Étiquettes et cadres', son: 'Sons' };
/** Les cartes, groupées par type : chaque aperçu est le vrai rendu, joué au survol (se redessine seule à la frappe de la recherche). */
export function elementsListView(s: ElementState): string {
  const shown = filterElements(allElements(s), { type: s.type, tag: s.tag, origin: s.origin, q: s.q });
  if (!shown.length) return '<p class="el-none">Aucun élément ne correspond. Demande-le à ton IA : elle peut le créer.</p>';
  const by = (e: Element): string => (e.origin === 'agent' ? `Créé par ${e.by}` : e.origin === 'importe' ? 'Importé' : e.origin === 'humain' ? 'À toi' : '');
  // Les tiens d'abord, puis la bibliothèque dans son ordre : le plus utile en premier.
  const order = [...shown.filter((e) => e.origin !== 'livre'), ...shown.filter((e) => e.origin === 'livre')];
  return TYPES.filter(([id]) => shown.some((e) => e.type === id)).map(([id, l]) => `<h3 class="el-h">${esc(EL_LABEL[id] ?? l)}</h3><div class="el-grid">${order.filter((e) => e.type === id).map((e) => `<button class="el-card" data-el-sel="${esc(e.id)}" aria-pressed="${s.sel === e.id}">${e.type === 'son' ? '<span class="el-son">Son</span>' : `<canvas data-el-canvas="${esc(e.id)}" aria-hidden="true"></canvas>`}<b>${esc(e.name)}</b>${by(e) ? `<small>${esc(by(e))}</small>` : ''}</button>`).join('')}</div>`).join('');
}
/** Les réglages d'un élément, en clair. Seuls ceux qui ont un effet sont montrés. */
function tuneForm(e: Element): string {
  const slide = (k: string, label: string, v: number, lo: number, hi: number, step: number): string => `<label>${label}<output data-for="${k}">${tuneLabel(k, v)}</output><input type="range" data-tune="${k}" min="${lo}" max="${hi}" step="${step}" value="${v}"></label>`;
  const tint = (k: string, label: string, v: string): string => `<label class="el-tint">${label}<input type="color" data-tune="${k}" value="${esc(v.slice(0, 7).toLowerCase())}"></label>`;
  const pace = (en: Enter | undefined): string => (en ? slide('speed', 'Durée de l’arrivée', en.dur, 0.1, 2, 0.05) + (['rideau', 'flou-mot', 'lignes'].includes(en.kind) ? slide('stagger', en.kind === 'lignes' ? 'Écart entre les lignes' : 'Écart entre les mots', en.stagger, 0, 0.6, 0.01) : '') : '');
  let body = '';
  if (e.type === 'texte') { const t = e.spec as TexteSpec; body = slide('size', 'Taille', t.size, 0.02, 0.25, 0.002) + pace(t.enter) + tint('color', 'Couleur du texte', t.color) + (t.mark ? tint('markColor', t.mark.kind === 'bloc' ? 'Couleur du bloc' : 'Couleur du trait', t.mark.color) : ''); }
  else if (e.type === 'verre') { const g = e.spec as VerreSpec; body = e.category === 'Cadres' ? '' : slide('size', 'Taille', g.label.size, 0.02, 0.15, 0.002) + pace(g.enter) + tint('color', 'Couleur du texte', g.label.color); }
  else if (e.type === 'transition') body = slide('speed', 'Durée du passage', (e.spec as TransSpec).dur, 0.1, 2, 0.05);
  if (!body) return '';
  return `<div class="el-tune" data-el-tune-form>${body}<label>Nom<input class="inp" data-tune="name" maxlength="80" value="${esc(e.origin === 'livre' ? `${e.name}, ma version` : e.name)}"></label><button class="btn fill" data-el-tune>${e.origin === 'livre' ? 'Enregistrer ma version' : 'Enregistrer'}</button></div>`;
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
  const types = TYPES.filter(([id]) => all.some((e) => e.type === id)), mine = all.some((e) => e.origin !== 'livre');
  const chip = (attr: string, id: string, label: string, on: boolean): string => `<button class="chip" data-${attr}="${esc(id)}" aria-pressed="${on}">${esc(label)}</button>`;
  const detail = cur ? `<aside class="el-detail" id="el-detail" data-el-stage>${cur.type === 'son' ? '' : `<div class="el-pv"><canvas data-el-canvas="${esc(cur.id)}" data-el-live aria-label="Aperçu de ${esc(cur.name)}"></canvas></div>`}
      <div class="el-title"><b>${esc(cur.name)}</b>${cur.type === 'son' ? '' : '<button class="btn" data-el-replay="1">Rejouer</button>'}</div>${cur.use ? `<p>${esc(cur.use)}</p>` : ''}${tuneForm(cur)}
      ${cur.origin === 'livre' ? '' : `<button class="btn" data-el-del="${esc(cur.id)}">Supprimer cet élément</button>`}</aside>` : '';
  return `<div class="cmd" id="el-page"><header class="el-top"><div><h2>Éléments</h2><p>Des textes, étiquettes et passages animés, prêts pour tes vidéos. Demande à ton IA de s’en servir, ou d’en créer un.</p></div><input data-el-q class="inp" placeholder="Rechercher" aria-label="Rechercher un élément" value="${esc(s.q)}"></header>
    ${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="chips" style="padding:0">${chip('el-type', '', 'Tous', !s.type)}${types.map(([id, l]) => chip('el-type', id, EL_LABEL[id] ?? l, s.type === id)).join('')}${mine ? ORIGINS.filter(([id]) => id !== 'livre' && all.some((e) => e.origin === id)).map(([id, l]) => chip('el-origin', s.origin === id ? '' : id, l, s.origin === id)).join('') : ''}</div>
    <div class="el-body${cur ? ' open' : ''}"><div id="el-list">${elementsListView(s)}</div>${detail}</div>
    ${daPanel(daList())}</div>`;
}
