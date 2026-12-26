/**
 * Moteur de faits, phase 1 : extraction locale à UN fichier, sans état global (donc recalculable seule quand le
 * fichier change). Chaque valeur écrite (propriété YAML, ligne « Clé : valeur », cellule de tableau, élément de liste,
 * phrase) devient un fait brut, typé, situé (chemin, ligne) et qualifié par son « rang » (décision, fiche, journal,
 * proposition, archive). Le sujet n'est pas encore résolu : c'est la phase 2 (`registry.ts`), qui connaît tous les noms.
 * Pur : ni Obsidian ni Node. Les secrets sont masqués avant toute lecture.
 */
import { entryValue, parseProperties } from '../track/frontmatter';
import { redact } from '../secrets';
import { fold, stem, STOP } from '../agent/search';

export type VType = 'email' | 'phone' | 'date' | 'money' | 'days' | 'area' | 'number' | 'ref' | 'place' | 'text';
export type Kind = 'yaml' | 'kv' | 'table' | 'list' | 'prose';
/** Du plus fort au plus faible : une décision datée l'emporte sur une fiche, une archive ne l'emporte sur rien. */
export type Standing = 'decision' | 'record' | 'journal' | 'proposal' | 'archive';
export const STANDING_RANK: Record<Standing, number> = { decision: 4, record: 3, journal: 2, proposal: 1, archive: 0 };

export interface RawFact {
  /** Texte d'un sujet explicite (1re cellule d'un tableau, tête d'un élément « - X : v »), résolu en phase 2. */
  subject: string | null;
  /** Le sujet candidat a la forme d'un nom propre (« Coffret Ambre »), pas d'une clé (« Délai de livraison »). */
  namey: boolean;
  attr: string; // clé repliée, '' pour une phrase
  attrLabel: string;
  raw: string; // valeur telle qu'écrite (secrets masqués)
  line: number; // 1-based
  kind: Kind;
  standing: Standing;
}

export interface FileFacts {
  path: string;
  label: string; // nom de la note sans dossier ni extension
  folder: string; // dossier racine ('' à la racine)
  date: string; // AAAA-MM-JJ ou ''
  stale: boolean;
  raws: RawFact[];
  links: string[]; // cibles de liens [[…]], repliées (nom seul)
  places: string[]; // valeurs des clés de lieu (domaine appris)
  pseudo: { key: string; label: string }[]; // pseudo-entités définies ici (lignes de tableau, sujets de liste)
}

