/**
 * Langue de l'interface. Le code reste écrit en français : la traduction se fait à l'affichage, sur les textes de la page,
 * à partir d'un dictionnaire par langue (app/src/lang/*.json : texte français -> texte traduit).
 * Ce qui est enregistré, envoyé aux IA ou comparé dans le code ne change donc pas d'une langue à l'autre.
 *
 * Ne sont jamais traduits : ce que la personne a écrit (champs, éditeurs, code, zones `translate="no"`).
 * Un texte absent du dictionnaire reste en français.
 */
export type Lang = 'fr' | 'en' | 'es' | 'de' | 'pt';
export const LANGS: [Lang, string][] = [['en', 'English'], ['fr', 'Français'], ['es', 'Español'], ['de', 'Deutsch'], ['pt', 'Português']];
const LOCALES: Record<Lang, string> = { fr: 'fr-FR', en: 'en-US', es: 'es-ES', de: 'de-DE', pt: 'pt-BR' };
/** Le nom de la langue, pour demander à une IA d'écrire dans celle de la personne. */
export const LANG_NAME: Record<Lang, string> = { fr: 'français', en: 'anglais', es: 'espagnol', de: 'allemand', pt: 'portugais du Brésil' };
const KEY = 'vh-lang';
export const isLang = (v: unknown): v is Lang => LANGS.some(([l]) => l === v);

/** Le choix enregistré, sinon la langue du système, sinon l'anglais. */
export function pickLang(saved: string | null, system: readonly string[]): Lang {
  if (isLang(saved)) return saved;
  for (const s of system) { const l = s.slice(0, 2).toLowerCase(); if (isLang(l)) return l; }
  return 'en';
}
let lang: Lang = 'fr';
export const currentLang = (): Lang => lang;
/** Pour les dates et les nombres. */
export const locale = (): string => LOCALES[lang];
export function saveLang(l: Lang): void { try { localStorage.setItem(KEY, l); } catch { /* stockage interdit */ } }

const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();
const letters = (s: string): number => (s.replace(/\{\w+\}/g, '').match(/\p{L}/gu) ?? []).length;
const HOLE = /\{\w+\}/g;
/** Accords propres au français (« attend{ent} », « nouveau{x} ») : collés à un mot traduit, ils n'ont plus de sens. Le « s » du pluriel reste, sauf en allemand. */
const ENDING = /^(ent|nt|x|e|es)$/, ENDING_S = /^(ent|nt|x|e|es|s)$/;
interface Pattern { re: RegExp; to: string; keys: string[] }

/** Traducteur d'un dictionnaire. Pur : le même texte donne toujours le même résultat. */
export function translator(dict: Record<string, string>, plural = true): (text: string) => string {
  const ending = plural ? ENDING : ENDING_S;
  const exact = new Map<string, string>(), byStart = new Map<string, Pattern[]>(), open: Pattern[] = [];
  const pieces = new Map<string, string>();
  for (const [fr, to] of Object.entries(dict)) {
    const key = clean(fr), holes = key.match(HOLE);
    if (!holes) { exact.set(key, to); continue; }
    // Un modèle presque vide (« {0} · {1} ») attraperait n'importe quel texte.
    // De même « {0} dans {1} » : il faut plus de mots quand rien ne fixe le début.
    if (letters(key) >= (holes.length > 1 && key.startsWith('{') ? 8 : 3)) {
      const parts = key.split(HOLE);
      const re = new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*?)')}$`, 'su');
      const p: Pattern = { re, to, keys: holes }, first = /^[\p{L}\d]+/u.exec(parts[0]!)?.[0];
      // Le premier mot sert d'index, s'il est entier (sinon la valeur pourrait le prolonger).
      if (first && first.length < parts[0]!.length) byStart.set(first, [...(byStart.get(first) ?? []), p]); else open.push(p);
    }
    // Quand une valeur contient du gras ou un bouton, la page coupe le texte : chaque morceau est aussi une entrée.
    const out = to.split(HOLE), src = key.split(HOLE);
    if (String(to.match(HOLE)) === String(holes)) src.forEach((s, i) => { const k = clean(s), v = clean(out[i] ?? ''); if (letters(k) >= 4 && v && !pieces.has(k)) pieces.set(k, v); });
  }
  // Le modèle le plus précis d'abord.
  const rank = (a: Pattern, b: Pattern): number => b.re.source.length - a.re.source.length;
  for (const l of byStart.values()) l.sort(rank); open.sort(rank);
  const cache = new Map<string, string>();
  const one = (text: string, depth: number): string => {
    const hit = exact.get(text) ?? pieces.get(text); if (hit !== undefined) return hit;
    if (letters(text) < 3 || text.length > 700) return text;
    const first = /^[\p{L}\d]+/u.exec(text)?.[0];
    for (const p of [...(first ? byStart.get(first) ?? [] : []), ...open]) {
      const m = p.re.exec(text); if (!m) continue;
      return p.to.replace(HOLE, (h, at: number) => { const v = m[p.keys.indexOf(h) + 1] ?? ''; if (ending.test(v) && /\p{L}/u.test(p.to[at - 1] ?? '')) return ''; return depth < 2 && clean(v) ? v.replace(clean(v), () => one(clean(v), depth + 1)) : v; });
    }
    // « 3 choses à faire » : le nombre, puis le reste.
    const count = /^(\d[\d\s.,]*) (.+)$/su.exec(text);
    if (count) { const v = one(count[2]!, depth + 1); if (v !== count[2]) return `${count[1]} ${v}`; }
    // Un séparateur laissé à la fin, avant un bouton.
    const tail = /^(.+?)(\s*[·:])$/su.exec(text); if (tail) { const v = one(tail[1]!, depth + 1); if (v !== tail[1]) return v + tail[2]!; }
    // Une suite « a · b · c » : chaque élément à part.
    if (text.includes(' · ')) return text.split(' · ').map((x) => one(x, depth + 1)).join(' · ');
    const lead = /^([·›→✓✗○⚠↻+:.,;\-–()\s]+)(.+)$/su.exec(text) ?? null;
    if (lead) return lead[1] + one(lead[2]!, depth + 1);
    // Plusieurs phrases collées : traduites seulement si on les connaît toutes, pour ne pas mélanger deux langues.
    const parts = text.split(/(?<=[.!?])\s+/);
    if (parts.length > 1 && depth < 2) { const out = parts.map((x) => one(x, depth + 1)); if (out.every((x, i) => x !== parts[i])) return out.join(' '); }
    // Une phrase connue, terminée ici par un point.
    if (/[^.]\.$/su.test(text)) { const s = text.slice(0, -1), v = one(s, depth + 1); if (v !== s) return `${v}.`; }
    return text;
  };
  return (text) => {
    const key = clean(text); if (!key) return text;
    let v = cache.get(key);
    if (v === undefined) { v = one(key, 0); if (cache.size > 6000) cache.clear(); cache.set(key, v); }
    if (v === key) return text;
    // Les espaces du bord séparent souvent d'un élément voisin : on les garde.
    return (/^\s*/.exec(text)?.[0] ?? '') + v + (/\s*$/.exec(text)?.[0] ?? '');
  };
}

