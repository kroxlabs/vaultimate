/** Modification des propriétés : seule la ligne visée change, et au moindre doute rien n'est écrit. */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { encodeValue, entryValue, parseProperties, removeProperty, setProperty, validDate } from '../src/core/track/frontmatter';
import { collectItems, collectTeam, filterItems, isOverdue, readMeta, readMembers } from '../src/core/track/items';

const RICH = [
  '---', '# commentaire en tête', 'vaultimate: task', 'title: "Un « titre » : avec deux-points"', "alias: 'l''autre'",
  'status:   todo   # à revoir vendredi', 'tags:', '  - alpha', "  - 'bêta'", 'notes: |', '  status: ceci est du texte',
  '  "guillemet jamais fermé', '', 'owner: "Alex Martin" # responsable', 'due:', 'liste: [a, "b, c"]', 'project: "[[Projets/Site|Site]]"',
  '---', '', '# Corps', '', 'status: dans le corps, jamais touché   ', '---', 'fin sans saut de ligne',
].join('\n');

const lines = (text: string) => text.split('\n');
/** Rangs des lignes qui diffèrent. */
const changed = (a: string, b: string) => {
  assert.equal(lines(a).length, lines(b).length);
  return lines(a).flatMap((line, i) => (line === lines(b)[i] ? [] : [i]));
};
const edit = (content: string, name: string, value: string) => {
  const result = setProperty(content, name, value);
  assert.ok(result.ok, `${name}=${value} : ${JSON.stringify(result)}`);
  return result.content;
};

for (const [label, wrap] of [
  ['LF', (t: string) => t], ['CRLF', (t: string) => t.replace(/\n/g, '\r\n')],
  ['BOM et CRLF', (t: string) => `\ufeff${t.replace(/\n/g, '\r\n')}`],
] as const) {
  test(`${label} : une seule ligne change, commentaire, espaces, guillemets et corps gardés à l'octet près`, () => {
    const source = wrap(RICH);
    for (const [name, value, expected] of [
      ['status', 'doing', 'status:   doing   # à revoir vendredi'],
      ['owner', 'Sam', 'owner: "Sam" # responsable'],
      ['due', '2026-12-04', 'due: 2026-12-04'],
      ['project', '[[Projets/App|App]]', 'project: "[[Projets/App|App]]"'],
    ]) {
      const next = edit(source, name, value);
      const at = changed(source, next);
      assert.equal(at.length, 1, name);
      assert.equal(lines(next)[at[0]].replace(/\r$/, ''), expected);
      assert.equal(lines(next)[at[0]].endsWith('\r'), lines(source)[at[0]].endsWith('\r'));
    }
    // Aller puis retour : les octets d'origine.
    assert.equal(edit(edit(source, 'status', 'doing'), 'status', 'todo'), source);
    // Une propriété absente est ajoutée juste avant la fermeture, avec la même fin de ligne.
    const added = edit(source, 'priority', 'high');
    assert.equal(added.replace(source.includes('\r\n') ? 'priority: high\r\n' : 'priority: high\n', ''), source);
    // Même valeur : rien ne change.
    assert.deepEqual(setProperty(source, 'status', 'todo'), { ok: true, content: source, changed: false });
    // Vider garde la ligne et son commentaire.
    assert.ok(edit(source, 'owner', '').includes('owner: # responsable'));
    assert.ok(parseProperties(edit(source, 'owner', '')).problem === null);
  });
}

test('refus sans écriture : doublons, multi-lignes, ancres, blocs mal formés, encodage', () => {
  const note = (properties: string) => `---\nvaultimate: task\n${properties}\n---\ncorps\n`;
  const cases: [string, string, string][] = [
    ['duplicate', 'status: todo\nstatus: done', 'status'],
    ['duplicate', 'status: todo\n"status": done', 'status'],
    ['duplicate', 'Status: todo', 'status'],
    ['duplicate', 'autre: 1\nautre: 2\nstatus: todo', 'status'],
    ['multiline', 'status: >\n  todo', 'status'],
    ['multiline', 'status: |\n  todo', 'status'],
    ['multiline', 'status: un texte\n  qui continue', 'status'],
    ['multiline', 'status: un texte\n\n  plus loin', 'status'],
    ['multiline', 'owner:\n  - Alex\n  - Sam', 'owner'],
    ['multiline', 'owner:\n- Alex', 'owner'],
    ['multiline', 'owner:\n  nom: Alex', 'owner'],
    ['complex', 'status: &etat todo', 'status'],
    ['complex', 'status: *etat', 'status'],
    ['complex', 'status: !!str todo', 'status'],
    ['complex', 'owner: [Alex, Sam]', 'owner'],
    ['complex', 'project: [[Projets/Site]]', 'project'],
    ['malformed', 'status: "ouvert', 'status'],
    ['malformed', 'autre: "sur\nstatus: todo\ndeux lignes"', 'status'],
    ['malformed', 'autre: [a,\nb]\nstatus: todo', 'status'],
    ['malformed', 'ligne sans deux-points', 'status'],
    ['malformed', '\tstatus: todo', 'status'],
    ['malformed', 'status: a: b', 'status'],
    ['malformed', '{status: todo}', 'status'],
    ['complex', '<<: *base\nstatus: todo', 'status'],
    ['encoding', 'status: todo\nautre: caf\ufffd', 'status'],
  ];
  for (const [reason, properties, name] of cases) {
    assert.deepEqual(setProperty(note(properties), name, name === 'status' ? 'done' : 'Sam'), { ok: false, reason }, properties);
  }
  assert.deepEqual(setProperty('pas de propriétés\n', 'status', 'done'), { ok: false, reason: 'none' });
  assert.deepEqual(setProperty('---\nstatus: todo\n', 'status', 'done'), { ok: false, reason: 'malformed' });
  assert.deepEqual(setProperty('\n---\nstatus: todo\n---\n', 'status', 'done'), { ok: false, reason: 'none' });
});

