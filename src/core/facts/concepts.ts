/**
 * Pivot de concepts : une valeur écrite en français, anglais, espagnol ou allemand est ramenée à un concept neutre
 * (sa forme française de référence). Aucune note n'est traduite : les preuves restent les lignes écrites ; seule la
 * comparaison (filtres, fusions de clés, plan deviné) passe par le concept.
 *
 * - Lexique : groupes de formes d'un même concept, écrits repliés (sans accents, minuscules).
 * - Valeur composée : chaque mot ramené à son concept, sans les mots vides des quatre langues, mots triés
 *   (« Markt in Die », « marché de Die », « mercado de Die », « Die market » → « die marche »).
 * Déterministe, local, sans modèle.
 */

/** concept ← formes (le concept lui-même compte comme forme). Formes repliées. */
const GROUPS: Record<string, string[]> = {
  // Statuts
  actif: ['active', 'activo', 'activa', 'aktiv', 'aktive'],
  inactif: ['inactive', 'inactivo', 'inactiva', 'inaktiv'],
  suspendu: ['suspended', 'suspendido', 'suspendida', 'ausgesetzt', 'gesperrt', 'suspendue'],
  'en cours': ['in progress', 'ongoing', 'en curso', 'laufend', 'in bearbeitung'],
  termine: ['done', 'finished', 'completed', 'complete', 'terminado', 'terminada', 'abgeschlossen', 'erledigt', 'fertig', 'terminee'],
  annule: ['cancelled', 'canceled', 'cancelado', 'cancelada', 'storniert', 'abgesagt', 'annulee'],
  'en attente': ['pending', 'pendiente', 'ausstehend', 'wartend'],
  prevu: ['planned', 'previsto', 'prevista', 'geplant', 'prevue'],
  ouvert: ['open', 'abierto', 'abierta', 'offen', 'ouverte'],
  ferme: ['closed', 'cerrado', 'cerrada', 'geschlossen', 'fermee'],
  bloque: ['blocked', 'bloqueado', 'blockiert', 'bloquee'],
  vendu: ['sold', 'vendido', 'verkauft', 'vendue'],
  // Tailles, niveaux
  petit: ['small', 'pequeno', 'pequena', 'klein', 'kleine', 'kleiner', 'petite'],
  grand: ['large', 'big', 'grande', 'gross', 'grosse', 'grosser'],
  moyen: ['medium', 'mediano', 'mediana', 'mittel', 'mittlere', 'moyenne'],
  haut: ['high', 'alto', 'alta', 'hoch', 'haute'],
  bas: ['low', 'bajo', 'baja', 'niedrig', 'basse'],
  // Points cardinaux
  nord: ['north', 'norte'], sud: ['south', 'sued', 'suden'], est: ['east', 'este', 'ost', 'osten'], ouest: ['west', 'oeste', 'westen'],
  centre: ['center', 'central', 'centro', 'zentrum', 'mitte'],
  // Couleurs
  rouge: ['red', 'rojo', 'roja', 'rot'], bleu: ['blue', 'azul', 'blau'], vert: ['green', 'verde', 'grun'], noir: ['black', 'negro', 'negra', 'schwarz'],
  blanc: ['white', 'blanco', 'blanca', 'weiss'], jaune: ['yellow', 'amarillo', 'gelb'], gris: ['grey', 'gray', 'grau'], rose: ['pink', 'rosa'],
  violet: ['purple', 'morado', 'lila'], marron: ['brown', 'braun'], orange: ['naranja'],
  // Jours, fréquences, saisons
  lundi: ['monday', 'lunes', 'montag'], mardi: ['tuesday', 'martes', 'dienstag'], mercredi: ['wednesday', 'miercoles', 'mittwoch'],
  jeudi: ['thursday', 'jueves', 'donnerstag'], vendredi: ['friday', 'viernes', 'freitag'], samedi: ['saturday', 'sabado', 'samstag'], dimanche: ['sunday', 'domingo', 'sonntag'],
  annuel: ['annual', 'yearly', 'anual', 'jahrlich'], mensuel: ['monthly', 'mensual', 'monatlich'], hebdomadaire: ['weekly', 'semanal', 'wochentlich'],
  quotidien: ['daily', 'diario', 'diaria', 'taglich'], saisonnier: ['seasonal', 'estacional', 'saisonal'],
  hiver: ['winter', 'invierno'], ete: ['summer', 'verano', 'sommer'], printemps: ['spring', 'primavera', 'fruhling'], automne: ['autumn', 'fall', 'otono', 'herbst'],
  // Lieux et usages courants
  marche: ['market', 'mercado', 'markt'], cantine: ['canteen', 'cafeteria', 'comedor', 'kantine'], ecole: ['school', 'escuela', 'colegio', 'schule'],
  'cantine scolaire': ['school canteen', 'school cafeteria', 'comedor escolar', 'schulkantine', 'schulmensa'], panier: ['basket', 'box', 'cesta', 'cesto', 'korb'], magasin: ['shop', 'store', 'tienda', 'laden', 'geschaft'],
  montagne: ['mountain', 'montana', 'berg'], vallee: ['valley', 'valle'], cote: ['coast', 'costa', 'kuste'], foret: ['forest', 'bosque', 'wald'],
  riviere: ['river', 'fluss'], lac: ['lake', 'lago'], ville: ['city', 'town', 'ciudad', 'stadt'], village: ['pueblo', 'dorf'],
  famille: ['family', 'familia', 'familie'], solo: ['single', 'individual', 'einzel'],
  // Mode de culture
  'plein champ': ['open field', 'plein air', 'exterieur', 'outdoors', 'outdoor', 'aire libre', 'al aire libre', 'freiland', 'freilandanbau', 'im freien'],
  serre: ['sous serre', 'greenhouse', 'glasshouse', 'tunnel', 'polytunnel', 'sous abri', 'sous tunnel', 'invernadero', 'gewachshaus', 'folientunnel', 'unter glas', 'tunnel plastique'],
  // Produits courants
  tomate: ['tomato', 'tomaten', 'jitomate'], laitue: ['lettuce', 'lechuga', 'kopfsalat', 'salade', 'salat'], courgette: ['zucchini', 'calabacin', 'zucchino'],
  courge: ['squash', 'pumpkin', 'calabaza', 'kurbis', 'potiron'], haricot: ['bean', 'judia', 'alubia', 'frijol', 'bohne', 'bohnen'],
  carotte: ['carrot', 'zanahoria', 'karotte', 'mohre', 'mohren', 'karotten'], poireau: ['leek', 'puerro', 'lauch'], poivron: ['pepper', 'bell pepper', 'pimiento', 'paprika'],
  oignon: ['onion', 'cebolla', 'zwiebel', 'zwiebeln'], 'pomme de terre': ['potato', 'patata', 'kartoffel', 'kartoffeln'], aubergine: ['eggplant', 'berenjena'],
  fraise: ['strawberry', 'fresa', 'erdbeere', 'erdbeeren'], pomme: ['apple', 'manzana', 'apfel'], poire: ['pear', 'pera', 'birne'], chou: ['cabbage', 'repollo', 'kohl'],
  epinard: ['spinach', 'espinaca', 'spinat'], concombre: ['cucumber', 'pepino', 'gurke', 'gurken'], radis: ['radish', 'rabano', 'radieschen'], ail: ['garlic', 'ajo', 'knoblauch'],
  pois: ['pea', 'guisante', 'erbse', 'erbsen'], cerise: ['cherry', 'cereza', 'kirsche'], raisin: ['grape', 'uva', 'traube'], ble: ['wheat', 'trigo', 'weizen'], miel: ['honey', 'honig'],
  // Animaux
  chat: ['chatte', 'felin', 'feline', 'cat', 'kitten', 'chaton', 'gato', 'gata', 'katze', 'kater'],
  chien: ['chienne', 'canin', 'canine', 'dog', 'puppy', 'chiot', 'perro', 'perra', 'hund', 'hundin'],
  lapin: ['lapine', 'rabbit', 'bunny', 'conejo', 'kaninchen'], furet: ['furette', 'ferret', 'huron', 'frettchen'], 'cochon d inde': ['cobaye', 'guinea pig', 'cobaya', 'meerschweinchen'],
  oiseau: ['bird', 'pajaro', 'vogel'], perroquet: ['parrot', 'loro', 'papagei'], tortue: ['turtle', 'tortoise', 'tortuga', 'schildkrote'],
  cheval: ['horse', 'jument', 'mare', 'caballo', 'yegua', 'pferd', 'stute'], hamster: [], rat: ['ratte'], souris: ['mouse', 'raton', 'maus'],
  vache: ['cow', 'vaca', 'kuh'], poule: ['hen', 'chicken', 'gallina', 'huhn', 'henne'], mouton: ['sheep', 'oveja', 'schaf'], chevre: ['goat', 'cabra', 'ziege'],
  cochon: ['pig', 'cerdo', 'schwein'], abeille: ['bee', 'abeja', 'biene'],
  // Personnes
  femelle: ['female', 'f', 'hembra', 'weiblich', 'weibchen'], male: ['m', 'macho', 'mannlich', 'mannchen'], homme: ['man', 'hombre', 'mann'], femme: ['woman', 'mujer', 'frau'],
};

