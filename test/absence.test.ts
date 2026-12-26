import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRegistry } from '../src/core/facts';
import { absenceLines } from '../src/core/agent/absence';

const vault: [string, string][] = [
  ...Array.from({ length: 8 }, (_, i): [string, string] => [`Projets/Projet ${'ABCDEFGH'[i]}lpha.md`, `# P\n\nBudget : ${10 + i} 000 €\nStatut : actif\n`]),
  ['Projets/Flore.md', '# Flore\n\nStatut : actif\n'],
  ['Équipe/Léa Roux.md', '# Léa Roux\n\nEmail : lea@ex.fr\n'],
  ['Produits/Coffret.md', '# Coffret\n\n52 €\n'],
];
const files = new Map(vault);
const reg = buildRegistry(vault);
const ask = (q: string) => absenceLines(files, reg, q).join('\n');

test('absence : nom inconnu, identifiant jamais écrit, valeur manquante dans un dossier qui la porte', () => {
  assert.match(ask('Quel est le délai de Comptoir Zorglub ?'), /NOT IN VAULT: no note mentions "Zorglub"/);
  assert.match(ask("Donne l'IBAN de Léa Roux"), /"iban"/);
  assert.match(ask('Quel est le budget du projet Flore ?'), /"Budget" of Flore is written in no note/);
});

test('absence : jamais à tort', () => {
  assert.equal(ask('Quel est le prix du Coffret ?'), ''); // « prix » n'est écrit nulle part, mais 52 € l'est
  assert.equal(ask('Quel est le budget du Projet Alpha ?'), '');
  assert.equal(ask('Quel est le statut de Lea Rouxx ?'), ''); // faute de frappe : graphie proche
  assert.equal(ask('Liste les projets. Donne-moi les budgets.'), ''); // premier mot de phrase
  assert.equal(ask('Quel est le téléphone de Léa Roux ?').includes('"telephone"'), true);
});

test('un nom composé à trait d’union présent dans le vault n’est jamais déclaré absent', () => {
  const files = new Map([['Ruchers/Rucher Croix Saint-Roch.md', '# Rucher Croix Saint-Roch\n\nCommune : Hautmont-sur-Lys\n'], ['Autre.md', '# Autre\n\nRien.\n']]);
  const lines = absenceLines(files, buildRegistry([...files]), "c'était quand le vol au rucher Croix Saint-Roch à Hautmont-sur-Lys ?");
  assert.equal(lines.filter((l) => /Saint-Roch|Hautmont/.test(l)).length, 0);
  assert.equal(absenceLines(files, buildRegistry([...files]), 'Et le rucher Saint-Barthélemy ?').length, 1);
});
