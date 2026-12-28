/** Lit le code d'un projet pour en tirer sa structure : pages, API, tables, commandes, composants, scripts. Pur. */
import { generate } from './diagramIO';

export type Group = 'pages' | 'api' | 'tables' | 'commands' | 'components' | 'scripts';
export interface Item { group: Group; label: string; method: string; path: string; line: number; detail: string }
export const GROUPS: [Group, string][] = [['pages', 'Pages'], ['api', 'API'], ['tables', 'Base de données'], ['commands', 'Commandes'], ['components', 'Composants'], ['scripts', 'Scripts']];

const SKIP = /(^|\/)(node_modules|dist|build|target|vendor|coverage|out|\.next|\.git|\.vaultimate|__pycache__|tests?|__tests__|fixtures)\//;
const CODE = /\.(tsx?|jsx?|mjs|py|java|rs|sql|prisma|astro|vue|svelte)$/i;

/** Les fichiers utiles à lire, les plus proches de la racine d'abord. */
export function scanFiles(entries: { p: string; d: boolean; s: number }[], cap = 500): string[] {
  return entries.filter((e) => !e.d && e.s < 200_000 && !SKIP.test(e.p) && !/\.(d|test|spec|min)\.\w+$/.test(e.p) && (CODE.test(e.p) || /(^|\/)package\.json$/.test(e.p) || /\.html$/.test(e.p)))
    .map((e) => e.p).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)).slice(0, cap);
}

const lineAt = (text: string, i: number): number => text.slice(0, i).split('\n').length;
/** `app/(shop)/produits/[id]` → `/produits/[id]` */
const route = (parts: string): string => '/' + parts.split('/').filter((s) => s && !/^\(.*\)$/.test(s) && s !== 'index').join('/');

