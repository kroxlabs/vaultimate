/** Fenêtre « Publier sur TikTok » : c'est l'humain qui la voit, la règle et clique Publier. Rien n'est envoyé avant.
 *  Elle affiche ce que TikTok autorise pour CE compte (confidentialité, interactions), la légende modifiable, la déclaration à accepter,
 *  puis suit le traitement. Toute la logique de vérification est dans `publication.ts` ; ici seulement l'affichage et les appels. */
import { PROFILES } from './networks';
import { CONSENT, CONSENT_BRAND, formProblems, MAX_CAPTION, PRIVACY_LABEL, UNAUDITED_NOTE, warnings, type Creator, type Draft, type Privacy } from './publication';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
export interface PubOpts { invoke: Invoke; root: string; /** Dossier du Studio, où se trouve la vidéo (le compte TikTok reste rangé avec `root`). */ mediaRoot?: string; id: string; draft: Draft; /** Enregistre l'état dans la pièce (action humaine). */ onState: (patch: Record<string, unknown>) => void; onClose?: () => void }
interface St { configured: boolean; connected: boolean; open_id: string; redirect_uri: string }
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Autres réseaux : un dossier prêt à publier (fichier, titre, texte, points à corriger). L'humain copie, envoie la vidéo lui-même, puis le marque publié. */
function openPackage(o: PubOpts): void {
  document.getElementById('pub-ov')?.remove();
  const d = o.draft, P = PROFILES[d.network], w = warnings(d);
  const ov = document.createElement('div'); ov.id = 'pub-ov'; ov.className = 'pub-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', `Dossier ${P.label}`);
  const box = document.createElement('div'); box.className = 'pub-box'; ov.append(box); document.body.append(ov);
  const close = (): void => { ov.remove(); document.removeEventListener('keydown', onKey); o.onClose?.(); };
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey); ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  const field = (label: string, name: string, v: string, rows: number): string => `<label class="cap">${esc(label)}</label><${rows ? `textarea name="${name}" rows="${rows}"` : `input name="${name}"`} ${rows ? '' : `value="${esc(v)}"`} readonly>${rows ? esc(v) : ''}${rows ? '</textarea>' : ''}<div class="pub-b"><button class="btn" data-copy="${name}">Copier</button></div>`;
  box.innerHTML = `<div class="pub-h"><b>Dossier ${esc(P.label)}</b><button class="pub-x" data-a="x" aria-label="Fermer">✕</button></div>
    <p class="cap">${esc(d.file)} · ${d.width}×${d.height} · ${Math.round(d.duration)} s${d.by ? ` · préparé par ${esc(d.by)}` : ''}</p>
    ${w.length ? `<p class="pub-warn">${w.map(esc).join('<br>')}</p>` : ''}
    ${d.title ? field('Titre', 'title', d.title, 0) : ''}${field(P.titleMax ? 'Description' : 'Légende', 'caption', d.caption, 5)}
    <p class="cap">Vaultimate n'envoie rien sur ce réseau : ${esc(P.where)}. Ensuite, marque la pièce comme publiée.</p>
    <p class="pub-err" role="alert"></p>
    <div class="pub-b"><button class="btn" data-a="x2">Fermer</button><button class="btn fill" data-a="done"${d.state === 'published' ? ' disabled' : ''}>J'ai publié la vidéo</button></div>`;
  box.querySelector('[data-a="x"]')!.addEventListener('click', close); box.querySelector('[data-a="x2"]')!.addEventListener('click', close);
  box.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => { const f = box.querySelector(`[name="${(b as HTMLElement).dataset.copy}"]`) as HTMLInputElement; void navigator.clipboard?.writeText(f.value).then(() => { (b as HTMLElement).textContent = 'Copié ✓'; }, () => { f.select(); }); }));
  box.querySelector('[data-a="done"]')!.addEventListener('click', () => { o.onState({ state: 'published' }); close(); });
}

