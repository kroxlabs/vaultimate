import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { setProperty } from '../src/core/track/frontmatter';
import { collectItems, filterItems, ownerLabel, readMeta } from '../src/core/track/items';

const note = (owner: string) => `---\nvaultimate: task\nowner:${owner}\nstatus: todo\n---\nTexte\n`;

const FORMS: [string, string][] = [
  ['simple', ' Alex'], ['virgules', ' Alex, Sam'], ['liste en bloc', '\n- Alex\n- Sam'], ['lien', ' "[[Alex]]"'],
  ['liste en bloc à un lien', '\n- "[[Alex]]"'], ['liste en ligne', ' [Alex, Sam]'], ['liste en ligne à un nom', ' [Alex]'],
  ['liste en ligne entre guillemets', ' ["Alex", "Sam"]'], ['liste en bloc de liens', '\n- "[[Alex]]"\n- "[[Sam]]"'],
  ['liste en ligne de liens', ' ["[[Alex]]", "[[Sam]]"]'], ['lien avec nom affiché', ' "[[Equipe/alex-m|Alex]]"'],
];

test('chaque écriture d’un responsable apparaît dans « Pour moi » et dans le filtre', () => {
  for (const [label, owner] of FORMS) {
    const items = collectItems([{ path: 'T/a.md', name: 'a', meta: readMeta(note(owner)) ?? undefined }]);
    const base = { type: '', owner: '', project: '', mine: false };
    assert.equal(filterItems(items, { ...base, mine: true }, 'Alex').length, 1, `pour moi : ${label}`);
    assert.equal(filterItems(items, { ...base, owner: 'alex' }, '').length, 1, `filtre : ${label}`);
    assert.equal(filterItems(items, { ...base, owner: '-' }, '').length, 0, `sans responsable : ${label}`);
    assert.ok(!/[\[\]"]/.test(ownerLabel(items[0].fields.owner)), `affichage : ${label} => ${ownerLabel(items[0].fields.owner)}`);
  }
  const items = collectItems([{ path: 'T/a.md', name: 'a', meta: readMeta(note(' [Sam, Lina]')) ?? undefined }]);
  assert.equal(filterItems(items, { type: '', owner: '', project: '', mine: true }, 'Alex').length, 0);
});

test('une clé écrite avec un échappement propre à YAML bloque toute modification', () => {
  const content = '---\nvaultimate: task\n"own\\x65r": Bob\n---\n';
  assert.equal(setProperty(content, 'owner', 'Sam').ok, false);
});

test('une liste vide ne désigne personne ; une longue liste est lue en entier', () => {
  const read = (owner: string) => collectItems([{ path: 'T/a.md', name: 'a', meta: readMeta(note(owner)) ?? undefined }]);
  const base = { type: '', owner: '', project: '', mine: false };
  assert.equal(filterItems(read(' []'), { ...base, owner: '-' }, '').length, 1);
  assert.equal(ownerLabel(read(' []')[0].fields.owner), '');
  const long = '\n' + Array.from({ length: 40 }, (_, i) => `- "[[Personne numero ${i + 1}]]"`).join('\n');
  assert.equal(filterItems(read(long), { ...base, mine: true }, 'Personne numero 40').length, 1);
});
