import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRegistry, parseWhere, query } from '../src/core/facts';
import { autoPlan, guessFolder } from '../src/core/agent/autoplan';

const sup = (ville: string, produit: string, delai: number) => `# x\n\nProduit : ${produit}\nVille : ${ville}\nDélai : ${delai} jours\n`;
const reg = buildRegistry([
  ['Fournisseurs/Alpha.md', sup('Brest', 'rubans', 12)], ['Fournisseurs/Bravo.md', sup('Pau', 'rubans', 30)], ['Fournisseurs/Charlie.md', sup('Brest', 'cartons', 5)],
  ['Fournisseurs/Delta.md', '# Delta\n\nNous achetons chez eux des rubans. Ville : Pau\nDélai : 40 jours\n'],
  ['Projets/Atlas.md', '# Atlas\n\nBudget : 10 000 €\n'], ['Projets/Cassiopée.md', '# C\n\nBudget : 5 000 €\n'], ['Projets/Borée.md', '# B\n\nBudget : 1 000 €\n'],
]);

test('plan deviné : comptage, max avec filtre, seuil, deux noms, dossier non nommé', () => {
  assert.deepEqual(autoPlan(reg, 'Combien de fournisseurs sont à Brest ?', 'Fournisseurs'), { folder: 'Fournisseurs', where: ['Ville~brest'], select: undefined, agg: 'count' });
  const lent = autoPlan(reg, 'Quel fournisseur de rubans a le délai le plus long ?', 'Fournisseurs')!;
  assert.equal(lent.agg, 'max'); assert.deepEqual(lent.where, ['Produit~rubans']);
  assert.deepEqual(autoPlan(reg, 'Combien de fournisseurs ont un délai supérieur à 20 jours ?', 'Fournisseurs')!.where, ['Délai>20']);
  assert.deepEqual(autoPlan(reg, 'Quel est le budget total des projets Atlas et Cassiopée ?', 'Projets')!.where, ['nom~atlas|cassiopee']);
  assert.equal(guessFolder(reg, 'Chez qui les rubans mettent-ils le plus de temps à arriver ?'), 'Fournisseurs');
  assert.equal(autoPlan(reg, 'Quelle est la décision la plus récente sur Atlas ?', 'Projets'), null);
});

test('query : valeur écrite dans une phrase comptée avec sa phrase pour preuve ; « a|b »', () => {
  const r = query(reg, { folder: 'Fournisseurs', where: [parseWhere('produit=rubans')!], select: 'délai', agg: 'max' });
  assert.deepEqual(r.rows.map((x) => x.entity.label).sort(), ['Alpha', 'Bravo', 'Delta']);
  assert.deepEqual(r.agg?.who, ['Delta']);
  assert.equal(query(reg, { folder: 'Projets', where: [parseWhere('nom~Atlas|Cassiopée')!], select: 'budget', agg: 'sum' }).agg?.value, 15000);
});

test('plan deviné : période, fiche visée, valeurs qui varient, tags ignorés, heures', () => {
  const r = buildRegistry([
    ...Array.from({ length: 6 }, (_, i): [string, string] => [`Adhérents/A${i}.md`, `---\ntags: [adhérent, 2026]\n---\n# A${i}\n\nAdhésion : ${i < 3 ? '2026-10-0' + (i + 1) : '2026-0' + (i + 1) + '-01'}\n`]),
    ...['Vélo cargo|Prêt à la vente', 'biporteur (cargo)|prêt', 'Vélo cargo|en révision', 'VTC|prêt', 'Vélo de ville|Prêt à la vente', 'biporteur (cargo)|Prêt à la vente'].map((x, i): [string, string] => [`Vélos/V${i}.md`, `---\ntags: [vélo]\n---\n# V${i}\n\nType : ${x.split('|')[0]}\nÉtat : ${x.split('|')[1]}\n`]),
    ['Bénévoles/Mathis Garnier.md', '# Mathis Garnier\n'], ['Bénévoles/Mathys Garnier.md', '# Mathys Garnier\n'],
    ['Ateliers/Freins.md', '# Freins\n\nAnimateur : [[Bénévoles/Mathis Garnier]]\n'], ['Ateliers/Roues.md', '# Roues\n\nAnimateur : [[Bénévoles/Mathys Garnier]]\n'], ['Ateliers/Selles.md', '# Selles\n\nAnimateur : [[Bénévoles/Mathis Garnier]]\n'],
    ...['Lu', 'Ma', 'Me'].map((n, i): [string, string] => [`Bénévoles/${n}.md`, `# ${n}\n\nRôle : mécanicien\nBénévole depuis : 2024-01-0${i + 1}\nHeures par mois : ${10 + i} h (depuis le 12/03/2026)\n`]),
  ]);
  assert.deepEqual(autoPlan(r, "Combien d'adhérents ont adhéré depuis le 1er septembre 2026 ?", 'Adhérents')!.where, ['Adhésion>=2026-09-01']);
  assert.deepEqual(autoPlan(r, 'Liste des ateliers animés par Mathis Garnier', 'Ateliers')!.where, ['Animateur=Mathis Garnier']);
  const cargo = autoPlan(r, 'Combien de vélos cargo sont prêts ?', 'Vélos')!;
  assert.ok(!cargo.where.some((w) => w.startsWith('tags')));
  assert.equal(query(r, { folder: 'Vélos', where: cargo.where.map((w) => parseWhere(w)!), agg: 'count' }).agg?.value, 3);
  const h = autoPlan(r, 'total des heures mensuelles des bénévoles mécaniciens ?', 'Bénévoles')!;
  assert.equal(h.select, 'heures par mois');
  assert.equal(query(r, { folder: 'Bénévoles', where: h.where.map((w) => parseWhere(w)!), select: h.select, agg: 'sum' }).agg?.value, 33);
});

