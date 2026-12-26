import { test } from 'node:test'; import assert from 'node:assert/strict';
import { lastWriter, provenanceText } from '../app/src/provenance';
import type { JournalEntry } from '../src/core/journal';
const entry = (path: string, title: string, status: JournalEntry['status'] = 'applied', state = 'done'): JournalEntry => ({ version: 1, id: title, status, steps: [{ change: { kind: 'modify', id: 'x', title, reason: '', organ: 'brain', recommended: true, path, before: '', after: '' } as never, state: state as never }] });
test('la dernière écriture applicable donne l\'auteur, les annulées sont ignorées', () => {
  const j = [entry('a.md', 'Proposition de claude-pro : corriger le poids', 'undone', 'undone'), entry('a.md', 'Écriture libre de codex : ajout'), entry('a.md', 'Réparer un conflit'), entry('b.md', 'Proposition de x : y')];
  assert.deepEqual(lastWriter(j, 'a.md'), { who: 'codex', how: 'libre', title: 'Écriture libre de codex : ajout' });
  assert.equal(lastWriter(j, 'b.md')?.how, 'proposition'); assert.equal(lastWriter(j.slice(2), 'a.md')?.who, 'Vous'); assert.equal(lastWriter(j, 'c.md'), null);
});
test('le texte dit clairement quand l\'origine est inconnue', () => {
  assert.match(provenanceText(null), /hors de Vaultimate/); assert.match(provenanceText({ who: 'codex', how: 'proposition', title: '' }), /agent codex, proposition validée par toi/); assert.match(provenanceText({ who: 'Vous', how: 'vous', title: '' }), /par toi/);
});
