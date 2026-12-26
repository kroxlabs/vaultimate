import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conflictsOf } from '../app/src/mcp';
import { buildRegistry } from '../src/core/facts/registry';

const conflicts = (files: Record<string, string>) => conflictsOf(buildRegistry(Object.entries(files)));

test('contradictions : deux fiches qui écrivent des valeurs différentes sont toujours signalées', () => {
  const found = conflicts({ 'Clients/Atelier Nord.md': '- Prix : 650 €\n', 'Clients/Suivi.md': '| Client | Prix |\n| --- | --- |\n| [[Atelier Nord]] | 300 € |\n' });
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].values.map((v) => v.value).sort(), ['300 €', '650 €']);
});

test('contradictions : phrases, listes racontées et lignes d’un même tableau ne se contredisent pas', () => {
  assert.deepEqual(conflicts({ 'Notes/Décision.md': '---\nétat_au: 10/12/2026\n---\nÉcrite le 27/11/2026 puis relue avec toute l’équipe du studio.\n' }), []);
  assert.deepEqual(conflicts({ 'Notes/Audit.md': '- **Non conforme** : les conditions générales ne citent pas l’indemnité forfaitaire de 40 € due.\n- **Non conforme** : aucun médiateur n’est désigné, l’amende peut aller jusqu’à 3 000 € ici.\n' }), []);
  assert.deepEqual(conflicts({ 'Notes/Priorités.md': '| Rang | Besoin | Complexité |\n| --- | --- | --- |\n| 3 | Favoris | 0 |\n| 3 | Émotions | 2 |\n' }), []);
});
