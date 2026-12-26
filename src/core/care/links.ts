/** Repérage des liens d'une note, hors du code et des commentaires. Fonctions pures. */

export interface LinkRef {
  kind: 'wiki' | 'md';
  /** Bornes, dans le contenu, du chemin seul (sans ancre, alias ni chevrons). */
  start: number;
  end: number;
  /** Chemin tel qu'il est écrit. */
  raw: string;
  /** Chemin décodé (liens markdown). */
  target: string;
  /** Lien markdown écrit entre chevrons. */
  angle: boolean;
  /** Dans le bloc de propriétés : jamais réécrit. */
  frontmatter: boolean;
  /** Découpage du code douteux dans cette note : jamais réécrit. */
  doubt?: true;
}

const blank = (chars: string[], from: number, to: number) => {
  for (let i = from; i < to; i++) if (chars[i] !== '\n') chars[i] = '\0';
};

/** Longueur du bloc de propriétés (BOM compris), 0 s'il n'y en a pas. */
export function frontmatterEnd(content: string): number {
  const match = /^\ufeff?---[ \t]*\r?\n([\s\S]*?)\r?\n?---[ \t]*(\r?\n|$)/.exec(content);
  return match ? match[0].length : 0;
}

const columnsOf = (text: string): number => text.replace(/\t/g, '    ').length;

/** La nature d'une ligne qui n'est pas du code : elle dit si un retrait qui la suit peut en être. */
function kindOf(rest: string): 'text' | 'block' | 'other' {
  if (/^ {0,3}(?:#{1,6}(?:[ \t]|$)|([-*_=])(?:[ \t]*\1)*[ \t]*$)/.test(rest)) return 'block';
  // Longueur bornée, et ni crochet ni nouvel ouvrant dans le lien : sinon une suite de « [[ » coûterait très cher.
  const bare = rest.replace(/\[\[[^[\]]{0,400}\]\]/g, '');
  return /^\s*[<$%]|\||(?:-->|%%|\$\$)\s*$/.test(bare) ? 'other' : 'text';
}

/**
 * Blocs de code délimités ou indentés. Dans le doute, la ligne est tenue pour du code, et la fonction rend
 * vrai : deux lecteurs pourraient découper la note autrement, elle ne doit alors pas être réécrite.
 */
export function maskBlocks(content: string, chars: string[], from: number): boolean {
  let offset = from;
  let fence: { mark: string; quote: number; column: number; listed: boolean } | null = null;
  let inList = false;
  let indented = false;
  let previous: 'blank' | 'text' | 'block' | 'other' = 'blank';
  let previousDepth = 0;
  let doubt = false;
  let underHtml = false;
  for (const line of content.slice(from).split('\n')) {
    const end = offset + line.length;
    const quoted = /^(?:[ \t]{0,3}>[ \t]?)*/.exec(line)![0];
    const depth = quoted.split('>').length - 1;
    const rest = line.slice(quoted.length).replace(/\r$/, '');
    const indent = columnsOf(/^[ \t]*/.exec(rest)![0]);
    const empty = !rest.trim();
    if (fence && depth < fence.quote) fence = null;
    if (fence) {
      blank(chars, offset, end);
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(rest);
      // Un bloc ouvert dans une liste se termine avec elle pour certains lecteurs.
      if (fence.listed && !empty && indent < fence.column) doubt = true;
      if (close && close[1][0] === fence.mark[0] && close[1].length >= fence.mark.length) {
        // Même citation, et au plus trois colonnes de plus que l'ouverture ; sinon la ligne reste du code.
        if (depth === fence.quote && indent <= (fence.listed ? fence.column + 3 : 3)) fence = null;
        else doubt = true;
      }
      previous = 'block';
    } else {
      const open = /^(\s*(?:(?:[-*+]|\d+[.)])\s+)?)(`{3,}(?=[^`]*$)|~{3,})/.exec(rest);
      const item = /^\s*(?:[-*+]|\d+[.)])\s/.test(rest);
      const marked = !!open && /\S/.test(open[1]);
      if (open && (indent < 4 || inList || marked)) {
        if (underHtml) doubt = true;
        fence = { mark: open[2], quote: depth, column: columnsOf(open[1]), listed: marked || (inList && indent > 0) };
        blank(chars, offset, end);
        indented = false;
        previous = 'block';
      } else if (!empty && indent >= 4 && !(item && inList) && (indented || previous !== 'text' || depth !== previousDepth || item || inList)) {
        // Des accents graves en retrait, ou un retrait après une ligne d'une nature incertaine.
        if (open || (!indented && previous === 'other')) doubt = true;
        blank(chars, offset, end);
        indented = true;
        previous = 'block';
      } else if (!empty) {
        indented = false;
        if (item) inList = true;
        else if (indent === 0) inList = false;
        previous = kindOf(rest);
      } else previous = 'blank';
    }
    if (empty) underHtml = false;
    else if (!fence && /^\s*</.test(rest)) underHtml = true;
    previousDepth = depth;
    offset = end + 1;
  }
  return doubt;
}

