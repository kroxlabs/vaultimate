/**
 * Lecture et modification chirurgicale du bloc de propriétés. Une modification ne touche que la ligne de la
 * propriété visée ; tout le reste (commentaires, ordre, guillemets, fins de ligne, BOM, corps) est gardé
 * à l'octet près. Au moindre doute, rien n'est modifié. Ce n'est pas un lecteur YAML complet : c'est
 * justement pour cela qu'il refuse ce qu'il ne comprend pas.
 */

export type Refusal =
  /** Pas de bloc de propriétés. */
  | 'none'
  /** Bloc mal formé ou non compris. */
  | 'malformed'
  /** Propriété écrite plusieurs fois (ou sous deux casses). */
  | 'duplicate'
  /** La valeur visée tient sur plusieurs lignes (liste, texte plié…). */
  | 'multiline'
  /** Ancre, alias, étiquette, liste en ligne : forme que l'on ne réécrit pas. */
  | 'complex'
  /** Le texte n'est pas de l'UTF-8 fidèle. */
  | 'encoding'
  /** Valeur ou nom de propriété refusé. */
  | 'value';

export type ValueKind = 'empty' | 'plain' | 'double' | 'single' | 'flow' | 'block' | 'anchor';

interface Line { text: string; eol: string }

export interface Entry {
  key: string;
  line: number;
  kind: ValueKind;
  /** Valeur telle qu'écrite, sans commentaire. */
  raw: string;
  /** Ce qui suit la valeur sur la ligne : espaces et commentaire. */
  tail: string;
  /** Position de la valeur dans la ligne. */
  at: number;
  /** Position du deux-points. */
  colon: number;
  /** Des lignes suivantes appartiennent à cette propriété. */
  multi: boolean;
  /** Éléments d'une liste écrite sur plusieurs lignes, pour l'affichage seulement. */
  items: string[];
}

export interface Parsed {
  bom: string;
  lines: Line[];
  /** Rang de la ligne de fermeture, ou -1. */
  close: number;
  entries: Entry[];
  problem: Refusal | null;
}

