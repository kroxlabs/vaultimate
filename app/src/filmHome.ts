/** Accueil du Studio : toutes les vidéos, rangées. Pur : du HTML, rien d'autre. Les gestes sont dans filmHomeCtl.ts. */
import { filmCards, folders, SORTS, STATES, stateLabel, type Card, type FilmState, type Library, type Sort } from './filmLibrary';
import { MODELS, VFORMATS, type Template, type Video } from './video';

export const ALL = '*', LOOSE = '', ARCHIVES = '#archives';
/** `folder` : « * » toutes, '' sans dossier, « #archives », ou un nom. `ask` : le petit formulaire ouvert. */
export interface HomeState { folder: string; state: FilmState | ''; q: string; sort: Sort; sel: Set<string>; ask: '' | 'new' | 'folder' | 'move' | 'state' | 'name' }
export const homeBlank = (): HomeState => ({ folder: ALL, state: '', q: '', sort: 'recent', sel: new Set(), ask: '' });

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const svg = (d: string, size = 18): string => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const FOLDER = svg('<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>', 16), DROP = svg('<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>', 28), TICK = svg('<path d="M5 12l5 5 9-10"/>', 14);
export const clock = (s: number): string => (s ? `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}` : 'Vide');

const inFolder = (s: HomeState): { folder?: string; archived: boolean } => (s.folder === ARCHIVES ? { archived: true } : s.folder === ALL ? { archived: false } : { archived: false, folder: s.folder });
export const shownCards = (l: Library, videos: Video[], s: HomeState): Card[] => filmCards(l, videos, { ...inFolder(s), state: s.state, q: s.q, sort: s.sort });

/** La grille seule : elle change à chaque lettre tapée, sans toucher au champ de recherche. */
export function gridHtml(l: Library, videos: Video[], s: HomeState): string {
  const list = shownCards(l, videos, s);
  if (!list.length) {
    if (s.q || s.state) return '<p class="fh-none">Aucune vidéo ne correspond. <button class="btn" data-fh="clear">Tout afficher</button></p>';
    if (s.folder === ARCHIVES) return '<p class="fh-none">Aucune vidéo archivée. Une vidéo archivée se retrouve ici, et se remet en place quand tu veux.</p>';
    return `<div class="fh-empty">${DROP}<b>Dépose une vidéo ici</b><span>Elle devient un brouillon. Dis ensuite à ton IA ce que tu veux en faire.</span><button class="btn fill" data-fh="import">Choisir un fichier</button></div>`;
  }
  const picking = s.sel.size > 0;
  return `<div class="fh-grid${picking ? ' picking' : ''}">${list.map((c) => {
    const on = s.sel.has(c.id);
    return `<article class="fh-card${on ? ' on' : ''}" data-film="${esc(c.id)}" draggable="true"><button class="fh-open" data-fh="open" data-arg="${esc(c.id)}" aria-label="Ouvrir ${esc(c.name)}"><span class="fh-pic"><i style="aspect-ratio:${c.w}/${c.h}"><span translate="no">${esc(c.name)}</span></i><small>${clock(c.duration)}</small></span></button>
      <button class="fh-pick" data-fh="pick" data-arg="${esc(c.id)}" role="checkbox" aria-checked="${on}" aria-label="Choisir ${esc(c.name)}">${TICK}</button>
      <b translate="no" title="${esc(c.name)}">${esc(c.name)}</b><span class="fh-meta"><i class="fh-dot fh-${c.state}"></i>${stateLabel(c.state)}${c.folder && s.folder === ALL ? ` · <span translate="no">${esc(c.folder)}</span>` : ''}</span></article>`;
  }).join('')}</div>`;
}

function askHtml(l: Library, s: HomeState): string {
  if (s.ask === 'move') return `<div class="fh-ask" role="group" aria-label="Ranger dans un dossier">${folders(l).map((f) => `<button class="btn" data-fh="to-folder" data-arg="${esc(f)}" translate="no">${esc(f)}</button>`).join('')}<button class="btn" data-fh="to-folder" data-arg="">Sans dossier</button><form data-fh-form="to-new"><input name="v" maxlength="40" placeholder="Nouveau dossier" aria-label="Nouveau dossier"><button class="btn fill">Ranger</button></form></div>`;
  if (s.ask === 'state') return `<div class="fh-ask" role="group" aria-label="Changer l’état">${STATES.map(([id, t]) => `<button class="btn" data-fh="to-state" data-arg="${id}"><i class="fh-dot fh-${id}"></i>${t}</button>`).join('')}</div>`;
  if (s.ask === 'name') return `<div class="fh-ask"><form data-fh-form="name"><input name="v" maxlength="80" placeholder="Nouveau nom" aria-label="Nouveau nom" required><button class="btn fill">Renommer</button></form>${s.sel.size > 1 ? '<span>Un numéro est ajouté à chaque vidéo.</span>' : ''}</div>`;
  return '';
}
/** La barre des vidéos choisies. */
export function pickHtml(l: Library, s: HomeState): string {
  const n = s.sel.size; if (!n) return '';
  const b = (ask: string, label: string): string => `<button class="btn" data-fh="ask" data-arg="${ask}" aria-expanded="${s.ask === ask}">${label}</button>`;
  return `<div class="fh-bar" role="toolbar" aria-label="Vidéos choisies">${askHtml(l, s)}<div><b>${n} ${n > 1 ? 'choisies' : 'choisie'}</b>${b('move', 'Ranger dans…')}${b('state', 'Changer l’état')}${b('name', 'Renommer')}<button class="btn" data-fh="archive" data-arg="${s.folder === ARCHIVES ? '0' : '1'}">${s.folder === ARCHIVES ? 'Sortir des archives' : 'Archiver'}</button><span class="vd-grow"></span><button class="btn" data-fh="all">Tout choisir</button><button class="btn" data-fh="none">Fermer</button></div></div>`;
}

