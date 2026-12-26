import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askText } from '../src/core/agent/ask';
import { estimateTokens } from '../src/core/ai/pack';
import { buildIndex } from '../src/core/agent/search';

const files = new Map<string, string>([
  ['Commandes/Commande 1017.md', '# Commande 1017\n\nClient : [[Clients/Rémi]]\nMontant : 111 €.\n'],
  ['Commandes/Commande 1018.md', '# Commande 1018\n\nClient : [[Clients/Zoé]]\nMontant : 90 €.\n'],
  ['Clients/Rémi.md', '---\ntype: client\n---\n# Rémi\n\nVille : Pau.\n'],
  ['Clients/Zoé.md', '---\ntype: client\n---\n# Zoé\n\nVille : Brest.\n'],
  ['Projets/Atlas.md', '---\nstatut: bloqué\n---\n# Atlas\n\nBudget : 6 000 €.\n'],
  ['Projets/Borée.md', '---\nstatut: en cours\n---\n# Borée\n\nÉchéance : 2027-05-18.\n'],
  ['Réunions/2026-09-01 Prix.md', '# Prix\n\n- Décision : la bougie passe à 21 €.\n'],
  ['Réunions/2026-11-01 Prix.md', '# Prix\n\n- Décision : la bougie passe à 24 €.\n'],
]);
const index = buildIndex(files);
const ask = (question: string) => askText({ index, files, queries: [question] });

test('ask : la note au numéro demandé et la note qu’elle désigne, en une fois', () => {
  const out = ask('Dans quelle ville est le client de la commande 1017 ?');
  assert.match(out, /== Commandes\/Commande 1017\.md/);
  assert.match(out, /Ville : Pau/);
});

test('ask : question sur un ensemble, le dossier en une ligne par note, annoncé complet', () => {
  const out = ask('Quels projets sont bloqués ?');
  assert.match(out, /FOLDER Projets\/ \(2 notes, index pages left out; this list is complete/);
  assert.match(out, /Atlas \| statut: bloqué/);
  assert.doesNotMatch(ask('Quel est le budget d’Atlas ?'), /FOLDER/);
});

test('ask : chronologie des décisions, la plus récente d’abord', () => {
  const out = ask('Quel est le prix actuel de la bougie ?');
  const timeline = out.slice(out.indexOf('TIMELINE'));
  assert.ok(out.includes('TIMELINE'));
  assert.ok(timeline.indexOf('2026-11-01') < timeline.indexOf('2026-09-01'));
});

test('ask : secrets masqués, budget tenu, rien trouvé dit', () => {
  const secret = new Map([['Notes/Clé.md', '# Clé serveur\n\npassword: Zk9!qTr4mLpW2xVb\n']]);
  assert.doesNotMatch(askText({ index: buildIndex(secret), files: secret, queries: ['clé serveur password'] }), /Zk9!qTr4mLpW2xVb/);
  assert.ok(askText({ index, files, queries: ['prix bougie'], budget: 600 }).length < 600 * 4);
  assert.match(ask('xylophone'), /^nothing found/);
});

test('ask : les lignes recopiées de note en note ne chassent pas la note qui dit autre chose', () => {
  const noisy = new Map<string, string>();
  for (let i = 1; i <= 20; i++) noisy.set(`Journal/2026-10-${String(i).padStart(2, '0')}.md`, `# 2026-10-${String(i).padStart(2, '0')}\n\n- Point sur le transporteur, pas de suite.\n`);
  noisy.set('Réunions/2026-09-01 Réunion.md', '# Réunion\n\nPrésents : Zoé.\n\n- Budget du trimestre à revoir avec toute l’équipe de l’atelier.\n- Décision proposée : changer de transporteur pour Colibri dès janvier.\n');
  const out = askText({ index: buildIndex(noisy), files: noisy, queries: ['Fais le point sur le transporteur'] });
  assert.match(out, /Colibri/);
  assert.match(out, /more passages only repeat lines already shown/);
});

test('bloc FACTS : valeur courante prouvée en tête, un saut par référence, rien sans entité sûre, budget borné', async () => {
  const { buildRegistry } = await import('../src/core/facts');
  const { factsBlock, FACTS_HEADER, FACTS_SHARE } = await import('../src/core/agent/ask');
  const notes = new Map<string, string>([
    ['Fournisseurs/Cirerie Morel.md', '# Cirerie Morel\n\nContact : [[Personnes/Léa Roux]]\nDélai de livraison : 12 jours.\n'],
    ['Personnes/Léa Roux.md', '# Léa Roux\n\nEmail : lea@ex.example\n'],
    ['Tarifs/Grille.md', '| Produit | Prix |\n|---|---|\n| Coffret Ambre | 40 € |\n'],
    ['Réunions/2026-03-02.md', '# Réunion\n\n- Décision : le Coffret Ambre passe à 52 €.\n'],
  ]);
  const reg = buildRegistry(notes);
  const price = factsBlock(reg, 'Combien coûte le Coffret Ambre ?', 500);
  assert.ok(price.startsWith(FACTS_HEADER));
  assert.match(price.split('\n')[1], /52 €.*decision/);
  assert.match(price, /replaced: 40 €/);
  const mail = factsBlock(reg, 'Quelle est l’adresse email du contact de Cirerie Morel ?', 500);
  assert.match(mail, /via Cirerie Morel → Léa Roux.*lea@ex\.example/);
  assert.equal(factsBlock(reg, 'quel est le délai moyen ?', 500), '', 'pas d’entité sûre, pas de bloc');
  assert.ok(!/nothing|rien/i.test(price + mail), 'jamais de verdict d’absence');
  const full = askText({ index: buildIndex(notes), files: notes, queries: ['Combien coûte le Coffret Ambre ?'], budget: 400, facts: reg });
  assert.ok(full.startsWith(FACTS_HEADER));
  assert.ok(estimateTokens(full.split('\n\n')[0]) <= 400 * FACTS_SHARE + 1);
});