const splitLines = (text: string): Line[] => (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((whole) => {
  const eol = whole.endsWith('\r\n') ? '\r\n' : whole.endsWith('\n') ? '\n' : '';
  return { text: whole.slice(0, whole.length - eol.length), eol };
});

const FENCE = /^---[ \t]*$/;
const NAME = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|(?:[^\s"'#?:{}[\],&*!|>%@`-]|-(?=\S))[^#]*?)[ \t]*:(?=[ \t]|$)/;
const TAIL = /^(?:[ \t]+#.*|[ \t]*)$/;
const BLOCK = /^[|>][1-9+-]{0,2}(?:[ \t]+#.*)?[ \t]*$/;

/** Longueur d'une collection en ligne bien fermée, ou -1. */
function flowEnd(text: string): number {
  const stack: string[] = [];
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (quote === '"' && c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === '\'') {
      // Une apostrophe au milieu d'un mot n'ouvre pas de chaîne.
      if (/[[{,:][ \t]*$/.test(text.slice(0, i))) quote = c;
    } else if (c === '[' || c === '{') stack.push(c === '[' ? ']' : '}');
    else if (c === ']' || c === '}') {
      if (stack.pop() !== c) return -1;
      if (!stack.length) return i + 1;
    }
  }
  return -1;
}

type Scanned = { kind: ValueKind; raw: string; tail: string };

/** Découpe la valeur d'une ligne. Null : YAML invalide ou qui déborde de la ligne. */
function scanValue(rest: string): Scanned | null {
  if (rest === '') return { kind: 'empty', raw: '', tail: '' };
  const first = rest[0];
  if (first === '#') return { kind: 'empty', raw: '', tail: rest };
  if (first === '"' || first === '\'') {
    const found = (first === '"' ? /^"(?:[^"\\]|\\.)*"/ : /^'(?:[^']|'')*'/).exec(rest);
    if (!found || !TAIL.test(rest.slice(found[0].length))) return null;
    return { kind: first === '"' ? 'double' : 'single', raw: found[0], tail: rest.slice(found[0].length) };
  }
  if (first === '[' || first === '{') {
    const end = flowEnd(rest);
    if (end < 0 || !TAIL.test(rest.slice(end))) return null;
    return { kind: 'flow', raw: rest.slice(0, end), tail: rest.slice(end) };
  }
  if (first === '|' || first === '>') return BLOCK.test(rest) ? { kind: 'block', raw: rest.trimEnd(), tail: '' } : null;
  if (first === '&' || first === '*' || first === '!') {
    const inner = scanValue(rest.replace(/^\S+[ \t]*/, ''));
    if (!inner) return null;
    return { kind: inner.kind === 'block' ? 'block' : 'anchor', raw: rest, tail: '' };
  }
  if (/^[,\]}%@`]/.test(first) || /^[-?:](?:[ \t]|$)/.test(rest)) return null;
  const comment = rest.search(/[ \t]#/);
  const raw = (comment < 0 ? rest : rest.slice(0, comment)).trimEnd();
  if (/:(?:[ \t]|$)/.test(raw)) return null;
  return { kind: 'plain', raw, tail: rest.slice(raw.length) };
}

const unquote = (raw: string): string => {
  if (raw.length > 1 && raw.startsWith('"') && raw.endsWith('"')) {
    try {
      return JSON.parse(raw) as string;
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.length > 1 && raw.startsWith('\'') && raw.endsWith('\'')) return raw.slice(1, -1).replace(/''/g, '\'');
  return raw;
};

export function parseProperties(content: string): Parsed {
  const bom = content.startsWith('\ufeff') ? '\ufeff' : '';
  const lines = splitLines(content.slice(bom.length));
  const result: Parsed = { bom, lines, close: -1, entries: [], problem: null };
  const fail = (problem: Refusal) => { result.problem = result.problem ?? problem; };
  if (!lines.length || !FENCE.test(lines[0].text)) {
    fail('none');
    return result;
  }
  result.close = lines.findIndex((line, i) => i > 0 && FENCE.test(line.text));
  if (result.close < 0) {
    fail('malformed');
    return result;
  }
  if (content.includes('\0') || content.includes('\ufffd')) fail('encoding');
  const seen = new Set<string>();
  let current: Entry | null = null;
  /** Retrait de la ligne qui a ouvert un texte en bloc, ou -1. */
  let owner = -1;
  for (let i = 1; i < result.close; i++) {
    const text = lines[i].text;
    if (/[\r\u0085\u2028\u2029]/.test(text)) fail('malformed');
    const indent = text.length - text.replace(/^ +/, '').length;
    if (owner >= 0) {
      if (text.trim() === '' || indent > owner) continue;
      owner = -1;
    }
    if (text.trim() === '' || /^\s*#/.test(text)) continue;
    if (/^ *\t/.test(text)) {
      fail('malformed');
      continue;
    }
    if (indent > 0 || /^-(?:[ \t]|$)/.test(text)) {
      if (!current) {
        fail('malformed');
        continue;
      }
      current.multi = true;
      const listed = /^-(?:[ \t]+|$)/.test(text.trim());
      let value = text.trim().replace(/^(?:-(?:[ \t]+|$))+/, '');
      const nested = NAME.exec(value);
      if (nested) value = value.slice(nested[0].length).replace(/^[ \t]+/, '');
      // Suite d'un texte simple : seuls les guillemets et crochets ouvrants comptent.
      if (/^["'[{|>&*!]/.test(value)) {
        const scanned = scanValue(value);
        if (!scanned) fail('malformed');
        else if (scanned.kind === 'block') owner = indent;
      }
      if (listed && !nested && value) current.items.push(unquote(value.replace(/[ \t]+#.*$/, '').trim()));
      continue;
    }
    const found = NAME.exec(text);
    if (!found) {
      fail('malformed');
      current = null;
      continue;
    }
    const colon = found[0].length - 1;
    const rest = text.slice(colon + 1);
    const at = colon + 1 + (rest.length - rest.replace(/^[ \t]+/, '').length);
    const scanned = scanValue(text.slice(at));
    if (!scanned) fail('malformed');
    const name = unquote(found[1]);
    // Un échappement propre à YAML dans une clé : son vrai nom nous échappe, donc rien n'est modifié.
    if (found[1].startsWith('"') && found[1].includes('\\')) {
      try {
        JSON.parse(found[1]);
      } catch {
        fail('malformed');
      }
    }
    if (name === '<<') fail('complex');
    if (seen.has(name.toLowerCase())) fail('duplicate');
    seen.add(name.toLowerCase());
    current = {
      key: name, line: i, colon, at, multi: false, items: [],
      ...(scanned ?? { kind: 'plain' as const, raw: text.slice(at), tail: '' }),
    };
    if (current.kind === 'block') {
      current.multi = true;
      owner = 0;
    }
    result.entries.push(current);
  }
  return result;
}

/** Valeur lisible d'une entrée, pour l'affichage. */
export function entryValue(entry: Entry): string {
  if (entry.kind === 'empty') return entry.items.join(', ');
  if (entry.kind === 'plain') return /^(~|null|Null|NULL)$/.test(entry.raw) ? '' : entry.raw;
  return unquote(entry.raw);
}

/** Une seule ligne, sans caractère de contrôle. */
export const oneLine = (value: string, max = 200): string =>
  Array.from(value.normalize('NFC').replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\ufeff\ufffd]/gu, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, max).join('').trim();

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return y > 0 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Écriture sûre d'une valeur, en gardant le style de guillemets déjà présent. */
export function encodeValue(value: string, current: ValueKind = 'empty'): string {
  if (value === '') return '';
  if (current === 'single') return `'${value.replace(/'/g, '\'\'')}'`;
  const plain = current !== 'double' && (validDate(value)
    || (/^\p{L}(?:[\p{L}\p{M}\p{N} _.-]*[\p{L}\p{M}\p{N}_.-])?$/u.test(value) && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(value)));
  return plain ? value : JSON.stringify(value);
}

export type Edit = { ok: true; content: string; changed: boolean } | { ok: false; reason: Refusal };

const rebuild = (parsed: Parsed, lines: Line[]) => parsed.bom + lines.map((l) => l.text + l.eol).join('');

/** L'entrée d'une propriété, ou la raison de ne pas y toucher. */
function target(parsed: Parsed, name: string): { entry: Entry | null } | { reason: Refusal } {
  if (parsed.problem) return { reason: parsed.problem };
  const entry = parsed.entries.find((e) => e.key.toLowerCase() === name.toLowerCase()) ?? null;
  if (!entry) return { entry };
  if (entry.key !== name) return { reason: 'duplicate' };
  if (entry.kind === 'flow' || entry.kind === 'anchor') return { reason: 'complex' };
  if (entry.multi) return { reason: 'multiline' };
  return { entry };
}

/** Peut-on modifier cette propriété sans risque ? */
export function refusalFor(parsed: Parsed, name: string): Refusal | null {
  const found = target(parsed, name);
  return 'reason' in found ? found.reason : null;
}

/**
 * Remplace la valeur d'une propriété (vide : la ligne reste, sans valeur), ou ajoute une ligne juste avant
 * la fermeture du bloc. Le résultat est relu avant d'être rendu.
 */
export function setProperty(content: string, name: string, value: string): Edit {
  if (!/^[a-z][a-z0-9-]*$/.test(name) || value !== oneLine(value, 400)) return { ok: false, reason: 'value' };
  const parsed = parseProperties(content);
  const found = target(parsed, name);
  if ('reason' in found) return { ok: false, reason: found.reason };
  const { entry } = found;
  const lines = parsed.lines.map((l) => ({ ...l }));
  if (!entry) {
    if (!value) return { ok: true, content, changed: false };
    lines.splice(parsed.close, 0, { text: `${name}: ${encodeValue(value)}`, eol: lines[0].eol || '\n' });
  } else {
    if (entryValue(entry) === value) return { ok: true, content, changed: false };
    const line = lines[entry.line];
    const written = encodeValue(value, entry.kind);
    const head = line.text.slice(0, entry.colon + 1);
    const gap = entry.kind === 'empty' ? ' ' : line.text.slice(entry.colon + 1, entry.at) || ' ';
    const tail = entry.tail.startsWith('#') ? ` ${entry.tail}` : entry.tail;
    line.text = written ? `${head}${gap}${written}${tail}` : `${head}${tail}`;
  }
  const next = rebuild(parsed, lines);
  const check = parseProperties(next);
  const after = check.entries.find((e) => e.key === name);
  if (check.problem || !after || entryValue(after) !== value || after.multi) return { ok: false, reason: 'malformed' };
  return { ok: true, content: next, changed: true };
}

/** Retire une propriété tenant sur une ligne. Sert aux notes créées à partir d'un modèle. */
export function removeProperty(content: string, name: string): Edit {
  const parsed = parseProperties(content);
  const found = target(parsed, name);
  if ('reason' in found) return { ok: false, reason: found.reason };
  const { entry } = found;
  if (!entry) return { ok: true, content, changed: false };
  return { ok: true, content: rebuild(parsed, parsed.lines.filter((_, i) => i !== entry.line)), changed: true };
}