/** Synonymes d'attributs (français, anglais) : « Status: » et « statut » sont le même attribut. Forme canonique à gauche. */
export const ALIAS_GROUPS: string[][] = [
  ['statut', 'status', 'etat', 'state'], ['prix', 'price', 'tarif', 'cout', 'cost'], ['ville', 'city', 'town'],
  ['surface', 'area', 'superficie'], ['telephone', 'tel', 'phone', 'mobile', 'portable'], ['email', 'mail', 'e mail', 'courriel'],
  ['echeance', 'deadline', 'due', 'due date'], ['delai', 'delay', 'lead time'], ['duree', 'duration'], ['debut', 'start', 'start date'], ['fin', 'end', 'end date'],
  ['entreprise', 'company', 'societe'], ['adresse', 'address'], ['responsable', 'owner'], ['client', 'customer'],
  ['iban', 'rib', 'bic'], ['tva', 'vat'], ['siret', 'siren'], ['loyer', 'rent'], ['salaire', 'salary', 'remuneration'],
  ['type', 'nature', 'kind', 'categorie', 'category'], ['depuis', 'since'], ['capacite', 'capacity', 'places', 'lits', 'beds'],
  ['altitude', 'alt', 'elevation'], ['poids', 'weight', 'masse'], ['distance', 'longueur', 'length'], ['secteur', 'sector', 'zone'],
];
const ALIAS = new Map<string, string>(ALIAS_GROUPS.flatMap((g) => g.map((a) => [a, g[0]] as [string, string])));
/** Attribut canonique d'une clé déjà repliée. */
export const canon = (key: string): string => ALIAS.get(key) ?? key;
const NAMEKEYS = new Map<string, string>();
const nameKeyRaw = (text: string): string => (fold(text).match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
/** Clé de nom (minuscules, sans accents ni ponctuation) ; mise en cache bornée, comme `fold`. */
export const nameKey = (text: string): string => {
  if (text.length > 160) return nameKeyRaw(text);
  let k = NAMEKEYS.get(text);
  if (k === undefined) { if (NAMEKEYS.size >= 200_000) NAMEKEYS.clear(); k = nameKeyRaw(text); NAMEKEYS.set(text, k); }
  return k;
};
export const words = (text: string): string[] => (fold(text).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
export const labelOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
const linkName = (target: string): string => nameKey(labelOf(target.split('|')[0].split('#')[0].trim()));

const DATE_KEYS = new Set(['date', 'updated', 'modified', 'modifie', 'mis a jour', 'created', 'cree']);
const STATUS_KEYS = new Set(['status', 'statut', 'etat', 'state']);
const PLACE_KEYS = /^(ville|lieu|city|location|localisation|salle|room|site)$/;
const STALE_PATH = /(^|\/)(archives?|archived|obsolete|obsoletes|perimes?|old|ancien|anciens|deprecated)(\/|$)|\b(perime|obsolete|archive|deprecated)\b/;
const STALE_STATUS = /^(archive|archivee?|obsolete|perimee?|deprecated|abandonnee?|remplacee?|superseded)$/;
const JOURNAL_PATH = /(^|\/)(journal|journaux|daily|dailies|quotidien|notes du jour|jour)(\/|$)/;
const DECISION_HEAD = /^(decision|decisions|decide|arrete|arretee|tranche|valide|validee|resolution|decided|agreed|approved)$/;
const PROPOSAL_HEAD = /^(proposition|propositions|proposal|idee|idees|idea|suggestion|piste|option|hypothese)$/;
const REJECTED = /\b(non retenue?s?|pas retenue?s?|non adoptee?s?|pas adoptee?s?|rejetee?s?|refusee?s?|ecartee?s?|abandonnee?s?|not adopted|rejected|declined)\b/;
/** Au moins deux mots à majuscule en tête : un nom, pas une clé. */
const NAMEY = /^\p{Lu}[\p{L}\p{N}’'-]*\s+(?:(?:de|du|des|la|le|les|d’|l’|&)\s+)?[\p{Lu}\p{N}]/u;
const ISO = /\b(20\d\d-[01]\d-[0-3]\d)\b/;

/** Rang d'une ligne : la tête de la ligne (« Décision : … ») ou une mention de rejet décide. */
function standingOf(head: string, line: string, base: Standing): Standing {
  const h = nameKey(head).split(' ')[0] ?? '';
  const f = fold(line);
  // « Proposition refusée » écarte la ligne ; « A refusé la carte » (quelqu'un a refusé) est un fait, pas une proposition.
  const passive = f.replace(/\b(a|ont|avait|avaient|aurait|has|have|had)\s+(refuse|rejete|ecarte|abandonne|declined|rejected)\w*/g, ' ');
  if (REJECTED.test(passive) || PROPOSAL_HEAD.test(h)) return base === 'archive' ? 'archive' : 'proposal';
  if (DECISION_HEAD.test(h) && base !== 'archive') return 'decision';
  return base;
}

export function extractFile(path: string, source: string): FileFacts {
  const content = redact(source);
  const label = labelOf(path);
  const folder = path.includes('/') ? path.slice(0, path.indexOf('/')) : '';
  const parsed = parseProperties(content);
  const props = new Map<string, string>();
  for (const e of parsed.entries) props.set(nameKey(e.key), entryValue(e));
  const status = [...STATUS_KEYS].map((k) => props.get(k)).find(Boolean) ?? '';
  const fpath = fold(path.replace(/\.md$/i, ''));
  const stale = STALE_PATH.test(fpath) || STALE_STATUS.test(nameKey(status).replace(/ /g, ''));
  const date = ISO.exec(label)?.[1] ?? [...DATE_KEYS].map((k) => ISO.exec(props.get(k) ?? '')?.[1]).find(Boolean) ?? '';
  const isJournal = JOURNAL_PATH.test(fold(path)) || /^\d{4}-\d\d-\d\d$/.test(label);
  const base: Standing = stale ? 'archive' : isJournal ? 'journal' : 'record';

  const raws: RawFact[] = [];
  const links: string[] = [];
  const places: string[] = [];
  const pseudo: FileFacts['pseudo'] = [];
  const addPseudo = (text: string) => { const key = nameKey(text); if (key && key !== nameKey(label) && !pseudo.some((p) => p.key === key)) pseudo.push({ key, label: text.trim() }); };

  for (const e of parsed.entries) {
    const value = entryValue(e);
    const key = canon(nameKey(e.key));
    if (!value || STATUS_KEYS.has(key) && STALE_STATUS.test(nameKey(value).replace(/ /g, ''))) continue;
    if (PLACE_KEYS.test(key)) places.push(nameKey(value));
    raws.push({ subject: null, namey: false, attr: key, attrLabel: e.key, raw: value, line: e.line + 1, kind: 'yaml', standing: base });
  }

  const lines = content.split(/\r?\n/);
  const start = parsed.close >= 0 ? parsed.close + 1 : 0;
  let header: string[] = [];
  let dataRows = 0;
  let fence = false;
  for (let i = start; i < lines.length; i++) {
    // Callout « > [!info] » : son contenu est du texte de la note comme un autre.
    let text = lines[i].replace(/^(\s*>\s?)+/, '');
    if (/^\s*(```|~~~)/.test(text)) { fence = !fence; continue; }
    if (fence) continue;
    for (const m of text.matchAll(/\[\[([^\]]+)\]\]/g)) { const t = linkName(m[1]); if (t && !links.includes(t)) links.push(t); }
    if (/^\s*\[![\w-]+\][-+]?/.test(text)) text = text.replace(/^\s*\[![\w-]+\][-+]?\s*/, '## ');
    // Champs Dataview au fil du texte : « [délai:: 9 jours] », « (couleur:: rouge) ».
    for (const m of text.matchAll(/[[(]([\p{L}][\p{L}\p{N} _'’-]{0,40}?)::\s*([^\])]+?)\s*[\])]/gu)) {
      const head = m[1].trim(); const key = canon(nameKey(head));
      if (PLACE_KEYS.test(key)) places.push(nameKey(m[2]));
      raws.push({ subject: null, namey: false, attr: key, attrLabel: head, raw: m[2], line: i + 1, kind: 'kv', standing: standingOf(head, m[2], base) });
    }
    // Titre-clé : « ## Prix » puis la valeur seule sur la ligne suivante.
    const hk = /^#{2,6}\s+\**([\p{L}][\p{L}\p{N}’' ()/-]{0,30}?)\**\s*$/u.exec(text);
    if (hk && hk[1].split(/\s+/).length <= 4) {
      let j = i + 1; while (j < lines.length && !lines[j].replace(/^(\s*>\s?)+/, '').trim()) j++;
      const val = (lines[j] ?? '').replace(/^(\s*>\s?)+/, '').trim();
      if (val && val.length <= 40 && val.split(/\s+/).length <= 5 && /\d|@/.test(val) && !/^(#|\||[-*+]\s|\d+[.)]\s)/.test(val) && !/:\s|\s[·•]\s/.test(val)) {
        const head = hk[1].trim();
        raws.push({ subject: null, namey: false, attr: canon(nameKey(head)), attrLabel: head, raw: val, line: j + 1, kind: 'kv', standing: standingOf(head, val, base) });
        i = j; header = []; continue;
      }
    }
    if (/^\s*\|/.test(text)) {
      const cells = text.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      if (!header.length) { header = cells; dataRows = 0; continue; }
      dataRows++;
      // Table verticale « Champ | Valeur » : une ligne par clé de la note elle-même, pas une ligne par entité.
      if (cells.length === 2 && header.length === 2 && (VERT_KEY.test(nameKey(header[0])) || VERT_VAL.test(nameKey(header[1])))) {
        const head = cells[0].replace(/\*\*/g, '').trim(); const cell = cells[1];
        if (!head || !cell) continue;
        const key = canon(nameKey(head));
        if (PLACE_KEYS.test(key)) places.push(nameKey(cell));
        raws.push({ subject: null, namey: false, attr: key, attrLabel: head, raw: cell, line: i + 1, kind: 'kv', standing: standingOf(head, cell, base) });
        continue;
      }
      // Table d'une seule ligne de données dont la 1re cellule n'est ni un lien ni sous un titre de nom (« | Type |
      // Longueur | … | » puis « | Voilier | 12 m | … | ») : elle décrit la note elle-même, chaque colonne est une clé.
      const next = (lines[i + 1] ?? '').replace(/^(\s*>\s?)+/, '');
      if (dataRows === 1 && !/^\s*\|/.test(next) && (!/\[\[/.test(cells[0]) || ROLE_HEAD.test(nameKey(header[0] ?? ''))) && !NAME_HEAD.test(nameKey(header[0] ?? '')) && header.length === cells.length && header.length >= 3) {
        cells.forEach((cell, j) => {
          const head = (header[j] ?? '').replace(/\*\*/g, '').trim();
          if (!head || !cell) return;
          const key = canon(nameKey(head));
          if (PLACE_KEYS.test(key)) places.push(nameKey(cell));
          raws.push({ subject: null, namey: false, attr: key, attrLabel: head, raw: cell, line: i + 1, kind: 'kv', standing: standingOf(head, cell, base) });
        });
        continue;
      }
      const subject = cells[0].replace(/\[\[([^\]|#]+)(?:[^\]]*)\]\]/g, '$1');
      if (!subject) continue;
      addPseudo(labelOf(subject));
      cells.slice(1).forEach((cell, j) => {
        const attrLabel = header[j + 1] ?? '';
        if (!cell) return;
        if (PLACE_KEYS.test(nameKey(attrLabel))) places.push(nameKey(cell));
        raws.push({ subject: labelOf(subject), namey: true, attr: canon(nameKey(attrLabel)), attrLabel, raw: cell, line: i + 1, kind: 'table', standing: standingOf('', cell, base) });
      });
      continue;
    }
    header = [];
    if (/^\s*(#|$)/.test(text) || /^---\s*$/.test(text)) continue;
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?(.*)$/.exec(text);
    const body = item ? item[1] : text;
    const kv = /^\**([\p{L}][\p{L}\p{N}’' ()/-]{0,40}?)\**\s*::?\s+(.+)$/u.exec(body);
    // « Extraction du 18/09/2026 : 134 kilos… » : une date complète dans l'intitulé, c'est une phrase datée, pas une clé
    // (« Production 2025 » reste une clé).
    const datedHead = !!kv && /\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|\d{4}-\d\d-\d\d|\b\d{1,2}(?:er)?\s+\p{L}{3,}\s+\d{4}\b/u.test(kv[1]);
    if (kv && !/^https?$/i.test(kv[1]) && !datedHead) {
      const head = kv[1].trim();
      const standing = standingOf(head, body, base);
      const key = canon(nameKey(head));
      if (PLACE_KEYS.test(key)) places.push(nameKey(kv[2].replace(/[.;]\s*$/, '')));
      const marker = DECISION_HEAD.test(key) || PROPOSAL_HEAD.test(key);
      if (marker) raws.push({ subject: null, namey: false, attr: '', attrLabel: '', raw: kv[2], line: i + 1, kind: 'prose', standing });
      else if (item) {
        const namey = NAMEY.test(head);
        if (namey) addPseudo(head);
        raws.push({ subject: head, namey, attr: key, attrLabel: head, raw: kv[2], line: i + 1, kind: 'list', standing });
      } else {
        // Ligne composée « Massif : X · alt. 2549 · 30 lits » : chaque segment est son propre champ.
        const parts = kv[2].split(/\s+[·•|]\s+/);
        raws.push({ subject: null, namey: false, attr: key, attrLabel: head, raw: parts[0], line: i + 1, kind: 'kv', standing });
        for (const seg of parts.slice(1)) {
          const kw = /^(\p{L}[\p{L}’' ]{0,20}?)\.?\s*:?\s+(\d.*)$/u.exec(seg); // « alt. 2549 »
          const wk = /^(\d[\d  .,]*)\s*(\p{L}{3,})\.?$/u.exec(seg); // « 30 lits »
          if (kw) raws.push({ subject: null, namey: false, attr: canon(nameKey(kw[1])), attrLabel: kw[1].trim(), raw: kw[2], line: i + 1, kind: 'kv', standing });
          else if (wk && !unitOf(wk[2])) raws.push({ subject: null, namey: false, attr: canon(nameKey(wk[2])), attrLabel: wk[2], raw: wk[1], line: i + 1, kind: 'kv', standing });
          else raws.push({ subject: null, namey: false, attr: '', attrLabel: '', raw: seg, line: i + 1, kind: 'prose', standing });
        }
      }
      continue;
    }
    raws.push({ subject: null, namey: false, attr: '', attrLabel: '', raw: body, line: i + 1, kind: 'prose', standing: standingOf('', body, base) });
  }
  return { path, label, folder, date, stale, raws, links, places: places.filter(Boolean), pseudo };
}

/** Titre de 1re colonne qui nomme la ligne : la table liste des entités, pas la note. */
// 1re colonne qui joue un rôle (« départ », « from ») : le lien est une valeur, pas le sujet de la ligne.
const ROLE_HEAD = /^(depart|departure|arrivee|arrival|from|to|start|end|origine|origin|destination|debut|fin|vers)$/;
const NAME_HEAD = /^(nom|noms|name|names|titre|title|entite|entity|qui|who|libelle|label|personne|person)$/;
const VERT_KEY = /^(champ|champs|cle|key|field|attribut|attribute|propriete|property|parametre|parameter|caracteristique|info|information|element|item)s?$/;
const VERT_VAL = /^(valeur|value|valeurs|values|detail|details|contenu|content)$/;

/* ---------- valeurs typées ---------- */
export interface Typed { vtype: VType; value: string; num?: number; unit?: string }
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const PHONE = /(?:\+\d{1,3}[ .]?)?\b0?\d(?:[ .]?\d\d){4}\b/;
// « 09/07/2026 », et en allemand « 09.07.2026 ».
const FR_DATE = /\b([0-3]?\d)([/.])([01]?\d)\2((?:19|20)\d\d)\b/;
const MONEY = /(?:(\d[\d  .,]*)\s?(?:€|eur\b|euros?\b))|(?:(?:[$€]|\beur\b)\s?(\d{1,3}(?:[  ]\d{3})+(?:[.,]\d+)?|\d[\d,.]*))/i;
const AREA = /(\d[\d  .,]*)\s?(?:m²|m2|mètres? carrés|metres? carres|sq ?ft)(?![\p{L}\d])/iu;
const MONTHS = ['janv', 'fevr', 'mars', 'avri', 'mai', 'juin', 'juil', 'aout', 'sept', 'octo', 'nove', 'dece'];
const TXT_DATE = /\b([0-3]?\d)(?:er|st|nd|rd|th)? (janv\w*|fevr\w*|mars|avril|mai|juin|juil\w*|aout|sept\w*|octo\w*|nove\w*|dece\w*|january|february|march|april|may|june|july|august|september|october|november|december) ((?:19|20)\d\d)\b/;
/** « March 3, 2025 » : mois anglais d'abord. */
const EN_DATE = /\b(january|february|march|april|may|june|july|august|september|october|november|december) ([0-3]?\d)(?:st|nd|rd|th)?,? ((?:19|20)\d\d)\b/;
const EN_MONTHS = ['janu', 'febr', 'marc', 'apri', 'may', 'june', 'july', 'augu', 'sept', 'octo', 'nove', 'dece'];
const monthIndex = (m: string): number => { const i = MONTHS.indexOf(m.slice(0, 4)); return i >= 0 ? i : EN_MONTHS.indexOf(m.length <= 4 ? m : m.slice(0, 4)); };
/** Mois en français, anglais, espagnol et allemand, entiers ou abrégés (texte replié) → index 0 à 11. */
const MONTH_ANY = new Map<string, number>();
[
  ['janvier', 'janv', 'january', 'jan', 'enero', 'ene', 'januar', 'jaenner', 'janner'],
  ['fevrier', 'fevr', 'fev', 'february', 'feb', 'febrero', 'februar'],
  ['mars', 'march', 'mar', 'marzo', 'marz', 'maerz', 'mrz'],
  ['avril', 'avr', 'april', 'apr', 'abril', 'abr'],
  ['mai', 'may', 'mayo'],
  ['juin', 'june', 'jun', 'junio', 'juni'],
  ['juillet', 'juil', 'july', 'jul', 'julio', 'juli'],
  ['aout', 'august', 'aug', 'agosto', 'ago'],
  ['septembre', 'sept', 'september', 'sep', 'septiembre', 'setiembre', 'set'],
  ['octobre', 'oct', 'october', 'octubre', 'oktober', 'okt'],
  ['novembre', 'nov', 'november', 'noviembre'],
  ['decembre', 'dec', 'december', 'diciembre', 'dic', 'dezember', 'dez'],
].forEach((forms, i) => forms.forEach((f) => MONTH_ANY.set(f, i)));
const ANY_DATE = new RegExp(`\\b([0-3]?\\d)\\.?\\s+(?:de\\s+)?(${[...MONTH_ANY.keys()].sort((a, b) => b.length - a.length).join('|')})\\.?\\s+(?:de\\s+|del\\s+)?((?:19|20)\\d\\d)\\b`);
/** Date écrite en toutes lettres, française ou anglaise (texte replié), en AAAA-MM-JJ ; sinon null. */
function textDate(t: string): string | null {
  const fr = TXT_DATE.exec(t); const en = fr ? null : EN_DATE.exec(t);
  const [day, month, year] = fr ? [fr[1], fr[2], fr[3]] : en ? [en[2], en[1], en[3]] : ['', '', ''];
  const mi = month ? monthIndex(month) : -1;
  if (mi >= 0) return `${year}-${String(mi + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
  // Espagnol, allemand, abrégé : « 5 de julio de 2025 », « 9. Juli 2026 », « 11 oct 2026 », « 23 mar. 2025 ».
  const x = ANY_DATE.exec(t);
  const xi = x ? MONTH_ANY.get(x[2]) : undefined;
  return x && xi !== undefined ? `${x[3]}-${String(xi + 1).padStart(2, '0')}-${x[1].padStart(2, '0')}` : null;
}
const DAYS = /\b(\d+)\s?(?:jours?|j\b|days?)\b/i;
const QTY = /^\s*\**\s*(-?\d[\d  .,]*?)\s?(kg|kilos?|g|t|tonnes?|h|heures?|hrs?|min|km|cm|mm|centimètres?|centimetres?|millimètres?|m|mètres?|metres?|meters?|l|litres?|liters?|hl|cl|ml|%|°|units?|unités?|pièces?|pcs|fûts?|bouteilles?|cartons?|sacs?)(?![\p{L}\d²])/iu;
/** Unités de mesure : famille et facteur vers l'unité de base de la famille (m, g, l, min). */
const UNITS: Record<string, [string, number]> = {
  m: ['len', 1], metre: ['len', 1], metres: ['len', 1], meter: ['len', 1], meters: ['len', 1], km: ['len', 1000],
  cm: ['len', 0.01], centimetre: ['len', 0.01], centimetres: ['len', 0.01], centimeter: ['len', 0.01], centimeters: ['len', 0.01], mm: ['len', 0.001], millimetre: ['len', 0.001], millimetres: ['len', 0.001],
  g: ['mass', 1], kg: ['mass', 1000], kilo: ['mass', 1000], kilos: ['mass', 1000], t: ['mass', 1e6], tonne: ['mass', 1e6], tonnes: ['mass', 1e6],
  ml: ['vol', 0.001], cl: ['vol', 0.01], l: ['vol', 1], litre: ['vol', 1], litres: ['vol', 1], liter: ['vol', 1], liters: ['vol', 1], hl: ['vol', 100],
  min: ['time', 1], h: ['time', 60], heure: ['time', 60], heures: ['time', 60], hr: ['time', 60], hrs: ['time', 60],
};
/** Unité normalisée d'un mot (« Kilos », « mètres »), ou undefined. */
export const unitOf = (w: string): string | undefined => { const k = fold(w).replace(/\.$/, ''); return UNITS[k] ? k : undefined; };
/** Convertit `n` de l'unité `from` vers `to` (même famille), sinon undefined. */
export function convert(n: number, from: string, to: string): number | undefined {
  const a = UNITS[from]; const b = UNITS[to];
  return a && b && a[0] === b[0] ? n * a[1] / b[1] : undefined;
}
/** Unité écrite dans une clé : « distance_km », « Poids (kg) ». */
export const keyUnit = (key: string): string | undefined => nameKey(key).split(' ').map(unitOf).filter(Boolean).pop();
const ADDR_KEY = /adresse|address|rue|street/;
const ADDR_WORD = /^(rue|avenue|av|bd|boulevard|chemin|route|place|impasse|allee|quai|street|st|road|rd|avenida)$/;
const NUM_KEY_MONEY = /budget|montant|prix|tarif|cout|price|cost|amount|taux|rate/;
const NUM_KEY_DAYS = /delai|duree|delay|lead time/;
const NUM_KEY_AREA = /surface|superficie|area/;
export const parseNum = (s: string) => Number(s.replace(/[\s  ]/g, '').replace(/,(\d{1,2})$/, '.$1').replace(/[.,](?=\d{3}\b)/g, ''));

/** Les valeurs typées d'une valeur brute. `places` : lieux appris sur le vault ; `isName` : entités connues. */
export function typeValues(raw: string, attr: string, places: Set<string>, refs: string[]): Typed[] {
  const out: Typed[] = [];
  const e = EMAIL.exec(raw); if (e) out.push({ vtype: 'email', value: e[0] });
  const noMail = e ? raw.replace(e[0], ' ') : raw;
  const d = ISO.exec(noMail); if (d) out.push({ vtype: 'date', value: d[1] });
  const td = !d ? textDate(fold(noMail)) : null;
  if (td) out.push({ vtype: 'date', value: td });
  const fd = !d && !td ? FR_DATE.exec(noMail) : null; if (fd) out.push({ vtype: 'date', value: `${fd[4]}-${fd[3].padStart(2, '0')}-${fd[1].padStart(2, '0')}` });
  const noDate = td ? fold(noMail).replace(TXT_DATE, ' ').replace(EN_DATE, ' ').replace(ANY_DATE, ' ') : noMail.replace(ISO, ' ').replace(FR_DATE, ' ');
  const ph = PHONE.exec(noDate); if (ph && ph[0].replace(/\D/g, '').length >= 9) out.push({ vtype: 'phone', value: ph[0].trim() });
  const m = MONEY.exec(noDate); if (m) { const n = parseNum(m[1] ?? m[2]); if (Number.isFinite(n)) out.push({ vtype: 'money', value: `${n} €`, num: n }); }
  const ar = AREA.exec(noDate); if (ar) { const n = parseNum(ar[1]); if (Number.isFinite(n)) out.push({ vtype: 'area', value: `${n} m²`, num: n }); }
  const j = DAYS.exec(noDate); if (j) out.push({ vtype: 'days', value: `${j[1]} jours`, num: Number(j[1]) });
  if (!m && !ar && !j) { // quantité en tête : « 25 kg (pesé le …) », « 1 200 L », « 5 % »
    const q = QTY.exec(noDate);
    if (q) { const n = parseNum(q[1]); const u = unitOf(q[2]); if (Number.isFinite(n)) out.push({ vtype: 'number', value: `${n} ${q[2]}`, num: n, ...(u ? { unit: u } : {}) }); }
  }
  // « 450 places », « 12 salariés » : un nombre en tête suivi de quelques mots est une quantité (sauf une adresse).
  if (!out.length && !ADDR_KEY.test(fold(attr))) {
    const w = /^\s*\**\s*(\d[\d  ]*(?:[.,]\d+)?)\s*(\p{L}+)(?:[\s'’-]+\p{L}+){0,3}\s*\.?$/u.exec(noDate);
    if (w && !ADDR_WORD.test(fold(w[2]))) { const n = parseNum(w[1]); if (Number.isFinite(n)) out.push({ vtype: 'number', value: raw.trim(), num: n }); }
  }
  for (const r of refs) out.push({ vtype: 'ref', value: r });
  const bare = raw.replace(/^["'\s*]+|["'.;\s*]+$/g, '');
  if (!out.length && /^-?\d+(?:[.,]\d+)?$/.test(bare)) {
    const n = parseNum(bare);
    const k = fold(attr);
    const u = keyUnit(attr);
    out.push(NUM_KEY_AREA.test(k) ? { vtype: 'area', value: `${n} m²`, num: n } : NUM_KEY_MONEY.test(k) ? { vtype: 'money', value: `${n} €`, num: n } : NUM_KEY_DAYS.test(k) ? { vtype: 'days', value: `${n} jours`, num: n } : { vtype: 'number', value: bare, num: n, ...(u ? { unit: u } : {}) });
  }
  if (!out.length && places.has(nameKey(bare))) out.push({ vtype: 'place', value: bare });
  if (!out.length && bare && bare.length <= 80) out.push({ vtype: 'text', value: bare });
  if (!out.some((o) => o.vtype === 'place')) for (const w of raw.match(/\p{Lu}[\p{L}-]+(?: \p{Lu}[\p{L}-]+)?/gu) ?? []) if (places.has(nameKey(w))) out.push({ vtype: 'place', value: w });
  return out;
}

export const contentWords = (text: string): string[] => words(text);
