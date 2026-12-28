/** Vue des permissions par dossier : ce que les agents peuvent lire et écrire, espace par espace. */
import { policy, READ_LABEL, WRITE_LABEL, type Perms, type ReadMode, type WriteMode } from './perms';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

/** Dossiers connus d'un espace (jusqu'à 3 niveaux), triés. */
export function foldersOf(paths: string[], dirs: string[] = []): string[] {
  const set = new Set<string>(dirs.filter(Boolean));
  for (const p of paths) { const parts = p.split('/'); for (let i = 1; i < Math.min(parts.length, 4); i++) set.add(parts.slice(0, i).join('/')); }
  return [...set].sort((a, b) => a.localeCompare(b, 'fr')).slice(0, 400);
}
export function permsView(label: string, spaces: { id: string; label: string }[], cur: string, perms: Perms, folders: string[], notice: string, levels = ''): string {
  const rd = (path: string, v: ReadMode | undefined): string => `<select data-perm="${esc(path)}|read" aria-label="Lecture de ${esc(path)}"><option value=""${!v ? ' selected' : ''}>hérite</option><option value="allow"${v === 'allow' ? ' selected' : ''}>autoriser</option><option value="deny"${v === 'deny' ? ' selected' : ''}>interdire</option></select>`;
  const wr = (path: string, v: WriteMode | undefined): string => `<select data-perm="${esc(path)}|write" aria-label="Écriture de ${esc(path)}"><option value=""${!v ? ' selected' : ''}>hérite</option><option value="allow"${v === 'allow' ? ' selected' : ''}>libre</option><option value="ask"${v === 'ask' ? ' selected' : ''}>sur demande</option><option value="deny"${v === 'deny' ? ' selected' : ''}>interdire</option></select>`;
  const ruled = new Set(perms.rules.map((r) => r.path));
  const all = [...new Set([...folders, ...ruled])].sort((a, b) => a.localeCompare(b, 'fr'));
  const rows = all.map((f) => { const r = perms.rules.find((x) => x.path === f); const e = policy(perms, f); const d = f.split('/').length - 1; return `<div class="prow${r ? ' set' : ''}"><span class="pn" style="padding-left:${d * 16}px">${esc(f.split('/').pop() ?? f)}</span>${rd(f, r?.read)}${wr(f, r?.write)}<span class="cap" style="text-transform:none">${e.read === 'deny' ? '<i class="adot"></i>invisible' : READ_LABEL[e.read].toLowerCase()} · ${WRITE_LABEL[e.write].toLowerCase()}</span></div>`; }).join('');
  const sw = spaces.map((s) => `<button class="chip" data-perm-space="${esc(s.id)}" aria-pressed="${s.id === cur}" translate="no">${esc(s.label)}</button>`).join('');
  return `<div class="cmd"><div class="fhead"><div><div class="cap">Ce que tes IA peuvent lire et changer</div><div class="h1" style="font-size:34px">Autorisations</div></div></div>${notice ? `<div class="err"><i class="adot"></i>${esc(notice)}</div>` : ''}
    ${levels}<div class="cap">Dossiers et notes, projet par projet</div><div class="chips" style="padding:0">${sw}</div>
    <div class="panel"><div class="cap">Par défaut, pour tout l'espace</div><div class="tform"><label class="cap" style="align-self:center">Lecture</label><select data-perm-def="read" aria-label="Lecture par défaut"><option value="allow"${perms.read === 'allow' ? ' selected' : ''}>libre</option><option value="deny"${perms.read === 'deny' ? ' selected' : ''}>interdite</option></select><label class="cap" style="align-self:center">Écriture</label><select data-perm-def="write" aria-label="Écriture par défaut"><option value="allow"${perms.write === 'allow' ? ' selected' : ''}>libre</option><option value="ask"${perms.write === 'ask' ? ' selected' : ''}>sur demande</option><option value="deny"${perms.write === 'deny' ? ' selected' : ''}>interdite</option></select>
      <button class="btn" data-perm-preset="ask">Tout sur demande</button><button class="btn" data-perm-preset="allow">Tout libre</button></div></div>
    <div class="panel"><div class="cap">Dossiers · le plus précis l'emporte, un dossier couvre ses sous-dossiers</div>${rows || '<div class="cap">Aucun dossier connu dans cet espace.</div>'}
      <form class="tform" data-perm-form style="margin-top:8px"><input name="path" placeholder="Autre dossier (ex. contrats/2026)" aria-label="Dossier" maxlength="300" required><button class="btn fill" type="submit">Ajouter une règle</button></form></div>
    <div class="cap" style="text-transform:none;letter-spacing:.03em;max-width:90ch">Libre : l’agent écrit directement (annulable). Sur demande : il attend ton accord. Interdit : refusé. Lecture interdite : dossier invisible. Ces règles ne valent que pour les agents connectés par MCP.</div></div>`;
}