/** `filed` : ce qu'une IA vient de ranger, tant qu'on ne l'a ni gardé ni annulé. */
export interface HomeView { error: string; templates: Template[]; busy: string; filed: string }
export function homeHtml(l: Library, videos: Video[], s: HomeState, o: HomeView): string {
  const live = videos.filter((v) => !l.films[v.id]?.archived), count = (f: string): number => (f === ALL ? live.length : f === ARCHIVES ? videos.length - live.length : live.filter((v) => (l.films[v.id]?.folder ?? '') === f).length);
  const row = (id: string, label: string, icon = '', own = false): string => `<button class="fh-folder" data-fh="folder" data-arg="${esc(id)}" data-into="${esc(id)}" aria-current="${s.folder === id}">${icon}<span${own ? ' translate="no"' : ''}>${esc(label)}</span><small>${count(id)}</small></button>`;
  const names = folders(l), here = filmCards(l, videos, { ...inFolder(s), q: s.q });
  const model = (id: string, label: string, w: number, h: number): string => `<button class="vd-model" data-fh="model" data-arg="${esc(id)}"><i style="width:${Math.round(34 * Math.min(1, w / h))}px;height:${Math.round(34 * Math.min(1, h / w))}px"></i><span>${esc(label)}</span></button>`;
  const fresh = s.ask === 'new' ? `<div class="fh-new">${o.templates.map((t) => model(t.id, t.name, t.w, t.h)).join('')}${MODELS.map((m) => { const f = VFORMATS.find((x) => x.id === m.format)!; return model(m.id, m.label, f.w, f.h); }).join('')}</div>` : '';
  return `<nav class="fh-side" aria-label="Dossiers">${row(ALL, 'Toutes')}${names.length ? `<b class="vd-h">Dossiers</b>${names.map((f) => row(f, f, FOLDER, true)).join('')}${count(LOOSE) ? row(LOOSE, 'À ranger', FOLDER) : ''}` : ''}
      ${s.ask === 'folder' ? '<form data-fh-form="folder"><input name="v" maxlength="40" placeholder="Nom du dossier" aria-label="Nom du dossier" required></form>' : '<button class="fh-folder fh-add" data-fh="ask" data-arg="folder"><span>+ Nouveau dossier</span></button>'}
      <span class="vd-grow"></span>${count(ARCHIVES) || s.folder === ARCHIVES ? row(ARCHIVES, 'Archives') : ''}</nav>
    <section class="fh-main"><header><h1>${s.folder === ALL ? 'Mes vidéos' : s.folder === ARCHIVES ? 'Archives' : s.folder ? `<span translate="no">${esc(s.folder)}</span>` : 'À ranger'}</h1><span class="vd-grow"></span><button class="btn" data-fh="ask" data-arg="new" aria-expanded="${s.ask === 'new'}">Nouvelle vidéo</button><button class="btn fill" data-fh="import">Importer</button></header>${fresh}
      ${o.error ? `<div class="err"><i class="adot"></i>${esc(o.error)}</div>` : ''}${o.busy ? `<p class="fh-busy" role="status" data-fh-busy>${esc(o.busy)}</p>` : ''}${o.filed ? `<p class="fh-busy" role="status"><span>${esc(o.filed)}</span><button class="btn" data-fh="unfile">Annuler</button><button class="btn" data-fh="keep">OK</button></p>` : ''}
      <div class="fh-tools"><input type="search" data-fh-q placeholder="Chercher une vidéo" aria-label="Chercher une vidéo" value="${esc(s.q)}"><span class="fh-states"><button data-fh="state" data-arg="" aria-pressed="${!s.state}">Toutes</button>${STATES.map(([id, t]) => `<button data-fh="state" data-arg="${id}" aria-pressed="${s.state === id}"><i class="fh-dot fh-${id}"></i>${t}<small>${here.filter((c) => c.state === id).length}</small></button>`).join('')}</span><select data-fh-sort aria-label="Trier">${SORTS.map(([id, t]) => `<option value="${id}"${s.sort === id ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="fh-scroll" data-fh-grid>${gridHtml(l, videos, s)}</div><div data-fh-bar>${pickHtml(l, s)}</div></section>
    <div class="fh-drop" aria-hidden="true">${DROP}<b>Dépose pour créer un brouillon</b></div>`;
}