test('plan deviné : question en anglais sur un vault français', () => {
  assert.equal(guessFolder(reg, 'Which supplier has the longest delivery time?'), 'Fournisseurs');
  const p = autoPlan(reg, 'Which supplier has the longest delivery time?', 'Fournisseurs')!;
  assert.equal(p.agg, 'max'); assert.equal(p.select, 'delai');
  assert.equal(autoPlan(reg, 'How many suppliers are in Brest?', 'Fournisseurs')!.where[0], 'Ville~brest');
});

test('v6 : seuils « au moins », « ou moins », année, et mots de comparaison jamais corrigés', () => {
  const files: [string, string][] = [];
  for (let i = 0; i < 6; i++) files.push([`Salles/S${i}.md`, `# S${i}\n\nville: ${i % 2 ? 'Lyon' : 'Nantes'}\ncapacite: ${100 * (i + 1)} places\ntarif: ${300 * (i + 1)} €\nscene: ${5 + i * 2} m\nouverture: ${1960 + i * 10}\n`]);
  const reg = buildRegistry(files);
  const plan = (q: string) => autoPlan(reg, q, 'Salles');
  assert.deepEqual(plan('Combien de salles ont au moins 300 places ?')?.where, ['capacite>=300']);
  assert.deepEqual(plan('Combien de salles se louent 900 € ou moins ?')?.where, ['tarif<=900']);
  assert.deepEqual(plan('How many venues opened before 1980?')?.where, ['ouverture<1980']);
  assert.deepEqual(plan('quelles salles ont une scène d’au moins 9 m ?')?.where, ['scene>=9']);
  assert.equal(plan('capacité totale des salles de Nantes ?')?.agg, 'sum');
});

test('v9 : classe de valeur, période « entre … et … », date de naissance pour « le plus vieux », « en tout » après « combien »', () => {
  const files: [string, string][] = [];
  const sp = ['Chat', 'chatte', 'Félin', 'Cat', 'Chien', 'chienne', 'Canin', 'Dog', 'Lapin', 'Lapin'];
  sp.forEach((s, i) => files.push([`Animaux/A${i}.md`, `# A${i}\n\nEspèce : ${s}\nNaissance : 20${10 + i}-03-01\nStérilisé : ${i % 2 ? 'oui' : 'non'}\n`]));
  for (let i = 0; i < 6; i++) files.push([`Consultations/C${i}.md`, `# C${i}\n\nDate : 2026-0${i + 1}-10\nMotif : ${i % 2 ? 'Urgence' : 'Contrôle'}\nMontant : ${50 + i} €\n`]);
  const reg = buildRegistry(files);
  const p1 = autoPlan(reg, 'Combien de chats en tout ?', guessFolder(reg, 'Combien de chats en tout ?'))!;
  assert.equal(p1.folder, 'Animaux'); assert.equal(p1.agg, 'count'); assert.ok(p1.where.some((w) => /=chat$/.test(w)), JSON.stringify(p1));
  const p2 = autoPlan(reg, 'Combien d urgences entre mars et juin 2026 ?', 'Consultations')!;
  assert.ok(p2.where.includes('Date>=2026-03-01') && p2.where.includes('Date<=2026-06-30'), JSON.stringify(p2));
  const p3 = autoPlan(reg, 'Quel est le plus vieux lapin ?', 'Animaux')!;
  assert.equal(p3.agg, 'min'); assert.equal(p3.select, 'naissance');
});
