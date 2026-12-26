/**
 * Jeu d'essai de la recherche : un petit vault de démonstration inventé et des questions avec la note
 * attendue. Écrit après l'algorithme, qui n'a pas été réglé sur ce jeu. Chaque question a une formulation
 * naturelle (« seule ») et deux reformulations telles qu'un agent les écrirait (« avec reformulations »).
 * Le jeu est petit et écrit par l'auteur de l'algorithme : il mesure une régression, pas la qualité réelle.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildIndex, search } from '../src/core/agent/search';
import { refreshVecIndex, vectorRanker } from '../src/core/agent/vector';

const NOTES: Record<string, string> = {
  'Projets/Boutique en ligne.md': '---\ntags: [projet, vente]\naliases: [e-commerce]\n---\n# Boutique en ligne\nVendre les affiches sur notre propre site.\n## Paiement\nCarte bancaire par un prestataire ; aucun numéro de carte chez nous.\n## Livraison\nColis sous 48 heures, suivi envoyé par courriel.\n',
  'Projets/Application mobile.md': '# Application mobile\n## Hors ligne\nLes fiches restent lisibles sans connexion, la synchronisation reprend ensuite.\n## Publication\nSoumission à la boutique d’applications d’Apple après la bêta.\n',
  'Projets/Refonte du site.md': '# Refonte du site\n## Objectifs\nPages plus rapides, formulaire de contact plus court.\n## Calendrier\nMise en ligne prévue en janvier.\n',
  'Projets/Lettre mensuelle.md': '# Lettre mensuelle\nUn envoi le premier mardi, trois rubriques. Taux d’ouverture suivi dans le tableau.\n',
  'Projets/Podcast.md': '# Podcast\n## Matériel\nDeux micros dynamiques et un enregistreur de poche.\n## Montage\nCouper les silences, normaliser le volume.\n',
  'Connaissances/Sauvegardes.md': '# Sauvegardes\nRègle du 3-2-1 : trois copies, deux supports, une hors du bureau.\n## Vérifier\nUne restauration d’essai chaque trimestre.\n',
  'Connaissances/Sécurité des comptes.md': '# Sécurité des comptes\nUn gestionnaire de mots de passe et la double authentification partout.\n## En cas de vol\nRévoquer les sessions puis changer les accès.\n',
  'Connaissances/Référencement.md': '# Référencement\n## Titres\nUn seul titre principal par page, des descriptions uniques.\n## Vitesse\nCompresser les images améliore le classement.\n',
  'Connaissances/Accessibilité web.md': '# Accessibilité web\nContraste suffisant, navigation au clavier, textes alternatifs pour les images.\n',
  'Connaissances/Tarification.md': '# Tarification\n## Méthode\nInterroger des clients sur le prix trop cher et le prix suspect.\n## Remises\nPas plus de deux promotions par an.\n',
  'Connaissances/Droit d’auteur.md': '# Droit d’auteur\nUne image trouvée en ligne n’est pas libre. Garder la licence et la source de chaque visuel.\n',
  'Connaissances/Hébergement.md': '# Hébergement\nLe site statique est servi par un réseau de distribution ; la base de données est chez un autre fournisseur.\n## Coût\nGratuit jusqu’à cent mille visites.\n',
  'Connaissances/Performance web.md': '# Performance web\nMesurer le plus grand élément affiché ; différer les scripts ; polices locales.\n',
  'Réunions/Atelier client Atlas.md': '# Atelier client Atlas\nAtlas veut un export en tableur et refuse l’abonnement annuel.\n',
  'Réunions/Appel fournisseur.md': '# Appel fournisseur\nL’imprimeur annonce trois semaines de délai et une hausse du papier de huit pour cent.\n',
  'Réunions/Bilan du mois.md': '# Bilan du mois\nDépenses d’outils trop élevées : résilier les doublons.\n',
  'Réunions/Retour utilisateurs.md': '# Retour utilisateurs\nCinq personnes essaient le prototype : trois ne trouvent pas le bouton d’inscription.\n',
  'Décisions/Choix de la base.md': '---\ntags: [décision]\n---\n# Choix de la base\nPostgreSQL hébergé, pour les requêtes et les sauvegardes automatiques.\n',
  'Décisions/Abandon du forum.md': '# Abandon du forum\nTrop de modération pour trop peu de messages ; on ferme en mars.\n',
  'Journal/2026-11-24.md': 'Matinée sur les factures en retard. Relancer deux clients.\n',
  'Journal/2026-11-25.md': 'Le formulaire de contact renvoyait une erreur sur téléphone, corrigé.\n',
  'English/Release checklist.md': '# Release checklist\n## Before shipping\nRun the tests, write the changelog, tag the version.\n## Rollback\nKeep the previous build ready to redeploy.\n',
  'English/Onboarding.md': '# Onboarding a new teammate\nGrant access, pair for the first week, collect questions.\n',
  '中文/发布计划.md': '# 发布计划\n## 时间\n下周发布新版本，先给测试用户。\n',
  '日本語/会議メモ.md': '# 会議メモ\n請求書の締め切りは月末です。\n',
  'Index.md': '# Index\n[[Boutique en ligne]] [[Sauvegardes]] [[Tarification]]\n',
};

/** [question naturelle, reformulation 1, reformulation 2, note attendue] */
const QUESTIONS: [string, string, string, string][] = [
  ['comment les clients paient sur la boutique ?', 'paiement carte bancaire', 'e-commerce encaissement', 'Projets/Boutique en ligne.md'],
  ['combien de copies faut-il garder de nos fichiers ?', 'sauvegardes règle copies', 'restauration backup', 'Connaissances/Sauvegardes.md'],
  ['que faire si un compte est piraté ?', 'vol de compte révoquer sessions', 'sécurité mot de passe', 'Connaissances/Sécurité des comptes.md'],
  ['pourquoi on ferme le forum ?', 'abandon forum décision', 'modération messages', 'Décisions/Abandon du forum.md'],
  ['quelle base de données a été choisie ?', 'choix base décision', 'PostgreSQL', 'Décisions/Choix de la base.md'],
  ['quel délai annonce l’imprimeur ?', 'fournisseur délai papier', 'imprimeur semaines', 'Réunions/Appel fournisseur.md'],
  ['qu’est-ce que veut le client Atlas ?', 'atelier Atlas demandes', 'export tableur abonnement', 'Réunions/Atelier client Atlas.md'],
  ['les gens arrivent-ils à s’inscrire ?', 'inscription prototype test utilisateurs', 'bouton introuvable', 'Réunions/Retour utilisateurs.md'],
  ['comment fixer nos prix ?', 'tarification méthode prix', 'remises promotions', 'Connaissances/Tarification.md'],
  ['ai-je le droit d’utiliser une photo trouvée sur internet ?', 'droit d’auteur image licence', 'visuel libre source', 'Connaissances/Droit d’auteur.md'],
  ['est-ce que l’application marche sans réseau ?', 'hors ligne synchronisation', 'sans connexion fiches', 'Projets/Application mobile.md'],
  ['quand le nouveau site sera-t-il en ligne ?', 'refonte calendrier mise en ligne', 'site janvier', 'Projets/Refonte du site.md'],
  ['quel micro utilise-t-on ?', 'podcast matériel enregistrement', 'micros enregistreur', 'Projets/Podcast.md'],
  ['combien coûte de faire tourner le site ?', 'hébergement coût', 'fournisseur visites gratuit', 'Connaissances/Hébergement.md'],
  ['comment remonter dans les résultats de Google ?', 'référencement titres descriptions', 'classement images vitesse', 'Connaissances/Référencement.md'],
  ['how do we undo a bad deployment?', 'rollback previous build', 'release redeploy', 'English/Release checklist.md'],
  ['what should happen when someone joins the team?', 'onboarding new teammate', 'first week access', 'English/Onboarding.md'],
  ['新版本什么时候发布', '发布时间', '测试用户', '中文/发布计划.md'],
  ['請求書の締め切りはいつ', '締め切り 月末', '会議メモ 請求書', '日本語/会議メモ.md'],
  ['où en sont les impayés ?', 'factures en retard relancer', 'clients paiement retard', 'Journal/2026-11-24.md'],
  ['quels frais peut-on réduire ?', 'dépenses outils résilier', 'bilan coûts doublons', 'Réunions/Bilan du mois.md'],
  ['à quelle fréquence part la newsletter ?', 'lettre mensuelle envoi', 'mardi rubriques', 'Projets/Lettre mensuelle.md'],
  ['un daltonien ou un malvoyant peut-il utiliser nos pages ?', 'accessibilité contraste clavier', 'texte alternatif', 'Connaissances/Accessibilité web.md'],
  ['pourquoi nos pages sont lentes à s’afficher ?', 'performance web affichage scripts', 'vitesse chargement polices', 'Connaissances/Performance web.md'],
];

