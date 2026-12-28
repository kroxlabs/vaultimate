/** Vue « Types » : les manifestes de plugin qui disent quelles choses sont des trades, des sources, des clients… Pur. */
import { EXAMPLE_MANIFEST, type Manifest } from './objects';
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export function typesView(spaces: { id: string; label: string }[], cur: string, manifests: Manifest[], text: string, notice: string, counts: Map<string, number>): string {
  const sw = spaces.map((s) => `<button class="chip" data-types-space="${esc(s.id)}" aria-pressed="${s.id === cur}">${esc(s.label)}</button>`).join('');
  const kinds = manifests.flatMap((m) => m.kinds.map((k) => `<div class="prow"><span class="pn"><b>${esc(k.label)}</b> <span class="cap" style="text-transform:none" translate="no">${esc(m.name)}</span></span><span class="cap" style="text-transform:none">dossier « ${esc(k.folder)} »</span><span class="cap" style="text-transform:none">${k.fields.map((f) => esc(f.label)).join(' · ') || 'aucun champ'}</span><span class="mono">${counts.get(`${m.id}/${k.id}`) ?? 0} chose${(counts.get(`${m.id}/${k.id}`) ?? 0) > 1 ? 's' : ''}</span></div>`)).join('');
  return `<div class="cmd"><div class="fhead"><div><div class="cap">Vault · objets typés</div><div class="h1" style="font-size:34px">Types de choses</div></div></div>
    ${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    <div class="cap" style="text-transform:none;letter-spacing:.03em;max-width:90ch">Un type dit : « tout ce qui vit dans ce dossier est un trade, une source, un client », avec les champs attendus. Les agents reçoivent alors des objets complets (<code>entity</code>) et voient tout de suite ce qui manque. Aucun code : un petit fichier JSON, stocké dans <code>.vaultimate/store/plugins.json</code> de l'espace.</div>
    <div class="chips" style="padding:0">${sw}</div>
    <div class="panel"><div class="cap">Types actifs (tous espaces)</div>${kinds || '<div class="cap">Aucun type défini : chaque dossier reste un simple dossier.</div>'}</div>
    <div class="panel"><div class="cap">Manifeste de cet espace</div>
      <form data-types-form><textarea name="m" rows="14" spellcheck="false" aria-label="Manifeste JSON" style="width:100%;font:13px/1.5 'JetBrains Mono',ui-monospace,monospace;background:transparent;color:inherit;border:1px solid currentColor;padding:10px">${esc(text)}</textarea>
      <div class="btns" style="margin-top:8px"><button class="btn fill" type="submit">Enregistrer</button><button class="btn" type="button" data-types-example>Insérer l'exemple « Trading »</button></div></form>
      <pre class="cap" style="text-transform:none;white-space:pre-wrap;margin-top:10px">${esc(JSON.stringify(EXAMPLE_MANIFEST, null, 1))}</pre></div></div>`;
}
