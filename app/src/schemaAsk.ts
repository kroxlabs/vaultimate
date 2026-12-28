/** « Ton IA veut te faire valider son schéma » : la bannière, et le grand écran du schéma. Pur. */
import { pk } from './kit';
import { decisionsHtml, doubtsHtml, esc, flowSvg, nodeEditor, type Report } from './plugins/rapports';

export interface Asked { space: string; spaceLabel: string; plugin: string; report: Report }
/** Les schémas qui attendent un accord, le plus récent d'abord. Une méthode gardée n'attend plus rien. */
export function asked(list: { space: string; spaceLabel: string; plugin: string; reports: Report[] }[]): Asked[] {
  return list.flatMap((x) => x.reports.filter((r) => r.ask && r.nodes.length > 1 && !(r as Report & { kept?: boolean }).kept).map((report) => ({ space: x.space, spaceLabel: x.spaceLabel, plugin: x.plugin, report })))
    .sort((a, b) => b.report.created - a.report.created);
}
const what = (a: Asked): string => (a.plugin === 'methodes' ? 'sa méthode' : 'son schéma');

export function askBanner(list: Asked[]): string {
  const a = list[0]; if (!a) return '';
  return `<div class="askbar" role="status"><span><b>Ton IA veut te faire valider ${what(a)}</b> · ${esc(a.report.title)}${list.length > 1 ? ` <span class="cap">et ${list.length - 1} autre${list.length > 2 ? 's' : ''}</span>` : ''}</span>
    <span class="btns"><button class="btn fill" data-ask-open="${esc(a.space)}|${esc(a.plugin)}|${esc(a.report.id)}">Voir le schéma</button><button class="btn" data-ask-later="${esc(a.space)}|${esc(a.plugin)}|${esc(a.report.id)}">Plus tard</button></span></div>`;
}

export function schemaScreen(a: Asked, sel: string, error: string, waiting = false, edge = ''): string {
  const r = a.report, method = a.plugin === 'methodes';
  const validated = method ? !!(r as Report & { kept?: boolean }).kept : !!r.validated;
  const node = sel ? r.nodes.find((n) => n.id === sel) : undefined;
  const [from, to] = edge.split('~'), name = (id: string): string => r.nodes.find((n) => n.id === id)?.label ?? '';
  const link = !node && r.edges.some((e) => e.from === from && e.to === to);
  return `<div class="askover" role="dialog" aria-modal="true" aria-label="${esc(r.title)}">
    <header><div><div style="font-size:24px;font-weight:600;line-height:1.2" translate="no">${esc(r.title)}</div><div class="cap" style="text-transform:none;letter-spacing:.04em">${esc(a.spaceLabel)} · proposé par ${esc(r.by)} · ${waiting ? 'ton IA attend ta réponse' : 'ta réponse sera lue dès que l’IA reprend'}</div></div>
      <div class="btns"><button class="btn" data-ask-add>+ Bloc</button>${validated ? '<span class="cap">✓ Validé</span>' : `<button class="btn fill" ${pk(a.plugin, 'validate', r.id)}>${method ? 'Valider et garder cette méthode' : 'Valider ce schéma'}</button>`}<button class="btn" data-ask-close>Fermer</button></div></header>
    ${error ? `<div class="err"><i class="adot"></i>${esc(error)}</div>` : ''}
    <div class="askbody"><div class="askmap">${flowSvg(r, sel, a.plugin, {}, true)}</div>
      <aside>${node ? nodeEditor(r, sel, a.plugin) : link ? `<div class="askhelp">Flèche : <b>${esc(name(from))}</b> → <b>${esc(name(to))}</b><p><button class="btn" ${pk(a.plugin, 'unlink', edge)}>Retirer la flèche</button></p></div>` : `<div class="askhelp"><div style="white-space:pre-line">${esc(r.summary)}</div><p class="cap" style="text-transform:none">Glisse les blocs. Cliques-en un pour le renommer ou le commenter, puis tire le rond vers un autre bloc pour les relier. Clique une flèche pour la retirer.</p></div>${decisionsHtml(r, a.plugin)}${doubtsHtml(r, a.plugin)}`}
        <div class="asksend" data-pk-form><label class="cap" for="askremark">Un mot pour ton IA (facultatif)</label><textarea class="inp" id="askremark" name="remark" rows="3" maxlength="1000">${esc(r.remark ?? '')}</textarea>
          <button class="btn fill" ${pk(a.plugin, 'sendback', r.id)}>Renvoyer à l’IA avec mes changements</button>${r.returned && !validated ? '<span class="cap">✓ Renvoyé</span>' : ''}</div></aside></div></div>`;
}
