/**
 * Signal d'absence prudent pour « ask ». Le moteur ne dit « absent » que dans trois cas vérifiables sur tout le vault :
 * 1. un nom propre de la question n'apparaît dans aucune note, ni sous une graphie proche (faute de frappe) ;
 * 2. un attribut connu (téléphone, IBAN…) n'apparaît dans aucune note sous aucun de ses synonymes ;
 * 3. une chose connue avec certitude n'a pas de valeur pour un attribut que la plupart des notes de son dossier portent,
 *    et aucune ligne du vault ne cite ensemble la chose et l'attribut.
 * Les passages restent rendus en dessous : le signal n'enlève rien. Pur.
 */
import { ALIAS_GROUPS, canon, factsFor, findEntities, folderSchema, nameKey, vclass, type Registry } from '../facts';
import { fold, STOP } from './search';
import { near } from './spell';

const VOCAB = new WeakMap<Map<string, string>, Set<string>>();
function vocab(files: Map<string, string>): Set<string> {
  let v = VOCAB.get(files);
  if (!v) {
    v = new Set();
    for (const [path, text] of files) for (const w of fold(`${path} ${text}`).match(/[\p{L}\p{N}]+/gu) ?? []) v.add(w);
    VOCAB.set(files, v);
  }
  return v;
}

const known = (w: string, v: Set<string>): boolean => {
  if (v.has(w)) return true;
  const max = w.length >= 7 ? 2 : 1;
  for (const x of v) if (x[0] === w[0] || x[1] === w[1]) if (near(w, x, max)) return true;
  return false;
};

const MARK = 'NOT IN VAULT';
/** Attributs qu'on écrit toujours avec leur nom (« IBAN : … ») : leur mot absent de tout le vault veut dire valeur absente. Pas « prix » : « 52 € » se passe du mot. */
const IDENTIFIERS = new Set(['telephone', 'email', 'iban', 'tva', 'siret', 'loyer', 'salaire']);
export function absenceLines(files: Map<string, string>, reg: Registry | undefined, question: string, original = question): string[] {
  const v = vocab(files);
  const out: string[] = [];
  // 1. Noms propres absents (hors premier mot de la question).
  const tokens = question.split(/[.?!:;]\s+/).flatMap((p) => (p.match(/[\p{L}][\p{L}'’-]*/gu) ?? []).slice(1));
  for (const t of tokens) {
    if (!/^\p{Lu}/u.test(t) || t.length < 4) continue;
    const f = fold(t).replace(/['’-]/g, '');
    // Nom composé (« Saint-Roch », « Hautmont-sur-Lys », « l'Étang ») : le vault l'écrit en mots séparés ; connu si chacun l'est.
    const parts = fold(t).split(/['’-]+/).filter((x) => x.length >= 3 && !STOP.has(x));
    if (STOP.has(f) || known(f, v) || parts.length > 1 && parts.every((x) => known(x, v))) continue;
    out.push(`${MARK}: no note mentions "${t}" or a near spelling, nothing found for it. Unless a passage below names it, answer that the vault does not say it.`);
  }
  // 2. Attribut connu jamais écrit, sous aucun synonyme.
  // Mots d'attribut lus aussi dans la question d'origine : le correcteur peut changer « portable » en « potable ».
  const qw = new Set(fold(`${question} ${original}`).match(/[\p{L}\p{N}]+/gu) ?? []);
  for (const g of ALIAS_GROUPS.filter((x) => IDENTIFIERS.has(x[0]))) {
    const asked = g.find((a) => !a.includes(' ') && qw.has(a));
    if (!asked || g.some((a) => (a.includes(' ') ? false : v.has(a)))) continue;
    const vt = g[0] === 'telephone' ? 'phone' : g[0] === 'email' ? 'email' : '';
    if (vt && reg && reg.facts.some((f) => f.vtype === vt)) continue;
    out.push(`${MARK}: no note mentions "${asked}" (nor ${g.filter((a) => a !== asked).join(', ')}), nothing found for it. Unless a passage below gives it, answer that the vault does not say it.`);
  }
  // 3. Valeur jamais écrite pour une chose connue, alors que son dossier la porte d'habitude.
  if (reg) {
    for (const e of findEntities(reg, question, true).filter((x) => x.path && x.folder).slice(0, 2)) {
      const members = [...reg.entities.values()].filter((x) => x.path && x.folder === e.folder).length;
      for (const a of folderSchema(reg, e.folder)) {
        if (a.members < 5 || a.members < members * 0.3) continue;
        const names = new Set([a.attr, ...(ALIAS_GROUPS.find((g) => g[0] === canon(a.attr)) ?? [])].map((x) => nameKey(x)));
        if (![...names].some((n) => !n.includes(' ') && qw.has(n))) continue;
        if (factsFor(reg, e.key, a.attr).length) continue;
        // Une valeur de cette clé connue ailleurs dans le dossier (« Bengal ») écrite dans la note : la valeur y est, en phrase.
        const text = ` ${nameKey(files.get(e.path!) ?? '')} `;
        const known = new Set(reg.facts.filter((f) => f.attr === a.attr && f.kind !== 'prose' && reg.entities.get(f.entity)?.folder === e.folder).map((f) => nameKey(f.value)).filter((v) => v.length >= 4));
        if ([...known].some((v) => text.includes(` ${v} `))) continue;
        // Le mot de la clé écrit dans la note, dans une autre langue (« box » pour « panier », « Estado » pour « statut ») : elle en parle.
        const single = [...names].filter((n) => !n.includes(' '));
        const asConcept = new Set(single.map(vclass));
        if (text.split(' ').some((w) => w.length >= 3 && !single.includes(w) && asConcept.has(vclass(w)))) continue;
        // Une valeur du même type sous une autre clé (« Hourly rate » pour « taux ») : pas d'absence.
        if (a.vtype !== 'text' && (reg.bySubject.get(e.key) ?? []).some((f) => f.vtype === a.vtype)) continue;
        const label = fold(e.label);
        const together = [...files.values()].some((text) => fold(text).split('\n').some((l) => l.includes(label) && [...names].some((n) => l.includes(n))));
        if (together) continue;
        out.push(`${MARK}: "${a.label}" of ${e.label} is written in no note (${a.members} other ${e.folder} notes have one), nothing found for it. Unless a passage below gives it, answer that the vault does not say it.`);
      }
    }
  }
  if (reg) {
    const found = findEntities(reg, question, true).filter((x) => x.path).slice(0, 3);
    // 4. Nom suivi d'un numéro qu'aucune note ne porte (« Ker-Avel II » quand seule « Ker-Avel » existe) : une autre chose.
    for (const e of found) {
      const esc = e.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`${esc}\\s+(II|III|IV|V|VI|VII|VIII|IX|X|\\d{1,2}|bis|ter|jr|junior|senior)\\b`, 'iu').exec(question);
      if (!m || reg.entities.has(nameKey(`${e.label} ${m[1]}`))) continue;
      out.unshift(`${MARK}: no note is named "${e.label} ${m[1]}" (only "${e.label}", a different thing), nothing found for it. Unless a passage below names it, answer that the vault does not say it.`);
    }
  }
  return [...new Set(out)].slice(0, 3);
}