export function scan(files: { path: string; text: string }[]): Item[] {
  const out: Item[] = [];
  const add = (group: Group, label: string, path: string, line = 1, method = '', detail = ''): void => {
    if (out.length < 2000 && !out.some((x) => x.group === group && x.label === label && x.method === method && x.path === path)) out.push({ group, label, method, path, line, detail });
  };
  for (const file of files) {
    const path = file.path;
    // Un exemple écrit en commentaire n'est pas une route : les lignes de commentaire sont vidées (les numéros restent).
    const text = /\.(tsx?|jsx?|mjs|java|rs)$/.test(path) ? file.text.replace(/^[ \t]*(\/\/|\/\*|\*).*$/gm, '') : file.text;
    let m: RegExpExecArray | null;
    const each = (re: RegExp, fn: (m: RegExpExecArray) => void): void => { re.lastIndex = 0; while ((m = re.exec(text))) fn(m); };

    /* routes décrites par l'emplacement du fichier */
    if ((m = /(?:^|\/)app\/(?:(.*)\/)?page\.(?:tsx|jsx|ts|js|mdx)$/.exec(path))) add('pages', route(m[1] ?? ''), path);
    else if ((m = /(?:^|\/)app\/(?:(.*)\/)?route\.(?:ts|js)$/.exec(path))) {
      const url = route(m[1] ?? '');
      each(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g, (x) => add('api', url, path, lineAt(text, x.index), x[1]));
    } else if ((m = /(?:^|\/)routes\/(?:(.*)\/)?\+page\.svelte$/.exec(path))) add('pages', route(m[1] ?? ''), path);
    else if ((m = /(?:^|\/)routes\/(?:(.*)\/)?\+server\.(?:ts|js)$/.exec(path))) {
      const url = route(m[1] ?? '');
      each(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g, (x) => add('api', url, path, lineAt(text, x.index), x[1]));
    } else if ((m = /(?:^|\/)pages\/api\/(.*)\.(?:tsx?|jsx?)$/.exec(path))) add('api', route('api/' + m[1]), path, 1, 'ANY');
    else if ((m = /(?:^|\/)pages\/(.*)\.(?:tsx|jsx|astro|vue|mdx)$/.exec(path))) { if (!/(^|\/)_/.test(m[1])) add('pages', route(m[1]), path); }
    else if (/\.html$/.test(path) && /<html|<!doctype/i.test(text)) add('pages', '/' + path.split('/').pop()!, path, 1, '', /<title>([^<]{1,80})<\/title>/i.exec(text)?.[1] ?? '');

    /* routes écrites dans le code */
    if (/\.(tsx?|jsx?|mjs)$/.test(path)) {
      each(/\b(?:app|router|api|server|fastify|hono|routes)\.(get|post|put|patch|delete|all)\(\s*['"`](\/[^'"`\s]*)['"`]/g, (x) => add('api', x[2], path, lineAt(text, x.index), x[1].toUpperCase()));
      // Tableau de routes : { 'POST /v1/paiement': handler }
      each(/['"`](GET|POST|PUT|PATCH|DELETE) (\/[^'"`\s]*)['"`]\s*[:,\]]/g, (x) => add('api', x[2], path, lineAt(text, x.index), x[1]));
      if (/react-router|createBrowserRouter|createRouter|@tanstack\/|vue-router|wouter/.test(text)) each(/<Route\b[^>]*?\bpath=\{?["'`]([^"'`]+)["'`]|\bpath:\s*["'`]([^"'`]+)["'`]\s*,\s*(?:element|component|Component|children|lazy)\b/g, (x) => add('pages', `/${(x[1] ?? x[2]).replace(/^\//, '')}`, path, lineAt(text, x.index)));
      each(/\b(?:pathname|url\.pathname)\s*===?\s*['"`](\/[^'"`\s]*)['"`]/g, (x) => add('api', x[1], path, lineAt(text, x.index), 'ANY'));
      each(/\b(?:pgTable|sqliteTable|mysqlTable)\(\s*['"](\w+)['"]/g, (x) => add('tables', x[1], path, lineAt(text, x.index)));
    }
    if (/\.py$/.test(path)) {
      each(/^\s*@\w+\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/gm, (x) => add('api', x[2], path, lineAt(text, x.index), x[1].toUpperCase()));
      each(/^\s*@\w+\.route\(\s*['"]([^'"]+)['"](?:[^)\n]*methods\s*=\s*\[([^\]]+)\])?/gm, (x) => add('api', x[1], path, lineAt(text, x.index), x[2] ? x[2].replace(/['"\s]/g, '').toUpperCase() : 'GET'));
    }
    if (/\.go$/.test(path)) {
      each(/\.(Get|Post|Put|Patch|Delete|GET|POST|PUT|PATCH|DELETE)\(\s*"(\/[^"\s]*)"/g, (x) => add('api', x[2], path, lineAt(text, x.index), x[1].toUpperCase()));
      each(/\bHandle(?:Func)?\(\s*"(?:(GET|POST|PUT|PATCH|DELETE) )?(\/[^"\s]*)"/g, (x) => add('api', x[2], path, lineAt(text, x.index), x[1] ?? 'ANY'));
      each(/\bHandle(?:Func)?\(\s*http\.Method(\w+)\s*\+\s*" "\s*\+\s*(?:[\w.]+\s*\+\s*)?"(\/[^"\s]*)"/g, (x) => add('api', x[2], path, lineAt(text, x.index), x[1].toUpperCase()));
    }
    if (/\.java$/.test(path)) each(/@(Get|Post|Put|Patch|Delete)Mapping\(\s*(?:value\s*=\s*)?"([^"]+)"/g, (x) => add('api', x[2], path, lineAt(text, x.index), x[1].toUpperCase()));
    if (/\.rs$/.test(path)) each(/#\[tauri::command[^\]]*\]\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/g, (x) => add('commands', x[1], path, lineAt(text, x.index)));

    /* tables */
    if (/\.(sql|prisma)$/.test(path)) {
      for (const n of generate('bdd', '', [{ path, text }]).nodes) {
        const at = text.search(new RegExp(`(table\\s+(if\\s+not\\s+exists\\s+)?[\`"\\[]?(\\w+\\.)?${n.name}\\b|model\\s+${n.name}\\b)`, 'i'));
        if (n.fields.length && !out.some((x) => x.group === 'tables' && x.label === n.name)) add('tables', n.name, path, at < 0 ? 1 : lineAt(text, at), '', n.fields.map((f) => f.name).join(', '));
      }
    }
    if (/(^|\/)components\/.*\.(tsx|jsx|vue|svelte|astro)$/.test(path)) add('components', path.split('/').pop()!.replace(/\.\w+$/, ''), path);
    if (/(^|\/)package\.json$/.test(path)) {
      try {
        for (const [name, cmd] of Object.entries((JSON.parse(text) as { scripts?: Record<string, string> }).scripts ?? {})) add('scripts', name, path, lineAt(text, Math.max(0, text.indexOf(`"${name}"`))), '', String(cmd).slice(0, 120));
      } catch { /* package.json illisible */ }
    }
  }
  return out.sort((a, b) => a.label.localeCompare(b.label) || a.method.localeCompare(b.method));
}

/** Pour les agents. */
export function structureText(items: Item[]): string {
  if (!items.length) return 'Nothing detected (no page, API route, table, command, component or script).';
  return GROUPS.map(([g, label]) => {
    const list = items.filter((i) => i.group === g);
    return list.length ? `## ${label} (${list.length})\n${list.slice(0, 150).map((i) => `${i.method ? i.method + ' ' : ''}${i.label} · ${i.path}:${i.line}`).join('\n')}${list.length > 150 ? '\n…' : ''}` : '';
  }).filter(Boolean).join('\n\n');
}
