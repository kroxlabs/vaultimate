/**
 * Détecteur déterministe de secrets. Pur : aucune dépendance, aucun réseau.
 *
 * Règle absolue : la valeur trouvée ne sort jamais de ce fichier. `findSecrets` ne rend que le type,
 * la ligne, le rang et un aperçu bâti uniquement à partir de constantes écrites ici ; `redact` rend le
 * texte masqué. Rien n'est journalisé.
 */

export type SecretKind =
  | 'privatekey' | 'stripe' | 'webhook' | 'sk' | 'github' | 'aws' | 'google' | 'slack' | 'jwt'
  | 'password' | 'token' | 'apikey' | 'secret';

export interface SecretFinding {
  kind: SecretKind;
  /** Ligne, à partir de 1. */
  line: number;
  /** Rang de ce type dans la note, à partir de 0 : désigne un faux positif sans rien dire de la valeur. */
  rank: number;
  /** Préfixe connu et puces : aucun caractère de la partie secrète. */
  preview: string;
}

export const MASK = '••••••••';

interface Span { kind: SecretKind; start: number; end: number; preview: string }

/** Valeurs manifestement fictives ou déjà masquées. */
const FAKE = /example|exemple|sample|dummy|placeholder|redacted|change[_-]?me|x{5,}|\*{3,}|•|\.{3}|…/i;
const varied = (text: string, min: number): boolean => new Set(text).size >= min;

interface Prefixed {
  kind: SecretKind;
  /** Le premier groupe est le préfixe, pris dans la liste fixe de l'expression. */
  pattern: RegExp;
  accepts?: (body: string) => boolean;
}

const mixed = (body: string): boolean => /\d/.test(body) && /[A-Za-z0-9]{10,}/.test(body);