test('jeu d’essai : rappel dans les 5 premiers résultats', async () => {
  const index = buildIndex(Object.entries(NOTES));
  const fresh = await refreshVecIndex(null, Object.entries(NOTES));
  const measure = (queries: (q: (typeof QUESTIONS)[number]) => string[], mode: 'bm25' | 'hybrid' = 'bm25') => {
    const missed: string[] = [];
    let first = 0;
    for (const question of QUESTIONS) {
      const found = [...new Set(search(index, queries(question), { limit: 20, budget: 8000, ...(mode === 'hybrid' ? { vec: vectorRanker(fresh.index!, index, fresh.valid, 'hybrid') } : {}) }).hits.map((h) => h.path))].slice(0, 5);
      if (found[0] === question[3]) first++;
      if (!found.includes(question[3])) missed.push(question[0]);
    }
    return { hit: QUESTIONS.length - missed.length, first, missed };
  };
  const alone = measure((q) => [q[0]]);
  const fused = measure((q) => [q[0], q[1], q[2]]);
  const n = QUESTIONS.length;
  console.log(`rappel top 5, question seule : ${alone.hit}/${n} (1er : ${alone.first}) ; manquées : ${alone.missed.join(' | ') || 'aucune'}`);
  console.log(`rappel top 5, avec 2 reformulations : ${fused.hit}/${n} (1er : ${fused.first}) ; manquées : ${fused.missed.join(' | ') || 'aucune'}`);
  // L'hybride ne fait jamais moins bien que BM25 seul sur ces cas lexicaux (cas où les mots de la question sont dans la note).
  const hybridAlone = measure((q) => [q[0]], 'hybrid');
  const hybridFused = measure((q) => [q[0], q[1], q[2]], 'hybrid');
  console.log(`hybride, question seule : ${hybridAlone.hit}/${n} (1er : ${hybridAlone.first}) ; avec 2 reformulations : ${hybridFused.hit}/${n} (1er : ${hybridFused.first})`);
  assert.ok(hybridAlone.hit >= alone.hit && hybridAlone.first >= alone.first);
  assert.ok(hybridFused.hit >= fused.hit && hybridFused.first >= fused.first);
  // Seuils de non-régression, volontairement sous la mesure : ils ne servent pas à régler l'algorithme.
  assert.ok(alone.hit >= n * 0.6);
  assert.ok(fused.hit >= n * 0.75);
});

test('hybride : le passage au numéro ou au nom rare reste en tête, malgré le bruit proche par le sens', async () => {
  const files: [string, string][] = Array.from({ length: 60 }, (_, i): [string, string] => [`Journal/note ${i}.md`, '# Jour\nCommande de cire passée, à suivre. Point sur le transporteur, pas de suite.\n']);
  files.push(['Commandes/Commande 1017.md', '# Commande 1017\nClient : Rémi.\nMontant : 111 euros.\n']);
  files.push(['Réunions/Point.md', '# Point\nPrésents : toute l’équipe de l’atelier.\nBudget du trimestre à revoir, planning, achats, congés.\nProposition : passer chez Colibri en janvier.\n']);
  const index = buildIndex(files);
  const fresh = await refreshVecIndex(null, files);
  const top = (query: string) => search(index, [query], { limit: 10, vec: vectorRanker(fresh.index!, index, fresh.valid, 'hybrid') }).hits[0].path;
  assert.equal(top('Dans quelle ville est le client de la commande 1017 ?'), 'Commandes/Commande 1017.md');
  assert.equal(top('qui a proposé le transporteur Colibri ?'), 'Réunions/Point.md');
});
