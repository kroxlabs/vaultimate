import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRegistry, resolveEntity } from '../src/core/facts/registry';
import { buildObj, kindOf, objText, parseManifests } from '../app/src/objects';
import { runTool } from '../app/src/mcp';

const files = new Map<string, string>([
  ['Brain/trades/eurusd-12.md', '# EURUSD 12\n\nActif : EURUSD\nSens : long\nEntrée : 1.08\n'],
  ['Brain/trades/gold-3.md', '# GOLD 3\n\nActif : GOLD\nSens : short\nEntrée : 2010\nSortie : 1990\n'],
  ['Brain/champs/nord.md', '# Nord\n\nRécolte : 12 t\n'],
]);
const MANIFEST = JSON.stringify([{ id: 'Trading', name: 'Trading', kinds: [{ label: 'Trade', folder: 'Trades', fields: [{ key: 'actif' }, { key: 'sens' }, { key: 'entrée', type: 'number' }, { key: 'sortie', type: 'number' }, { key: 'junk', type: 'zzz' }] }] }]);

test('Manifeste : lu avec tolérance, type de chose par dossier (accents, casse, préfixe d\'espace)', () => {
  assert.deepEqual(parseManifests(null), []); assert.deepEqual(parseManifests('pas du json'), []); assert.deepEqual(parseManifests('{"kinds":[{"label":1}]}'), []);
  const m = parseManifests(MANIFEST);
  assert.equal(m.length, 1); assert.equal(m[0].id, 'trading'); assert.equal(m[0].kinds[0].fields[4].type, 'text', 'type inconnu : texte');
  assert.equal(kindOf(m, 'Brain/trades')?.kind.label, 'Trade');
  assert.equal(kindOf(m, 'trades/2026')?.kind.label, 'Trade');
  assert.equal(kindOf(m, 'Brain/champs'), undefined);
  assert.equal(kindOf(m, 'Brain/tradesmen'), undefined, 'un mot entier, pas un bout de mot');
});
test('Objet typé : champs déclarés d\'abord, manques signalés, preuves, texte et outil MCP', () => {
  const reg = buildRegistry(files);
  const m = parseManifests(MANIFEST);
  const e = resolveEntity(reg, 'EURUSD 12'); assert.ok(e && !('ambiguous' in e));
  const o = buildObj(reg, e as never, m);
  assert.equal(o.kind, 'trade'); assert.equal(o.plugin, 'trading');
  assert.deepEqual(o.fields.slice(0, 4).map((f) => f.label), ['actif', 'sens', 'entrée', 'sortie']);
  assert.ok(o.missing.includes('sortie'), 'la sortie n\'est écrite nulle part');
  assert.equal(o.fields.find((f) => f.label === 'entrée')?.source?.path, 'Brain/trades/eurusd-12.md');
  const t = objText(o); assert.match(t, /sortie \(number\): NOT WRITTEN/); assert.match(t, /MISSING FIELDS/);
  const gold = buildObj(reg, resolveEntity(reg, 'GOLD 3') as never, m); assert.equal(gold.missing.filter((x) => x !== 'junk').length, 0);
  const ctx = { reg, files, proposals: [], client: 't', now: 1, manifests: m };
  assert.match(runTool(ctx, 'entity', { entity: 'GOLD 3' }).text, /Trade/);
  assert.equal(JSON.parse(runTool(ctx, 'entity', { entity: 'GOLD 3', format: 'json' }).text).kind, 'trade');
  assert.equal(runTool(ctx, 'entity', { entity: 'inconnu' }).isError, true);
  assert.match(runTool(ctx, 'kind_list', {}).text, /Trade \[trading\/trade\]/);
  assert.match(runTool({ ...ctx, manifests: [] }, 'kind_list', {}).text, /No type is defined/);
  const nord = buildObj(reg, resolveEntity(reg, 'Nord') as never, m); assert.equal(nord.kind, 'note'); assert.equal(nord.missing.length, 0);
});