/**
 * Dont les lignes d'une note (.ln), l'arbre des notes (.tn), les dossiers (.pn), les valeurs lues (.val) et les noms dans la vue 3D (.vb-lab).
 * Un choix sans `value` vaut son texte : le traduire changerait la réponse.
 */
const SKIP = 'script,style,textarea,pre,code,[contenteditable="true"],[translate="no"],.ln,.tn,.val,.vb-lab,.pn,option:not([value])';
const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
let tr: (s: string) => string = (s) => s;
/** Pour les textes dessinés (canvas) ou donnés au système. */
export const t = (s: string): string => tr(s);

function paint(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    const n = root as Text, p = n.parentElement; if (!p || p.closest(SKIP)) return;
    const v = tr(n.data); if (v !== n.data) n.data = v; return;
  }
  if (!(root instanceof Element) || root.closest(SKIP)) { if (root instanceof Element && root.matches('textarea')) attrs(root); return; }
  attrs(root); for (const e of root.querySelectorAll('[title],[placeholder],[aria-label],[alt]')) attrs(e);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (n) => (n instanceof Element ? (n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT));
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) { const v = tr(n.data); if (v !== n.data) n.data = v; }
}
function attrs(e: Element): void {
  // Le nom d'un champ se traduit même si son contenu est à la personne.
  if (e.closest('[translate="no"]')) return;
  for (const a of ATTRS) { const s = e.getAttribute(a); if (s) { const v = tr(s); if (v !== s) e.setAttribute(a, v); } }
}

/** À appeler avant le premier affichage. En français, ne fait rien. */
export async function startLang(): Promise<void> {
  let saved: string | null = null; try { saved = localStorage.getItem(KEY); } catch { /* stockage interdit */ }
  const want = pickLang(saved, navigator.languages ?? []);
  if (want === 'fr') return;
  try {
    const dict = (want === 'en' ? await import('./lang/en.json') : want === 'es' ? await import('./lang/es.json') : want === 'de' ? await import('./lang/de.json') : await import('./lang/pt.json')).default as Record<string, string>;
    tr = translator(dict, want !== 'de'); lang = want; document.documentElement.lang = LOCALES[want];
  } catch (e) { console.error(e); return; }
  // La page est corrigée avant d'être peinte : l'observateur passe juste après chaque changement.
  new MutationObserver((l) => { for (const m of l) { if (m.type === 'childList') m.addedNodes.forEach(paint); else if (m.type === 'attributes') attrs(m.target as Element); else paint(m.target); } })
    .observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  paint(document.body);
}
