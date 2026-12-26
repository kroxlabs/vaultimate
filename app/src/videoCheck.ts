/** `video_check` : les critères écrits par l'humain dans son Brief, lus sur les mesures du montage.
 *  Même principe que `posterCheck.ts` : une ligne `règle opérateur nombre` devient vérifiable, le reste est laissé au jugement. */
import type { BriefLike } from './posterCheck';
import type { VideoMeasures } from './videoMeasure';
import type { ListenMeasures } from './videoListen';

export type VRuleName = 'duree_max_s' | 'duree_min_s' | 'plan_min_s' | 'plan_max_s' | 'lecture_max_cps' | 'taille_texte_min' | 'contraste_texte' | 'chevauchement_texte' | 'niveau_min_lufs' | 'niveau_max_lufs' | 'crete_max_dbfs' | 'silence_max_s';
export type Op = '>=' | '<=' | '>' | '<' | '=';
export interface VRule { name: VRuleName; op: Op; value: number; source: string }
export interface VVerdict { rule: VRule; status: 'reussi' | 'echoue' | 'inconnu'; actual: number | null; gap: number | null; note: string }
const NAMES: VRuleName[] = ['duree_max_s', 'duree_min_s', 'plan_min_s', 'plan_max_s', 'lecture_max_cps', 'taille_texte_min', 'contraste_texte', 'chevauchement_texte', 'niveau_min_lufs', 'niveau_max_lufs', 'crete_max_dbfs', 'silence_max_s'];
export const AUDIO_RULES: VRuleName[] = ['niveau_min_lufs', 'niveau_max_lufs', 'crete_max_dbfs', 'silence_max_s'];
const RE = new RegExp(`\\b(${NAMES.join('|')})\\s*(>=|<=|==|=|>|<)\\s*(-?\\d+(?:[.,]\\d+)?)`, 'gi');
const UNIT: Record<VRuleName, string> = { duree_max_s: 's', duree_min_s: 's', plan_min_s: 's', plan_max_s: 's', lecture_max_cps: ' chars/s', taille_texte_min: '%', contraste_texte: ':1', chevauchement_texte: '', niveau_min_lufs: ' LUFS', niveau_max_lufs: ' LUFS', crete_max_dbfs: ' dBFS', silence_max_s: 's' };

export function videoRules(b: BriefLike): { rules: VRule[]; manual: string[] } {
  const rules: VRule[] = [], manual: string[] = [], crit = new Set(b.criteria.map((c) => c.text));
  for (const text of [...b.criteria.map((c) => c.text), ...b.constraints]) {
    let found = false;
    for (const m of text.matchAll(RE)) { found = true; rules.push({ name: m[1].toLowerCase() as VRuleName, op: (m[2] === '==' ? '=' : m[2]) as Op, value: Number(m[3].replace(',', '.')), source: text }); }
    if (!found && crit.has(text)) manual.push(text);
  }
  return { rules, manual };
}
const holds = (a: number, op: Op, v: number): boolean => (op === '>=' ? a >= v : op === '<=' ? a <= v : op === '>' ? a > v : op === '<' ? a < v : Math.abs(a - v) < 1e-9);

export function checkVideo(rules: VRule[], m: VideoMeasures, ear?: ListenMeasures): VVerdict[] {
  return rules.map((rule): VVerdict => {
    let actual: number | null = null, note = '';
    const known = m.texts.filter((t) => t.contrast !== null);
    switch (rule.name) {
      case 'duree_max_s': case 'duree_min_s': actual = m.duration || null; break;
      case 'plan_min_s': actual = m.shots.minS; break;
      case 'plan_max_s': actual = m.shots.maxS; break;
      case 'lecture_max_cps': actual = m.texts.length ? Math.max(...m.texts.map((t) => t.cps)) : null; break;
      case 'taille_texte_min': actual = m.texts.length ? Math.min(...m.texts.map((t) => t.sizePct)) : null; break;
      case 'contraste_texte': actual = known.length ? Math.min(...known.map((t) => t.contrast as number)) : null; if (known.length < m.texts.length) note = `${m.texts.length - known.length} text(s) over a media shot could not be measured: check them with a frame`; break;
      case 'chevauchement_texte': actual = m.overlaps.length; break;
      case 'niveau_min_lufs': case 'niveau_max_lufs': actual = ear?.lufs ?? null; if (!ear) note = 'the sound was not analysed: call video_listen'; break;
      case 'crete_max_dbfs': actual = ear?.peak ?? null; if (!ear) note = 'the sound was not analysed: call video_listen'; break;
      case 'silence_max_s': actual = ear ? ear.longestSilence : null; if (!ear) note = 'the sound was not analysed: call video_listen'; break;
    }
    if (actual === null) return { rule, status: 'inconnu', actual, gap: null, note: note || 'nothing to measure' };
    const ok = holds(actual, rule.op, rule.value);
    return { rule, status: ok ? 'reussi' : 'echoue', actual, gap: ok ? 0 : Math.round(Math.abs(rule.value - actual) * 100) / 100, note };
  });
}
export function videoCheckText(b: BriefLike, rules: VRule[], manual: string[], v: VVerdict[]): string {
  const head = `Brief ${b.id} "${b.title}" (status: ${b.status}). ${rules.length ? `${v.filter((x) => x.status === 'reussi').length} of ${rules.length} checkable rule(s) met.` : `No checkable rule in this brief: write criteria such as "duree_max_s <= 30" (rules: ${NAMES.join(', ')}).`}`;
  const lines = v.map((x) => `${x.status === 'reussi' ? 'MET    ' : x.status === 'echoue' ? 'FAILED ' : 'UNKNOWN'} ${x.rule.name} ${x.rule.op} ${x.rule.value}${UNIT[x.rule.name]}: ${x.actual === null ? 'no value' : `measured ${x.actual}${UNIT[x.rule.name]}`}${x.status === 'echoue' ? ` (off by ${x.gap}${UNIT[x.rule.name]})` : ''}${x.note ? ` - ${x.note}` : ''}`);
  return [head, ...lines, ...(manual.length ? ['NOT MACHINE-CHECKABLE (the human decides):', ...manual.map((x) => `- ${x}`)] : [])].join('\n');
}
