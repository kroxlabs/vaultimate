/** Kit de plugins : un plugin déclare ses données, ses outils MCP et ses vues (2D simple par défaut, 3D en option). L'application s'occupe du stockage, de la navigation, des clics et du MCP. Pur : sans DOM. */
export type Mode = '2d' | '3d';
export interface PlugCtx { space: string; now: number; agents: string[]; mode: Mode }
export interface ToolOut { text: string; isError: boolean; dirty: boolean }
export interface Scene3 { update(s: unknown): void; dispose(): void }
export interface PluginDef<S> {
  id: string;                 // identifiant court, [a-z0-9-]
  label: string;              // nom dans le menu
  env: string;                // environnement où il apparaît : general | vault | projet | ide | studio | schema
  about: string;              // une phrase : à quoi ça sert
  store: string;              // fichier dans .vaultimate/store, par ex. decisions.json
  blank(): S;
  parse(text: string | null): S;     // tolérant : ne jette jamais
  serialize(s: S): string;
  tools: string[];            // noms des outils MCP (à déclarer aussi dans app/tools.json)
  handle(s: S, tool: string, args: Record<string, unknown>, client: string, now: number): ToolOut;
  view2d(s: S, ctx: PlugCtx): string;        // HTML de la vue simple (c'est la vue par défaut)
  view3d?(s: S, ctx: PlugCtx): string;       // HTML de la page en mode 3D ; doit contenir <div id="pk3d" class="pk3d"></div>
  mount3d?(host: HTMLElement, s: S, act: (action: string, arg: string) => void): Scene3;
  action?(s: S, action: string, arg: string, now: number, input: string): boolean; // clic ou saisie : renvoie true si les données ont changé
}
const REG: PluginDef<unknown>[] = [];
export const registerPlugin = <S>(p: PluginDef<S>): void => { if (!/^[a-z0-9-]{1,24}$/.test(p.id)) throw new Error(`plugin id invalide : ${p.id}`); if (!REG.some((x) => x.id === p.id)) REG.push(p as unknown as PluginDef<unknown>); };
export const plugins = (): PluginDef<unknown>[] => REG;
export const pluginById = (id: string): PluginDef<unknown> | undefined => REG.find((p) => p.id === id);
export const pluginByTool = (tool: string): PluginDef<unknown> | undefined => REG.find((p) => p.tools.includes(tool));
export const PLUG = 'plug:';
export const plugOf = (view: string): string | null => (view.startsWith(PLUG) ? view.slice(PLUG.length) : null);

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
/** En-tête commun : titre, une phrase, et la bascule 2D / 3D (si le plugin a une vue 3D). */
export function plugHead(p: PluginDef<unknown>, mode: Mode, extra = ''): string {
  const tog = p.view3d ? `<div class="btns"><button class="btn${mode === '2d' ? ' fill' : ''}" data-pk-mode="${p.id}|2d">2D</button><button class="btn${mode === '3d' ? ' fill' : ''}" data-pk-mode="${p.id}|3d">3D</button></div>` : '';
  return `<div class="fhead"><div><div class="cap">${esc(p.about)}</div><div class="h1" style="font-size:34px">${esc(p.label)}</div></div><div class="btns">${extra}${tog}</div></div>`;
}
/** Attributs d'un bouton ou d'un champ de plugin : `data-pk="plugin|action|argument"`. */
export const pk = (p: string, action: string, arg = ''): string => `data-pk="${esc(p)}|${esc(action)}|${esc(arg)}"`;
export function parsePk(v: string): { plugin: string; action: string; arg: string } | null { const i = v.indexOf('|'), j = v.indexOf('|', i + 1); if (i < 1 || j < 0) return null; return { plugin: v.slice(0, i), action: v.slice(i + 1, j), arg: v.slice(j + 1) }; }
export const parseMode = (v: string | null | undefined): Mode => (v === '3d' ? '3d' : '2d');
