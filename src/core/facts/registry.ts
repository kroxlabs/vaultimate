/**
 * Moteur de faits, phase 2 : résolution globale. À partir des extractions par fichier (`extract.ts`), on connaît tous
 * les noms (notes et pseudo-entités), on rattache chaque valeur à son sujet, on la type, on l'indexe sur plusieurs axes
 * à la fois (entité, attribut, type de valeur, valeur → entités, rang, date, liens) et on calcule la valeur COURANTE
 * d'un attribut : rang d'abord (décision > fiche > journal > proposition > archive), puis la date la plus récente.
 * Deux valeurs différentes au même rang et à la même date sont signalées comme contradiction, jamais tranchées en silence.
 *
 * Principe : l'IA planifie (elle choisit entité, attribut, filtres), le moteur exécute et prouve (chaque valeur rendue
 * porte chemin, ligne, date et rang). Aucun verdict d'absence n'est inventé : « rien d'écrit » est un constat sur le
 * registre, pas une réponse à la question.
 *
 * Incrémental : la phase 1 est locale à un fichier, la phase 2 est recalculée depuis les extractions gardées en cache.
 * `updateRegistry` donne donc exactement le même registre qu'une reconstruction (testé).
 */
import { conceptOf } from './concepts';
import { STOP } from '../agent/search';
import { canon, convert, extractFile, keyUnit, labelOf, nameKey, parseNum, STANDING_RANK, typeValues, unitOf, words, type FileFacts, type Kind, type Standing, type VType } from './extract';

export type { VType, Standing, Kind } from './extract';

export interface Fact {
  entity: string; // clé repliée
  attr: string; // clé repliée ('' pour une phrase)
  attrLabel: string;
  value: string;
  vtype: VType;
  num?: number;
  unit?: string; // unité de mesure de num (« km », « kg »), si écrite
  ref?: string; // entité visée (vtype 'ref')
  path: string;
  line: number;
  date: string;
  standing: Standing;
  kind: Kind;
  /** La valeur n'est qu'un passage d'une phrase (« Non conforme : amende jusqu'à 3 000 € … »), pas tout ce qui est écrit. */
  sentence?: true;
  context: string[]; // racines des mots de l'attribut et de la ligne
}
export interface Entity { key: string; label: string; path?: string; folder: string; origin: string }
export interface Registry {
  files: Map<string, FileFacts>;
  entities: Map<string, Entity>;
  facts: Fact[];
  bySubject: Map<string, Fact[]>;
  /** Axe inverse : valeur repliée → faits qui la portent (texte, lieu, référence). */
  byValue: Map<string, Fact[]>;
  links: Map<string, Set<string>>;
  places: Set<string>;
  /** Schéma appris : dossier → attribut → type de valeur dominant (depuis les valeurs écrites avec une clé). */
  schema: Map<string, Map<string, VType>>;
  /** Clés fusionnées : dossier → clé écrite → clé du champ (« Fourni par », « Supplier » → « fournisseur »). */
  keyAlias: Map<string, Map<string, string>>;
  /** Pourquoi une clé a été lue comme une autre : « name », « values », « target », « numbers ». */
  keyWhy: Map<string, Map<string, string>>;
  /** Clés écrites par dossier (après fusion) → nombre de membres qui les portent. */
  folderKeys: Map<string, Map<string, number>>;
}

/* ---------- construction ---------- */
export function buildRegistry(files: Iterable<[string, string]>): Registry {
  const map = new Map<string, FileFacts>();
  for (const [p, c] of files) if (/\.md$/i.test(p)) map.set(p, extractFile(p, c));
  return resolve(map);
}

/** Change, ajoute (contenu) ou retire (null) des fichiers ; seuls ceux-là sont relus. */
export function updateRegistry(reg: Registry, changes: Iterable<[string, string | null]>): Registry {
  const map = new Map(reg.files);
  for (const [p, c] of changes) { if (c === null || !/\.md$/i.test(p)) map.delete(p); else map.set(p, extractFile(p, c)); }
  return resolve(map);
}

/** Au-delà de ces mots autour de la valeur, la ligne raconte : elle ne répond pas à une question précise. */
const SENTENCE = 6;
const wordCount = (t: string): number => t.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

