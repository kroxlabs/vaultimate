/** Écrans des méthodes : le choix (modèles, méthodes gardées) et l'éditeur en blocs. Pur ; les gestes sont dans methodBoard.ts. */
import { pk } from './kit';
import { BLOCKS, BLOCK_ICONS, iconOf, TEMPLATES } from './methodTemplates';
import { HUMAN } from './project';
import { esc, layoutFlow, type FEdge, type FNode, type Kind } from './plugins/rapports';
import { canUndo, corrections, openRun, type Method, type MState, type Run } from './plugins/methodes';
import type { Box } from './schemaLayout';

const P = 'methodes';
export const CARD_W = 196, CARD_H = 72;
export const blockIcon = (id: string, px = 18): string => `<svg width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${BLOCK_ICONS[id] ?? BLOCK_ICONS.etape}</svg>`;

/** La place de chaque bloc : celle choisie à la main, sinon un rangement automatique, trois colonnes par ligne pour rester lisible. */
const COLS = 3, GAP_X = 46, GAP_Y = 24, BAND = 54, EDGE = 26;
export function boxesOf(nodes: FNode[], edges: FEdge[]): { boxes: Map<string, Box>; w: number; h: number } {
  const lay = layoutFlow(nodes, edges), rows = new Map<number, number>(); for (const p of lay.placed) rows.set(p.layer, Math.max(rows.get(p.layer) ?? 0, p.row + 1));
  const high = (n: number): number => n * CARD_H + (n - 1) * GAP_Y, bands: number[] = [];
  for (const [layer, n] of rows) { const b = Math.floor(layer / COLS); bands[b] = Math.max(bands[b] ?? 0, high(n)); }
  const top = (b: number): number => EDGE + bands.slice(0, b).reduce((a, h) => a + h + BAND, 0);
  const boxes = new Map(lay.placed.map((p) => {
    const n = nodes.find((x) => x.id === p.id), b = Math.floor(p.layer / COLS);
    return [p.id, { id: p.id, x: n?.x ?? EDGE + (p.layer % COLS) * (CARD_W + GAP_X), y: n?.y ?? Math.round(top(b) + (bands[b] - high(rows.get(p.layer)!)) / 2 + p.row * (CARD_H + GAP_Y)), w: CARD_W, h: CARD_H }];
  }));
  const all = [...boxes.values()];
  return { boxes, w: Math.max(CARD_W, ...all.map((b) => b.x + b.w)) + EDGE, h: Math.max(CARD_H, ...all.map((b) => b.y + b.h)) + EDGE };
}
/** Une flèche part toujours de la droite d'un bloc et arrive à la gauche du suivant, même à la ligne d'en dessous. */
export function flowPath(a: Box, b: Box): { d: string; lx: number; ly: number } {
  const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2, r = Math.round;
  if (x2 >= x1 + 8) { const m = (x1 + x2) / 2; return { d: `M${r(x1)} ${r(y1)}C${r(m)} ${r(y1)} ${r(m)} ${r(y2)} ${r(x2)} ${r(y2)}`, lx: m, ly: (y1 + y2) / 2 }; }
  const under = b.y >= a.y + a.h, over = b.y + b.h <= a.y, my = under ? (a.y + a.h + b.y) / 2 : over ? (b.y + b.h + a.y) / 2 : Math.max(a.y + a.h, b.y + b.h) + 22, mx = (x1 + x2) / 2;
  return { d: `M${r(x1)} ${r(y1)}C${r(x1 + 40)} ${r(y1)} ${r(x1 + 40)} ${r(my)} ${r(x1 - 6)} ${r(my)}L${r(x2 + 6)} ${r(my)}C${r(x2 - 40)} ${r(my)} ${r(x2 - 40)} ${r(y2)} ${r(x2)} ${r(y2)}`, lx: mx, ly: my };
}

