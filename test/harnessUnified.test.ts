import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelsOf, mergeFiles, splitUni, uniPath } from '../app/src/unified';
import { hidesSomething, parsePerms, permsBlank, policy, serializePerms, setRule } from '../app/src/perms';

test('Vault unifié : noms uniques, chemins préfixés, retour à l\'espace d\'origine', () => {
  const labels = labelsOf([{ id: 'a', label: 'Brain' }, { id: 'b', label: 'Notes' }, { id: 'c', label: 'Notes' }, { id: 'd', label: 'a/b' }]);
  assert.deepEqual([...labels.values()], ['Brain', 'Notes', 'Notes (2)', 'a-b']);
  const files = mergeFiles([{ id: 'a', label: 'Brain', files: new Map([['champs/nord.md', 'x']]) }, { id: 'b', label: 'Notes', files: new Map([['champs/nord.md', 'y']]) }], labels);
  assert.deepEqual([...files.keys()], ['Brain/champs/nord.md', 'Notes/champs/nord.md']);
  assert.deepEqual(splitUni('Notes (2)/x.md', labels), { id: 'c', rel: 'x.md' });
  assert.deepEqual(splitUni(uniPath('Brain', 'a/b.md'), labels), { id: 'a', rel: 'a/b.md' });
  assert.equal(splitUni('Inconnu/x.md', labels), null); assert.equal(splitUni('Brain/', labels), null);
});
test('Permissions : le dossier le plus précis gagne, défauts, analyse défensive', () => {
  const p = permsBlank();
  assert.deepEqual(policy(p, 'a/b.md'), { read: 'allow', write: 'allow' });
  setRule(p, 'prive', { read: 'deny', write: 'deny' }); setRule(p, 'prive/ok', { read: 'allow' }); setRule(p, 'contrats/', { write: 'ask' });
  assert.deepEqual(policy(p, 'prive/x.md'), { read: 'deny', write: 'deny' });
  assert.deepEqual(policy(p, 'prive/ok/y.md'), { read: 'allow', write: 'deny' }, 'lecture rouverte plus bas, écriture héritée');
  assert.equal(policy(p, 'contrats/c.md').write, 'ask'); assert.equal(policy(p, 'contratsX/c.md').write, 'allow', 'frontière de dossier');
  assert.equal(policy(p, 'prive').read, 'deny'); assert.ok(hidesSomething(p));
  setRule(p, 'contrats', { write: null }); assert.ok(!p.rules.some((r) => r.path === 'contrats'), 'règle vide retirée');
  const back = parsePerms(serializePerms(p)); assert.deepEqual(back, p);
  assert.deepEqual(parsePerms('{oups'), permsBlank());
  assert.deepEqual(parsePerms('{"read":"x","rules":[{"path":"../etc","read":"deny"},{"path":"ok","write":"zzz"},{"path":"a","write":"deny"}]}').rules, [{ path: 'a', write: 'deny' }]);
});