export function openPublish(o: PubOpts): void {
  if (o.draft.network !== 'tiktok') { openPackage(o); return; }
  document.getElementById('pub-ov')?.remove();
  const ov = document.createElement('div'); ov.id = 'pub-ov'; ov.className = 'pub-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Publier sur TikTok');
  const box = document.createElement('div'); box.className = 'pub-box'; ov.append(box); document.body.append(ov);
  let busy = false;
  const close = (): void => { if (busy) return; ov.remove(); o.onClose?.(); };
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && document.getElementById('pub-ov')) close(); if (!document.getElementById('pub-ov')) document.removeEventListener('keydown', onKey); };
  document.addEventListener('keydown', onKey);
  const q = <T extends HTMLElement>(sel: string): T => box.querySelector(sel) as T;
  const head = (t: string): string => `<div class="pub-h"><b>${esc(t)}</b><button class="pub-x" data-a="x" aria-label="Fermer">✕</button></div>`;
  const say = (html: string): void => { box.innerHTML = html; q('[data-a="x"]')?.addEventListener('click', close); };
  const fail = (e: unknown): void => { busy = false; const m = String(e).replace(/^Error: /, ''); const el = box.querySelector('.pub-err') as HTMLElement | null; if (el) el.textContent = m; else say(`${head('TikTok')}<p class="pub-err">${esc(m)}</p><div class="pub-b"><button class="btn" data-a="x2">Fermer</button></div>`); box.querySelector('[data-a="x2"]')?.addEventListener('click', close); };

  const track = async (publishId: string): Promise<void> => {
    busy = true; say(`${head('Envoi à TikTok')}<p>Traitement par TikTok… <span class="pub-wait"></span></p><p class="cap">Ne ferme pas Vaultimate. Tu peux fermer cette fenêtre : le suivi reprend avec « Vérifier l'envoi ».</p>`);
    for (let i = 0; i < 40; i++) {
      let s: { status?: string; fail_reason?: string; publicaly_available_post_id?: unknown[] } | undefined;
      try { s = (await o.invoke('tiktok_publish_status', { root: o.root, publishId })) as typeof s; } catch (e) { fail(e); return; }
      const st = s?.status ?? '';
      if (st === 'PUBLISH_COMPLETE') { const postId = String(s?.publicaly_available_post_id?.[0] ?? ''); o.onState({ state: 'published', publishId, postId, error: '' }); busy = false; say(`${head('Publié')}<p>La vidéo est publiée sur TikTok${postId ? '' : ' (l\'identifiant public arrive plus tard : tu pourras actualiser les chiffres ensuite)'}.</p><div class="pub-b"><button class="btn fill" data-a="x2">Fermer</button></div>`); box.querySelector('[data-a="x2"]')?.addEventListener('click', close); return; }
      if (st === 'FAILED') { o.onState({ state: 'failed', publishId, error: String(s?.fail_reason ?? 'échec chez TikTok') }); fail(`TikTok a refusé la vidéo : ${s?.fail_reason ?? 'raison inconnue'}.`); return; }
      const w = box.querySelector('.pub-wait'); if (w) w.textContent = st || '…';
      await sleep(3000);
    }
    busy = false; say(`${head('Toujours en traitement')}<p>TikTok traite encore la vidéo. Rouvre « Vérifier l'envoi » dans quelques minutes.</p><div class="pub-b"><button class="btn" data-a="x2">Fermer</button></div>`); box.querySelector('[data-a="x2"]')?.addEventListener('click', close);
  };

  const form = async (): Promise<void> => {
    say(`${head('Publier sur TikTok')}<p>Lecture des options de ton compte…</p>`);
    let c: Creator; try { c = (await o.invoke('tiktok_creator', { root: o.root })) as Creator; } catch (e) { fail(e); return; }
    const d = o.draft, opts = (c.privacy_level_options ?? []).filter((x): x is Privacy => x in PRIVACY_LABEL);
    const w = warnings(d);
    say(`${head('Publier sur TikTok')}
      <p class="cap">Compte : ${esc(c.creator_nickname || c.creator_username || 'TikTok')} · ${esc(d.file)} · ${Math.round(d.duration)} s${d.by ? ` · préparé par ${esc(d.by)}` : ''}</p>
      ${w.length ? `<p class="pub-warn">${w.map(esc).join('<br>')}</p>` : ''}
      <label class="cap">Légende <span data-n></span></label><textarea name="caption" rows="4" maxlength="${MAX_CAPTION}">${esc(d.caption)}</textarea>
      <label class="cap">Qui peut voir cette vidéo ? (à choisir)</label>
      <select name="privacy"><option value="">— choisir —</option>${opts.map((p) => `<option value="${p}"${d.privacy === p ? ' selected' : ''}>${esc(PRIVACY_LABEL[p])}</option>`).join('')}</select>
      <p class="cap">${esc(UNAUDITED_NOTE)}</p>
      <div class="pub-row"><label><input type="checkbox" name="comment" ${d.disableComment || c.comment_disabled ? '' : 'checked'} ${c.comment_disabled ? 'disabled' : ''}> Commentaires</label><label><input type="checkbox" name="duet" ${d.disableDuet || c.duet_disabled ? '' : 'checked'} ${c.duet_disabled ? 'disabled' : ''}> Duo</label><label><input type="checkbox" name="stitch" ${d.disableStitch || c.stitch_disabled ? '' : 'checked'} ${c.stitch_disabled ? 'disabled' : ''}> Collage</label></div>
      <div class="pub-row"><label><input type="checkbox" name="aigc" ${d.aigc ? 'checked' : ''}> Contenu généré ou fortement modifié par IA</label></div>
      <div class="pub-row"><label><input type="checkbox" name="organic" ${d.brandOrganic ? 'checked' : ''}> Ma propre marque</label><label><input type="checkbox" name="brand" ${d.brandContent ? 'checked' : ''}> Contenu de marque (partenariat)</label></div>
      <label class="pub-row"><input type="checkbox" name="consent"> <span data-consent>${esc(d.brandContent ? CONSENT_BRAND : CONSENT)}</span></label>
      <p class="pub-err" role="alert"></p>
      <div class="pub-b"><button class="btn" data-a="x2">Annuler</button><button class="btn fill" data-a="go">Publier</button></div>`);
    const val = (n: string): HTMLInputElement => q(`[name="${n}"]`);
    const cap = q<HTMLTextAreaElement>('[name="caption"]'), cnt = q('[data-n]'); const upd = (): void => { cnt.textContent = `${cap.value.length}/${MAX_CAPTION}`; }; cap.addEventListener('input', upd); upd();
    val('brand').addEventListener('change', () => { q('[data-consent]').textContent = val('brand').checked ? CONSENT_BRAND : CONSENT; });
    box.querySelector('[data-a="x2"]')!.addEventListener('click', close);
    q('[data-a="go"]').addEventListener('click', () => {
      if (busy) return;
      const privacy = (q('[name="privacy"]') as unknown as HTMLSelectElement).value;
      const probs = formProblems({ ...d, brandContent: val('brand').checked }, c, privacy, cap.value, val('consent').checked);
      if (probs.length) { q('.pub-err').textContent = `À corriger : ${probs.join(' ; ')}.`; return; }
      busy = true; (q('[data-a="go"]') as HTMLButtonElement).disabled = true; q('.pub-err').textContent = '';
      const post = { path: d.file, title: cap.value.trim(), privacy, disable_comment: !val('comment').checked, disable_duet: !val('duet').checked, disable_stitch: !val('stitch').checked, cover_ms: Math.round(d.coverMs), is_aigc: val('aigc').checked, brand_organic: val('organic').checked, brand_content: val('brand').checked };
      o.onState({ state: 'sending', caption: post.title, privacy, aigc: post.is_aigc, brandOrganic: post.brand_organic, brandContent: post.brand_content, disableComment: post.disable_comment, disableDuet: post.disable_duet, disableStitch: post.disable_stitch, error: '' });
      say(`${head('Envoi à TikTok')}<p>Envoi de la vidéo… ne ferme pas Vaultimate.</p>`);
      void o.invoke('tiktok_publish', { root: o.root, post, mediaRoot: o.mediaRoot }).then(async (id) => { o.onState({ state: 'sending', publishId: String(id) }); busy = false; await track(String(id)); }, (e) => { o.onState({ state: 'failed', error: String(e).slice(0, 380) }); fail(e); });
    });
  };

  const setup = (st: St): void => {
    say(`${head('Connecter TikTok')}
      <p>Pour publier depuis Vaultimate, crée une application sur <b>developers.tiktok.com</b> (produits « Login Kit » et « Content Posting API », portées <code>user.info.basic</code>, <code>video.publish</code>, <code>video.list</code>), puis recopie sa clé et son secret ici. Ils restent dans un fichier de ce dossier, jamais dans la page ni envoyés ailleurs qu'à TikTok.</p>
      <p class="cap">Adresse de redirection à déclarer dans l'application TikTok : <code>${esc(st.redirect_uri)}</code></p>
      <label class="cap">Clé de l'application (client key)</label><input name="key" autocomplete="off" spellcheck="false">
      <label class="cap">Secret de l'application (client secret)</label><input name="secret" type="password" autocomplete="off" spellcheck="false" placeholder="${st.configured ? '•••• déjà enregistré' : ''}">
      <p class="pub-err" role="alert"></p>
      <div class="pub-b"><button class="btn" data-a="x2">Annuler</button><button class="btn fill" data-a="conn">Connecter le compte</button></div>`);
    box.querySelector('[data-a="x2"]')!.addEventListener('click', close);
    q('[data-a="conn"]').addEventListener('click', () => {
      if (busy) return; const key = q<HTMLInputElement>('[name="key"]').value, secret = q<HTMLInputElement>('[name="secret"]').value;
      if (!st.configured && (!key.trim() || !secret.trim())) { q('.pub-err').textContent = 'Clé et secret sont nécessaires.'; return; }
      busy = true; q('.pub-err').textContent = 'Un navigateur s\'ouvre pour autoriser Vaultimate sur TikTok (3 minutes au plus)…';
      void o.invoke('tiktok_configure', { root: o.root, clientKey: key, clientSecret: secret, port: 0 }).then(() => o.invoke('tiktok_login', { root: o.root })).then(() => { busy = false; return start(); }, (e) => { busy = false; q('.pub-err').textContent = String(e).replace(/^Error: /, ''); });
    });
  };
  const start = async (): Promise<void> => {
    let st: St; try { st = (await o.invoke('tiktok_status', { root: o.root })) as St; } catch (e) { fail(e); return; }
    if (!st.connected) { setup(st); return; }
    if (o.draft.state === 'sending' && o.draft.publishId) { await track(o.draft.publishId); return; }
    await form();
  };
  void start();
}
