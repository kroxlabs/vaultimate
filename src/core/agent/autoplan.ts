/**
 * Plan automatique pour une question d'ensemble : « ask » devine le dossier, les filtres et le calcul, puis exécute
 * `query`. Le plan est affiché tel quel : l'IA le vérifie et peut relancer `query` elle-même. Ne devine rien quand
 * la question ne nomme ni valeur du dossier ni calcul reconnaissable. Pur.
 */
import { ALIAS_GROUPS, boolOf, canon, convert, currentValue, folderSchema, mergedInto, nameKey, parseWhere, query, resolveFolder, typeValues, unitOf, vclass, type Registry } from '../facts';
const familyOf = (u: string): string => (['m', 'g', 'l', 'min'].find((b) => convert(1, u, b) !== undefined) ?? u);
import { fold, STOP } from './search';

export interface AutoPlan { folder: string; where: string[]; select?: string; agg: 'list' | 'count' | 'sum' | 'min' | 'max' }

const sing = (w: string): string => (w.length > 3 ? w.replace(/(s|x)$/, '') : w);
const COUNT = /\b(c\w?mbien de|c\w?mbien d|combien de|combien d|combien y a[\s-]t[\s-]il|combien y en a[\s-]t[\s-]il|combien il y a|combien sont|how many|nombre de|number of)\b/;
const SUM = /\b(total|totale|totales|totaux|en tout|au total|somme|cumul\w*|additionn\w*|sum)\b/;
const MAX = /\b(le|la|les) plus de temps\b|\bplus longtemps\b|\b(le|la|les) plus (long|longue|longs|lent|lente|lents|cher|chere|chers|grand|grande|grands|gros|grosse|eleve|elevee|eleves|tard|recent|recente|haut|haute|fort|forte|important|importante)\b|\b(maximum|max|longest|slowest|highest|biggest|largest|latest|most expensive|most|heaviest)\b|\b(le|la|les) plus (lourd|lourde|lourds|jeune|jeunes)\b|\b(youngest|newest)\b/;
const MIN = /\b(le|la|les) (plus (court|courte|rapide|rapides|petit|petite|bas|basse|tot|ancien|ancienne|faible|vieux|vieil|vieille|vieilles)|moins (cher|chere|long|longue|grand|grande|eleve|elevee))\b|\b(minimum|min|shortest|fastest|cheapest|smallest|lowest|earliest|least|oldest|lightest)\b|\b(le|la|les) plus (leger|legere|legers)\b/;
const NUM_TXT = '(\\d{1,3}(?:[  ]\\d{3})+|\\d+)(?:[.,](\\d+))?';
/** Seuils, du plus précis au moins précis : « au moins 14 m », « 800 € ou moins », « avant 1980 », « plus de 500 ». */
const THRESHOLDS: [RegExp, '>=' | '<=' | '>' | '<'][] = [
  [new RegExp(`\\b(?:au moins|at least|pas moins de|no less than|minimum de|a partir de)\\s+${NUM_TXT}`, 'u'), '>='],
  [new RegExp(`\\b${NUM_TXT}\\s*(?:€|euros?|\\p{L}{1,8})?\\s+(?:ou plus|or more|et plus|minimum)\\b`, 'u'), '>='],
  [new RegExp(`\\b(?:au plus|at most|pas plus de|no more than|jusqu a|up to|maximum de)\\s+${NUM_TXT}`, 'u'), '<='],
  [new RegExp(`\\b${NUM_TXT}\\s*(?:€|euros?|\\p{L}{1,8})?\\s+(?:ou moins|or less|or fewer|maximum|max)\\b`, 'u'), '<='],
  [/\b(?:avant|before|prior to)\s+((?:1[89]|20)\d\d)()(?![\d/-])/, '<'],
  [/\b(?:apres|after|depuis|since)\s+((?:1[89]|20)\d\d)()(?![\d/-])/, '>'],
  [new RegExp(`\\b(?:superieure?s? a|plus de|au dela de|depass\\w*|over|more than|greater than|above)\\s+${NUM_TXT}`, 'u'), '>'],
  [new RegExp(`\\b(?:inferieure?s? a|moins de|en dessous de|under|less than|below)\\s+${NUM_TXT}`, 'u'), '<'],
];
function threshold(q: string): { op: string; n: string; unit: string; year: boolean } | null {
  for (const [r, op] of THRESHOLDS) {
    const m = r.exec(q);
    if (!m) continue;
    const n = `${m[1].replace(/[  ]/g, '')}${m[2] ? `.${m[2]}` : ''}`;
    const unit = (/^\s*(€|euros?|m²|m2|\p{L}+)/u.exec(q.slice(m.index + m[0].indexOf(m[1]) + m[1].length + (m[2] ? m[2].length + 1 : 0)))?.[1] ?? '').toLowerCase();
    return { op, n, unit, year: /^(1[89]|20)\d\d$/.test(n) && !m[2] };
  }
  return null;
}
const MORE = { test: (q: string) => !!threshold(q) };
const LESS = MORE;
/** « la décision la plus récente fait foi » parle de la réponse, pas d'un classement. */
const ABOUT_ANSWER = /\b(decision|reponse|information|version|valeur|note)s? (la|le) plus recente?\b/;
const LIST = /\b(quels|quelles|lesquels|lesquelles|liste|lister|which|list)\b/;
const HINT: [RegExp, string][] = [
  [/\b(cher|chere|chers|prix|coute|coutent|tarif|budget|montant|expensive|cheapest|price|cost)\b/, 'money'],
  [/\b(long|longue|lent|lente|rapide|court|courte|delai|jours|livre|livrer|temps|arriver|arrive|fastest|slowest|shortest|longest|days|delay)\b/, 'days'],
  [/\b(grand|grande|surface|petit|petite|largest|smallest)\b/, 'area'],
  [/\b(recent|recente|ancien|ancienne|tard|tot|latest|earliest|date)\b/, 'date'],
];
/** Clés de rangement d'Obsidian, pas des propriétés de la chose. */
const META = new Set(['tags', 'tag', 'aliases', 'alias', 'cssclasses', 'cssclass', 'publish', 'permalink']);
const DATE_TXT = '(\\d{4}-\\d\\d-\\d\\d|\\d{1,2}/\\d{1,2}/\\d{4}|\\d{1,2}(?:er)? \\p{L}+ \\d{4})';
/** Périodes nommées : « premier semestre 2026 », « 3e trimestre 2025 », « first half of 2026 », « Q2 2026 », « en mars 2026 ». */
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
function period(q: string): { from: string; to: string; text: string } | null {
  const pad = (n: number) => String(n).padStart(2, '0');
  const end = (y: string, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(+y, m, 0)).getUTCDate())}`;
  let m = /\b(premier|1er|first|1st|second|deuxieme|2e|2nd|2eme) (semestre|half)(?: de| of)? ((?:19|20)\d\d)\b/.exec(q);
  if (m) { const h = /^(premier|1er|first|1st)$/.test(m[1]) ? 0 : 1; return { from: `${m[3]}-${pad(h * 6 + 1)}-01`, to: end(m[3], h * 6 + 6), text: m[0] }; }
  m = /\b(?:(premier|1er|first|1st|deuxieme|2e|2eme|second|2nd|troisieme|3e|3eme|third|3rd|quatrieme|4e|4eme|fourth|4th) (?:trimestre|quarter)(?: de| of)?|q([1-4])) ((?:19|20)\d\d)\b/.exec(q);
  if (m) { const k = m[2] ? +m[2] - 1 : /^(premier|1er|first|1st)$/.test(m[1]) ? 0 : /^(deuxieme|2e|2eme|second|2nd)$/.test(m[1]) ? 1 : /^(troisieme|3e|3eme|third|3rd)$/.test(m[1]) ? 2 : 3; return { from: `${m[3]}-${pad(k * 3 + 1)}-01`, to: end(m[3], k * 3 + 3), text: m[0] }; }
  // « entre mars et juin 2026 », « between March and June 2026 »
  const ML = [...MONTHS, ...MONTHS_EN].join('|');
  const mi = (x: string) => MONTHS.indexOf(x) + 1 || MONTHS_EN.indexOf(x) + 1;
  m = new RegExp(`\\b(?:entre|between|de|from) (${ML}) (?:et|and|a|to) (${ML}) ((?:19|20)\\d\\d)\\b`).exec(q);
  if (m) return { from: `${m[3]}-${pad(mi(m[1]))}-01`, to: end(m[3], mi(m[2])), text: m[0] };
  m = new RegExp(`\\b(?:en|in|de|of|durant|during) (${[...MONTHS, ...MONTHS_EN].join('|')}) ((?:19|20)\\d\\d)\\b`).exec(q);
  if (m) { const k = (MONTHS.indexOf(m[1]) + 1 || MONTHS_EN.indexOf(m[1]) + 1); return { from: `${m[2]}-${pad(k)}-01`, to: end(m[2], k), text: m[0] }; }
  // Une année entière : « la plus chère de 2026 », « in 2025 » (pas « avant 2015 », qui est un seuil).
  m = /\b(?:de|en|in|of|durant|during|pour|for) ((?:19|20)\d\d)\b/.exec(q);
  if (m && !/\b(avant|apres|before|after|depuis|since|jusqu)\b/.test(q)) return { from: `${m[1]}-01-01`, to: `${m[1]}-12-31`, text: m[0] };
  return null;
}
const SINCE = new RegExp(`\\b(depuis le|depuis|since|apres le|after|a partir du|a partir de|from) ${DATE_TXT}`, 'u');
const BEFORE = new RegExp(`\\b(avant le|avant|before|jusqu au) ${DATE_TXT}`, 'u');
/** Glossaire anglais → français des noms de dossiers et de clés courants : une question en anglais sur un vault français. */
const EN_FR: Record<string, string> = {
  supplier: 'fournisseur', vendor: 'fournisseur', customer: 'client', client: 'client', project: 'projet', order: 'commande', invoice: 'facture',
  member: 'adherent', volunteer: 'benevole', bike: 'velo', bicycle: 'velo', part: 'piece', workshop: 'atelier', meeting: 'reunion', product: 'produit',
  employee: 'employe', staff: 'equipe', team: 'equipe', course: 'cours', trainer: 'formateur', property: 'bien', agent: 'agent', beer: 'biere', tank: 'cuve',
  venue: 'salle', hall: 'salle', opened: 'ouverture', opening: 'ouverture', open: 'ouverture', ingredient: 'ingredient', batch: 'brassin', task: 'tache', contact: 'contact', person: 'personne', people: 'personne', event: 'evenement', room: 'salle',
  price: 'prix', cost: 'cout', city: 'ville', status: 'statut', delivery: 'livraison', delay: 'delai', lead: 'delai', capacity: 'capacite', stock: 'stock',
  boat: 'bateau', ship: 'bateau', vessel: 'bateau', insurance: 'assurance', regatta: 'regate', race: 'regate', entrant: 'inscrit', participant: 'participant', berth: 'poste', pontoon: 'ponton', length: 'longueur', year: 'annee', town: 'ville', engine: 'moteur', contract: 'contrat', maintenance: 'entretien', repair: 'reparation', wind: 'vent', winner: 'vainqueur', builder: 'chantier',
  heaviest: 'poids', lightest: 'poids', heavy: 'poids', lourd: 'poids', lourde: 'poids', leger: 'poids', legere: 'poids', loyalty: 'fidelite', card: 'carte', species: 'espece',
  budget: 'budget', deadline: 'echeance', discount: 'remise', hours: 'heures', weight: 'poids', type: 'type', date: 'date', owner: 'responsable', amount: 'montant',
};
export const toFrench = (w: string): string => EN_FR[w.replace(/(ies)$/, 'y').replace(/s$/, '')] ?? w;
const NUMERIC = new Set(['money', 'days', 'number', 'area', 'date']);

export function autoPlan(reg: Registry, question: string, folderName: string): AutoPlan | null {
  const folder = resolveFolder(reg, folderName.split('/')[0]);
  const members = [...reg.entities.values()].filter((e) => e.path && e.folder === folder);
  if (members.length < 3) return null;
  const q = fold(question).replace(ABOUT_ANSWER, ' ');
  // Question elliptique (« clients basés à Brest ? », « fournisseurs avec un délai supérieur à 14 jours ») : une liste.
  const lead = (q.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w) && !/^(nos|vos|leurs|mes|tes)$/.test(w))[0] ?? '';
  const elliptic = sing(lead) === sing(nameKey(folder).split(' ')[0] ?? '') || MORE.test(q) || LESS.test(q);
  // « combien de chats … en tout » : un compte ; « en tout » ne fait une somme que sans « combien de ».
  const sumOnlyTotal = COUNT.test(q) && !/\b(total|totale|totales|totaux|somme|cumul\w*|additionn\w*|sum)\b/.test(q);
  const agg: AutoPlan['agg'] | null = MIN.test(q) ? 'min' : MAX.test(q) ? 'max' : SUM.test(q) && !sumOnlyTotal ? 'sum' : COUNT.test(q) ? 'count' : LIST.test(q) || elliptic ? 'list' : null;
  if (!agg) return null;
  const schema = folderSchema(reg, folder);
  const qWords = (q.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w));
  const qs = new Set([...qWords.map(sing), ...qWords.map((w) => sing(toFrench(w)))]);
  const qAll = new Set((q.match(/[\p{L}\p{N}]+/gu) ?? []).map(sing));
  const folderWords = new Set(nameKey(folder).split(' ').map(sing));
  const names = (attr: string) => [attr, ...(ALIAS_GROUPS.find((g) => g[0] === canon(attr)) ?? []), ...mergedInto(reg, folder, attr).map((m) => m.from)].flatMap((a) => nameKey(a).split(' ')).map(sing);

  const used = new Set<string>([...folderWords]);
  const refEq: string[] = []; // filtres « = » sur une fiche nommée
  // Les mots du calcul (« le plus haut », « la plus chère ») ne sont pas des filtres.
  for (const r of [MIN, MAX]) for (const w of (r.exec(q)?.[0] ?? '').split(' ')) if (w) used.add(sing(w));
  const where: string[] = [];
  // Période : « depuis le 1er septembre 2026 », « avant le 12/03/2026 » → filtre sur la clé de date du dossier.
  const dates = schema.filter((a) => a.vtype === 'date' && !META.has(a.attr));
  const per = period(q);
  if (per && dates.length) {
    const d = dates.find((a) => names(a.attr).some((w) => w.length > 3 && qs.has(w) && !folderWords.has(w))) ?? dates[0];
    where.push(`${d.label}>=${per.from}`, `${d.label}<=${per.to}`);
    names(d.attr).forEach((w) => used.add(w)); per.text.split(' ').forEach((w) => used.add(sing(w)));
  }
  const since = per ? null : SINCE.exec(q) ?? BEFORE.exec(q);
  if (since && dates.length) {
    const iso = typeValues(since[2], '', new Set(), []).find((t) => t.vtype === 'date')?.value;
    const d = dates.find((a) => names(a.attr).some((w) => w.length > 3 && qs.has(w) && !folderWords.has(w))) ?? dates[0];
    if (iso) { where.push(`${d.label}${SINCE.test(q) ? '>=' : '<'}${iso}`); names(d.attr).forEach((w) => used.add(w)); since[0].split(' ').forEach((w) => used.add(sing(w))); }
  }

  let select: string | undefined;
  const cmp = threshold(q);
  if (agg === 'sum' || agg === 'min' || agg === 'max' || cmp) {
    const numeric = schema.filter((a) => NUMERIC.has(a.vtype) && a.vtype !== 'date' || a.vtype === 'date' && /\b(recent|ancien|tard|tot|latest|earliest|date|vieux|vieil|vieille|vieilles|oldest|jeune|jeunes|youngest|newest|ne|nee|born|naissance)\b/.test(q));
    // L'unité du seuil désigne le type : « 800 € » un prix, « 300 m² » une surface ; une année, une clé à valeurs-années.
    // Sans seuil, l'unité demandée (« in kg », « en litres ») désigne aussi la clé.
    const asked = /\b(?:en|in) (kg|kilos?|kilogrammes?|g|grammes?|tonnes?|t|litres?|l|km|kilometres?|m|metres?|m2|€|euros?|heures?|h|jours?|days?|hours?)\b/.exec(q)?.[1];
    const cu = cmp?.unit ?? asked ?? '';
    const hint = /^(€|euro)/.test(cu) ? 'money' : /^(m²|m2)$/.test(cu) ? 'area' : HINT.find(([r]) => r.test(q))?.[1];
    const unitFam = cu && unitOf(cu) ? familyOf(unitOf(cu)!) : undefined;
    const valuesOf = (a: { attr: string }) => members.map((e) => currentValue(reg, e.key, a.attr)).filter((f) => f?.num !== undefined);
    const byYear = cmp?.year ? numeric.filter((a) => a.vtype === 'number' && (() => { const v = valuesOf(a); return v.length >= 3 && v.every((f) => f!.num! >= 1800 && f!.num! <= 2100 && Number.isInteger(f!.num)); })()) : [];
    const byUnit = unitFam ? numeric.filter((a) => valuesOf(a).some((f) => f!.unit && familyOf(f!.unit) === unitFam)) : [];
    // Nom de la clé dans la question, hors mots du dossier (« bénévoles » ne désigne pas « bénévole depuis »).
    const named = numeric.find((a) => names(a.attr).some((w) => w.length > 2 && qs.has(w) && !used.has(w)));
    const typed = numeric.filter((a) => a.vtype === hint);
    // Plusieurs clés du même type : la plus portée du dossier (le schéma est trié par nombre de notes).
    // « le plus vieux », « le plus récent » : la clé à valeurs-années ; « le plus long » : une clé de longueur (mètres…).
    const yearly = /\b(vieux|vieil|vieille|vieilles|ancien|ancienne|oldest|jeune|jeunes|youngest|newest|recent|recente)\b/.test(q)
      ? numeric.filter((a) => a.vtype === 'number' && (() => { const v = valuesOf(a); return v.length >= 3 && v.every((f) => f!.num! >= 1800 && f!.num! <= 2100 && Number.isInteger(f!.num)); })()) : [];
    const lengthy = /\b(long|longue|longs|longues|longueur|length|longest|court|courte|shortest)\b/.test(q) ? numeric.filter((a) => valuesOf(a).filter((f) => f!.unit && familyOf(f!.unit) === 'm').length >= 3) : [];
    // « le plus vieux » sans clé à valeurs-années : la date de naissance, de création ou de construction.
    const bornish = /\b(vieux|vieil|vieille|vieilles|oldest|jeune|jeunes|youngest|ne|nee|born)\b/.test(q) ? numeric.filter((a) => a.vtype === 'date' && /\b(naissance|ne|nee|born|birth|creation|construction|fondation)/.test(nameKey(a.attr))) : [];
    const pick = named ?? (yearly.length === 1 ? yearly[0] : undefined) ?? (bornish.length === 1 ? bornish[0] : undefined) ?? (lengthy.length === 1 ? lengthy[0] : undefined) ?? (byYear.length === 1 ? byYear[0] : undefined) ?? byUnit[0] ?? typed[0] ?? (numeric.length === 1 ? numeric[0] : undefined);
    if (!pick) return null;
    if (cmp) {
      // Seuil (« délai supérieur à 14 jours ») : un filtre, pas un calcul ; select reste pour sum/min/max.
      where.push(`${pick.label}${cmp.op}${cmp.n}`);
      if (agg === 'sum' || agg === 'min' || agg === 'max') select = pick.attr;
    } else select = pick.attr;
    names(pick.attr).forEach((w) => used.add(w));
  }

  // Filtres. Une fiche visée (« animé par Mathis Garnier ») : le nom entier, à l'identique. Un texte (« biporteur (cargo) »,
  // « Prêt à la vente ») : le mot de la question que portent une partie des valeurs, le plus courant d'entre eux.
  const attrs = schema.filter((a) => (a.vtype === 'text' || a.vtype === 'place' || a.vtype === 'ref') && a.attr !== select && !META.has(a.attr));
  const values = new Map<string, Map<string, number>>();
  for (const a of attrs) {
    const m = new Map<string, number>();
    for (const e of members) { const f = currentValue(reg, e.key, a.attr); if (f) m.set(f.value, (m.get(f.value) ?? 0) + 1); }
    values.set(a.attr, m);
  }
  for (const a of attrs.filter((x) => x.vtype === 'ref')) {
    let best = '';
    for (const [v] of values.get(a.attr)!) {
      // Tous les mots de la valeur, même d'une lettre (« Ponton K » ne vaut pas « Ponton I »).
      // Le mot qui reprend le dossier visé (« Rucher » de « Rucher Prairie du Moine ») peut manquer (« the Prairie du Moine apiary »).
      const tf = new Set(nameKey(reg.entities.get(nameKey(v))?.folder ?? '').split(' ').map(sing));
      const vw0 = nameKey(v).split(' ').filter(Boolean).map(sing);
      const vw = vw0.filter((w) => !tf.has(w)).length >= 2 ? vw0.filter((w) => !tf.has(w)) : vw0;
      if (vw.length && vw.some((w) => !STOP.has(w)) && vw.every((w) => qs.has(w) || qAll.has(w)) && v.length > best.length) best = v;
    }
    if (best) { where.push(`${a.label}=${best}`); refEq.push(`${a.label}=${best}`); nameKey(best).split(' ').map(sing).forEach((w) => used.add(w)); }
  }
  // Clé oui / non nommée dans la question (« missing an up-to-date insurance », « adhérents au club ») : un filtre
  // « =non » si la question nie ou dit un manque, « =oui » sinon.
  const boolAttrs = new Set<string>();
  for (const a of attrs.filter((x) => x.vtype !== 'ref')) {
    const m = values.get(a.attr)!;
    if (m.size < 2 || [...m.keys()].some((v) => !boolOf(v))) continue;
    boolAttrs.add(a.attr);
    const hit = names(a.attr).some((w) => w.length >= 4 && !STOP.has(w) && qs.has(w));
    if (!hit) continue;
    const neg = /\b(ne|n|pas|non|sans|aucun|aucune|jamais|missing|without|not|no|lack\w*|manqu\w*|absent\w*|expir\w*|refus\w*)\b|\b(don|doesn|didn|isn|aren|haven|hasn|won)(?:\s|'|’)?t\b/.test(q);
    where.push(`${a.label}=${neg ? 'non' : 'oui'}`); names(a.attr).forEach((w) => used.add(w));
  }
  for (const a of attrs.filter((x) => x.vtype !== 'ref' && !boolAttrs.has(x.attr))) {
    const m = values.get(a.attr)!;
    const total = [...m.values()].reduce((x, y) => x + y, 0);
    // Valeur de plusieurs mots écrite en entier dans la question (« Prairie du Moine ») : un filtre « = » sur elle.
    let whole = '';
    const capsQ = new Set((question.match(/\p{Lu}[\p{L}-]{2,}/gu) ?? []).map((w) => sing(fold(w))));
    for (const [v] of m) {
      if (!nameKey(v).split(' ').some((w) => capsQ.has(sing(w)))) continue; // un nom propre (« Prairie du Moine »), pas « prêt à la vente »
      const vw = nameKey(v).split(' ').filter(Boolean).map(sing);
      if (vw.filter((w) => !STOP.has(w)).length >= 2 && vw.every((w) => qAll.has(w) && !used.has(w)) && v.length > whole.length) whole = v;
    }
    if (whole) { where.push(`${a.label}=${whole}`); nameKey(whole).split(' ').map(sing).forEach((w) => used.add(w)); continue; }
    let best = ''; let bestN = 0; let bestEq = false; let usedWord = '';
    for (const raw of qWords) {
      const w = sing(raw);
      if (w.length < 3 || used.has(w)) continue;
      let n = 0; let asWritten = '';
      for (const [v, c] of m) { const hit = nameKey(v).split(' ').find((x) => sing(x) === w); if (hit) { n += c; asWritten ||= hit; } }
      if (n && n < total && n > bestN) { best = asWritten; bestN = n; bestEq = false; }
      // Classe de valeur (« chats » : chat, chatte, Félin, Cat ; « dog » : chien) : un filtre « = » sur la classe.
      const cls = vclass(w); let nc = 0;
      for (const [v, c] of m) if (vclass(nameKey(v)) === cls) nc += c;
      if (nc && nc < total && nc > bestN && nc > n) { best = cls; bestN = nc; bestEq = true; usedWord = w; }
    }
    if (best) { where.push(`${a.label}${bestEq ? '=' : '~'}${best}`); used.add(sing(best)); if (usedWord) used.add(usedWord); }
  }
  // Un nom propre partagé par une partie des notes (« les projets Orion »).
  const caps = new Set((question.match(/\p{Lu}[\p{L}-]{2,}/gu) ?? []).map((w) => sing(fold(w))));
  for (const raw of qWords) {
    const w = sing(raw);
    if (where.length >= 4) break;
    if (w.length < 4 || used.has(w) || !caps.has(w) && schema.some((a) => names(a.attr).includes(w))) continue;
    const inName = members.filter((e) => nameKey(e.label).split(' ').map(sing).includes(w)).length;
    if (inName && inName < members.length) { where.push(`nom~${raw}`); used.add(w); }
  }
  const nm = where.filter((w) => w.startsWith('nom~'));
  if (nm.length > 1 && /\b(et|and|ou|or)\b/.test(q)) where.splice(0, where.length, ...where.filter((w) => !w.startsWith('nom~')), `nom~${nm.map((w) => w.slice(4)).join('|')}`);
  // « les soins de Sushi » : une fiche nommée (Animal=Sushi) a des membres, le « contient » deviné (Motif~soins) les vide.
  // Le filtre deviné est retiré ; jamais quand rien ne désigne une fiche (une absence doit rester une absence).
  if (refEq.length && where.some((w) => /^[^=<>!~]+~/.test(w) && !w.startsWith('nom~'))) {
    const parse = (ws: string[]) => ws.map((w) => parseWhere(w)).filter((w): w is NonNullable<typeof w> => !!w);
    if (query(reg, { folder, where: parse(refEq), limit: 1 }).total && !query(reg, { folder, where: parse(where), limit: 1 }).total) {
      for (let i = where.length - 1; i >= 0; i--) if (/^[^=<>!~]+~/.test(where[i]) && !where[i].startsWith('nom~')) where.splice(i, 1);
    }
  }
  if (!where.length && agg !== 'min' && agg !== 'max' && agg !== 'sum') return null;
  return { folder, where, select, agg };
}

/** Dossier d'une question d'ensemble qui ne le nomme pas : celui dont les valeurs écrites portent le plus de mots de la question. */
export function guessFolder(reg: Registry, question: string): string {
  const q = fold(question).replace(ABOUT_ANSWER, ' ');
  const qs0 = (q.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w) && !/^(nos|vos|leurs|mes|tes)$/.test(w));
  const folders = new Set([...reg.entities.values()].filter((e) => e.path && e.folder).map((e) => e.folder));
  const qs = new Set((q.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 4 && !STOP.has(w)).flatMap((w) => [sing(w), sing(toFrench(w))]));
  // Le nom du dossier, au singulier ou au pluriel (« quel fournisseur » → Fournisseurs), ou même début de 5 lettres
  // (« regattas » → Régates).
  const pre = new Set([...qs].filter((w) => w.length >= 5).map((w) => w.slice(0, 5)));
  const named = [...folders].filter((f) => nameKey(f).split(' ').map(sing).every((w) => qs.has(w) || w.length >= 5 && pre.has(w.slice(0, 5))));
  // Deux dossiers nommés (« quels refuges ont eu des interventions », « le plus long bateau du ponton B ») : celui dont
  // les fiches pointent vers l'autre (les interventions renvoient au refuge, les bateaux au ponton).
  if (named.length > 1) {
    const linksTo = (from: string, to: string) => { const who = new Set<string>(); for (const f of reg.facts) if (f.ref && f.attr && reg.entities.get(f.entity)?.folder === from && reg.entities.get(f.ref)?.folder === to) who.add(f.entity); return who.size; };
    const pointing = named.filter((a) => named.some((b) => b !== a && linksTo(a, b) >= 3));
    if (pointing.length === 1) return pointing[0];
  }
  const leading = [...folders].find((f) => qs0.length && [sing(qs0[0]), sing(toFrench(qs0[0]))].includes(sing(nameKey(f).split(' ')[0])));
  if (leading) return leading;
  if (!(MIN.test(q) || MAX.test(q) || SUM.test(q) || COUNT.test(q) || LIST.test(q) || /\b(qui|who)\b/.test(q))) return '';
  // Un petit dossier nommé en passant (« suivis à la clinique ») ne l'emporte pas sur le dossier dont les valeurs portent
  // la classe nommée par la question (« furets » → les fiches d'animaux).
  const qcls0 = new Set((q.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !STOP.has(w)).map(sing).filter((w) => vclass(w) !== w || w.length >= 4).map(vclass));
  if (named.length === 1 && qcls0.size) {
    const size = (f: string) => [...reg.entities.values()].filter((e) => e.path && e.folder === f).length;
    const hits = new Map<string, number>();
    for (const f of reg.facts) { if (!f.attr || f.vtype !== 'text' || !qcls0.has(vclass(nameKey(f.value)))) continue; const fo = reg.entities.get(f.entity)?.folder; if (fo) hits.set(fo, (hits.get(fo) ?? 0) + 1); }
    const top = [...hits].sort((a, b) => b[1] - a[1])[0];
    if (top && top[0] !== named[0] && top[1] >= 3 && size(named[0]) * 5 < size(top[0])) return top[0];
  }
  if (named.length === 1) return named[0];
  if (named.length > 1) {
    // Sinon, celui que la question nomme d'abord.
    const at = (f: string) => { const w = sing(nameKey(f).split(' ')[0]); const i = (q.match(/[\p{L}\p{N}]+/gu) ?? []).findIndex((x) => sing(x) === w || sing(toFrench(x)) === w || x.length >= 5 && w.length >= 5 && x.slice(0, 5) === w.slice(0, 5)); return i < 0 ? 1e9 : i; };
    return [...named].sort((a, b) => at(a) - at(b))[0];
  }
  const score = new Map<string, number>();
  // Mots de la question ramenés à leur classe de valeur (« chats » → chat, « dog » → chien), seulement s'ils en ont une.
  const qcls = new Set((q.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !STOP.has(w)).map(sing).filter((w) => vclass(w) !== w || w.length >= 4).map(vclass));
  for (const f of reg.facts) {
    if (f.vtype !== 'text' && f.vtype !== 'place' || !f.attr) continue;
    const e = reg.entities.get(f.entity);
    if (!e?.path || !e.folder) continue;
    if (nameKey(f.value).split(' ').some((w) => qs.has(sing(w))) || qcls.has(vclass(nameKey(f.value)))) score.set(e.folder, (score.get(e.folder) ?? 0) + 1);
  }
  const ranked = [...score].sort((a, b) => b[1] - a[1]);
  if (ranked.length && ranked[0][1] >= 2 && (ranked.length === 1 || ranked[0][1] >= 2 * ranked[1][1])) return ranked[0][0];
  // À défaut : le dossier dont les CLÉS portent des mots de la question (« insurance » → la clé « Insurance OK » des bateaux).
  const byKey = new Map<string, number>();
  for (const [folder, keys] of reg.folderKeys) {
    if (!folder || !folders.has(folder)) continue;
    let n = 0;
    for (const [k, c] of keys) if (c >= 3 && k.split(' ').some((w) => w.length >= 4 && !STOP.has(w) && (qs.has(sing(w)) || w.length >= 5 && pre.has(w.slice(0, 5))))) n++;
    if (n) byKey.set(folder, n);
  }
  const kr = [...byKey].sort((a, b) => b[1] - a[1]);
  return kr.length && (kr.length === 1 || kr[0][1] > kr[1][1]) ? kr[0][0] : '';
}