function resolve(files: Map<string, FileFacts>): Registry {
  const order = [...files.keys()].sort();
  const entities = new Map<string, Entity>();
  for (const p of order) { const f = files.get(p)!; const key = nameKey(f.label); if (key && !entities.has(key)) entities.set(key, { key, label: f.label, path: p, folder: f.folder, origin: p }); }
  // Intitulé de liste repris dans au moins 3 notes d'un dossier (« - Insurance OK : yes ») : une clé, pas une entité.
  const listHeads = new Map<string, Set<string>>();
  for (const p of order) { const f = files.get(p)!; for (const r of f.raws) if (r.kind === 'list' && r.subject) { const k = `${f.folder}\u0000${nameKey(r.subject)}`; let s = listHeads.get(k); if (!s) listHeads.set(k, (s = new Set())); s.add(p); } }
  const keyLike = (folder: string, key: string) => (listHeads.get(`${folder}\u0000${key}`)?.size ?? 0) >= 3;
  for (const p of order) for (const ps of files.get(p)!.pseudo) if (!entities.has(ps.key) && !keyLike(files.get(p)!.folder, ps.key)) entities.set(ps.key, { key: ps.key, label: ps.label, folder: files.get(p)!.folder, origin: p });
  const places = new Set<string>();
  for (const p of order) for (const pl of files.get(p)!.places) places.add(pl);
  // Fréquence documentaire des mots : un nom d'un seul mot tapé en minuscules n'est sûr que s'il est rare dans le vault.
  const df = new Map<string, number>();
  for (const p of order) {
    const seen = new Set<string>();
    for (const r of files.get(p)!.raws) for (const w of nameKey(r.raw).split(' ')) if (w.length >= 5) seen.add(w);
    for (const w of seen) df.set(w, (df.get(w) ?? 0) + 1);
  }
  // Sous 50 notes, la fréquence ne dit rien : on garde la règle de la majuscule.
  const common = new Set([...df].filter(([w, n]) => n > order.length * 0.02 && w.length >= 5).map(([w]) => w));
  const finder = nameFinder(entities, rareOf(order.length, common));
  const facts: Fact[] = [];
  const links = new Map<string, Set<string>>();
  const link = (a: string, b: string) => { if (a === b || !entities.has(a) || !entities.has(b)) return; let s = links.get(a); if (!s) links.set(a, (s = new Set())); s.add(b); };
  for (const p of order) {
    const f = files.get(p)!;
    const self = nameKey(f.label);
    for (const t of f.links) { link(self, t); link(t, self); }
    for (const r of f.raws) {
      let subject = self;
      let attr = r.attr; let attrLabel = r.attrLabel;
      if (r.subject !== null) {
        const k = nameKey(r.subject);
        const e = entities.get(k);
        if (k !== self && e && (r.kind === 'table' || e.path || r.namey)) { subject = k; if (r.kind === 'list') { attr = nameKey(f.label); attrLabel = f.label; } }
      }
      const named = finder.find(r.raw).filter((n) => n !== self && n !== subject);
      // Une décision ou une proposition parle de l'entité qu'elle nomme, pas de la note de réunion.
      if ((r.standing === 'decision' || r.standing === 'proposal' && r.kind === 'prose') && subject === self && named.length) subject = named[named.length - 1];
      const refs = [...new Set([...[...r.raw.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => nameKey(labelOf(m[1].split('|')[0].split('#')[0].trim()))), ...named])].filter((n) => entities.has(n) && n !== subject);
      const context = [...new Set(words(`${attrLabel} ${r.kind === 'prose' ? r.raw : ''}`))];
      // Fiche sans date : « 45 € (depuis le 12/03/2026) » date la valeur. Une fiche datée garde sa date.
      const date = f.date || stamped(r.raw, places);
      const size = wordCount(r.raw);
      for (const t of typeValues(r.raw.replace(/\[\[([^\]|#]+)(?:[^\]]*)\]\]/g, (_, x) => labelOf(x)), attrLabel, places, refs)) {
        if (t.vtype === 'ref') { link(subject, t.value); link(t.value, subject); }
        facts.push({ entity: subject, attr, attrLabel, value: t.vtype === 'ref' ? entities.get(t.value)!.label : t.value, vtype: t.vtype, ...(t.num !== undefined ? { num: t.num } : {}), ...(t.unit ? { unit: t.unit } : {}), ...(t.vtype === 'ref' ? { ref: t.value } : {}), path: p, line: r.line, date, standing: r.standing, kind: r.kind, ...(r.kind !== 'yaml' && size - wordCount(t.value) > SENTENCE ? { sentence: true as const } : {}), context });
      }
    }
  }
  const keyWhy = new Map<string, Map<string, string>>();
  const keyAlias = mergeKeys(facts, entities, keyWhy);
  for (const x of facts) { const t = keyAlias.get(entities.get(x.entity)?.folder ?? '')?.get(x.attr); if (t) x.attr = t; }
  proseNumbers(files, order, entities, facts);
  proseRefsDates(entities, facts);
  // Domaines appris : un attribut catégoriel (peu de valeurs texte distinctes, chacune répétée) écrit avec une clé dans
  // un dossier. Une phrase d'une note du même dossier qui cite exactement UNE valeur du domaine la porte.
  const domains = new Map<string, Map<string, Set<string>>>();
  const vtOf = new Map<string, VType>();
  {
    const seen = new Map<string, Map<string, Map<string, number>>>();
    for (const x of facts) {
      if (x.vtype !== 'text' && x.vtype !== 'place' || !x.attr || x.kind === 'prose' || x.kind === 'table' && entities.get(x.entity)?.path !== x.path) continue;
      const folder = entities.get(x.entity)?.folder ?? '';
      vtOf.set(`${folder}\u0000${x.attr}`, x.vtype);
      let a = seen.get(folder); if (!a) seen.set(folder, (a = new Map()));
      let v = a.get(x.attr); if (!v) a.set(x.attr, (v = new Map()));
      const k = nameKey(x.value); v.set(k, (v.get(k) ?? 0) + 1);
    }
    for (const [folder, a] of seen) for (const [attr, v] of a) {
      // Catégoriel : au moins deux valeurs, chacune vue 3 fois, et peu de valeurs distinctes pour le nombre d'occurrences.
      // Les valeurs rares (moins de 3 fois) sont écartées, pas le domaine, si les valeurs fréquentes couvrent 95 % des occurrences.
      const seenTimes = [...v.values()].reduce((a, b) => a + b, 0);
      const kept = [...v].filter(([, n]) => n >= 3).map(([k]) => k);
      const keptTimes = kept.reduce((a, k) => a + v.get(k)!, 0);
      if (kept.length < 2 || kept.length > Math.max(12, seenTimes / 5) || keptTimes < seenTimes * 0.95 || kept.some((k) => k.split(' ').length > 3)) continue;
      if (kept.every((k) => BOOL[headOf(k)] !== undefined)) continue; // oui / non : passe des booléens
      let d = domains.get(folder); if (!d) domains.set(folder, (d = new Map()));
      d.set(attr, new Set(kept));
    }
  }
  const keyedBy = new Map<string, Set<string>>();
  for (const x of facts) if (x.kind !== 'prose') { let k = keyedBy.get(x.entity); if (!k) keyedBy.set(x.entity, (k = new Set())); k.add(x.attr); }
  for (const p of order) {
    const f = files.get(p)!;
    const self = nameKey(f.label);
    const dom = domains.get(f.folder);
    if (!dom || !entities.get(self)?.path) continue;
    const keyed = keyedBy.get(self) ?? new Set<string>();
    for (const r of f.raws) {
      if (r.kind !== 'prose' || r.standing === 'proposal') continue;
      const text = ` ${nameKey(r.raw)} `;
      const cased = r.raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      // Une valeur qui est aussi un mot courant (« Est », « Sud ») n'est lue qu'avec sa majuscule : « il est » n'est pas le secteur Est.
      const seen = (v: string): boolean => text.includes(` ${v} `) && (!STOP.has(v) || new RegExp(`(^|[^\\p{L}])${v[0].toUpperCase()}${[...v.slice(1)].map((c) => /\p{L}/u.test(c) ? `[${c}${c.toUpperCase()}]` : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('')}([^\\p{L}]|$)`, 'u').test(cased));
      for (const [attr, values] of dom) {
        if (keyed.has(attr)) continue;
        const hits = [...values].filter((v) => seen(v) || (VALUE_SYN[v] ?? []).some((w) => text.includes(` ${w} `)));
        if (hits.length !== 1) continue;
        facts.push({ entity: self, attr, attrLabel: attr, value: hits[0], vtype: vtOf.get(`${f.folder}\u0000${attr}`) ?? 'text', path: p, line: r.line, date: f.date, standing: r.standing, kind: 'prose', context: [...new Set(words(attr))] });
      }
    }
  }
  proseBools(files, order, entities, facts, keyAlias);
  const bySubject = new Map<string, Fact[]>();
  const byValue = new Map<string, Fact[]>();
  for (const x of facts) {
    push(bySubject, x.entity, x);
    if (x.vtype === 'text' || x.vtype === 'place' || x.vtype === 'ref') push(byValue, x.ref ?? nameKey(x.value), x);
  }
  const counts = new Map<string, Map<string, Map<VType, number>>>();
  for (const x of facts) {
    if (!x.attr || x.kind === 'prose' || x.vtype === 'text') continue;
    for (const folder of [entities.get(x.entity)?.folder ?? '', '*']) {
      let byAttr = counts.get(folder); if (!byAttr) counts.set(folder, (byAttr = new Map()));
      let c = byAttr.get(x.attr); if (!c) byAttr.set(x.attr, (c = new Map()));
      c.set(x.vtype, (c.get(x.vtype) ?? 0) + 1);
    }
  }
  const schema = new Map<string, Map<string, VType>>();
  for (const [folder, byAttr] of counts) schema.set(folder, new Map([...byAttr].map(([a, c]) => [a, [...c].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0]])));
  const folderKeys = new Map<string, Map<string, number>>();
  for (const [ent, ks] of keyedBy) { const fo = entities.get(ent)?.folder ?? ''; let m = folderKeys.get(fo); if (!m) folderKeys.set(fo, (m = new Map())); for (const k of ks) if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  const reg: Registry = { files, entities, facts, bySubject, byValue, links, places, schema, keyAlias, keyWhy, folderKeys };
  FINDERS.set(reg, finder); COMMON.set(reg, { n: order.length, common });
  return reg;
}
/**
 * Un même champ écrit sous plusieurs clés dans un dossier (« Fournisseur », « Fourni par », « Supplier » ; « depuis »,
 * « En poste depuis », « Warden since » ; « distance », « distance_km ») : deux clés qu'aucune note ne porte ensemble,
 * de même type de valeur, et liées par le nom (mots inclus l'un dans l'autre, synonymes, unités ôtées) ou par les
 * valeurs (texte : au moins deux valeurs communes ; référence : même dossier visé). La moins portée rejoint la plus portée.
 */
function mergeKeys(facts: Fact[], entities: Map<string, Entity>, why: Map<string, Map<string, string>>): Map<string, Map<string, string>> {
  type K = { who: Set<string>; types: Map<VType, number>; vals: Set<string>; targets: Map<string, number>; nums: number[]; fams: Set<string> };
  const by = new Map<string, Map<string, K>>();
  for (const x of facts) {
    if (!x.attr || x.kind === 'prose' || x.kind === 'table') continue;
    const e = entities.get(x.entity); if (!e?.path) continue;
    let f = by.get(e.folder); if (!f) by.set(e.folder, (f = new Map()));
    let k = f.get(x.attr); if (!k) f.set(x.attr, (k = { who: new Set(), types: new Map(), vals: new Set(), targets: new Map(), nums: [], fams: new Set() }));
    if (x.num !== undefined) { const fam = x.unit ? UNIT_FAM(x.unit) : undefined; k.nums.push(fam ? convert(x.num, x.unit!, FAM_BASE[fam])! : x.num); k.fams.add(fam ?? '-'); }
    if (x.vtype === 'date') { const y = Date.parse(x.value); if (Number.isFinite(y)) { k.nums.push(y / 864e5); k.fams.add('date'); } }
    k.who.add(x.entity); k.types.set(x.vtype, (k.types.get(x.vtype) ?? 0) + 1);
    // Oui / non sous toutes leurs formes (« yes », « reçue », « manquante ») comptent comme la même valeur.
    if (x.vtype === 'text' || x.vtype === 'place') { const b = BOOL[headOf(x.value)]; k.vals.add(b ? `bool:${b}` : vclass(nameKey(x.value))); }
    if (x.ref) { const t = entities.get(x.ref)?.folder ?? ''; k.targets.set(t, (k.targets.get(t) ?? 0) + 1); }
  }
  const out = new Map<string, Map<string, string>>();
  const top = <T>(m: Map<T, number>): T | undefined => [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
  const kw = (k: string): Set<string> => new Set(k.split(' ').filter((w) => !STOP.has(w) && !unitOf(w) && w.length > 1).map((w) => canon(w)));
  for (const [folder, keys] of by) {
    const list = [...keys].filter(([, k]) => k.who.size >= 2).sort((a, b) => b[1].who.size - a[1].who.size || a[0].localeCompare(b[0]));
    const map = new Map<string, string>();
    const reasons = new Map<string, string>();
    const heads: [string, K][] = [];
    for (const [b, kb] of list) {
      const tb = top(kb.types)!;
      const wb = kw(b);
      const into = heads.find(([a, ka]) => {
        if (top(ka.types) !== tb || [...kb.who].some((w) => ka.who.has(w))) return false;
        const wa = kw(a);
        const named = wa.size > 0 && wb.size > 0 && ([...wb].every((w) => wa.has(w)) || [...wa].every((w) => wb.has(w))
          // « installé le » et « date d'installation » : mêmes racines de 5 lettres
          || [...wb].filter((w) => w.length >= 5).length > 0 && [...wb].filter((w) => w.length >= 5).every((w) => [...wa].some((x) => x.length >= 5 && x.slice(0, 5) === w.slice(0, 5))));
        const shared = [...kb.vals].filter((v) => ka.vals.has(v)).length;
        const byVals = (tb === 'text' || tb === 'place') && shared >= 2 && shared >= 0.3 * Math.min(ka.vals.size, kb.vals.size);
        const byRef = tb === 'ref' && top(ka.targets) !== undefined && top(ka.targets) === top(kb.targets);
        // Nombres ou dates sous des clés sans lien de nom (« ruches », « hives », « colonies ») : même unité et même
        // distribution (médianes à moins de 1,5 fois l'une de l'autre, quartiles qui se chevauchent).
        const byNum = ['number', 'money', 'area', 'days', 'date'].includes(tb) && sameDist(ka, kb);
        const r = named ? 'name' : byVals ? 'values' : byRef ? 'target' : byNum ? 'numbers' : '';
        if (r) reasons.set(b, r);
        return !!r;
      });
      if (into) { map.set(b, into[0]); for (const w of kb.who) into[1].who.add(w); } else heads.push([b, kb]);
    }
    if (map.size) { out.set(folder, map); why.set(folder, reasons); }
  }
  return out;
}
/**
 * Nombres écrits seulement en prose (« la salle accueille jusqu'à 450 personnes », « Rental is €900 per night »).
 * Chaque attribut numérique d'un dossier a un profil appris sur les fiches qui l'écrivent avec une clé : type (prix,
 * surface…), unité, mots qui suivent le nombre (« places »), mots de la clé, plage des valeurs. Un nombre d'une phrase
 * rejoint l'attribut au profil le plus proche, s'il est seul en tête ; jamais un attribut que la fiche écrit déjà.
 */
function proseNumbers(files: Map<string, FileFacts>, order: string[], entities: Map<string, Entity>, facts: Fact[]): void {
  type Prof = { attr: string; label: string; vtype: VType; fam?: string; tails: Set<string>; keyws: Set<string>; lo: number; hi: number; who: Set<string> };
  const profs = new Map<string, Map<string, Prof>>();
  const keyed = new Map<string, Set<string>>();
  for (const x of facts) {
    if (!x.attr || x.kind === 'prose') continue;
    let k = keyed.get(x.entity); if (!k) keyed.set(x.entity, (k = new Set())); k.add(x.attr);
    if (x.num === undefined || !['number', 'money', 'area', 'days'].includes(x.vtype)) continue;
    const e = entities.get(x.entity); if (!e?.path) continue;
    let m = profs.get(e.folder); if (!m) profs.set(e.folder, (m = new Map()));
    let p = m.get(x.attr);
    if (!p) m.set(x.attr, (p = { attr: x.attr, label: x.attrLabel, vtype: x.vtype, tails: new Set(), keyws: new Set(words(`${x.attr} ${x.attrLabel}`)), lo: x.num, hi: x.num, who: new Set() }));
    if (p.vtype !== x.vtype) continue;
    const bn = x.unit && UNIT_FAM(x.unit) ? convert(x.num, x.unit, FAM_BASE[UNIT_FAM(x.unit)!])! : x.num;
    if (!p.who.size) { p.lo = bn; p.hi = bn; }
    p.lo = Math.min(p.lo, bn); p.hi = Math.max(p.hi, bn); p.who.add(x.entity);
    const u = x.unit ? convert(1, x.unit, x.unit) !== undefined && x.unit : undefined;
    if (u) p.fam = UNIT_FAM(u);
    const tail = /^\s*-?\d[\d  .,]*\s*(\p{L}+)/u.exec(x.value)?.[1];
    if (tail && x.vtype === 'number') p.tails.add(nameKey(tail));
  }
  // Un attribut surtout écrit en texte (« Chantier : Bénéteau », parfois « 3D Tender ») n'a pas de profil numérique.
  const keyedN = new Map<string, number>();
  for (const x of facts) if (x.attr && x.kind !== 'prose') { const fo = entities.get(x.entity)?.folder ?? ''; const k = `${fo}\u0000${x.attr}`; keyedN.set(k, (keyedN.get(k) ?? 0) + 1); }
  for (const [fo, m] of profs) for (const [a, p] of m) if (p.who.size * 2 < (keyedN.get(`${fo}\u0000${a}`) ?? 0)) m.delete(a);
  const NUM = /(€|\$)?\s?(\d{1,3}(?:[  .]\d{3})+|\d+)(?:[.,](\d+))?\s*(€|euros?\b|eur\b|m²|m2\b)?\s*(\p{L}+)?/gu;
  for (const p of order) {
    const f = files.get(p)!;
    const self = nameKey(f.label);
    const folderProfs = profs.get(f.folder);
    if (!folderProfs || !entities.get(self)?.path) continue;
    const cands = [...folderProfs.values()].filter((x) => x.who.size >= 3);
    if (!cands.length) continue;
    const have = keyed.get(self) ?? new Set<string>();
    const done = new Set<string>();
    for (const r of f.raws) {
      if (r.kind !== 'prose' || r.standing === 'proposal' || r.standing === 'archive') continue;
      for (const m of r.raw.matchAll(NUM)) {
        const n = parseNum(m[2] + (m[3] ? `.${m[3]}` : ''));
        if (!Number.isFinite(n)) continue;
        const before = r.raw.slice(Math.max(0, m.index! - 60), m.index!);
        const rest = r.raw.slice(m.index! + m[0].indexOf(m[2]) + m[2].length); // juste après les chiffres
        if (/[\d/.-]$/.test(before) || /(^|[^\d/.])\d{1,2}[hH:]$/.test(before) || /^\d/.test(r.raw.slice(m.index! + m[0].length)) || /^[/.-]\d/.test(rest)) continue; // date, téléphone
        // Date en toutes lettres : « 15 mars 2021 », « March 3, 2025 » : jamais le jour ; l'année, seulement pour une clé d'années.
        if (MONTH_AFTER.test(rest)) continue;
        const afterMonth = MONTH_BEFORE.test(before); // « mars 2021 » : seulement pour un attribut à valeurs-années
        const cur = (m[1] || m[4] || '').toLowerCase();
        const money = /€|\$|euro|eur/.test(cur);
        const area = /m²|m2/.test(cur) || /^(metres?|mètres?) carr/i.test(r.raw.slice(m.index! + m[0].length - (m[5]?.length ?? 0)));
        const tail = m[5] ? nameKey(m[5]) : '';
        const fam = tail && UNIT_FAM(tail);
        const prev = new Set([...words(before.split(/\s+/).slice(-6).join(' ')), ...words(r.raw.slice(m.index! + m[0].length).split(/[.;!?]/)[0].split(/\s+/).slice(0, 6).join(' '))]);
        const bn = fam && !area ? convert(n, unitOf(tail)!, FAM_BASE[fam])! : n;
        let best: Prof | undefined; let bestScore = 0; let tie = false;
        for (const c of cands) {
          if (have.has(c.attr) || done.has(c.attr)) continue;
          if (afterMonth && !(c.lo >= 1800 && c.hi <= 2100 && c.vtype === 'number')) continue;
          if (money !== (c.vtype === 'money') || area !== (c.vtype === 'area')) continue;
          if (!money && !area && (fam || undefined) !== c.fam) continue;
          let sc = 0;
          if (tail && (c.tails.has(tail) || words(tail).some((w) => c.keyws.has(w)))) sc += 3;
          if ([...c.keyws].some((w) => w.length >= 3 && [...prev].some((x) => x === w || x.length >= 5 && w.length >= 5 && x.slice(0, 5) === w.slice(0, 5)))) sc += 3;
          const span = c.hi - c.lo;
          if (bn >= c.lo - span * 0.5 && bn <= c.hi + span * 0.5 + 1) sc += 1; else if (sc < 3) continue;
          if (sc > bestScore) { best = c; bestScore = sc; tie = false; } else if (sc === bestScore) tie = true;
        }
        if (!best || tie) continue;
        done.add(best.attr);
        const unit = fam && !area ? nameKey(m[5]!) : undefined;
        // Valeur affichée : le nombre, sa devise ou son unité, et le mot qui suit s'il est une unité ou un mot du profil.
        const keepTail = tail && (fam || best.tails.has(tail));
        const shown = `${m[1] ?? ''}${m[2]}${m[3] ? `,${m[3]}` : ''}${m[4] ? ` ${m[4]}` : ''}${keepTail ? ` ${m[5]}` : ''}`.trim();
        facts.push({ entity: self, attr: best.attr, attrLabel: best.label, value: shown, vtype: best.vtype, num: n, ...(unit ? { unit } : {}), path: p, line: r.line, date: f.date, standing: r.standing, kind: 'prose', context: [...new Set(words(`${best.label} ${best.attr}`))] });
      }
    }
  }
}
/**
 * Personnes et dates écrites seulement en phrase (« C'est Pascal Carré qui s'en occupe », « posées le 21/04/2012 ») :
 * une fiche nomme UNE chose d'un dossier, et son dossier n'a qu'une clé qui vise ce dossier (« responsable » →
 * Apiculteurs) ; ou sa prose n'écrit qu'UNE date, et son dossier n'a qu'une clé de date. Jamais une clé déjà écrite.
 */
function proseRefsDates(entities: Map<string, Entity>, facts: Fact[]): void {
  const keyed = new Map<string, Set<string>>();
  const refAttrs = new Map<string, Map<string, Map<string, number>>>();
  const dateAttrs = new Map<string, Map<string, Set<string>>>();
  for (const x of facts) {
    if (!x.attr || x.kind === 'prose') continue;
    let k = keyed.get(x.entity); if (!k) keyed.set(x.entity, (k = new Set())); k.add(x.attr);
    const fo = entities.get(x.entity)?.folder ?? '';
    if (x.ref) { let m = refAttrs.get(fo); if (!m) refAttrs.set(fo, (m = new Map())); let t = m.get(x.attr); if (!t) m.set(x.attr, (t = new Map())); const tf = entities.get(x.ref)?.folder ?? ''; t.set(tf, (t.get(tf) ?? 0) + 1); }
    if (x.vtype === 'date') { let m = dateAttrs.get(fo); if (!m) dateAttrs.set(fo, (m = new Map())); let w = m.get(x.attr); if (!w) m.set(x.attr, (w = new Set())); w.add(x.entity); }
  }
  const own = facts.filter((x) => x.kind === 'prose' && !x.attr && (x.vtype === 'ref' || x.vtype === 'date') && x.standing !== 'proposal' && x.standing !== 'archive' && entities.get(x.entity)?.path === x.path);
  const byEntity = new Map<string, Fact[]>();
  for (const x of own) push(byEntity, x.entity, x);
  for (const [ent, list] of byEntity) {
    const fo = entities.get(ent)!.folder;
    const have = keyed.get(ent) ?? new Set<string>();
    const refs = list.filter((x) => x.vtype === 'ref');
    const targets = new Map<string, Fact[]>();
    for (const x of refs) push(targets, entities.get(x.ref!)?.folder ?? '', x);
    for (const [tf, xs] of targets) {
      if (!tf || new Set(xs.map((x) => x.ref)).size !== 1) continue;
      const cands = [...(refAttrs.get(fo) ?? [])].filter(([a, t]) => !have.has(a) && [...t].sort((p, q) => q[1] - p[1])[0][0] === tf && [...t.values()].reduce((p, q) => p + q, 0) >= 3);
      if (cands.length === 1) facts.push({ ...xs[0], attr: cands[0][0], attrLabel: cands[0][0], context: words(cands[0][0]) });
    }
    const dates = list.filter((x) => x.vtype === 'date');
    if (new Set(dates.map((x) => x.value)).size === 1) {
      const cands = [...(dateAttrs.get(fo) ?? [])].filter(([a, w]) => !have.has(a) && w.size >= 3 && !/^(date|updated|modified|modifie|created|cree|mis a jour)$/.test(a));
      if (cands.length === 1) facts.push({ ...dates[0], attr: cands[0][0], attrLabel: cands[0][0], context: words(cands[0][0]) });
    }
  }
}
const NEG = /\b(ne|n|pas|jamais|aucun|aucune|sans|non|not|never|no|none|without)\b/;
const NEG_CUE = /\b(refuse|refusee|refusent|refus|declined|declines|manque|manquent|manquante?s?|attendons|attend|attendent|attente|relance|relances|missing|waiting|pending|expiree?s?|expired|perimee?s?|overdue)\b/;
const POS_IDIOM = /\b(rien a signaler|sans souci|sans probleme|pas de souci|pas de probleme|no problem|nothing to report|tout est en regle|aucun souci|aucun probleme)\b/g;
const GENERIC = new Set(['jour', 'date', 'annee', 'year', 'depuis', 'since', 'etat', 'statut', 'status']);
/**
 * Oui / non écrits seulement en phrases (« Ne fait pas partie du club », « Assurance vérifiée, rien à signaler »).
 * Un attribut est booléen dans un dossier si toutes ses valeurs à clé sont des oui / non (« reçue », « manquante »…).
 * Une phrase de la fiche qui nomme un mot de cet attribut (ou d'une clé fusionnée avec lui), et d'aucun autre attribut
 * booléen, le porte : « non » si elle nie ou dit un manque (« nous attendons toujours »), « oui » sinon. Deux phrases
 * qui se contredisent ne donnent rien.
 */
function proseBools(files: Map<string, FileFacts>, order: string[], entities: Map<string, Entity>, facts: Fact[], alias: Map<string, Map<string, string>>): void {
  const stat = new Map<string, Map<string, { n: number; bad: number; who: Set<string>; labels: Set<string>; vwords: Map<string, string> }>>();
  const keyed = new Map<string, Set<string>>();
  for (const x of facts) {
    if (!x.attr || x.kind === 'prose') continue;
    let k = keyed.get(x.entity); if (!k) keyed.set(x.entity, (k = new Set())); k.add(x.attr);
    const e = entities.get(x.entity); if (!e?.path || e.path !== x.path) continue;
    let m = stat.get(e.folder); if (!m) stat.set(e.folder, (m = new Map()));
    let t = m.get(x.attr); if (!t) m.set(x.attr, (t = { n: 0, bad: 0, who: new Set(), labels: new Set(), vwords: new Map() }));
    t.n++; t.who.add(x.entity); t.labels.add(x.attrLabel);
    const h = headOf(x.value);
    if (BOOL[h] === undefined) t.bad++;
    else if (!BARE_BOOL.has(h)) for (const w of h.split(' ')) if (w.length >= 4 && BOOL[w]) t.vwords.set(w, BOOL[w]);
  }
  const kwsOf = (texts: string[]): Set<string> => new Set(texts.flatMap((t) => nameKey(t).split(' ')).filter((w) => w.length >= 4 && !STOP.has(w) && !GENERIC.has(w)));
  const bools = new Map<string, Map<string, Set<string>>>();
  const negWords = new Set<string>(); // « entier » : un mot de valeur qui vaut « non » à lui seul
  for (const [folder, m] of stat) for (const [attr, t] of m) {
    if (t.bad || t.who.size < 3) continue;
    const from = [...alias.get(folder) ?? []].filter(([, to]) => to === attr).map(([a]) => a);
    const kws = kwsOf([attr, ...from, ...t.labels, ...t.vwords.keys()]);
    if (!kws.size) continue;
    for (const [w, b] of t.vwords) if (b === 'n') negWords.add(w);
    let b = bools.get(folder); if (!b) bools.set(folder, (b = new Map()));
    b.set(attr, kws);
  }
  if (!bools.size) return;
  const hit = (w: string, kws: Set<string>) => kws.has(w) || w.length >= 5 && [...kws].some((k) => k.length >= 5 && k.slice(0, 5) === w.slice(0, 5));
  for (const p of order) {
    const f = files.get(p)!;
    const b = bools.get(f.folder); if (!b) continue;
    const self = nameKey(f.label);
    if (entities.get(self)?.path !== p) continue;
    const have = keyed.get(self) ?? new Set<string>();
    const found = new Map<string, { v: string; line: number; raw: string; standing: Standing }[]>();
    for (const r of f.raws) {
      if (r.kind !== 'prose' || r.standing === 'proposal' || r.standing === 'archive') continue;
      for (const sentence of r.raw.split(/(?<=[.!?;])\s+/)) {
        const text = nameKey(sentence);
        const ws = text.split(' ');
        const attrs = [...b].filter(([a, kws]) => !have.has(a) && ws.some((w) => hit(w, kws))).map(([a]) => a);
        if (attrs.length !== 1) continue;
        const plain = ` ${text} `.replace(POS_IDIOM, ' ');
        const v = NEG.test(plain) || NEG_CUE.test(plain) || ws.some((w) => negWords.has(w)) ? 'non' : 'oui';
        push(found, attrs[0], { v, line: r.line, raw: sentence, standing: r.standing });
      }
    }
    for (const [attr, xs] of found) {
      if (new Set(xs.map((x) => x.v)).size !== 1) continue;
      facts.push({ entity: self, attr, attrLabel: attr, value: xs[0].v, vtype: 'text', path: p, line: xs[0].line, date: f.date, standing: xs[0].standing, kind: 'prose', context: [...new Set(words(attr))] });
    }
  }
}
const MONTH_WORDS = 'janvier|fevrier|février|mars|avril|mai|juin|juillet|aout|août|septembre|octobre|novembre|decembre|décembre|january|february|march|april|may|june|july|august|september|october|november|december|janv|fevr|févr|sept|oct|nov|dec|déc|jan|feb|mar|apr|jun|jul|aug|sep';
const MONTH_AFTER = new RegExp(`^(?:er)?\\s+(?:${MONTH_WORDS})\\b`, 'iu');
const MONTH_BEFORE = new RegExp(`\\b(?:${MONTH_WORDS})\\.?(?:\\s+\\d{1,2}(?:st|nd|rd|th)?,?)?\\s*$`, 'iu');
const FAM_BASE: Record<string, string> = { len: 'm', mass: 'g', vol: 'l', time: 'min' };
function sameDist(a: { nums: number[]; fams: Set<string> }, b: { nums: number[]; fams: Set<string> }): boolean {
  if (a.nums.length < 3 || b.nums.length < 3 || a.fams.size !== 1 || b.fams.size !== 1 || [...a.fams][0] !== [...b.fams][0]) return false;
  const q = (xs: number[], p: number) => { const s = [...xs].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; };
  const [ma, mb] = [q(a.nums, 0.5), q(b.nums, 0.5)];
  if ([...a.fams][0] === 'date') return Math.abs(ma - mb) <= 365 * 3 && Math.max(q(a.nums, 0.25), q(b.nums, 0.25)) <= Math.min(q(a.nums, 0.75), q(b.nums, 0.75));
  if (ma <= 0 || mb <= 0 || Math.max(ma, mb) / Math.min(ma, mb) > 1.5) return false;
  return Math.max(q(a.nums, 0.25), q(b.nums, 0.25)) <= Math.min(q(a.nums, 0.75), q(b.nums, 0.75));
}
const UNIT_FAM = (u: string): string | undefined => { const k = unitOf(u); return k ? (convert(1, k, 'm') !== undefined ? 'len' : convert(1, k, 'g') !== undefined ? 'mass' : convert(1, k, 'l') !== undefined ? 'vol' : convert(1, k, 'min') !== undefined ? 'time' : undefined) : undefined; };
const STAMP = /\((?:depuis le|depuis|mis a jour le|mise a jour le|maj|maj le|valable au|au|updated|since|as of)\s+([^)]{6,24})\)/;
function stamped(raw: string, places: Set<string>): string {
  const m = STAMP.exec(nameKey(raw).length ? raw.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '');
  return m ? typeValues(m[1], '', places, []).find((t) => t.vtype === 'date')?.value ?? '' : '';
}
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

/* ---------- reconnaissance des noms ---------- */
interface Finder { find: (text: string) => string[]; certain: (text: string) => string[] }
const FINDERS = new WeakMap<Registry, Finder>();
/** Mots fréquents du vault (plus de 2 % des notes), pour refaire la reconnaissance des noms après une relecture du cache. */
const COMMON = new WeakMap<Registry, { n: number; common: Set<string> }>();
/** Sous 50 notes, la fréquence ne dit rien : on garde la règle de la majuscule. */
const rareOf = (n: number, common: Set<string>) => (w: string): boolean => n >= 50 && w.length >= 5 && !common.has(w);

/* ---------- cache sur disque ---------- */
/** Change à chaque évolution de l'extraction ou de la résolution : un cache d'une autre version est ignoré. */
export const REGISTRY_CACHE_VERSION = 'facts-v11';
const pairs = <K, V>(m: Map<K, V>) => [...m];
const nested = <V>(m: Map<string, Map<string, V>>) => [...m].map(([k, v]) => [k, [...v]] as const);
/** Instantané JSON du registre (faits, entités, fichiers lus, fusions…) ; les index se refont à la relecture. */
export function snapshotRegistry(reg: Registry, key: string): string {
  const c = COMMON.get(reg) ?? { n: 0, common: new Set<string>() };
  return JSON.stringify({ v: REGISTRY_CACHE_VERSION, key, n: c.n, common: [...c.common], facts: reg.facts, entities: pairs(reg.entities), files: pairs(reg.files),
    links: [...reg.links].map(([k, v]) => [k, [...v]]), places: [...reg.places], schema: nested(reg.schema), keyAlias: nested(reg.keyAlias), keyWhy: nested(reg.keyWhy), folderKeys: nested(reg.folderKeys) });
}
/** Registre relu d'un instantané, ou null s'il est d'une autre version, d'un autre état du vault, ou illisible. */
export function restoreRegistry(text: string, key: string): Registry | null {
  try {
    const o = JSON.parse(text);
    if (o?.v !== REGISTRY_CACHE_VERSION || o.key !== key || !Array.isArray(o.facts)) return null;
    const facts = o.facts as Fact[];
    const bySubject = new Map<string, Fact[]>(); const byValue = new Map<string, Fact[]>();
    for (const x of facts) { push(bySubject, x.entity, x); if (x.vtype === 'text' || x.vtype === 'place' || x.vtype === 'ref') push(byValue, x.ref ?? nameKey(x.value), x); }
    const unnest = <V>(a: [string, [string, V][]][]) => new Map(a.map(([k, v]) => [k, new Map(v)]));
    const reg: Registry = { files: new Map(o.files), entities: new Map(o.entities), facts, bySubject, byValue, links: new Map((o.links as [string, string[]][]).map(([k, v]) => [k, new Set(v)])),
      places: new Set(o.places), schema: unnest(o.schema), keyAlias: unnest(o.keyAlias), keyWhy: unnest(o.keyWhy), folderKeys: unnest(o.folderKeys) };
    const common = new Set<string>(o.common);
    FINDERS.set(reg, nameFinder(reg.entities, rareOf(o.n, common))); COMMON.set(reg, { n: o.n, common });
    return reg;
  } catch {
    return null;
  }
}
function nameFinder(entities: Map<string, Entity>, rare: (word: string) => boolean = () => false): Finder {
  const content = new Map<string, string>();
  for (const k of entities.keys()) { const c = k.split(' ').filter((w) => !STOP.has(w)).join(' '); if (c && c !== k && !entities.has(c) && !content.has(c)) content.set(c, k); }
  const maxLen = Math.min(8, Math.max(1, ...[...entities.keys()].map((k) => k.split(' ').length)));
  // Premier mot de chaque nom → longueurs (en mots) des noms qui commencent par lui, de la plus longue à la plus courte.
  // Une position où aucun nom ne commence est sautée ; ailleurs, seules les longueurs connues sont essayées.
  const lengthsOf = (keys: Iterable<string>): Map<string, number[]> => {
    const m = new Map<string, Set<number>>();
    for (const k of keys) { const ws = k.split(' '); if (ws.length > maxLen) continue; let s = m.get(ws[0]); if (!s) m.set(ws[0], (s = new Set())); s.add(ws.length); }
    return new Map([...m].map(([w, s]) => [w, [...s].sort((a, b) => b - a)]));
  };
  const entLens = lengthsOf(entities.keys()); const contLens = lengthsOf(content.keys());
  const scan = (text: string, strict: boolean): string[] => {
    const found: string[] = [];
    const all = nameKey(text).split(' ').filter(Boolean);
    const orig = text.match(/[\p{L}\p{N}]+/gu) ?? [];
    const caps = orig.length === all.length ? orig.map((w) => /^\p{Lu}/u.test(w)) : all.map(() => true);
    const passes: [string[], Map<string, string> | null][] = strict ? [[all, null]] : [[all, null], [all.filter((w) => !STOP.has(w)), content]];
    for (const [toks, map] of passes) for (let i = 0; i < toks.length; i++) {
      const lens = (map ? contLens : entLens).get(toks[i]);
      if (!lens) continue;
      for (const n of lens) {
        if (n > toks.length - i) continue;
        const k = n === 1 ? toks[i] : toks.slice(i, i + n).join(' ');
        const hit = map ? (n >= 2 ? map.get(k) : undefined) : entities.has(k) ? k : undefined;
        // Un mot seul n'est un nom que s'il est assez long et pas un mot vide ; en mode sûr il faut 4 lettres et une majuscule écrite.
        if (!hit || n === 1 && (STOP.has(k) || k.length < 3)) continue;
        if (strict && n === 1 && (k.length < 4 || !caps[i] && !rare(k))) continue;
        if (!found.includes(hit)) found.push(hit);
        i += n - 1; break;
      }
    }
    // Un nom contenu dans un autre nom trouvé n'est pas une entité à part (« orion » dans « orion 2 »).
    // Sauf s'il apparaît aussi seul (« Zéphyr (et non Zéphyr 2) »).
    const text0 = ` ${all.join(' ')} `;
    const count = (k: string) => text0.split(` ${k} `).length - 1;
    return found.filter((k) => !found.some((o) => o !== k && (` ${o} `).includes(` ${k} `) && count(k) <= count(o)));
  };
  return { find: (t) => scan(t, false), certain: (t) => scan(t, true) };
}

/** Entités nommées dans un texte. `certain` : correspondance exacte du nom, sans le raccourci sans mots vides. */
export function findEntities(reg: Registry, text: string, certain = false): Entity[] {
  const f = FINDERS.get(reg) ?? nameFinder(reg.entities);
  return (certain ? f.certain(text) : f.find(text)).map((k) => reg.entities.get(k)!);
}

/** Entité désignée par un nom saisi (exact, puis sans mots vides, puis préfixe unique). */
export function resolveEntity(reg: Registry, name: string): Entity | { ambiguous: Entity[] } | null {
  const k = nameKey(name);
  if (reg.entities.has(k)) return reg.entities.get(k)!;
  const found = findEntities(reg, name);
  if (found.length === 1) return found[0];
  const pre = [...reg.entities.values()].filter((e) => e.key.startsWith(k));
  if (pre.length === 1) return pre[0];
  return pre.length ? { ambiguous: pre.slice(0, 10) } : null;
}

/* ---------- valeur courante ---------- */
/**
 * Ordre des valeurs, la courante d'abord. Les autorités (décision, fiche) passent avant journal, proposition et archive.
 * Entre autorités, la date la plus récente l'emporte (une fiche mise à jour APRÈS une décision fait foi ; sans date =
 * plus ancien que tout) ; à date égale, la décision passe avant la fiche. Ailleurs : rang, puis date. Ordre total.
 */
const authority = (f: Fact) => f.standing === 'decision' || f.standing === 'record';
export const factOrder = (a: Fact, b: Fact): number =>
  (authority(a) === authority(b) ? 0 : authority(a) ? -1 : 1)
  || (authority(a) ? b.date.localeCompare(a.date) || STANDING_RANK[b.standing] - STANDING_RANK[a.standing] : STANDING_RANK[b.standing] - STANDING_RANK[a.standing] || b.date.localeCompare(a.date))
  || a.path.localeCompare(b.path) || a.line - b.line;

/** Faits d'une entité qui portent sur un attribut (nom de clé, mot du contexte ou type de valeur). */
export function matchAttr(facts: Fact[], attr?: string): Fact[] {
  if (!attr) return facts;
  const key = canon(nameKey(attr));
  const want = VTYPE_WORDS[key];
  const ws = words(attr);
  return facts.filter((f) => (want && f.vtype === want) || f.attr === key || ws.length > 0 && ws.every((w) => f.context.includes(w) || words(f.attrLabel).includes(w)));
}
const VTYPE_WORDS: Record<string, VType> = { email: 'email', telephone: 'phone', date: 'date', prix: 'money', montant: 'money', money: 'money', jours: 'days', delai: 'days', days: 'days', lieu: 'place', ville: 'place', place: 'place', surface: 'area' };

/** Valeur écrite sous un nom (propriété, « Clé : valeur », liste ou tableau à intitulé), pas lue dans une phrase. */
const named = (f: Fact): boolean => f.attr !== '' && f.kind !== 'prose' && !f.sentence;
export interface Slot { attr: string; vtype: VType; current: Fact; others: Fact[]; conflict: Fact[] }
/** Groupe par (attribut, type) et désigne la valeur courante de chaque groupe, avec ses rivales et ses contradictions. */
export function slots(facts: Fact[]): Slot[] {
  const groups = new Map<string, Fact[]>();
  for (const f of facts) push(groups, `${f.attr || '·'}|${f.vtype}`, f);
  // Les phrases sans clé (décisions, journal) rejoignent le groupe à clé du même type s'il est unique.
  for (const [k, list] of [...groups]) {
    if (!k.startsWith('·|')) continue;
    const vt = k.slice(2);
    const keyed = [...groups.keys()].filter((g) => !g.startsWith('·|') && g.endsWith(`|${vt}`));
    if (keyed.length === 1) { groups.get(keyed[0])!.push(...list); groups.delete(k); }
  }
  const out: Slot[] = [];
  for (const [k, list] of groups) {
    list.sort(factOrder);
    // À rang et date égaux, une valeur écrite avec son nom (« Prix : 10 € ») passe avant une valeur lue dans une phrase.
    const tie = (f: Fact) => f.standing === list[0].standing && f.date === list[0].date;
    const head = named(list[0]) ? undefined : list.find((f) => tie(f) && named(f));
    if (head) list.unshift(...list.splice(list.indexOf(head), 1));
    const top = list[0];
    // Deux valeurs ne se contredisent que si elles répondent à la même question. Une phrase ne dit pas à laquelle elle
    // répond ; sur une même ligne (colonnes « clair » et « sombre ») les valeurs vont ensemble, et dans les tableaux d'une
    // même note chaque ligne parle de la sienne (deux besoins de priorité 3, deux semaines d'un calendrier).
    const conflict = !named(top) ? [] : list.filter((f) => f !== top && named(f) && tie(f) && nameKey(f.value) !== nameKey(top.value) && f.vtype !== 'ref' && f.vtype !== 'text' && (f.path !== top.path || f.line !== top.line && !(f.kind === 'table' && top.kind === 'table')));
    out.push({ attr: k.split('|')[0] === '·' ? '' : top.attr, vtype: top.vtype, current: top, others: list.slice(1), conflict });
  }
  return out.sort((a, b) => factOrder(a.current, b.current));
}

/* ---------- requêtes ---------- */
export interface Where { attr: string; op: '=' | '!=' | '~' | '>' | '>=' | '<' | '<='; value: string }
export interface QueryInput { folder?: string; where?: Where[]; select?: string; agg?: 'list' | 'count' | 'sum' | 'min' | 'max'; limit?: number }
export interface QueryRow { entity: Entity; value?: Fact; proofs: Fact[] }
export interface QueryResult { rows: QueryRow[]; total: number; complete: boolean; /** Membres du dossier sans aucune valeur écrite pour un attribut filtré : ni gardés ni exclus, inconnus. */ unknown: { attr: string; count: number; sample: string[]; all: string[] }[]; agg?: { op: string; value: number | null; over: number; missing: number; who: string[] } }

export function parseWhere(text: string): Where | null {
  // « refuge in (Lac Noir, Col Vert) », « statut not in (a, b) » : alternatives.
  const inl = /^\s*(.+?)\s+(not\s+in|in|dans|parmi)\s*\((.*)\)\s*$/i.exec(text);
  if (inl) return { attr: inl[1], op: /^not/i.test(inl[2]) ? '!=' : '=', value: inl[3].split(',').map((v) => v.trim()).filter(Boolean).join('|') };
  const m = /^\s*([^=!<>~]+?)\s*(>=|<=|!=|=|~|>|<)\s*(.+?)\s*$/.exec(text);
  return m ? { attr: m[1], op: m[2] as Where['op'], value: m[3] } : null;
}

/** Valeur courante d'un attribut pour une entité (rang puis date). */
export function currentValue(reg: Registry, entity: string, attr: string): Fact | undefined {
  return [...factsFor(reg, entity, attr)].sort(factOrder)[0];
}

/** Type de valeur attendu pour un attribut, appris dans le dossier de l'entité puis dans tout le vault. */
export function attrType(reg: Registry, entity: string, attr: string): VType | undefined {
  const a = canon(nameKey(attr));
  return VTYPE_WORDS[a] ?? reg.schema.get(reg.entities.get(entity)?.folder ?? '')?.get(a) ?? reg.schema.get('*')?.get(a);
}

/**
 * Clé écrite du dossier que désigne un attribut demandé : la clé elle-même, sa clé fusionnée, puis, si elle n'est pas
 * écrite dans le dossier, la même sans unité ni mots vides et mot à mot en synonymes (« tarif_nuitee » → « prix »,
 * « distance_km » → « distance »), la plus portée l'emportant.
 */
/** Clés écrites du dossier lues comme `head` (fusion), avec la raison : à montrer à l'IA, une fusion peut se tromper. */
export function mergedInto(reg: Registry, folder: string, head: string): { from: string; why: string }[] {
  const why = reg.keyWhy.get(folder);
  return [...reg.keyAlias.get(folder) ?? []].filter(([, to]) => to === head).map(([from]) => ({ from, why: why?.get(from) ?? '' }));
}

export function attrKey(reg: Registry, folder: string, attr: string): string {
  const k = canon(nameKey(attr));
  const keys = reg.folderKeys.get(folder);
  const a = reg.keyAlias.get(folder)?.get(k) ?? k;
  if (!keys || keys.has(a)) return a;
  const ws = new Set(k.split(' ').filter((w) => !STOP.has(w) && !unitOf(w) && w.length > 1).map((w) => canon(w)));
  if (!ws.size) return a;
  const cands = [...keys].filter(([key]) => { const kw = key.split(' ').filter((w) => !STOP.has(w) && !unitOf(w) && w.length > 1).map((w) => canon(w)); return kw.length > 0 && (kw.every((w) => ws.has(w)) || [...ws].every((w) => kw.includes(w))); });
  return cands.sort((x, y) => y[1] - x[1])[0]?.[0] ?? a;
}

/** Faits d'une entité pour un attribut : par nom d'abord ; sinon les phrases sans clé du type que le schéma attend. */
export function factsFor(reg: Registry, entity: string, attr?: string): Fact[] {
  const all = reg.bySubject.get(entity) ?? [];
  if (!attr) return all;
  const key = attrKey(reg, reg.entities.get(entity)?.folder ?? '', attr);
  if (key !== canon(nameKey(attr))) attr = key;
  const vt = attrType(reg, entity, attr);
  // Type venu seulement du schéma global (« rucher » est un lien ailleurs) : la valeur écrite avec cette clé sur la fiche compte.
  const own = !reg.schema.get(reg.entities.get(entity)?.folder ?? '')?.has(canon(nameKey(attr))) && !VTYPE_WORDS[canon(nameKey(attr))];
  const loose = matchAttr(all, attr).filter((f) => !vt || f.vtype === vt || f.attr === canon(nameKey(attr)) && (vt === 'text' || own));
  // Une phrase rattachée à la clé (« occupe le poste K-06 du [[Ponton K]] » → ponton) éclipse les autres valeurs sans
  // clé de la MÊME ligne (le propriétaire cité dans la phrase) ; une décision écrite ailleurs garde sa place.
  const keyedLines = new Set(loose.filter((f) => f.attr).map((f) => `${f.path}:${f.line}`));
  // Clé texte connue du dossier (« traitement: aucun ») : une date ou un lien d'une phrase qui la cite n'en est pas la valeur.
  const textKey = !vt && !!reg.folderKeys.get(reg.entities.get(entity)?.folder ?? '')?.has(attr);
  const direct = loose.filter((f) => f.attr || !keyedLines.has(`${f.path}:${f.line}`) && (!textKey || f.vtype === 'text'));
  if (direct.length) return direct;
  // « poids_kg » sans clé « poids » : les quantités écrites dans l'unité demandée (ou sa famille).
  const ku = keyUnit(attr);
  if (ku) { const byUnit = all.filter((f) => f.attr && f.unit && convert(1, f.unit, ku) !== undefined); if (byUnit.length) return byUnit; }
  if (!vt || vt === 'text') return direct;
  return all.filter((f) => f.vtype === vt && !f.attr);
}

/** Nombre d'un fait exprimé dans l'unité `u` (si les deux unités sont connues et de la même famille). */
export const numIn = (f: Fact, u?: string): number | undefined => (f.num === undefined ? undefined : u && f.unit ? convert(f.num, f.unit, u) ?? f.num : f.num);
const BOOL: Record<string, string> = { true: 'y', yes: 'y', oui: 'y', vrai: 'y', x: 'y', ok: 'y', recue: 'y', recu: 'y', fournie: 'y', fourni: 'y', deposee: 'y', valide: 'y', received: 'y', valid: 'y', 'a jour': 'y',
  false: 'n', no: 'n', non: 'n', faux: 'n', manquante: 'n', manquant: 'n', absente: 'n', absent: 'n', expiree: 'n', expire: 'n', missing: 'n', expired: 'n', 'en attente': 'n', pending: 'n',
  // Soins : « castré en 2023 », « stérilisée », « entier » (non castré), « neutered », « spayed ».
  castre: 'y', castree: 'y', sterilise: 'y', sterilisee: 'y', sterilised: 'y', sterilized: 'y', neutered: 'y', spayed: 'y', vaccine: 'y', vaccinee: 'y', vaccinated: 'y',
  souscrite: 'y', souscrit: 'y', subscribed: 'y', adherent: 'y', member: 'y',
  aucune: 'n', aucun: 'n', none: 'n', refusee: 'n', refuse: 'n', declined: 'n',
  entier: 'n', entiere: 'n', intact: 'n', intacte: 'n', 'non castre': 'n', 'non castree': 'n', 'non sterilise': 'n', 'non sterilisee': 'n', 'not neutered': 'n' };
/** Oui / non sans sujet : ne disent rien du thème de la clé (au contraire de « castré », « entier »). */
const BARE_BOOL = new Set(['true', 'yes', 'oui', 'vrai', 'x', 'ok', 'false', 'no', 'non', 'faux', 'valide', 'valid', 'aucune', 'aucun', 'none']);
/** Oui (« y »), non (« n ») ou rien : « reçue », « manquante », « yes », « non (depuis mars) »… */
export const boolOf = (v: string): 'y' | 'n' | undefined => BOOL[headOf(v)] as 'y' | 'n' | undefined;
/** Valeurs courantes en anglais → français (une question anglaise sur un vault français : « North » pour « Nord »). */
const VALUE_EN: Record<string, string> = {
  north: 'nord', south: 'sud', east: 'est', west: 'ouest', center: 'centre', central: 'centre', northeast: 'nord est', northwest: 'nord ouest', southeast: 'sud est', southwest: 'sud ouest',
  red: 'rouge', blue: 'bleu', green: 'vert', black: 'noir', white: 'blanc', yellow: 'jaune', grey: 'gris', gray: 'gris', orange: 'orange', pink: 'rose', purple: 'violet', brown: 'marron',
  open: 'ouvert', closed: 'ferme', sold: 'vendu', pending: 'en attente', active: 'actif', inactive: 'inactif', done: 'termine', finished: 'termine', completed: 'termine', cancelled: 'annule', canceled: 'annule',
  blocked: 'bloque', 'in progress': 'en cours', ongoing: 'en cours', planned: 'prevu', new: 'neuf', used: 'occasion', high: 'haut', low: 'bas', medium: 'moyen', small: 'petit', large: 'grand', big: 'grand',
  monday: 'lundi', tuesday: 'mardi', wednesday: 'mercredi', thursday: 'jeudi', friday: 'vendredi', saturday: 'samedi', sunday: 'dimanche',
  annual: 'annuel', yearly: 'annuel', monthly: 'mensuel', weekly: 'hebdomadaire', daily: 'quotidien', seasonal: 'saisonnier', winter: 'hiver', summer: 'ete', spring: 'printemps', autumn: 'automne', fall: 'automne',
  mountain: 'montagne', plateau: 'plateau', valley: 'vallee', coast: 'cote', forest: 'foret', river: 'riviere', lake: 'lac', city: 'ville', town: 'ville', village: 'village',
};
/** Classes de valeurs : formes et synonymes d'une même catégorie (« chatte », « félin », « cat » → « chat »). */
const VALUE_CLASS: Record<string, string> = {
  chatte: 'chat', felin: 'chat', feline: 'chat', cat: 'chat', kitten: 'chat', chaton: 'chat',
  chienne: 'chien', canin: 'chien', canine: 'chien', dog: 'chien', puppy: 'chien', chiot: 'chien',
  lapine: 'lapin', rabbit: 'lapin', bunny: 'lapin', furette: 'furet', ferret: 'furet', cobaye: 'cochon d inde', 'guinea pig': 'cochon d inde',
  bird: 'oiseau', parrot: 'perroquet', turtle: 'tortue', tortoise: 'tortue', horse: 'cheval', jument: 'cheval', mare: 'cheval', hamster: 'hamster', rat: 'rat', mouse: 'souris',
  female: 'femelle', f: 'femelle', male: 'male', m: 'male', man: 'homme', woman: 'femme',
};
/** Valeur ramenée à sa classe : anglais → français, puis forme de base. */
export const vclass = (v: string): string => { const t = VALUE_EN[v] ?? v; return conceptOf(VALUE_CLASS[t] ?? t); };
/** Synonymes de valeurs catégorielles courantes, lus dans les phrases (« à l'année » pour « annuel »). */
const VALUE_SYN: Record<string, string[]> = { annuel: ['a l annee', 'annual', 'yearly', 'toute l annee'], saisonnier: ['seasonal', 'pour la saison'], mensuel: ['au mois', 'monthly'], hebdomadaire: ['weekly', 'a la semaine'] };
/** Tête d'une valeur : « oui (posé en 2019) » → « oui », « commandé, pas encore posé » → « commande ». */
const headOf = (v: string): string => nameKey(v.replace(/\s*[(,;–—]\s.*$|\s*\(.*$|\s+-\s.*$/, '').replace(/\s+(?:en|in|le|depuis|since|on)\s+\d.*$/i, ''));

/** Pluriel et singulier confondus mot à mot (« vendus » = « vendu », « Fournisseur » = « fournisseurs »). */
const sing = (k: string): string => k.split(' ').map((w) => (w.length > 3 ? w.replace(/(s|x)$/, '') : w)).join(' ');
function test(f: Fact | undefined, w: Where, unit?: string): boolean {
  if (!f) return w.op === '!=';
  // « nom~Atlas|Cassiopée » : l'un ou l'autre ; « != a|b » : ni l'un ni l'autre.
  if (w.value.includes('|')) { const alt = w.value.split('|').map((v) => v.trim()).filter(Boolean); return w.op === '!=' ? alt.every((v) => test(f, { ...w, value: v }, unit)) : alt.some((v) => test(f, { ...w, value: v }, unit)); }
  const num = Number(w.value.replace(/[^\d.,-]/g, '').replace(',', '.'));
  const fv = nameKey(f.value); const wv0 = nameKey(w.value); const wv = VALUE_EN[wv0] && fv !== wv0 && !fv.startsWith(`${wv0} `) ? VALUE_EN[wv0] : wv0;
  const hv = headOf(f.value);
  // Même classe (« chat » trouve « chatte », « Félin », « Cat ») ; forme féminine écrite d'un mot demandé (« brun » → « brune »).
  const fem = wv.length >= 4 && !wv.includes(' ') ? [`${wv}e`, `${wv}ne`, `${wv}te`, `${wv}le`, `${wv}se`] : [];
  const same = (): boolean => fv === wv || sing(fv) === sing(wv) || f.ref === wv || hv === wv || sing(hv) === sing(wv)
    || f.vtype !== 'ref' && (vclass(fv) === vclass(wv0) || vclass(hv) === vclass(wv0) || fem.includes(fv) || fem.includes(hv))
    || BOOL[wv] !== undefined && BOOL[headOf(f.value)] === BOOL[wv]
    // Référence nommée en partie : « Lac Noir » pour « Refuge du Lac Noir » (mots entiers, dans l'ordre).
    || f.vtype === 'ref' && wv.length >= 3 && (` ${fv} `).includes(` ${wv} `)
    // « ponton=B » pour [[Ponton B]] : nom de deux mots dont le second est la valeur demandée.
    || f.vtype === 'ref' && fv.split(' ').length === 2 && fv.endsWith(` ${wv}`);
  switch (w.op) {
    case '=': return same() || f.vtype === 'date' && f.value.startsWith(w.value.trim());
    case '!=': return !same();
    // « contient » : tous les mots demandés (« bateau~Marée de Larmor » ne prend pas « Marée de Belle-Île »).
    case '~': { const have = words(f.value); const want = words(w.value); return (` ${fv} `).includes(` ${wv} `) || want.length > 0 && want.every((x) => hasWord(have, x)); }
    default: {
      if (f.vtype === 'date') { const a = f.value; const b = w.value.trim(); return w.op === '>' ? a > b : w.op === '>=' ? a >= b : w.op === '<' ? a < b : a <= b; }
      // « 12km » comme « 12 km » : l'unité collée au nombre est lue aussi.
      const n = numIn(f, unitOf(/(\p{L}[\p{L}²]*)\s*$/u.exec(w.value.trim())?.[1] ?? '') ?? unit);
      if (n === undefined || !Number.isFinite(num)) return false;
      return w.op === '>' ? n > num : w.op === '>=' ? n >= num : w.op === '<' ? n < num : n <= num;
    }
  }
}

/** Dossier désigné sans casse, accents ni « s » final ; à défaut, le texte tel quel (aucun membre). */
export function resolveFolder(reg: Registry, name: string): string {
  const want = sing(nameKey(name));
  const all = [...new Set([...reg.entities.values()].map((e) => e.folder).filter(Boolean))];
  return all.find((f) => f === name) ?? all.find((f) => sing(nameKey(f)) === want) ?? name;
}

/** Attributs connus d'un dossier : nombre de membres qui les portent, type dominant, valeurs du domaine appris. */
export interface FolderAttr { attr: string; label: string; members: number; vtype: VType; values: string[] }
export function folderSchema(reg: Registry, folderName: string): FolderAttr[] {
  const folder = resolveFolder(reg, folderName);
  const by = new Map<string, { label: string; who: Set<string>; types: Map<VType, number>; values: Map<string, number> }>();
  for (const e of reg.entities.values()) {
    if (e.folder !== folder || !e.path) continue;
    for (const f of reg.bySubject.get(e.key) ?? []) {
      if (!f.attr || f.kind === 'prose' && f.vtype === 'text') continue;
      let x = by.get(f.attr); if (!x) by.set(f.attr, (x = { label: f.attrLabel || f.attr, who: new Set(), types: new Map(), values: new Map() }));
      x.who.add(e.key); x.types.set(f.vtype, (x.types.get(f.vtype) ?? 0) + 1);
      if (f.vtype === 'text' || f.vtype === 'place') x.values.set(f.value, (x.values.get(f.value) ?? 0) + 1);
    }
  }
  return [...by].map(([attr, x]) => ({ attr, label: x.label, members: x.who.size, vtype: [...x.types].sort((a, b) => b[1] - a[1] || +(a[0] === 'date') - +(b[0] === 'date'))[0][0], values: x.values.size <= 12 ? [...x.values].sort((a, b) => b[1] - a[1]).map(([v]) => v) : [] }))
    .filter((a) => a.members >= 2).sort((a, b) => b.members - a.members || a.attr.localeCompare(b.attr));
}

/** Ensemble d'entités (dossier ou tout le vault), filtres sur leurs valeurs COURANTES, puis calcul exact et prouvé. */
export function query(reg: Registry, q: QueryInput): QueryResult {
  const folder = q.folder ? resolveFolder(reg, q.folder) : '';
  const members = [...reg.entities.values()].filter((e) => !folder || e.folder === folder || e.origin.startsWith(`${folder}/`)).filter((e) => e.path || !folder || reg.bySubject.has(e.key));
  const rows: QueryRow[] = [];
  const unknown = new Map<string, string[]>();
  for (const e of members.sort((a, b) => a.label.localeCompare(b.label))) {
    const proofs: Fact[] = [];
    let ok = true;
    for (const w of q.where ?? []) {
      const nameWhere = /^(nom|name|titre|title)$/.test(nameKey(w.attr));
      const f = nameWhere ? ({ value: e.label, vtype: 'text' } as Fact) : currentValue(reg, e.key, w.attr);
      // Valeur écrite seulement dans une phrase de la note (« Nous fournit des rubans ») : comptée, avec la phrase pour preuve.
      const sentence = !f && e.path && (w.op === '=' || w.op === '~') ? inSentence(reg, e, w) : undefined;
      if (sentence) { proofs.push(sentence); continue; }
      // Sans valeur écrite, ni « = » ni « != » ne peut trancher : le membre est inconnu, pas compté.
      if (!f && e.path) { push(unknown, w.attr, e.label); ok = false; break; }
      if (!test(f, w, keyUnit(w.attr))) { ok = false; break; }
      if (f && !nameWhere) proofs.push(f);
    }
    if (!ok) continue;
    let value = q.select ? currentValue(reg, e.key, q.select) : undefined;
    // « 14 h (depuis le 12/03/2026) » : la même ligne porte une date et un nombre ; un calcul prend le nombre.
    if (value && value.num === undefined && q.agg && q.agg !== 'list' && q.agg !== 'count') value = matchAttr(reg.bySubject.get(e.key) ?? [], q.select!).find((f) => f.path === value!.path && f.line === value!.line && f.num !== undefined) ?? value;
    rows.push({ entity: e, value, proofs });
  }
  const res: QueryResult = { rows, total: rows.length, complete: true, unknown: [...unknown].map(([attr, list]) => ({ attr, count: list.length, sample: list.slice(0, 5), all: list })) };
  const agg = q.agg ?? 'list';
  if (agg !== 'list') {
    const vals = rows.filter((r) => r.value?.num !== undefined);
    // Unités mêlées (« 1 200 kg », « 1,2 t ») : tout dans l'unité de la clé, sinon la plus fréquente.
    const uc = new Map<string, number>(); for (const r of vals) if (r.value!.unit) uc.set(r.value!.unit, (uc.get(r.value!.unit) ?? 0) + 1);
    const unit = (q.select && keyUnit(q.select)) || [...uc].sort((a, b) => b[1] - a[1])[0]?.[0];
    const nums = vals.map((r) => numIn(r.value!, unit)!);
    const value = agg === 'count' ? rows.length : !nums.length ? null : agg === 'sum' ? nums.reduce((a, b) => a + b, 0) : agg === 'min' ? Math.min(...nums) : Math.max(...nums);
    const who = agg === 'min' || agg === 'max' ? vals.filter((r) => numIn(r.value!, unit) === value).map((r) => r.entity.label) : [];
    res.agg = { op: agg, value, over: agg === 'count' ? rows.length : vals.length, missing: agg === 'count' ? 0 : rows.length - vals.length, who };
  }
  const limit = q.limit ?? 50;
  if (rows.length > limit) { res.rows = rows.slice(0, limit); res.complete = false; }
  return res;
}

/** Mot demandé présent : tel quel, ou en début d'un mot écrit s'il a au moins 4 lettres (« vaccin » dans « vaccinal »). */
const hasWord = (have: string[], x: string): boolean => have.includes(x) || x.length >= 4 && !/^\d/.test(x) && have.some((h) => h.startsWith(x) || stemOf(h, x));
/** Même racine : un début commun d'au moins 6 lettres et des 3/4 du plus court (« vaccination », « vaccinal »). */
const stemOf = (a: string, b: string): boolean => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i >= 6 && i >= 0.75 * Math.min(a.length, b.length); };
function inSentence(reg: Registry, e: Entity, w: Where): Fact | undefined {
  const file = reg.files.get(e.path!);
  const want = words(w.value);
  if (!file || !want.length || want.some((x) => /^\d/.test(x))) return undefined;
  const r = file.raws.find((x) => x.kind === 'prose' && x.standing !== 'archive' && x.standing !== 'proposal' && (w.op === '~' ? want.every((t) => hasWord(words(x.raw), t)) : want.every((t) => words(x.raw).includes(t))));
  if (!r) return undefined;
  const value = r.raw.length > 90 ? `${r.raw.slice(0, 90)}…` : r.raw;
  return { entity: e.key, attr: canon(nameKey(w.attr)), attrLabel: `${w.attr} (in a sentence)`, value, vtype: 'text', path: e.path!, line: r.line, date: file.date, standing: r.standing, kind: 'prose', context: words(r.raw) };
}

/** Chaîne de preuve d'un attribut : chaque valeur écrite, son rang, sa date, et pourquoi la courante l'emporte. */
export interface Explanation { entity: Entity; slots: Slot[]; inbound: Fact[] }
export function explain(reg: Registry, entity: string, attr?: string): Explanation | null {
  const e = reg.entities.get(entity);
  if (!e) return null;
  const facts = factsFor(reg, entity, attr);
  const inbound = (reg.byValue.get(entity) ?? []).filter((f) => f.entity !== entity);
  return { entity: e, slots: slots(facts), inbound };
}

/* ---------- rendu texte (anglais, pour les IA, comme toutes les sorties du connecteur) ---------- */
export const proof = (f: Fact): string => `${f.path} L${f.line}${f.date ? `, ${f.date}` : ''}, ${f.standing}`;
export const factLine = (reg: Registry, f: Fact): string => `${reg.entities.get(f.entity)?.label ?? f.entity} · ${f.attrLabel || f.vtype} = ${f.value}  [${proof(f)}]`;

/** Pourquoi `f` perd contre la valeur courante `c`, dans les termes de `factOrder`. */
function why(f: Fact, c: Fact): string {
  if (authority(c) && !authority(f)) return `${f.standing} never beats a decision or a record`;
  if (authority(c) && authority(f) && f.date !== c.date) return `older: ${f.date || 'undated'} vs ${c.date}`;
  if (STANDING_RANK[f.standing] < STANDING_RANK[c.standing]) return `same date, ${f.standing} ranks below ${c.standing}`;
  return f.date < c.date ? `older: ${f.date || 'undated'}` : 'same rank and date';
}

export function slotText(reg: Registry, s: Slot, detail: boolean): string[] {
  const out = [`- ${factLine(reg, s.current)}${s.others.length && !detail ? `  (+${s.others.length} other written value(s): explain)` : ''}`];
  if (s.conflict.length) out.push(`  ! CONFLICT, same rank and date: ${s.conflict.map((f) => `${f.value} [${proof(f)}]`).join(' ; ')}`);
  if (detail) for (const f of s.others) out.push(`  replaced: ${f.value} [${proof(f)}] (${why(f, s.current)})`);
  return out;
}