const FORM = new Map<string, string>();
for (const [c, forms] of Object.entries(GROUPS)) { FORM.set(c, c); for (const f of forms) if (!FORM.has(f)) FORM.set(f, c); }

/** Mots vides des quatre langues, retirés d'une valeur composée. Jamais « die » (article allemand, mais aussi un nom de lieu). */
const STOP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'a', 'au', 'aux', 'of', 'the', 'in', 'on', 'at', 'en', 'el', 'los', 'las', 'del', 'y', 'et', 'and', 'und', 'im', 'am', 'zum', 'zur', 'von', 'vom', 'por', 'para', 'pour', 'for']);

/** Concept d'un mot (replié) : forme connue, sinon son singulier connu (« tomatoes », « calabazas », « Körbe »). */
function wordConcept(w: string): string | undefined {
  const direct = FORM.get(w);
  if (direct) return direct;
  if (w.length < 4) return undefined;
  for (const cut of [w.replace(/s$/, ''), w.replace(/es$/, ''), w.replace(/n$/, ''), w.replace(/en$/, ''), w.replace(/e$/, ''), w.replace(/oes$/, 'o')]) {
    if (cut !== w && FORM.has(cut)) return FORM.get(cut);
  }
  return undefined;
}

const CACHE = new Map<string, string>();
/**
 * Concept d'une valeur déjà repliée (`nameKey`) : la valeur entière si elle est une forme connue
 * (« pomme de terre », « open field »), sinon ses mots ramenés à leur concept, sans mots vides, triés.
 * Une valeur sans aucun mot connu reste telle quelle (« Black Beauty » ne bouge pas).
 */
export function conceptOf(v: string): string {
  const hit = CACHE.get(v);
  if (hit !== undefined) return hit;
  let out = wordConcept(v) ?? v;
  if (out === v && v.includes(' ')) {
    const ws = v.split(' ');
    const mapped = ws.map((w) => (w.length >= 3 ? wordConcept(w) : undefined));
    if (mapped.some(Boolean)) out = ws.map((w, i) => mapped[i] ?? w).filter((w) => !STOP.has(w)).sort().join(' ');
  }
  if (CACHE.size > 50_000) CACHE.clear();
  CACHE.set(v, out);
  return out;
}

/** Vrai si le mot (replié) est une forme connue du lexique. */
export const isConceptWord = (w: string): boolean => wordConcept(w) !== undefined;
