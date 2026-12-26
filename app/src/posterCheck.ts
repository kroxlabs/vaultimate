/** `poster_check` : les critères écrits par l'humain dans son Brief, lus sur les mesures de l'affiche.
 *  Une ligne de critère (ou de contrainte) qui contient `règle opérateur nombre` devient une règle vérifiable ;
 *  tout le reste du brief est ignoré ici (l'IA le juge elle-même, l'humain tranche). Un brief sans règle marche comme avant. */
import type { Measures } from './posterMeasure';

export type RuleName = 'taille_texte_min' | 'contraste_texte' | 'debordement' | 'chevauchement';
export type Op = '>=' | '<=' | '>' | '<' | '=';
export interface Rule { name: RuleName; op: Op; value: number; source: string }
export interface Verdict { rule: Rule; status: 'reussi' | 'echoue' | 'inconnu'; actual: number | null; gap: number | null; note: string }
export interface BriefLike { id: string; title: string; status: string; criteria: { text: string }[]; constraints: string[] }

const RE = /\b(taille_texte_min|contraste_texte|debordement|chevauchement)\s*(>=|<=|==|=|>|<)\s*(\d+(?:[.,]\d+)?)/gi;
const UNIT: Record<RuleName, string> = { taille_texte_min: '%', contraste_texte: ':1', debordement: '', chevauchement: '' };

/** Règles lisibles d'un brief, et critères qu'on n'a pas su vérifier par machine. */
export function briefRules(b: BriefLike): { rules: Rule[]; manual: string[] } {
  const rules: Rule[] = [], manual: string[] = [];
  const crit = new Set(b.criteria.map((c) => c.text));
  for (const text of [...b.criteria.map((c) => c.text), ...b.constraints]) {
    let found = false;
    for (const m of text.matchAll(RE)) {
      found = true;
      rules.push({ name: m[1].toLowerCase() as RuleName, op: (m[2] === '==' ? '=' : m[2]) as Op, value: Number(m[3].replace(',', '.')), source: text });
    }
    if (!found && crit.has(text)) manual.push(text);
  }
  return { rules, manual };
}

const holds = (a: number, op: Op, v: number): boolean => (op === '>=' ? a >= v : op === '<=' ? a <= v : op === '>' ? a > v : op === '<' ? a < v : Math.abs(a - v) < 1e-9);

export function checkRules(rules: Rule[], m: Measures): Verdict[] {
  return rules.map((rule): Verdict => {
    let actual: number | null = null, note = '';
    if (rule.name === 'taille_texte_min') actual = m.texts.length ? Math.min(...m.texts.map((t) => t.sizePct)) : null;
    else if (rule.name === 'contraste_texte') {
      const known = m.texts.filter((t) => t.contrast !== null);
      actual = known.length ? Math.min(...known.map((t) => t.contrast as number)) : null;
      const unknown = m.texts.length - known.length;
      if (unknown) note = `${unknown} text(s) over an image or a partial shape could not be measured: check them by eye`;
    } else if (rule.name === 'debordement') actual = m.overflows.length;
    else actual = m.overlaps.length;
    if (actual === null) return { rule, status: 'inconnu', actual, gap: null, note: note || 'nothing to measure (no text)' };
    const ok = holds(actual, rule.op, rule.value);
    return { rule, status: ok ? 'reussi' : 'echoue', actual, gap: ok ? 0 : Math.round(Math.abs(rule.value - actual) * 100) / 100, note };
  });
}

export function checkText(b: BriefLike, rules: Rule[], manual: string[], v: Verdict[]): string {
  const head = `Brief ${b.id} "${b.title}" (status: ${b.status}). ${rules.length ? `${v.filter((x) => x.status === 'reussi').length} of ${rules.length} checkable rule(s) met.` : 'No checkable rule in this brief: write criteria such as "contraste_texte >= 4.5" to make them measurable.'}`;
  const lines = v.map((x) => `${x.status === 'reussi' ? 'MET    ' : x.status === 'echoue' ? 'FAILED ' : 'UNKNOWN'} ${x.rule.name} ${x.rule.op} ${x.rule.value}${UNIT[x.rule.name]}: ${x.actual === null ? 'no value' : `measured ${x.actual}${UNIT[x.rule.name]}`}${x.status === 'echoue' ? ` (off by ${x.gap}${UNIT[x.rule.name]})` : ''}${x.note ? ` - ${x.note}` : ''}`);
  const rest = manual.length ? ['NOT MACHINE-CHECKABLE (judge by eye with poster_view; the human decides):', ...manual.map((x) => `- ${x}`)] : [];
  return [head, ...lines, ...rest].join('\n');
}