const PREFIXED: Prefixed[] = [
  { kind: 'stripe', pattern: /(?<![A-Za-z0-9])((?:sk|rk)_(?:live|test)_)([A-Za-z0-9]{16,})/g },
  { kind: 'webhook', pattern: /(?<![A-Za-z0-9])(whsec_)([A-Za-z0-9+/=]{20,})/g },
  { kind: 'sk', pattern: /(?<![A-Za-z0-9_-])(sk-(?:ant-|proj-|svcacct-|or-)?)([A-Za-z0-9_-]{20,})/g, accepts: mixed },
  { kind: 'github', pattern: /(?<![A-Za-z0-9])(gh[pousr]_)([A-Za-z0-9]{30,})/g },
  { kind: 'github', pattern: /(?<![A-Za-z0-9])(github_pat_)([A-Za-z0-9_]{40,})/g },
  { kind: 'aws', pattern: /(?<![A-Za-z0-9])(AKIA|ASIA)([0-9A-Z]{16})(?![0-9A-Za-z])/g },
  { kind: 'google', pattern: /(?<![A-Za-z0-9])(AIza)([0-9A-Za-z_-]{30,})/g },
  { kind: 'slack', pattern: /(?<![A-Za-z0-9])(xox[abeoprs]-)([A-Za-z0-9-]{10,})/g, accepts: (body) => /\d/.test(body) },
  { kind: 'jwt', pattern: /(?<![A-Za-z0-9_-])(eyJ)([A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{10,})/g },
];

const KEY_BEGIN = /-{5}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-{5}/g;
const KEY_END = /-{5}END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-{5}/g;
const KEY_PREVIEW = `PRIVATE KEY ${MASK}`;

function privateKeys(content: string, out: Span[]): void {
  KEY_BEGIN.lastIndex = 0;
  let found: RegExpExecArray | null;
  while ((found = KEY_BEGIN.exec(content))) {
    const after = found.index + found[0].length;
    // L'en-tête seul, cité dans une explication, n'est pas une clé.
    if (!/[A-Za-z0-9+/]{20,}/.test(content.slice(after, after + 400))) continue;
    KEY_END.lastIndex = after;
    const close = KEY_END.exec(content);
    // Sans fin de bloc, tout le reste de la note est masqué : on ne sait pas où la clé s'arrête.
    const end = close ? close.index + close[0].length : content.length;
    out.push({ kind: 'privatekey', start: found.index, end, preview: KEY_PREVIEW });
    KEY_BEGIN.lastIndex = end;
  }
}

/** Nom de la propriété, séparateur, puis valeur entre guillemets ou jusqu'à l'espace suivant. */
const ASSIGN = new RegExp(
  '(password|passwd|passphrase|pwd|mot[ _-]de[ _-]passe|motdepasse|contraseña|passwort|kennwort|senha|密码|パスワード'
  + '|api[_-]?key|apikey|client[_-]?secret|secret(?:[_-]access)?(?:[_-]?key)?|token)(?:[_-](?:key|base|value))?'
  + '["\'`]?[*_]{0,2}["\'`]?[ \\t]{0,12}(?::=|=>|=|:|：)[ \\t]{0,12}[*_]{0,2}[ \\t]{0,4}'
  + '("(?:\\\\.|[^"\\\\\\r\\n]){1,600}"|\'[^\'\\r\\n]{1,600}\'|`[^`\\r\\n]{1,600}`|[^\\s"\'`]{1,600})', 'gi');

const kindOf = (name: string): SecretKind => (/api/i.test(name) ? 'apikey' : /token/i.test(name) ? 'token'
  : /secret/i.test(name) ? 'secret' : 'password');

const PLACEHOLDER = /your[_ -]|^(?:my|mon|ton|votre|notre)[_ -]|insert|replace|process\.env|os\.environ|import\.meta|^(?:none|null|undefined|true|false|required|optional)$/i;
const CJK = /[぀-ヿ㐀-鿿가-힯]/;
/** Mot ordinaire ou identifiant de code sans chiffre : « authentification », « accessToken », « mot-de-passe ». */
const WORD = /^(?:\p{Lu}?\p{Ll}+(?:\p{Lu}\p{Ll}+)*|\p{Lu}+)$/u;
const wordy = (value: string): boolean => value.split(/[-_.' /]+/).filter(Boolean).every((part) => WORD.test(part));

function plausible(value: string, quoted: boolean, kind: SecretKind): boolean {
  const text = quoted ? value : value.replace(/[.,;:!?)\]}>|*_]+$/, '');
  if (text.length < 8 || !varied(text, 4)) return false;
  if (/^(?:[$%<{[(=/\\~@]|\.{1,2}\/|https?:|www\.)/i.test(text) || text.includes('://')) return false;
  if (FAKE.test(text) || PLACEHOLDER.test(text) || CJK.test(text)) return false;
  if (/^\d{4}-\d{2}-\d{2}/.test(text) || (kind !== 'password' && /^[\d.,]+$/.test(text))) return false;
  if (quoted ? (text.match(/ /g) ?? []).length > 1 : /\w\(|\[\w*\]|^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(text)) return false;
  return !wordy(text.replace(/[!?]+$/, ''));
}

function assignments(content: string, out: Span[]): void {
  ASSIGN.lastIndex = 0;
  let found: RegExpExecArray | null;
  while ((found = ASSIGN.exec(content))) {
    const [whole, name, written] = found;
    const quoted = /^(["'`]).*\1$/.test(written);
    const value = quoted ? written.slice(1, -1) : written;
    const kind = kindOf(name);
    if (!plausible(value, quoted, kind)) {
      // La recherche reprend juste après le nom : une valeur écartée peut contenir une autre affectation.
      ASSIGN.lastIndex = found.index + name.length;
      continue;
    }
    let start = found.index + whole.length - written.length;
    let end = found.index + whole.length;
    if (quoted) {
      start += 1;
      end -= 1;
    } else {
      end -= /[,;]*$/.exec(written)![0].length;
    }
    // L'aperçu ne reprend que le mot reconnu par la liste ci-dessus.
    out.push({ kind, start, end, preview: `${name.toLowerCase()}: ${MASK}` });
  }
}

/** Passages à masquer, dans l'ordre et sans chevauchement. Reste interne. */
function spans(content: string): Span[] {
  const found: Span[] = [];
  privateKeys(content, found);
  for (const { kind, pattern, accepts } of PREFIXED) {
    pattern.lastIndex = 0;
    let hit: RegExpExecArray | null;
    while ((hit = pattern.exec(content))) {
      const [whole, prefix, body] = hit;
      if (FAKE.test(body) || !varied(body, 6) || (accepts && !accepts(body))) continue;
      // Tout ce qui est collé à la suite est masqué avec : aucun reste de la valeur.
      let end = hit.index + whole.length;
      while (end < content.length && /[A-Za-z0-9_+/=-]/.test(content[end])) end++;
      found.push({ kind, start: hit.index, end, preview: `${prefix}${MASK}` });
    }
  }
  // Les formes connues d'abord : une affectation qui les contient ne les compte pas deux fois.
  const known = found.slice();
  const loose: Span[] = [];
  assignments(content, loose);
  for (const span of loose) {
    const over = known.find((k) => k.start < span.end && span.start < k.end);
    if (!over) found.push(span);
    else {
      // La valeur dépasse peut-être la forme connue : tout est masqué ensemble.
      over.start = Math.min(over.start, span.start);
      over.end = Math.max(over.end, span.end);
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Span[] = [];
  for (const span of found) {
    const last = merged[merged.length - 1];
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

export function findSecrets(content: string): SecretFinding[] {
  const ranks = new Map<SecretKind, number>();
  let line = 1;
  let at = 0;
  return spans(content).map(({ kind, start, preview }) => {
    for (; at < start; at++) if (content.charCodeAt(at) === 10) line++;
    const rank = ranks.get(kind) ?? 0;
    ranks.set(kind, rank + 1);
    return { kind, line, rank, preview };
  });
}

/** Le texte avec chaque secret détecté remplacé. Le nombre de lignes ne change pas. */
export function redact(content: string): string {
  const list = spans(content);
  if (!list.length) return content;
  let out = '';
  let at = 0;
  for (const { start, end } of list) {
    out += content.slice(at, start) + MASK + (content.slice(start, end).match(/\r?\n/g) ?? []).join('');
    at = end;
  }
  return out + content.slice(at);
}

export const countSecrets = (content: string): number => spans(content).length;

/** Les positions des passages masqués, sans rien dire de leur contenu. */
export const maskedSpans = (content: string): { start: number; end: number }[] => spans(content).map(({ start, end }) => ({ start, end }));

/**
 * Le passage de `before` à `after` serait-il en partie invisible dans un texte masqué ? Vrai si un passage
 * masqué de `after` n'existait pas tel quel avant (du texte neuf y serait caché), ou si les deux textes
 * masqués sont identiques alors que les textes diffèrent. Ne rend qu'un oui ou un non.
 */
export function hidesNewText(before: string, after: string): boolean {
  if (before === after) return false;
  const had = new Map<string, number>();
  for (const { start, end } of spans(before)) {
    const value = before.slice(start, end);
    had.set(value, (had.get(value) ?? 0) + 1);
  }
  for (const { start, end } of spans(after)) {
    const value = after.slice(start, end);
    const left = had.get(value) ?? 0;
    if (!left) return true;
    had.set(value, left - 1);
  }
  return redact(before) === redact(after);
}

/**
 * Faux positif écarté : le chemin, le type, le rang, et le nombre d'éléments de ce type dans la note.
 * Jamais la valeur ni une empreinte de la valeur.
 */
export interface IgnoredSecret { path: string; kind: string; rank: number; of: number }

/** Si le nombre change, le rang peut désigner autre chose : l'élément est montré à nouveau. */
export const isIgnored = (list: IgnoredSecret[], path: string, f: SecretFinding, of: number): boolean =>
  list.some((i) => i.path === path && i.kind === f.kind && i.rank === f.rank && i.of === of);