/** Code en ligne, commentaires, balises de code et formules en bloc. */
export function maskInline(chars: string[], from: number): void {
  const text = chars.join('');
  const opener = /\\[\s\S]|`+|<!--|%%|\$\$|<(pre|code|script|style)\b/gi;
  opener.lastIndex = from;
  let match: RegExpExecArray | null;
  while ((match = opener.exec(text))) {
    const token = match[0];
    if (token[0] === '\\') continue;
    const at = match.index;
    const after = at + token.length;
    let end = -1;
    if (token[0] === '`') {
      const paragraph = /\n[ \t\r]*\n|\0/g;
      paragraph.lastIndex = after;
      const stop = paragraph.exec(text);
      const limit = stop ? stop.index : text.length;
      const runs = /`+/g;
      runs.lastIndex = after;
      let run: RegExpExecArray | null;
      while ((run = runs.exec(text)) && run.index < limit) {
        if (run[0].length === token.length) { end = run.index + run[0].length; break; }
      }
      if (end < 0) continue;
    } else {
      const closing = token === '<!--' ? '-->' : token === '%%' || token === '$$' ? token : `</${match[1].toLowerCase()}`;
      // « $ » est le seul caractère spécial possible dans une marque de fin.
      const search = new RegExp(closing.replace(/\$/g, '\\$&'), 'gi');
      search.lastIndex = after;
      // Non refermé : tout le reste est tenu pour masqué.
      end = search.exec(text) ? search.lastIndex : text.length;
    }
    blank(chars, at, end);
    opener.lastIndex = end;
  }
}

export const safeDecode = (text: string): string => {
  try { return decodeURIComponent(text); } catch { return text; }
};

const escaped = (text: string, index: number): boolean => {
  let n = 0;
  while (text[index - 1 - n] === '\\') n++;
  return n % 2 === 1;
};

export function findLinks(content: string): LinkRef[] {
  const head = frontmatterEnd(content);
  const chars = content.split('');
  const doubt = maskBlocks(content, chars, head);
  maskInline(chars, head);
  const masked = chars.join('');
  const links: LinkRef[] = [];
  const push = (kind: LinkRef['kind'], start: number, raw: string, angle = false) => {
    const lead = raw.length - raw.replace(/^\s+/, '').length;
    const path = raw.trim();
    if (!path) return;
    const from = start + lead;
    links.push({
      kind, start: from, end: from + path.length, raw: path, target: kind === 'md' ? safeDecode(path) : path, angle, frontmatter: from < head,
      ...(doubt ? { doubt } : {}),
    });
  };
  const external = (url: string) => /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//');

  const wiki = /\[\[([^[\]\n]+?)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = wiki.exec(masked))) {
    if (m[0].includes('\0') || escaped(masked, m.index)) continue;
    push('wiki', m.index + 2, m[1].split(/\\?\||#|\^/)[0]);
  }
  const inline = /\[(?:[^[\]\n]|\[(?:[^[\]\n]|\[[^[\]\n]*\])*\])*\]\(([ \t]*)(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*\)/g;
  while ((m = inline.exec(masked))) {
    if (!escaped(masked, m.index)) markdown(m[2], m.index + m[0].indexOf('](') + 2 + m[1].length);
  }
  const definition = /^[ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*(<[^<>\n]*>|\S+)/gm;
  while ((m = definition.exec(masked))) markdown(m[1], m.index + m[0].length - m[1].length);

  function markdown(url: string, at: number) {
    if (url.includes('\0')) return;
    const angle = url.startsWith('<');
    const inner = angle ? url.slice(1, -1) : url;
    if (!external(inner)) push('md', at + (angle ? 1 : 0), inner.split('#')[0], angle);
  }
  return links.sort((a, b) => a.start - b.start);
}

/** Écrit un chemin dans un lien, avec l'encodage attendu par son format. */
export function encodeTarget(link: LinkRef, path: string): string {
  if (link.kind === 'wiki') return path;
  const reserved = link.angle ? /[%#<>]/g : /[%# ()<>]/g;
  return path.replace(reserved, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

export interface Edit { start: number; end: number; text: string }

/** Remplace des portions du contenu sans toucher au reste. */
export function applyEdits(content: string, edits: Edit[]): string {
  let out = content;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}
