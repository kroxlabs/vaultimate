import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRegistry, currentValue, explain, extractFile, findEntities, parseWhere, query, resolveEntity, slots, updateRegistry, type Registry } from '../src/core/facts';

const files = new Map<string, string>([
  ['Fournisseurs/Cirerie Morel.md', '---\ntype: fournisseur\ndélai: 12\nville: Nantes\n---\n# Cirerie Morel\n\nContact : [[Personnes/Léa Roux]]\n'],
  ['Fournisseurs/Maison Faure.md', '# Maison Faure\n\nDélai de livraison : 20 jours.\nVille : Dijon.\nContact commercial : [[Personnes/Hugo Blanc]]\n'],
  ['Fournisseurs/Atelier Vidal.md', '# Atelier Vidal\n\nIls sont installés à Nantes et nous livrent en 7 jours en moyenne.\n'],
  ['Personnes/Léa Roux.md', '---\nemail: lea.roux@ex.example\n---\n# Léa Roux\n'],
  ['Personnes/Hugo Blanc.md', '# Hugo Blanc\n\nEmail : hugo@ex.example\nTéléphone : 06 12 34 56 78\n'],
  ['Tarifs/Grille 2026.md', '---\ndate: 2026-01-10\n---\n# Grille\n\n| Produit | Prix |\n|---|---|\n| Coffret Ambre | 40 € |\n| Bougie Cèdre | 25 € |\n'],
  ['Archives/Tarifs 2025.md', '# Tarifs 2025\n\n- Coffret Ambre : 37 €\n- Bougie Cèdre : 22 €\n'],
  ['Réunions/2026-03-02 Prix.md', '# Réunion\n\n- Décision : le Coffret Ambre passe à 52 €.\n- Proposition : Bougie Cèdre à 30 € (non retenue).\n'],
  ['Projets/Orion.md', '---\nstatut: en cours\nbudget: 12000\néchéance: 2027-02-01\n---\n# Orion\n'],
  ['Projets/Orion 2.md', '# Orion 2\n\nStatut : bloqué.\nBudget : 30 000 €.\nÉchéance : 2027-06-01.\n'],
  ['Projets/Atlas.md', '# Atlas\n\nStatut : en cours.\nBudget : non chiffré.\n'],
  ['Journal/2026-04-01.md', '# 1er avril\n\nOn a parlé du budget Orion, rien de décidé.\n'],
]);
const reg = buildRegistry(files);
const key = (r: Registry, name: string) => { const e = resolveEntity(r, name); assert.ok(e && !('ambiguous' in e), `entité ${name}`); return (e as { key: string }).key; };

test('YAML, ligne « Clé : valeur » et phrase donnent le même type de valeur', () => {
  assert.equal(currentValue(reg, key(reg, 'Cirerie Morel'), 'délai')?.num, 12);
  assert.equal(currentValue(reg, key(reg, 'Maison Faure'), 'délai')?.num, 20);
  assert.equal(currentValue(reg, key(reg, 'Atelier Vidal'), 'jours')?.num, 7);
  assert.equal(currentValue(reg, key(reg, 'Hugo Blanc'), 'email')?.value, 'hugo@ex.example');
  assert.equal(currentValue(reg, key(reg, 'Hugo Blanc'), 'téléphone')?.vtype, 'phone');
});

test('les lignes de tableau et les éléments de liste nommés deviennent des entités', () => {
  const coffret = key(reg, 'Coffret Ambre');
  const values = (reg.bySubject.get(coffret) ?? []).filter((f) => f.vtype === 'money').map((f) => f.num).sort();
  assert.deepEqual(values, [37, 40, 52]);
});

test('une décision datée l’emporte sur la grille, l’archive et une proposition non retenue ne l’emportent jamais', () => {
  const coffret = currentValue(reg, key(reg, 'Coffret Ambre'), 'prix');
  assert.equal(coffret?.num, 52);
  assert.equal(coffret?.standing, 'decision');
  const bougie = currentValue(reg, key(reg, 'Bougie Cèdre'), 'prix');
  assert.equal(bougie?.num, 25, 'la proposition à 30 € et l’archive à 22 € perdent');
  const ex = explain(reg, key(reg, 'Bougie Cèdre'), 'prix')!;
  const all = ex.slots.flatMap((s) => [s.current, ...s.others]).map((f) => `${f.num}:${f.standing}`).sort();
  assert.deepEqual(all, ['22:archive', '25:record', '30:proposal']);
});

