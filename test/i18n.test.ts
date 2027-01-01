import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { demoVault, demoVaultEn } from '../app/src/demo';
import { pickLang, translator } from '../app/src/i18n';
import { buildRegistry, factsFor, slots } from '../src/core/facts/registry';

const tr = translator({ 'Accueil': 'Home', 'Aucun lien : note isolée.': 'No links: isolated note.', '{0} notes': '{0} notes in total', 'Ouvert par {0} le {1}': 'Opened by {0} on {1}', '{0} · {1}': '{0} / {1}', 'le matin': 'in the morning', 'Il y a {n} jours': '{n} days ago', 'Projet {0}': 'Project {0}', '{0} question{1} attend{2}': '{0} question{1} waiting{2}' });

test('langue : le choix enregistré, puis le système, puis l’anglais', () => {
  assert.equal(pickLang('de', ['fr-FR']), 'de');
  assert.equal(pickLang(null, ['fr-CA', 'en']), 'fr');
  assert.equal(pickLang(null, ['ko-KR', 'pt-BR']), 'pt');
  assert.equal(pickLang('xx', ['ko-KR']), 'en');
});
test('langue : textes exacts, avec les espaces du bord gardés', () => {
  assert.equal(tr('Accueil'), 'Home');
  assert.equal(tr('  Accueil\n'), '  Home\n');
  assert.equal(tr('Texte inconnu'), 'Texte inconnu');
  assert.equal(tr('   '), '   ');
});
test('langue : modèles à trous, ordre changé et valeur traduite à son tour', () => {
  assert.equal(tr('12 notes'), '12 notes in total');
  assert.equal(tr('Ouvert par Claude le matin'), 'Opened by Claude on matin');
  assert.equal(tr('Il y a 3 jours'), '3 days ago');
  assert.equal(tr('Projet Accueil'), 'Project Home');
});
test('langue : une terminaison française ne se colle pas au mot traduit', () => {
  assert.equal(tr('2 questions attendent'), '2 questions waiting');
  assert.equal(tr('1 question attend'), '1 question waiting');
});
test('langue : un modèle sans mots n’attrape rien, une suite se traduit élément par élément', () => {
  assert.equal(tr('mon titre · Accueil'), 'mon titre · Home');
});
test('langue : un signe devant ou un point final ne bloque pas la traduction', () => {
  assert.equal(tr('✗ Accueil'), '✗ Home');
  assert.equal(tr('✓ 12 notes.'), '✓ 12 notes in total.');
  assert.equal(tr('Accueil ·'), 'Home ·');
  assert.equal(tr('Rien de connu.'), 'Rien de connu.');
});
test('langue : un texte coupé par du gras retrouve ses morceaux', () => {
  assert.equal(tr('Ouvert par '), 'Opened by ');
});
test('langue : l’exemple anglais contient les mêmes contradictions que le français', () => {
  const n = (v: Map<string, string>): number => { const r = buildRegistry(v); return [...r.entities.keys()].reduce((a, k) => a + slots(factsFor(r, k)).filter((x) => x.conflict.length).length, 0); };
  assert.ok(n(demoVault()) > 0);
  assert.equal(n(demoVaultEn()), n(demoVault()));
});
for (const l of ['en', 'es', 'de', 'pt']) test(`langue : dictionnaire ${l}, mêmes trous des deux côtés et aucune balise`, () => {
  const d = JSON.parse(readFileSync(`app/src/lang/${l}.json`, 'utf8')) as Record<string, string>, holes = (s: string): string => (s.match(/\{\w+\}/g) ?? []).sort().join();
  assert.ok(Object.keys(d).length > 2500);
  for (const [fr, to] of Object.entries(d)) { assert.equal(holes(to), holes(fr), fr); assert.ok(to.trim(), fr); assert.ok(!/[<>]/.test(to) || /[<>]/.test(fr), fr); }
});
for (const l of ['en', 'es', 'de', 'pt']) test(`langue : vue 3D et schémas entièrement traduits (${l})`, () => {
  const tr = translator(JSON.parse(readFileSync(`app/src/lang/${l}.json`, 'utf8')) as Record<string, string>, l !== 'de');
  for (const s of ['liens', 'aucun conflit', 'Nœud sélectionné', '12 liens dessinés', '4 liens', 'Flux / processus', 'NIVEAU 2', 'FONDATIONS']) assert.notEqual(tr(s), s);
  assert.ok(!/content: 'Nœud/.test(readFileSync('app/src/style.css', 'utf8')), 'un texte du CSS n’est jamais traduit : l’écrire dans la page');
});
