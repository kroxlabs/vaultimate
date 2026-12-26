import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { analyze, NoteInfo, VaultSnapshot } from '../src/core/analyze';
import { countLines, splitProperties } from '../src/core/parse';

const note = (path: string, extra: Partial<NoteInfo> = {}): NoteInfo => ({
  path, name: (path.split('/').pop() as string).replace(/\.md$/, ''), links: [], unresolved: [], hasProperties: true, body: `texte de ${path}`, lines: 3, ...extra,
});

/** Vault d'essai : chaque défaut est posé une seule fois, sauf mention. */
const vault: VaultSnapshot = {
  folders: ['Projets', 'Archives', 'Modèles'],
  settings: { attachmentFolder: '', updateLinks: true },
  notes: [
    note('AGENTS.md', { lines: 250 }),
    note('Index.md', { links: ['Projets/Alpha.md'] }),
    note('Projets/Alpha.md', { links: ['Index.md'], unresolved: ['Fantôme'] }),
    note('Projets/Seule.md'),
    note('Projets/Vide.md', { body: '  \n', links: ['Index.md'] }),
    note('Projets/Copie A.md', { body: 'même texte', links: ['Index.md'] }),
    note('Archives/Copie B.md', { body: 'même   texte', links: ['Index.md'] }),
    note('Sans titre.md', { hasProperties: false, links: ['Index.md'] }),
    note('Archives/Alpha.md', { links: ['Index.md'] }),
    note('Modèles/Réunion.md', { body: '', hasProperties: false }),
  ],
};

const failed = (id: string, v = vault, off: string[] = [], excluded: string[] = []) =>
  analyze(v, { off, excluded }).rules.find((r) => r.id === id)?.failed;

test('chaque défaut connu est compté exactement', () => {
  const expected: Record<string, number> = {
    'broken-links': 1, orphans: 1, 'root-notes': 1, naming: 1, templates: 0, properties: 1, empty: 1,
    duplicates: 2, titles: 2, 'agent-file': 0, 'agent-length': 1, 'entry-note': 0, attachments: 1, 'update-links': 0,
  };
  for (const [id, count] of Object.entries(expected)) assert.equal(failed(id), count, id);
});

test('les modèles et les consignes ne comptent pas comme des notes ordinaires', () => {
  const rule = analyze(vault).rules.find((r) => r.id === 'empty')!;
  assert.equal(rule.checked, 8);
});

test('même vault et mêmes règles donnent le même score', () => {
  assert.equal(analyze(vault).score, analyze(vault).score);
});

test('une règle désactivée disparaît et un dossier exclu est ignoré', () => {
  assert.equal(failed('orphans', vault, ['orphans']), undefined);
  assert.equal(failed('duplicates', vault, [], ['Archives/']), 0);
});

test('un vault vide ne provoque pas d’erreur et ignore les règles sans élément', () => {
  const result = analyze({ notes: [], folders: [], settings: null });
  assert.equal(result.organs.veins, null);
  assert.equal(result.organs.skin, null);
});

test('lecture du bloc de propriétés', () => {
  assert.deepEqual(splitProperties('---\ntype: note\n---\nTexte'), { hasProperties: true, body: 'Texte' });
  assert.deepEqual(splitProperties('---\r\n---\r\n'), { hasProperties: false, body: '' });
  assert.deepEqual(splitProperties('Texte\n---\n'), { hasProperties: false, body: 'Texte\n---\n' });
  assert.equal(countLines('a\nb\n'), 2);
});