test('noms voisins : « Orion » ne capte pas « Orion 2 »', () => {
  assert.deepEqual(findEntities(reg, 'le budget du projet Orion 2').map((e) => e.label), ['Orion 2']);
  assert.equal(currentValue(reg, key(reg, 'Orion'), 'budget')?.num, 12000);
  assert.equal(currentValue(reg, key(reg, 'Orion 2'), 'budget')?.num, 30000);
});

test('mode sûr : un mot courant en minuscules n’est pas pris pour une entité', () => {
  const r = buildRegistry([['Notes/Budget.md', '# Budget\n'], ['Projets/Atlas.md', '# Atlas\n']]);
  assert.deepEqual(findEntities(r, 'quel est le budget de Atlas', true).map((e) => e.label), ['Atlas']);
});

test('query : filtres sur les valeurs courantes, calculs exacts et prouvés', () => {
  const nantes = query(reg, { folder: 'Fournisseurs', where: [parseWhere('ville = Nantes')!] });
  assert.deepEqual(nantes.rows.map((r) => r.entity.label), ['Atelier Vidal', 'Cirerie Morel']);
  assert.ok(nantes.rows.every((r) => r.proofs.length === 1));
  const sum = query(reg, { folder: 'Projets', select: 'budget', agg: 'sum' });
  assert.deepEqual(sum.agg && [sum.agg.value, sum.agg.over, sum.agg.missing], [42000, 2, 1]);
  const max = query(reg, { folder: 'Fournisseurs', select: 'délai', agg: 'max' });
  assert.deepEqual(max.agg && [max.agg.value, max.agg.who], [20, ['Maison Faure']]);
  const late = query(reg, { folder: 'Projets', where: [parseWhere('échéance > 2027-03-01')!] });
  assert.deepEqual(late.rows.map((r) => r.entity.label), ['Orion 2']);
  const cut = query(reg, { folder: 'Projets', limit: 1 });
  assert.equal(cut.complete, false);
  assert.equal(cut.total, 3);
});

test('explain : liens entrants (qui renvoie à cette personne)', () => {
  const ex = explain(reg, key(reg, 'Léa Roux'))!;
  assert.ok(ex.inbound.some((f) => f.entity === key(reg, 'Cirerie Morel')));
});

test('contradiction au même rang et à la même date : signalée, pas tranchée', () => {
  const r = buildRegistry([['Projets/Iris.md', '# Iris\n\nBudget : 5 000 €.\n\nBudget : 6 000 €.\n']]);
  const s = slots(r.bySubject.get('iris') ?? []).find((x) => x.vtype === 'money')!;
  assert.equal(s.conflict.length, 1);
});

test('les secrets sont masqués avant extraction', () => {
  const f = extractFile('Notes/Api.md', '# Api\n\nClé : sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n');
  assert.ok(f.raws.every((r) => !r.raw.includes('sk-ant-api03')));
});

test('le code entre balises n’est pas lu comme des faits', () => {
  const f = extractFile('Notes/Code.md', '# Code\n\n```\nprix: 99 €\n```\n');
  assert.equal(f.raws.length, 0);
});

test('incrémental : identique à une reconstruction, ajout, modification et retrait', () => {
  const changes: [string, string | null][] = [
    ['Projets/Atlas.md', '# Atlas\n\nStatut : terminé.\nBudget : 9 000 €.\n'],
    ['Projets/Nova.md', '# Nova\n\nBudget : 1 000 €.\n'],
    ['Journal/2026-04-01.md', null],
  ];
  const next = updateRegistry(reg, changes);
  const all = new Map(files);
  for (const [p, c] of changes) { if (c === null) all.delete(p); else all.set(p, c); }
  const fresh = buildRegistry(all);
  const dump = (r: Registry) => JSON.stringify({ f: r.facts, e: [...r.entities], l: [...r.links].map(([k, v]) => [k, [...v].sort()]).sort() });
  assert.equal(dump(next), dump(fresh));
  assert.equal(currentValue(next, 'atlas', 'budget')?.num, 9000);
});

