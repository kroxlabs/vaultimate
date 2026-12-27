/** Store : les modules fournis avec Vaultimate, que l'utilisateur installe ou retire.
 *  Rien n'est installé au départ : on retient ce qu'il a installé.
 *  Retirer cache les vues et ferme les outils MCP ; les données restent sur le disque. */
import { icon } from './nav';
import { STUDIO, toolsOf } from './toolCard';

export interface AppDef {
  id: string; label: string; icon: string; about: string;
  /** identifiant de l'environnement (menu de gauche) ou, sinon, d'un plugin placé dans un environnement */
  kind: 'env' | 'plugin';
  /** module sans lequel celui-ci n'a pas de place dans le menu */
  needs?: string;
  /** compléments livrés avec ce module */
  with?: string[];
  tools: (name: string) => boolean;
}
export interface PluginInfo { id: string; label: string; about: string; env: string; tools: string[] }

/** Module dont l'installation prépare vraiment le poste. */
export const SETUP_MODULE = 'studio';
export interface SetupStep { id: string; label: string; ok: boolean; detail: string; optional?: boolean }
/** Préparation en cours (`steps` vide tant que le moteur n'a pas répondu) ou terminée avec ce qu'il a trouvé. */
export interface SetupState { app: string; running: boolean; steps: SetupStep[] }
const FFMPEG_HELP = 'Installe ffmpeg (par exemple : winget install Gyan.FFmpeg), puis clique de nouveau sur Installer.';

const like = (re: RegExp) => (n: string): boolean => re.test(n);
/** Tout ce que le Studio sait faire : sa fiche, plus les outils de médias qui n'y figurent pas. */
const STUDIO_TOOLS = new Set([...toolsOf(STUDIO), 'rush_proxy', 'voice_say', 'music_make', 'studio_more']);
/** Le parcours complet d'un film, donné d'emblée : rushes, montage, sous-titres, contrôle, livraison. */
export const STUDIO_FIRST = ['consignes_read', 'storyboard_set', 'video_list', 'video_library', 'video_read', 'rush_check', 'video_transcribe', 'video_derush', 'video_edit', 'element_save', 'video_captions', 'video_view', 'video_sheet', 'video_platform_check', 'video_deliver', 'studio_more'];
/** Le reste du Studio s'atteint par `studio_more`, sans peser dans chaque conversation. */
export const isExtra = (tool: string): boolean => STUDIO_TOOLS.has(tool) && !STUDIO_FIRST.includes(tool);
export interface ToolInfo { name: string; description: string; inputSchema: Record<string, unknown> }
/** `studio_more` : la liste des autres outils, le mode d'emploi de l'un d'eux, ou son lancement. */
export function studioMore(all: ToolInfo[], a: Record<string, unknown>): { run: string; args: Record<string, unknown> } | { text: string; isError: boolean } {
  const extra = all.filter((t) => isExtra(t.name)), name = typeof a.name === 'string' ? a.name.trim() : '';
  if (!name) return { isError: false, text: `${extra.map((t) => `- ${t.name}: ${/^.{15,}?[.:;](?=\s|$)/s.exec(t.description)?.[0] ?? t.description.slice(0, 120)}`).join('\n')}\nCall studio_more {name} for how to use one, then studio_more {name, args} to run it.` };
  const t = extra.find((x) => x.name === name);
  if (!t) return { isError: true, text: STUDIO_FIRST.includes(name) ? `${name} is a normal tool: call it directly.` : `Unknown Studio tool "${name}". Call studio_more {} for the list.` };
  if (a.args === undefined) return { isError: false, text: `${t.name}: ${t.description}\nargs: ${JSON.stringify(t.inputSchema)}` };
  if (!a.args || typeof a.args !== 'object' || Array.isArray(a.args)) return { isError: true, text: 'args must be one JSON object ({} if there is none).' };
  return { run: name, args: a.args as Record<string, unknown> };
}
/** Le socle, jamais fermé : se parler, et venir chercher le résultat d'un appel long. */
const CORE = /^(message_|task_result$)/;
const MODULES: AppDef[] = [
  { id: 'studio', kind: 'env', label: 'Studio', icon: 'studio', with: ['marketing'], about: 'Contenus, vidéos et affiches, montés par ton IA et retouchés à la souris.', tools: (n) => STUDIO_TOOLS.has(n) || /^(video|poster|template|element|montage|scene|studio|subtitle)_/.test(n) },
  { id: 'ide', kind: 'env', label: 'Code', icon: 'ide', about: 'La tour de contrôle du code : tes IA cherchent et codent chacune dans leur copie, tu relis, testes et fusionnes.', tools: like(/^(dev|worktree|claim|code)_|^project_structure$|^project_describe$/) },
  { id: 'schema', kind: 'env', label: 'Schémas', icon: 'schema', about: 'Schémas de base de données, de classes et de fonctionnement.', tools: like(/^(schema|diagram)_/) },
  { id: 'projet', kind: 'env', label: 'Projet', icon: 'projet', about: 'Tâches, planning et messages entre agents.', tools: like(/^(task|message|feature)_|^project_status$/) },
];
/** Le moteur de faits, facultatif (mêmes noms que FACT_TOOLS dans mcp.rs). */
export const FACT_TOOLS = ['ask', 'fact', 'explain', 'query', 'entity', 'list_conflicts'];
export const FACTS: AppDef = { id: 'faits', kind: 'plugin', label: 'Faits et contradictions', icon: 'vault', about: 'En plus de la recherche : tes IA lisent les valeurs écrites, avec leur preuve, comptent, additionnent et repèrent les contradictions.', tools: (n) => FACT_TOOLS.includes(n) };
const PLUGIN_ICON: Record<string, string> = { marketing: 'studio', brief: 'file', rapports: 'file', revue: 'file', decisions: 'vault', methodes: 'schema' };