test('valeurs saisies : aucune injection de YAML', () => {
  const base = '---\nvaultimate: task\nowner:\nstatus: todo\n---\ncorps\n';
  const hostile = [
    'Alex" \nstatus: done', 'a: b', '# commentaire', '[liste]', '{objet: 1}', '- puce', '&ancre', '*alias', '!tag', '| bloc',
    '> plié', 'true', 'null', '~', '2026', '---', 'x # y', "l'apostrophe", 'back\\slash', 'guillemet "ici"', '@arobase', '%',
  ];
  for (const value of hostile) {
    const result = setProperty(base, 'owner', value);
    if (/\n/.test(value)) {
      assert.deepEqual(result, { ok: false, reason: 'value' });
      continue;
    }
    assert.ok(result.ok, value);
    const parsed = parseProperties(result.content);
    assert.equal(parsed.problem, null, value);
    assert.deepEqual(parsed.entries.map((e) => e.key), ['vaultimate', 'owner', 'status'], value);
    assert.equal(entryValue(parsed.entries[1]), value);
    assert.equal(changed(base, result.content).length, 1);
  }
  assert.equal(encodeValue('Sam', 'single'), "'Sam'");
  assert.equal(encodeValue("L'équipe", 'single'), "'L''équipe'");
  assert.equal(encodeValue('Alex Martin'), 'Alex Martin');
  assert.equal(encodeValue('true'), '"true"');
  for (const name of ['Status', 'a b', 'a:\nb', '']) assert.deepEqual(setProperty(base, name, 'x'), { ok: false, reason: 'value' });
  for (const value of ['a\u2028b', 'a\u0000b', 'a\u0085b']) assert.deepEqual(setProperty(base, 'owner', value), { ok: false, reason: 'value' });
});

test('retrait d’une ligne, dates, lecture tolérante et équipe', () => {
  const made = removeProperty('---\r\nvaultimate: task\r\nvaultimate-pack: projects/template-task\r\nstatus: todo\r\n---\r\n', 'vaultimate-pack');
  assert.deepEqual(made, { ok: true, content: '---\r\nvaultimate: task\r\nstatus: todo\r\n---\r\n', changed: true });
  for (const [date, valid] of [['2026-02-28', true], ['2028-02-29', true], ['2026-02-29', false], ['2026-13-01', false],
    ['04/12/2026', false], ['2026-1-1', false], ['', false]] as const) assert.equal(validDate(date), valid, date);

  const meta = readMeta('---\nvaultimate: task\nstatus: en-pause\ndue: bientôt\nowner:\n  - Alex\n  - Sam\n---\n')!;
  assert.deepEqual(meta.fields, { status: 'en-pause', owner: 'Alex, Sam', due: 'bientôt', priority: '', project: '' });
  assert.deepEqual(meta.locked, { owner: 'multiline' });
  assert.equal(readMeta('# note\n\nvaultimate: task\n'), null);

  assert.deepEqual(readMembers('# Équipe\n\nTexte.\n\n- Alex Martin\n- [[Personnes/Sam|Sam]]\n-\n  - sous-puce\n- [ ] case\n<!--\n- caché\n-->\n```\n- code\n```\n- alex martin\n'),
    ['Alex Martin', 'Sam']);

  const notes = [
    { path: 'Projets/Tâches/a.md', name: 'a', meta: readMeta('---\nvaultimate: task\nstatus: todo\nowner: Alex\ndue: 2026-11-01\n---\n')! },
    { path: 'Projets/Tâches/b.md', name: 'b', meta: readMeta('---\nvaultimate: task\nstatus: done\nowner: "[[Sam]]"\ndue: 2026-11-01\nproject: "[[Projets/Site|Site]]"\n---\n')! },
    { path: 'Projets/Site.md', name: 'Site', meta: readMeta('---\nvaultimate: project\nstatus: bizarre\ndue: demain\n---\n')! },
    { path: '80 Modèles/m.md', name: 'm', meta: readMeta('---\nvaultimate: task\n---\n')! },
    { path: 'Ignoré/x.md', name: 'x', meta: readMeta('---\nvaultimate: task\n---\n')! },
    { path: 'Équipe.md', name: 'Équipe', meta: readMeta('---\nvaultimate: team\n---\n\n- Alex\n- Sam\n')! },
  ];
  const items = collectItems(notes, ['Ignoré']);
  assert.deepEqual(items.map((i) => i.name), ['a', 'b', 'Site']);
  assert.deepEqual(collectTeam(notes).members, ['Alex', 'Sam']);
  assert.deepEqual(items.map((i) => isOverdue(i, '2026-11-29')), [true, false, false]);
  const all = { type: '', owner: '', project: '', mine: false };
  const names = (filters: Partial<typeof all>, me = '') => filterItems(items, { ...all, ...filters }, me).map((i) => i.name);
  assert.deepEqual(names({ mine: true }, 'ALEX'), ['a']);
  assert.deepEqual(names({ mine: true }), []);
  assert.deepEqual(names({ owner: 'sam' }), ['b']);
  assert.deepEqual(names({ owner: '-' }), ['Site']);
  assert.deepEqual(names({ project: 'site' }), ['b', 'Site']);
  assert.deepEqual(names({ type: 'project' }), ['Site']);
});