test('v2 : fiche mise à jour après la décision, synonymes FR/EN, surfaces en m², nom rare en minuscules', () => {
  const r = buildRegistry([
    ['Biens/Pinède.md', '---\nupdated: 2026-05-10\n---\n# Pinède\n\nPrix : 300 000 €\nSurface : 120 m²\n'],
    ['Biens/Loft Canal 4.md', '# Loft Canal 4\n\nPrice: 200000 €\nStatus: vendu\nCity: Lyon\n'],
    ['Biens/Studio Gare 9.md', '# Studio Gare 9\n\nBien vendu, situé à Lyon. Il offre 24 m² et il est proposé à 90 000 €.\n'],
    ['Biens/Duplex Halles 2.md', '---\nstatut: à vendre\nville: Lyon\nsurface: 80\n---\n# Duplex Halles 2\n'],
    ['Biens/Maison Vergers 1.md', '---\nstatut: vendu\nville: Annecy\n---\n# Maison Vergers 1\n'],
    ['Biens/Maison Vergers 3.md', '---\nstatut: vendu\nville: Lyon\n---\n# Maison Vergers 3\n'],
    ['Biens/Maison Vergers 5.md', '---\nstatut: à vendre\nville: Annecy\n---\n# Maison Vergers 5\n'],
    ['Biens/Maison Vergers 7.md', '---\nstatut: à vendre\nville: Annecy\n---\n# Maison Vergers 7\n'],
    ['Comptes rendus/2026-03-02 Point.md', '# Point\n\n- Validé : le prix de Pinède passe à 280 000 €.\n- Validé : le prix de Loft Canal 4 passe à 190 000 €.\n'],
  ]);
  assert.equal(currentValue(r, 'pinede', 'prix')?.num, 300000, 'la fiche datée après la décision fait foi');
  assert.equal(currentValue(r, 'loft canal 4', 'prix')?.num, 190000, 'une fiche sans date ne bat pas une décision datée');
  assert.equal(currentValue(r, 'loft canal 4', 'statut')?.value, 'vendu', 'Status: = statut');
  assert.equal(currentValue(r, 'studio gare 9', 'surface')?.num, 24, 'm² dans une phrase');
  assert.equal(currentValue(r, 'duplex halles 2', 'surface')?.vtype, 'area');
  const sold = query(r, { folder: 'Biens', where: [parseWhere('ville=Lyon')!, parseWhere('statut=vendu')!], agg: 'count' });
  assert.deepEqual(sold.rows.map((x) => x.entity.label), ['Loft Canal 4', 'Maison Vergers 3', 'Studio Gare 9']);
});

test('v2 : à partir de 50 notes, un nom d’un mot rare est reconnu en minuscules, un mot courant non', () => {
  const notes: [string, string][] = [['Biens/Pinède.md', '# Pinède\n\nPrix : 300 000 €\n'], ['Notes/Budget.md', '# Budget\n']];
  for (let i = 0; i < 60; i++) notes.push([`Journal/2026-01-${String(i % 28 + 1).padStart(2, '0')} ${i}.md`, `# J\n\nRevu le budget du mois ${i}.\n`]);
  const r = buildRegistry(notes);
  assert.deepEqual(findEntities(r, 'combien coûte la pinède ?', true).map((e) => e.label), ['Pinède']);
  assert.deepEqual(findEntities(r, 'quel est le budget ?', true).map((e) => e.label), []);
});