/* ---------- choisir ---------- */
function mini(nodes: { id: string; kind: Kind; label: string }[], edges: { from: string; to: string }[]): string {
  const { boxes, w, h } = boxesOf(nodes.map((n) => ({ ...n, note: '', by: '' })), edges.map((e) => ({ ...e, label: '', by: '' })));
  const lines = edges.map((e) => { const a = boxes.get(e.from), b = boxes.get(e.to); if (!a || !b) return ''; return `<path d="${flowPath(a, b).d}" fill="none" stroke="currentColor" stroke-width="4" opacity=".45"/>`; }).join('');
  return `<svg class="mh-mini" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${lines}${nodes.map((n) => { const b = boxes.get(n.id)!; return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="18" fill="${n.kind === 'approval' ? 'var(--soft)' : n.kind === 'done' ? 'currentColor' : 'var(--bg)'}" stroke="${n.kind === 'approval' ? 'var(--soft)' : 'currentColor'}" stroke-width="5"/>`; }).join('')}</svg>`;
}
export function homeHtml(s: MState): string {
  const sorted = [...s.reports].sort((a, b) => Number(a.kept) - Number(b.kept) || b.updated - a.updated);
  const cards = sorted.map((m) => { const run = openRun(m); return `<button class="mh-card${m.kept ? '' : ' hot'}" ${pk(P, 'open', m.id)}>${mini(m.nodes, m.edges)}<b translate="no">${esc(m.title)}</b><span>${esc(m.summary || `${m.nodes.length} étapes`)}</span>${run ? `<i>En cours : ${esc(run.job)}</i>` : m.kept ? '' : `<i>Proposée par ${esc(m.by)}, à approuver</i>`}</button>`; }).join('');
  return `<div class="mh">${s.ui.err ? `<div class="err"><i class="adot"></i>${esc(s.ui.err)}</div>` : ''}
    ${s.reports.length ? `<section><h2>Tes méthodes</h2><div class="mh-grid">${cards}</div></section>` : ''}
    <section><h2>${s.reports.length ? 'Partir d’un modèle' : 'Choisis un modèle pour commencer'}</h2><p>Une méthode dit à tes IA comment travailler, étape par étape, et où s’arrêter pour te demander ton accord. Ton IA peut aussi en dessiner une : « propose-moi ta méthode pour ce travail ».</p>
      <div class="mh-grid">${TEMPLATES.map((t) => `<button class="mh-card" ${pk(P, 'template', t.id)}>${mini(t.nodes, t.edges.map(([from, to]) => ({ from, to })))}<b>${esc(t.title)}</b><span>${esc(t.when)}</span></button>`).join('')}
        <button class="mh-card blank" ${pk(P, 'template', 'vide')}><span class="mh-plus">+</span><b>Page blanche</b><span>Pose tes propres blocs</span></button></div></section></div>`;
}

/* ---------- éditer ---------- */
const KIND_NAME: Record<Kind, string> = { step: 'Étape', data: 'Recherche', decision: 'Choix', approval: 'Ton accord', external: 'Envoi', risk: 'Attention', done: 'Résultat' };
const STATE_FR = { doing: 'en cours', done: 'fait', skip: 'passé' } as const;
/** Une carte de bloc, dessinée dans le schéma : icône, nom, état. */
export function cardHtml(n: FNode, sel: boolean, run: Run | undefined, comments: number): string {
  const st = run?.states[n.id], asked = n.kind === 'approval' && st === 'doing', no = asked && run?.gates[n.id] && !run.gates[n.id].ok;
  const sub = no ? 'à corriger par l’IA' : asked ? 'attend ta réponse' : st ? STATE_FR[st] : n.kind === 'step' ? '' : KIND_NAME[n.kind];
  return `<div xmlns="http://www.w3.org/1999/xhtml" class="mb-card k-${n.kind}${sel ? ' sel' : ''}${st ? ` s-${st}` : ''}${asked ? ' ask' : ''}"><span class="mb-ic">${st === 'done' ? blockIcon('verifier') : blockIcon(iconOf(n.kind, n.label))}</span><span class="mb-tx"><b>${esc(n.label)}</b>${sub || comments ? `<small>${esc(sub)}${comments ? `${sub ? ' · ' : ''}${comments} remarque${comments > 1 ? 's' : ''}` : ''}</small>` : ''}</span></div>`;
}
function nodePanel(m: Method, n: FNode, run: Run | undefined): string {
  const outs = m.edges.filter((e) => e.from === n.id), name = (id: string): string => m.nodes.find((x) => x.id === id)?.label ?? id;
  const others = m.nodes.filter((x) => x.id !== n.id && !outs.some((e) => e.to === x.id)), notes = m.comments.filter((c) => c.node === n.id), did = run?.log.filter((l) => l.step === n.id && l.why).slice(-4) ?? [];
  const kinds = Object.entries(KIND_NAME);
  return `<div class="mb-h"><b>Ce bloc</b><button class="pl-lnk" ${pk(P, 'sel', '')}>fermer</button></div>
    ${gateBox(m, run, n)}
    <div class="mb-form" data-pk-form data-mb-edit="${esc(n.id)}"><label>Nom<input class="inp" name="label" value="${esc(n.label)}" maxlength="120"></label>
      <label>Type<select class="inp" name="kind">${kinds.map(([k, l]) => `<option value="${k}"${k === n.kind ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Consigne pour l’IA<textarea class="inp" name="note" rows="4" maxlength="600" placeholder="${n.kind === 'approval' ? 'Ce que tu veux voir avant de dire oui' : 'Comment faire, quoi éviter'}">${esc(n.note)}</textarea></label>
      <button class="btn fill" ${pk(P, 'edit', n.id)}>Enregistrer</button></div>
    ${did.length ? `<div class="mb-sec"><b>Ce que l’IA a déclaré</b>${did.map((l) => `<p>${esc(l.why)}</p>`).join('')}</div>` : ''}
    <div class="mb-sec"><b>Ensuite</b>${outs.map((e) => `<div class="mb-next"><span>${e.label ? `${esc(e.label)} : ` : ''}${esc(name(e.to))}</span><button class="pl-lnk" ${pk(P, 'unlink', `${e.from}~${e.to}`)}>délier</button></div>`).join('') || '<p>Rien : c’est une fin.</p>'}
      ${others.length ? `<div class="mb-row" data-pk-form><select class="inp" name="to" aria-label="Relier à">${others.map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('')}</select><button class="btn" ${pk(P, 'link', n.id)}>Relier</button></div>` : ''}</div>
    <div class="mb-sec"><b>Remarques</b>${notes.map((c) => `<div class="mb-next"><span>${esc(c.text)}</span><button class="pl-lnk" ${pk(P, 'uncomment', c.id)}>retirer</button></div>`).join('')}
      <div class="mb-row" data-pk-form><input class="inp" name="comment" placeholder="Une remarque pour l’IA" maxlength="1000"><button class="btn" ${pk(P, 'comment', n.id)}>Ajouter</button></div></div>
    <button class="pl-lnk" ${pk(P, 'del', n.id)}>Retirer ce bloc</button>`;
}
/** La réponse demandée à une étape « Ton accord ». Sert aussi au suivi en direct. */
export function gateBox(m: Method, run: Run | undefined, n: FNode): string {
  if (n.kind !== 'approval' || run?.states[n.id] !== 'doing') return '';
  const g = run.gates[n.id]; if (g && !g.ok) return `<div class="mb-gate"><b>Tu as demandé une correction</b><p>${esc(g.word || 'Sans précision.')}</p></div>`;
  const why = [...run.log].reverse().find((l) => l.step === n.id && l.why)?.why;
  return `<div class="mb-gate" data-pk-form><b>Ton IA attend : ${esc(n.label)}</b>${why ? `<p>${esc(why)}</p>` : ''}${n.note ? `<p class="soft">${esc(n.note)}</p>` : ''}
    <textarea class="inp" name="word" rows="2" maxlength="600" placeholder="Un mot pour l’IA (facultatif)"></textarea>
    <div class="btns"><button class="btn ask" ${pk(P, 'gateok', `${m.id}~${n.id}`)}>Approuver</button><button class="btn" ${pk(P, 'gateno', `${m.id}~${n.id}`)}>Demander une correction</button></div></div>`;
}
function edgePanel(m: Method, e: FEdge): string {
  const name = (id: string): string => m.nodes.find((x) => x.id === id)?.label ?? id, id = `${e.from}~${e.to}`;
  return `<div class="mb-h"><b>Cette flèche</b><button class="pl-lnk" ${pk(P, 'sel', '')}>fermer</button></div><p>${esc(name(e.from))} → ${esc(name(e.to))}</p>
    <div class="mb-form" data-pk-form><label>Condition (facultatif)<input class="inp" name="label" value="${esc(e.label)}" maxlength="60" placeholder="Ex. : oui, non, si c’est urgent"></label><button class="btn fill" ${pk(P, 'edgelabel', id)}>Enregistrer</button></div>
    <p class="soft">Lâche un bloc sur la flèche pour l’insérer ici.</p><button class="pl-lnk" ${pk(P, 'unlink', id)}>Retirer la flèche</button>`;
}
function methodPanel(s: MState, m: Method, run: Run | undefined): string {
  const fixes = corrections(m), waiting = run ? m.nodes.filter((n) => n.kind === 'approval' && run.states[n.id] === 'doing') : [];
  const done = run ? m.nodes.filter((n) => run.states[n.id] === 'done' || run.states[n.id] === 'skip').length : 0;
  return `${m.kept ? '' : `<div class="mb-gate" data-pk-form><b>Proposée par ${esc(m.by)}</b><p>Modifie ce que tu veux, puis approuve. L’IA ne commence pas avant.</p>
      <textarea class="inp" name="remark" rows="2" maxlength="1000" placeholder="Un mot pour l’IA (facultatif)">${esc(m.remark ?? '')}</textarea>
      <div class="btns"><button class="btn ask" ${pk(P, 'keep', m.id)}>Approuver</button><button class="btn" ${pk(P, 'sendback', m.id)}>Renvoyer à l’IA</button></div>${m.returned ? '<p class="soft">Renvoyée avec tes changements.</p>' : ''}</div>`}
    ${waiting.map((n) => gateBox(m, run, n)).join('')}
    ${run ? `<div class="mb-sec"><b>En cours : ${esc(run.job)}</b><div class="mb-bar"><i style="width:${Math.round(done * 100 / Math.max(1, m.nodes.length))}%"></i></div><p>${done} sur ${m.nodes.length} · ${esc(run.by)}</p>${[...run.log].reverse().filter((l) => l.why).slice(0, 4).map((l) => `<p class="soft">${esc(m.nodes.find((n) => n.id === l.step)?.label ?? '')} : ${esc(l.why)}</p>`).join('')}<button class="pl-lnk" ${pk(P, 'endrun', run.job)}>Arrêter le suivi</button></div>` : ''}
    <div class="mb-form" data-pk-form><label>Nom de la méthode<input class="inp" name="title" value="${esc(m.title)}" maxlength="200"></label><label>Pour quel travail<input class="inp" name="summary" value="${esc(m.summary)}" maxlength="300"></label><button class="btn" ${pk(P, 'rename', m.id)}>Enregistrer</button></div>
    ${m.lessons.length ? `<div class="mb-sec"><b>Ce qu’on a appris</b>${m.lessons.map((l) => `<div class="mb-next"><span>${esc(l.text)}</span><button class="pl-lnk" ${pk(P, 'unlesson', l.id)}>retirer</button></div>`).join('')}</div>` : ''}
    ${fixes.length ? `<div class="mb-sec"><b>Tes corrections</b>${fixes.slice(0, 12).map((l) => `<p>${esc(l)}</p>`).join('')}<button class="pl-lnk" ${pk(P, 'reset', m.id)}>Revenir à la version de l’IA</button></div>` : ''}
    ${m.kept && !run ? `<div class="mb-sec"><b>L’utiliser</b><p>Dis à ton IA : « suis la méthode ${esc(m.title)} ». Les blocs s’allument pendant qu’elle avance.</p></div>` : ''}
    ${m.note ? `<p class="soft">Aussi dans tes notes : ${esc(m.note)}</p>` : ''}
    <button class="pl-lnk" ${pk(P, 'remove', m.id)}>${s.ui.confirm === m.id ? 'Confirmer la suppression' : 'Supprimer la méthode'}</button>`;
}
/** `edge` : la flèche choisie, gardée par l'écran et non par les données. */
export const boardUi = { edge: '' };
export function boardHtml(s: MState, m: Method, _now: number): string {
  const run = openRun(m), n = m.nodes.find((x) => x.id === s.ui.sel), e = n ? undefined : m.edges.find((x) => `${x.from}~${x.to}` === boardUi.edge), u = canUndo(s);
  return `<div class="mb"><header><button class="btn" ${pk(P, 'close', '')} aria-label="Toutes les méthodes">‹</button><div class="mb-title"><b translate="no">${esc(m.title)}</b><span>${m.kept ? (run ? `En cours : ${esc(run.job)}` : m.by === HUMAN ? 'Ta méthode' : 'Approuvée') : 'À approuver'}</span></div>
      <div class="btns"><button class="btn" ${pk(P, 'undo', '')}${u.undo ? '' : ' disabled'} title="Ctrl+Z">Annuler</button><button class="btn" ${pk(P, 'redo', '')}${u.redo ? '' : ' disabled'} title="Ctrl+Y">Rétablir</button><button class="btn" ${pk(P, 'tidy', '')}>Ranger</button>${m.kept ? '' : `<button class="btn ask" ${pk(P, 'keep', m.id)}>Approuver</button>`}</div></header>
    ${s.ui.err ? `<div class="err"><i class="adot"></i>${esc(s.ui.err)}</div>` : ''}
    <div class="mb-body"><aside class="mb-lib"><b>Blocs</b><p>Glisse, ou clique pour ajouter à la suite.</p>${BLOCKS.map((b) => `<button data-mb-block="${b.id}" title="${esc(b.about)}"><span class="mb-ic k-${b.kind}">${blockIcon(b.icon)}</span><span>${esc(b.label)}</span></button>`).join('')}</aside>
      <div class="mb-map" id="mb-slot"></div><aside class="mb-side">${n ? nodePanel(m, n, run) : e ? edgePanel(m, e) : methodPanel(s, m, run)}</aside></div></div>`;
}
