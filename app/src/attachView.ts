/** Pièces jointes dans une note : blocs sous les lignes, et aperçu plein écran au clic. */
import { KIND_LABEL, extOf, fmtSize, type AttachKind, type Embed } from './attach';

export interface AttachItem { path: string; name: string; kind: AttachKind; size: number }

export interface AttachHost {
  /** Adresse lisible par la fenêtre (protocole asset), après autorisation de CE fichier. */
  url: (path: string) => Promise<string>;
  bytes: (path: string) => Promise<ArrayBuffer>;
  open: (path: string) => Promise<void>;
  /** Absent hors de l'application de bureau. */
  toStudio?: (path: string) => Promise<void>;
  /** Les types que le système sait ouvrir (même liste que attach.rs). */
  openable: (path: string) => boolean;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const TAG: Record<AttachKind, string> = { image: 'IMG', pdf: 'PDF', video: 'VID', audio: 'AUD', model: '3D', office: 'DOC', text: 'TXT', other: 'FIC' };

/** Les blocs à poser sous une ligne de note. `src` rend l'adresse déjà connue d'un fichier ; sinon l'image se remplit après (data-attsrc). */
export function embedsHtml(embeds: Embed[], find: (target: string) => AttachItem | null, src: (path: string) => string | undefined): string {
  return embeds.map((e) => {
    const it = find(e.target);
    if (!it) return `<div class="att att-miss" role="note">Fichier introuvable dans le vault : ${esc(e.target)}</div>`;
    const p = esc(it.path); const n = esc(it.name); const u = src(it.path);
    const s = u ? ` src="${esc(u)}"` : '';
    if (it.kind === 'image') return `<button type="button" class="att att-img" data-att="${p}" title="Agrandir : ${n}" aria-label="Agrandir l'image ${n}"><img alt="${n}" loading="lazy" data-attsrc="${p}"${s}${e.width ? ` style="max-width:min(100%,${e.width}px)"` : ''}></button>`;
    // Vidéo et audio : une carte qui ouvre le lecteur de l'aperçu. Un lecteur dans la note serait coupé à chaque redessin de l'écran.
    return `<button type="button" class="att att-card" data-att="${p}" aria-label="Aperçu de ${n}"><span class="att-tag">${TAG[it.kind]}</span><b>${n}</b><span class="cap">${KIND_LABEL[it.kind]} · ${fmtSize(it.size)}</span></button>`;
  }).join('');
}

type Dispose = () => void;

/** Ouvre l'aperçu plein écran sur `items[start]` ; ←/→ pour passer au suivant, Échap pour fermer. */
export function openPreview(items: AttachItem[], start: number, host: AttachHost, doc: Document = document): void {
  if (!items.length) return;
  const before = doc.activeElement as HTMLElement | null;
  let i = Math.min(Math.max(start, 0), items.length - 1);
  let token = 0; let dispose: Dispose = () => undefined;
  // Hors de #app (qui est redessiné en entier) mais avec ses couleurs : la classe `app` porte les variables du thème.
  const ov = doc.createElement('div'); ov.className = 'att-ov app'; ov.dataset.theme = doc.getElementById('app')?.dataset.theme ?? 'console'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Aperçu du fichier');
  const bar = doc.createElement('div'); bar.className = 'att-bar';
  const title = doc.createElement('b'); title.className = 'att-title';
  const meta = doc.createElement('span'); meta.className = 'cap';
  const grow = doc.createElement('span'); grow.className = 'att-grow';
  const btn = (label: string, run: () => void, cls = 'btn'): HTMLButtonElement => { const b = doc.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.addEventListener('click', run); return b; };
  const stage = doc.createElement('div'); stage.className = 'att-stage';
  const status = doc.createElement('div'); status.className = 'cap att-status'; status.setAttribute('role', 'status');
  const openBtn = btn('Ouvrir avec l\'application', () => { const it = items[i]; void host.open(it.path).catch((e) => say(`Ouverture impossible : ${String(e)}`)); });
  const rushBtn = host.toStudio ? btn('Envoyer au Studio en rush', () => { const it = items[i]; void host.toStudio?.(it.path).then(() => say(`${it.name} copié dans les rushes du Studio.`), (e) => say(`Envoi impossible : ${String(e)}`)); }) : null;
  const closeBtn = btn('Fermer', () => close(), 'btn fill');
  const prev = btn('‹', () => go(-1), 'att-nav att-prev'); prev.setAttribute('aria-label', 'Fichier précédent');
  const next = btn('›', () => go(1), 'att-nav att-next'); next.setAttribute('aria-label', 'Fichier suivant');
  bar.append(title, meta, grow, openBtn); if (rushBtn) bar.append(rushBtn); bar.append(closeBtn);
  ov.append(bar, stage, status); if (items.length > 1) ov.append(prev, next);

  function say(text: string): void { status.textContent = text; }
  function fail(text: string): void { stage.textContent = ''; const m = doc.createElement('div'); m.className = 'att-msg'; m.setAttribute('role', 'alert'); m.textContent = text; stage.append(m); }
  function close(): void { dispose(); ov.remove(); doc.removeEventListener('keydown', onKey, true); before?.focus?.(); }
  function go(d: number): void { i = (i + d + items.length) % items.length; void show(); }
  function onKey(ev: KeyboardEvent): void {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); return; }
    if (ev.key === 'ArrowRight' && items.length > 1) { ev.preventDefault(); go(1); return; }
    if (ev.key === 'ArrowLeft' && items.length > 1) { ev.preventDefault(); go(-1); return; }
    if (ev.key === 'Tab') {
      const f = Array.from(ov.querySelectorAll<HTMLElement>('button, a[href], [tabindex="0"]')).filter((x) => !x.hasAttribute('disabled'));
      if (!f.length) return;
      const at = f.indexOf(doc.activeElement as HTMLElement);
      const to = ev.shiftKey ? (at <= 0 ? f[f.length - 1] : f[at - 1]) : (at < 0 || at === f.length - 1 ? f[0] : f[at + 1]);
      ev.preventDefault(); to.focus();
    }
  }

  async function show(): Promise<void> {
    const my = ++token; const it = items[i];
    dispose(); dispose = () => undefined; stage.textContent = ''; say('');
    title.textContent = it.name;
    meta.textContent = `${KIND_LABEL[it.kind]} · ${fmtSize(it.size)}${items.length > 1 ? ` · ${i + 1}/${items.length}` : ''}`;
    openBtn.hidden = !host.openable(it.path);
    if (rushBtn) rushBtn.hidden = !(it.kind === 'video' || it.kind === 'image' || it.kind === 'audio');
    try {
      if (it.kind === 'image' || it.kind === 'pdf' || it.kind === 'video' || it.kind === 'audio') {
        const url = await host.url(it.path); if (my !== token) return;
        if (it.kind === 'image') {
          const img = doc.createElement('img'); img.alt = it.name; img.src = url; img.className = 'att-big'; img.tabIndex = 0;
          const toggle = (): void => { img.classList.toggle('full'); stage.classList.toggle('scroll', img.classList.contains('full')); };
          img.addEventListener('click', toggle); img.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
          img.addEventListener('error', () => fail(`Image illisible : ${it.name}`));
          say('Clique l\'image pour l\'afficher en taille réelle.');
          stage.append(img);
        } else if (it.kind === 'pdf') {
          const f = doc.createElement('iframe'); f.className = 'att-pdf'; f.title = it.name; f.src = url; f.referrerPolicy = 'no-referrer'; stage.append(f);
        } else {
          const m = doc.createElement(it.kind === 'video' ? 'video' : 'audio'); m.controls = true; m.src = url; m.className = it.kind === 'video' ? 'att-big' : 'att-audio'; m.setAttribute('aria-label', it.name);
          m.addEventListener('error', () => { fail(`Cette lecture n'est pas prise en charge ici : ${it.name}. Ouvre-la avec l'application.`); });
          stage.append(m); dispose = () => { m.pause(); m.removeAttribute('src'); m.load(); };
        }
      } else if (it.kind === 'model') {
        say('Chargement du modèle…');
        const buf = await host.bytes(it.path); if (my !== token) return;
        const mod = await import('./attachModel'); if (my !== token) return;
        dispose = await mod.showModel(stage, extOf(it.name), buf, (m) => { if (my === token) say(m); });
      } else if (it.kind === 'text') {
        const buf = await host.bytes(it.path); if (my !== token) return;
        const pre = doc.createElement('pre'); pre.className = 'out att-text'; pre.tabIndex = 0;
        const slice = buf.byteLength > 200_000 ? buf.slice(0, 200_000) : buf;
        pre.textContent = new TextDecoder('utf-8', { fatal: false }).decode(slice) + (buf.byteLength > 200_000 ? '\n[… début du fichier seulement]' : '');
        stage.append(pre);
      } else {
        const c = doc.createElement('div'); c.className = 'att-msg';
        c.textContent = host.openable(it.path) ? 'Pas d\'aperçu intégré pour ce type : ouvre-le avec l\'application installée sur cet ordinateur.' : 'Ce type de fichier ne s\'ouvre pas depuis Vaultimate.';
        stage.append(c);
      }
    } catch (e) { if (my === token) fail(`Aperçu impossible : ${String(e instanceof Error ? e.message : e)}`); }
  }

  doc.body.append(ov); doc.addEventListener('keydown', onKey, true);
  closeBtn.focus(); void show();
}