export function catalog(plugins: PluginInfo[]): AppDef[] {
  return [...MODULES, FACTS, ...plugins.map((p): AppDef => ({
    id: p.id, kind: 'plugin', label: p.label, icon: PLUGIN_ICON[p.id] ?? 'file', about: p.about,
    needs: MODULES.some((m) => m.id === p.env) ? p.env : undefined, tools: (n) => p.tools.includes(n),
  }))];
}
/** Ce qui n'est pas installé, d'après la liste enregistrée de ce qui l'est. Réglage absent ou abîmé : rien d'installé. */
export function notInstalled(apps: AppDef[], raw: string | null): Set<string> {
  let on: unknown = [];
  try { on = JSON.parse(raw ?? '[]'); } catch { /* réglage abîmé */ }
  const list = Array.isArray(on) ? on : [];
  return new Set(apps.map((a) => a.id).filter((id) => !list.includes(id)));
}
export const installedList = (apps: AppDef[], removed: Set<string>): string => JSON.stringify(apps.map((a) => a.id).filter((id) => !removed.has(id)));
export const isOn = (a: AppDef, removed: Set<string>): boolean => !removed.has(a.id) && !(a.needs && removed.has(a.needs));
/** Installer un plugin installe aussi le module dont il a besoin. */
export function install(removed: Set<string>, a: AppDef): Set<string> {
  const next = new Set(removed); for (const id of [a.id, a.needs, ...(a.with ?? [])]) if (id) next.delete(id); return next;
}
/** Installer ce module demande-t-il une vraie préparation (dossier, ffmpeg) ? Seul le Studio en a besoin, qu'on l'installe seul ou par un de ses compléments. */
export const needsSetup = (removed: Set<string>, a: AppDef): boolean => removed.has(SETUP_MODULE) && !install(removed, a).has(SETUP_MODULE);
export const uninstall = (removed: Set<string>, a: AppDef): Set<string> => new Set([...removed, a.id]);
/** Le module retiré qui possède cet outil MCP, s'il y en a un. */
export const closedTool = (apps: AppDef[], removed: Set<string>, tool: string): AppDef | undefined => (CORE.test(tool) ? undefined : apps.find((a) => a.tools(tool) && !isOn(a, removed)));
export const envOn = (apps: AppDef[], removed: Set<string>, envId: string): boolean => { const a = apps.find((x) => x.kind === 'env' && x.id === envId); return !a || isOn(a, removed); };
/** Une vue est visible si son environnement l'est et, pour la vue d'un plugin, si le plugin est installé. */
export function viewOn(apps: AppDef[], removed: Set<string>, envId: string, view: string): boolean {
  if (!envOn(apps, removed, envId)) return false;
  const p = view.startsWith('plug:') ? apps.find((a) => a.kind === 'plugin' && a.id === view.slice(5)) : undefined;
  return !p || isOn(p, removed);
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
/** Ce que la préparation a fait, étape par étape, et pourquoi le module n'est pas installé quand elle a échoué. */
export function setupView(setup: SetupState | null, apps: AppDef[]): string {
  if (!setup) return '';
  const name = apps.find((a) => a.id === setup.app)?.label ?? setup.app;
  const rows = setup.steps.map((t) => `<li class="${t.ok ? 'ok' : t.optional ? 'opt' : 'ko'}"><b>${t.ok ? '✓' : t.optional ? '○' : '✗'} ${esc(t.label)}</b><span>${esc(t.detail)}</span></li>`).join('');
  const failed = setup.steps.filter((t) => !t.ok && !t.optional);
  const verdict = setup.running ? 'Préparation en cours…' : failed.length ? `« ${esc(name)} » n’est pas installé : il manque de quoi le faire marcher.` : `« ${esc(name)} » est prêt.`;
  const help = !setup.running && failed.some((t) => t.id === 'ffmpeg') ? `<p>${esc(FFMPEG_HELP)}</p>` : '';
  return `<section class="plg-setup" role="status" aria-live="polite"><div class="cap">${verdict}</div><ul>${rows}</ul>${help}</section>`;
}
/** Le bilan de l'auto-test en texte, pour l'outil MCP et pour un rapport de bug : une ligne par composant, OK / ABSENT / ÉCHEC. */
export function installReportText(report: { ready: boolean; steps: SetupStep[] }): string {
  const mark = (t: SetupStep): string => (t.ok ? 'OK' : t.optional ? 'ABSENT (facultatif)' : 'ÉCHEC');
  const lines = report.steps.map((t) => `${mark(t)} — ${t.label} : ${t.detail}`);
  return `${report.ready ? 'Studio prêt.' : 'Studio PAS prêt.'}\n${lines.join('\n')}`;
}
export function appsView(apps: AppDef[], removed: Set<string>, setup: SetupState | null = null): string {
  const label = (id: string): string => apps.find((a) => a.id === id)?.label ?? id;
  const card = (a: AppDef): string => {
    const on = isOn(a, removed), missing = a.needs && removed.has(a.needs);
    return `<article class="plg${on ? ' on' : ''}"><div class="plg-h">${icon(a.icon, 26)}<div><b>${esc(a.label)}</b><span>${on ? '✓ Installé' : 'Non installé'}</span></div></div>
      <p>${esc(a.about)}</p>${a.needs ? `<small>${missing ? 'Ajoutera aussi' : 'Dans'} ${esc(label(a.needs))}</small>` : ''}
      <button class="btn${on ? '' : ' fill'}" data-app-${on ? 'remove' : 'add'}="${esc(a.id)}" aria-label="${on ? 'Retirer' : 'Installer'} ${esc(a.label)}"${setup?.running ? ' disabled' : ''}>${setup?.running && setup.app === a.id ? 'Installation…' : on ? 'Retirer' : 'Installer'}</button></article>`;
  };
  const group = (title: string, list: AppDef[]): string => `<div class="cap">${title}</div><div class="plgs">${list.map(card).join('')}</div>`;
  return `<div class="cmd"><div class="fhead"><div><div class="cap">Installe ce qu’il te faut · retirer ne supprime aucune donnée</div><div class="h1" style="font-size:34px">Modules</div></div></div>
    ${setupView(setup, apps)}${group('Modules', apps.filter((a) => a.kind === 'env'))}${group('Compléments', apps.filter((a) => a.kind === 'plugin'))}</div>`;
}