test('v3 : query tolère pluriel, casse et dossier au singulier ; clé inconnue expliquée avec les clés du dossier', async () => {
  const { queryReport } = await import('../src/core/agent/facts');
  const r = buildRegistry([
    ['Biens/A.md', '---\nstatut: vendu\nville: Lyon\nprix: 100\n---\n# A\n'],
    ['Biens/B.md', '---\nstatut: vendu\nville: Annecy\nprix: 200\n---\n# B\n'],
    ['Biens/C.md', '---\nstatut: à vendre\nville: Lyon\nprix: 300\n---\n# C\n'],
  ]);
  assert.equal(query(r, { folder: 'bien', where: [parseWhere('statut=vendus')!] }).total, 2);
  assert.equal(query(r, { folder: 'BIENS', where: [parseWhere('ville=lyon')!] }).total, 2);
  const bad = queryReport(r, { folder: 'Biens', where: ['couleur=rouge'] });
  assert.match(bad.text, /"couleur" is not a key in Biens\/\. Known keys: .*statut \(text: vendu \| a vendre|statut \(text: vendu \| à vendre/);
  assert.match(queryReport(r, { folder: 'Clients', where: [] }).text, /No folder "Clients".*Folders: Biens/);
  assert.equal(queryReport(r, { folder: 'Biens', where: [], select: 'price', agg: 'max' }).data.agg && (queryReport(r, { folder: 'Biens', where: [], select: 'price', agg: 'max' }).data.agg as { value: number }).value, 300);
});

test('v4 : table verticale « Champ | Valeur » lue comme des clés de la note', () => {
  const note = (v: string, t: string) => `# x\n\n| Champ | Valeur |\n|---|---|\n| Type | ${t} |\n| **Ville** | ${v} |\n| Remise | 5 % |\n`;
  const reg = buildRegistry([['Clients/Bar A.md', note('Lyon', 'bar')], ['Clients/Bar B.md', note('Lyon', 'restaurant')], ['Clients/Bar C.md', note('Grenoble', 'bar')],
    ['Ventes.md', '| Client | Ville |\n|---|---|\n| Bar Z | Paris |\n']]);
  assert.equal(currentValue(reg, key(reg, 'Bar A'), 'ville')?.value, 'Lyon');
  const r = query(reg, { folder: 'Clients', where: [parseWhere('ville=Lyon')!, parseWhere('type=bar')!] });
  assert.deepEqual(r.rows.map((x) => x.entity.label), ['Bar A']);
  assert.equal(currentValue(reg, key(reg, 'Bar Z'), 'ville')?.value, 'Paris'); // une vraie table à entités reste une table à entités
});

test('v4 : quantité avec unité suivie d\'une date reste un nombre sommable', () => {
  const ing = (st: string) => `| Champ | Valeur |\n|---|---|\n| Catégorie | malt |\n| Stock | ${st} |\n`;
  const reg = buildRegistry([['Ingrédients/A.md', ing('25 kg (pesé le 2026-09-29)')], ['Ingrédients/B.md', ing('1 200 kg')], ['Ingrédients/C.md', ing('5,5 kg')]]);
  const r = query(reg, { folder: 'Ingrédients', where: [parseWhere('catégorie=malt')!], select: 'stock', agg: 'sum' });
  assert.equal(r.agg?.value, 1230.5);
});

test('v4 : formes Obsidian — Dataview inline, callout, titre-clé, date en toutes lettres', () => {
  const reg = buildRegistry([
    ['Vélos/Alpha.md', '# Alpha\n\nPrix:: 1 250 €\nCe vélo est livré [délai:: 9 jours] depuis Lyon (couleur:: rouge).\n'],
    ['Vélos/Bravo.md', '# Bravo\n\n> [!info] Fiche\n> **Prix** : 980 €\n> Ville : Annecy\n\nTexte libre.\n'],
    ['Vélos/Charlie.md', '# Charlie\n\n## Prix\n\n1 430 €\n\n## Notes\n\nRien à signaler.\n'],
    ['Vélos/Delta.md', '# Delta\n\nLivraison : 12 mars 2026\nRévision : 1er avril 2026\n'],
  ]);
  const v = (e: string, a: string) => currentValue(reg, key(reg, e), a);
  assert.equal(v('Alpha', 'prix')?.num, 1250);
  assert.equal(v('Alpha', 'délai')?.num, 9);
  assert.equal(v('Alpha', 'couleur')?.value, 'rouge');
  assert.equal(v('Bravo', 'prix')?.num, 980);
  assert.equal(v('Bravo', 'ville')?.value, 'Annecy');
  assert.equal(v('Charlie', 'prix')?.num, 1430);
  assert.equal(v('Charlie', 'notes'), undefined);
  assert.equal(v('Delta', 'livraison')?.value, '2026-03-12');
  assert.equal(v('Delta', 'révision')?.value, '2026-04-01');
});

test('v5 : fiche sans date, valeur datée dans sa ligne face à une décision', () => {
  const reg = buildRegistry([
    ['Produits/Lampe.md', '# Lampe\n\nPrix : 45 € (depuis le 12/09/2026)\n'],
    ['Réunions/2026-06-01 Bureau.md', '# Bureau\n\n- Décision : le prix de Lampe passe à 40 €.\n'],
    ['Produits/Vase.md', '# Vase\n\nPrix : 30 €\n'],
    ['Réunions/2026-06-02 Bureau.md', '# Bureau\n\n- Décision : le prix de Vase passe à 35 €.\n'],
  ]);
  assert.equal(currentValue(reg, key(reg, 'Lampe'), 'prix')?.num, 45);
  assert.equal(currentValue(reg, key(reg, 'Vase'), 'prix')?.num, 35);
});

test('v5 : clés synonymes fusionnées, unités converties, in (…), booléens et != prudent', () => {
  const files: [string, string][] = [];
  for (let i = 0; i < 4; i++) files.push([`Pièces/P${i}.md`, `# P${i}\n\nFournisseur : [[Fournisseurs/Durance]]\nPoids : ${1 + i} kg\nActif : oui (depuis 2020)\n`]);
  for (let i = 4; i < 7; i++) files.push([`Pièces/P${i}.md`, `# P${i}\n\nSupplier: [[Fournisseurs/Durance]]\nWeight: ${i * 1000} g\n`]);
  files.push(['Pièces/P9.md', '# P9\n\nFournisseur : [[Fournisseurs/Autre]]\nPoids : 2 kg\nActif : non\n']);
  files.push(['Fournisseurs/Durance.md', '# Durance\n'], ['Fournisseurs/Autre.md', '# Autre\n']);
  const reg = buildRegistry(files);
  const n = (w: string[], extra: Partial<Parameters<typeof query>[1]> = {}) => query(reg, { folder: 'Pièces', where: w.map((x) => parseWhere(x)!), ...extra });
  assert.equal(n(['fournisseur = Durance']).total, 7);
  assert.equal(n(['fournisseur in (Durance, Autre)']).total, 8);
  assert.equal(n(['poids_kg >= 4']).total, 4); // 4 kg, 4000 g, 5000 g, 6000 g
  assert.equal(n([], { select: 'poids_kg', agg: 'sum' }).agg!.value, 1 + 2 + 3 + 4 + 4 + 5 + 6 + 2);
  assert.equal(n(['actif = true']).total, 4);
  const ne = n(['actif != oui']);
  assert.equal(ne.total, 1);
  assert.equal(ne.unknown[0]?.count, 3);
});

test('v6 : nombres écrits seulement en prose, rattachés au profil appris sur les fiches à clé', () => {
  const files: [string, string][] = [];
  for (let i = 0; i < 5; i++) files.push([`Salles/K${i}.md`, `# K${i}\n\ncapacite: ${200 + i * 50} places\nsurface: ${300 + i * 20} m²\ntarif: ${500 + i * 100} €\nscene: ${6 + i} m\nouverture: ${1970 + i * 5}\n`]);
  files.push(['Salles/P1.md', "# P1\n\nLa salle accueille jusqu'à 450 personnes sur 520 m². La location revient à 1 650 € la soirée. Sa scène fait 12 m de profondeur. Ouverte en 1992.\n"]);
  files.push(['Salles/P2.md', '# P2\n\nThe venue holds 180 people across 530 m². Rental is €700 per night and the stage is 9 m deep. Opened in 1966. Call 04 72 10 20 30.\n']);
  const reg = buildRegistry(files);
  const v = (e: string, a: string) => currentValue(reg, e, a);
  assert.equal(v('p1', 'capacite')?.num, 450);
  assert.equal(v('p1', 'surface')?.num, 520);
  assert.equal(v('p1', 'tarif')?.num, 1650);
  assert.equal(v('p1', 'scene')?.num, 12);
  assert.equal(v('p1', 'ouverture')?.num, 1992);
  assert.equal(v('p2', 'tarif')?.num, 700);
  assert.equal(v('p2', 'ouverture')?.num, 1966);
  assert.equal(v('p2', 'capacite')?.num, 180);
  assert.equal(v('p1', 'capacite')?.kind, 'prose');
  assert.equal(query(reg, { folder: 'Salles', where: [parseWhere('scene>=9')!], agg: 'count' }).total, 4); // K3 9, K4 10, P1 12, P2 9
});

test('v6 : dates anglaises en toutes lettres', () => {
  const reg = buildRegistry([['A.md', '# A\n\nJoined: March 3, 2025\nSet up: 2 June 2024\nRenouvelé : 1er avril 1998\n']]);
  assert.deepEqual(reg.facts.filter((f) => f.vtype === 'date').map((f) => f.value), ['2025-03-03', '2024-06-02', '1998-04-01']);
});

test('v7 : une fusion de clés par valeurs ou par nombres est montrée dans query', async () => {
  const { queryReport } = await import('../src/core/agent/facts');
  const files: [string, string][] = [];
  for (let i = 0; i < 4; i++) files.push([`Ruchers/R${i}.md`, `# R${i}\n\nRuches : ${10 + i}\n`]);
  for (let i = 4; i < 7; i++) files.push([`Ruchers/R${i}.md`, `# R${i}\n\nColonies : ${7 + i}\n`]);
  const reg = buildRegistry(files);
  const r = queryReport(reg, { folder: 'Ruchers', where: [], select: 'ruches', agg: 'sum' });
  assert.match(r.text, /KEYS MERGED: "colonies" read as "ruches" \(same unit and range\)/);
  assert.match(r.text, /sum of ruches = 82/);
});

test('v9 : valeur catégorielle en prose malgré une valeur rare, « est » (verbe) n’est pas le secteur Est', () => {
  const files: [string, string][] = [];
  const secteurs = [...Array(21)].map((_, i) => ['Nord', 'Sud', 'Est'][i % 3]).concat('Ouest');
  secteurs.forEach((s, i) => files.push([`Ruchers/R${i}.md`, `# R${i}\n\nSecteur : ${s}\n`]));
  files.push(['Ruchers/P1.md', '# P1\n\nIl est installé en lisière de bois (secteur Nord).\n']);
  files.push(['Ruchers/P2.md', '# P2\n\nLe rucher est au bord du ruisseau, très calme.\n']);
  const reg = buildRegistry(files);
  assert.equal(currentValue(reg, 'p1', 'secteur')?.value, 'nord');
  assert.equal(currentValue(reg, 'p2', 'secteur'), undefined);
});

test('v9 : un filtre en anglais trouve la valeur française, un filtre sans aucune valeur montre les valeurs écrites', async () => {
  const { queryReport } = await import('../src/core/agent/facts');
  const files: [string, string][] = [];
  ['Nord', 'Nord', 'Sud', 'Sud', 'Est', 'Est'].forEach((s, i) => files.push([`Ruchers/R${i}.md`, `# R${i}\n\nSecteur : ${s}\n`]));
  const reg = buildRegistry(files);
  assert.match(queryReport(reg, { folder: 'Ruchers', where: ['secteur=North'], agg: 'count' }).text, /count = 2/);
  assert.match(queryReport(reg, { folder: 'Ruchers', where: ['secteur=Centre'], agg: 'count' }).text, /FILTER "secteur=Centre" MATCHES NO WRITTEN VALUE.*Nord \(2\)/);
});

test('v9 : cache du registre — relu à l’identique, refait si une note change ou si la version diffère', async () => {
  const { registryOf, queryReport, factReport } = await import('../src/core/agent/facts');
  const { snapshotRegistry, restoreRegistry } = await import('../src/core/facts');
  const vault = new Map<string, string>();
  for (let i = 0; i < 30; i++) vault.set(`Ruchers/Rucher ${i}.md`, i % 3 ? `# Rucher ${i}\n\nSecteur : ${['Nord', 'Sud', 'Est'][i % 3]}\nColonies : ${10 + i}\nResponsable : [[Personnes/P${i % 4}]]\n` : `# Rucher ${i}\n\nIl est installé en lisière de bois (secteur Nord). Il compte ${20 + i} colonies.\n`);
  for (let i = 0; i < 4; i++) vault.set(`Personnes/P${i}.md`, `# P${i}\n\nVille : Lyon\n`);
  let stored: string | null = null; let writes = 0;
  const cache = { read: () => stored, write: (t: string) => { stored = t; writes++; } };
  const fresh = registryOf(vault);
  const a = registryOf(vault, cache, 1);
  assert.equal(writes, 1);
  const b = registryOf(vault, cache, 1);
  assert.equal(writes, 1, 'relu, pas reconstruit');
  for (const r of [a, b]) {
    assert.equal(queryReport(r, { folder: 'Ruchers', where: ['secteur=Nord'], select: 'colonies', agg: 'sum' }).text, queryReport(fresh, { folder: 'Ruchers', where: ['secteur=Nord'], select: 'colonies', agg: 'sum' }).text);
    assert.equal(factReport(r, 'Rucher 3').text, factReport(fresh, 'Rucher 3').text);
  }
  vault.set('Ruchers/Rucher 1.md', '# Rucher 1\n\nSecteur : Sud\nColonies : 99\n');
  registryOf(vault, cache, 1);
  assert.equal(writes, 2, 'une note changée : reconstruit');
  assert.equal(restoreRegistry(snapshotRegistry(fresh, 'k1'), 'k2'), null);
  assert.equal(restoreRegistry(snapshotRegistry(fresh, 'k1').replace(/"v":"[^"]+"/, '"v":"old"'), 'k1'), null);
  assert.equal(restoreRegistry('{abîmé', 'k1'), null);
});

test('v9.2 : table « départ | arrivée » d’une ligne = la note ; « 12km » collé ; preuve unique ; « 5h00 » n’est pas un nombre', async () => {
  const { queryReport } = await import('../src/core/agent/facts');
  const files: [string, string][] = [];
  [4.2, 9.1, 11.5, 13, 7.7].forEach((d, i) => files.push([`Itinéraires/S${i}.md`, `# S${i}\n\n- Length: ${d} km\n`]));
  files.push(['Itinéraires/T1.md', '# T1\n\n| départ | arrivée | longueur | D+ | durée |\n|---|---|---|---|---|\n| [[Refuges/A]] | [[Refuges/B]] | 9 800 m | 836 m | 4h30 |\n']);
  files.push(['Itinéraires/P1.md', '# P1\n\nOn part du [[Refuges/A]]. Compter 10 000 m de marche, environ 5h00.\n']);
  files.push(['Refuges/A.md', '# A\n\nAltitude : 1800 m\n'], ['Refuges/B.md', '# B\n\nAltitude : 2100 m\n']);
  const reg = buildRegistry(new Map(files));
  const t = queryReport(reg, { folder: 'Itinéraires', where: ['Length>=8km', 'Length<=12km'], agg: 'count' }).text;
  assert.match(t, /count = 4/);
  assert.match(t, /- T1:/);
  assert.match(t, /- P1:/);
  const line = t.split('\n').find((l) => l.startsWith('- S1:'))!;
  assert.equal(line.split(' ; ').length, 1, 'la même preuve une seule fois');
  assert.ok(!reg.facts.some((f) => f.entity === 'refuge a' && f.path === 'Itinéraires/T1.md'), 'le lien de départ n’est pas le sujet');
  assert.ok(!reg.facts.some((f) => f.path === 'Itinéraires/P1.md' && f.value === '00'));
});

test('v9.2 : « qui gardait la Brèche Haute » trouve la fiche « Refuge de la Brèche Haute » et l’ancien gardien écrit en texte', async () => {
  const { factsBlock } = await import('../src/core/agent/ask');
  const reg = buildRegistry(new Map([
    ['Refuges/Refuge de la Brèche Haute.md', '# Refuge de la Brèche Haute\n\nIl est tenu par [[Gardiens/Sandrine Ollier]].\nAltitude : 1762 m\n'],
    ['Refuges/Refuge du Col.md', '# Refuge du Col\n\nAltitude : 2000 m\n'],
    ['Archives/Tarifs.md', '# Tarifs\n\n| Refuge | Nuitée |\n|---|---|\n| Brèche Haute | 42 € |\n| Col | 40 € |\n'],
    ['Archives/Gardiens partis.md', '# Anciens gardiens\n\n| Refuge | Gardien(ne) | Départ |\n|---|---|---|\n| [[Refuges/Refuge de la Brèche Haute]] | Michel Tardy | 2021 |\n| [[Refuges/Refuge du Col]] | Ana Roy | 2019 |\n'],
  ]));
  assert.match(factsBlock(reg, 'Qui était gardien de la Brèche Haute avant la gardienne actuelle ?', 600), /Michel Tardy/);
});

test('v10 : pivot de concepts — valeurs et clés en quatre langues, dates espagnoles et allemandes', async () => {
  const { queryReport } = await import('../src/core/agent/facts');
  const { conceptOf } = await import('../src/core/facts/concepts');
  assert.equal(conceptOf('markt in die'), conceptOf('marche de die'));
  assert.equal(conceptOf('die market'), conceptOf('mercado de die'));
  assert.equal(conceptOf('mara des bois'), 'mara des bois', 'une valeur sans mot connu ne bouge pas');
  assert.equal(conceptOf('black beauty'), conceptOf('black beauty'));
  const files: [string, string][] = [];
  const rows: [string, string, string, string][] = [
    ['Statut', 'actif', 'Plantation', '23 mar 2026'], ['Status', 'active', 'Planted', '6 de abril de 2026'], ['Estado', 'activo', 'Plantación', '9. Juli 2026'],
    ['Status', 'aktiv', 'Gepflanzt am', '12.05.2026'], ['Statut', 'inactif', 'Plantation', '2 mars 2025'], ['Status', 'inactive', 'Planted', '11 oct 2025'],
    ['Estado', 'inactivo', 'Plantación', '5 de julio de 2025'], ['Statut', 'actif', 'Plantation', '1 avril 2026'],
  ];
  rows.forEach(([k, v, dk, d], i) => files.push([`Cultures/C${i}.md`, `# C${i}\n\n${k}: ${v}\n${dk}: ${d}\n`]));
  ['open field', 'exterieur', 'aire libre', 'greenhouse', 'tunnel', 'invernadero'].forEach((v, i) => files.push([`Cultures/C${10 + i}.md`, `# C${10 + i}\n\n${['Growing', 'Abri', 'Cubierta', 'Growing', 'Abri', 'Cubierta'][i]}: ${v}\nStatut: actif\n`]));
  const reg = buildRegistry(new Map(files));
  const t = queryReport(reg, { folder: 'Cultures', where: ['statut=actif', 'plantation>=2026-01-01'], agg: 'count' }).text;
  assert.match(t, /count = 4/);
  assert.ok(reg.facts.some((f) => f.path === 'Cultures/C3.md' && f.value === '2026-05-12'), '« 12.05.2026 » est une date');
  assert.ok(reg.facts.some((f) => f.path === 'Cultures/C6.md' && f.value === '2025-07-05'), '« 5 de julio de 2025 » est une date');
  assert.match(queryReport(reg, { folder: 'Cultures', where: ['abri=serre'], agg: 'count' }).text, /count = 3/);
});

test('v10 : pas d’absence quand la note nomme la clé dans une autre langue (« box » pour « panier »)', async () => {
  const { absenceLines } = await import('../src/core/agent/absence');
  const files = new Map<string, string>();
  for (let i = 0; i < 8; i++) files.set(`Adhérents/A${i}.md`, `# A${i}\n\nPanier : ${i % 2 ? 'petit' : 'grand'}\nVille : Die\n`);
  files.set('Adhérents/Álvaro Vidal.md', '# Álvaro Vidal\n\nVille : Die\n\nPicks up the box at the Café du Marché on Thursdays.\n');
  files.set('Adhérents/Zoé Marin.md', '# Zoé Marin\n\nVille : Crest\n');
  const reg = buildRegistry(files);
  assert.deepEqual(absenceLines(files, reg, 'Álvaro Vidal récupère son panier où ?'), []);
  assert.equal(absenceLines(files, reg, 'Zoé Marin a quel panier ?').length, 1, 'sans aucune forme du mot, l’absence reste signalée');
});

test('contradictions : ni deux valeurs sans nom, ni deux colonnes d’une même ligne', () => {
  const r = buildRegistry([['Projets/Iris.md', '# Iris\n\nLivré le 03/05/2026 après essai.\n\nRelu le 09/06/2026 par l’équipe.\n\n| Teinte | vs fond | vs fond |\n| --- | --- | --- |\n| Ocre | 4,17 | 12,85 |\n']]);
  const all = [...r.bySubject.values()].flatMap((facts) => slots(facts));
  assert.deepEqual(all.flatMap((s) => s.conflict.map((f) => `${s.attr}=${f.value}`)), []);
});
