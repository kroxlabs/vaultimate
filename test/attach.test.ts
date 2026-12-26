import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegistry } from '../src/core/facts/registry';
import { runTool, type Proposal } from '../app/src/mcp';
import { appendLines, attachDir, attachedNote, embedLink, embedsByLine, embedsOf, fmtSize, isBlocked, isGenericName, kindOf, pastedName, resolveEmbed, safeName, uniquePath } from '../app/src/attach';

test('classe les fichiers par type', () => {
  assert.equal(kindOf('Photo.JPG'), 'image');
  assert.equal(kindOf('plan.pdf'), 'pdf');
  assert.equal(kindOf('rush.mov'), 'video');
  assert.equal(kindOf('voix.m4a'), 'audio');
  assert.equal(kindOf('perso.glb'), 'model');
  assert.equal(kindOf('devis.xlsx'), 'office');
  assert.equal(kindOf('archive.zip'), 'other');
  assert.equal(kindOf('sans-extension'), 'other');
  assert.ok(isBlocked('Setup.EXE') && isBlocked('page.html') && !isBlocked('photo.png'));
});

test('lit les intégrations des deux écritures, avec la largeur', () => {
  assert.deepEqual(embedsOf('Voir ![[photo.png|300]] et ![[dossier/plan.pdf#page=2]]').map((e) => [e.target, e.width]), [['photo.png', 300], ['dossier/plan.pdf', null]]);
  assert.deepEqual(embedsOf('![légende](images/mon%20chat.png) ![x](<a b/c.jpg>)').map((e) => e.target), ['images/mon chat.png', 'a b/c.jpg']);
  assert.equal(embedsOf('![[300x200 fait]]').length, 0);
  assert.equal(embedsOf('![[Une note]] ![[Autre.md]] ![web](https://x.fr/a.png) ![[x.png]]').length, 1);
  assert.equal(embedsOf('du code : `![[photo.png]]`').length, 0);
});

test('ignore les blocs de code', () => {
  const m = embedsByLine(['![[a.png]]', '```', '![[b.png]]', '```', '~~~', '![[c.png]]', '~~~', '![[d.png]]']);
  assert.deepEqual([...m.keys()], [0, 7]);
});

test('retrouve le fichier comme Obsidian : chemin exact, sinon nom seul', () => {
  const p = ['attachments/photo.png', 'a/b/photo.png', 'docs/Plan.PDF'];
  assert.equal(resolveEmbed('a/b/photo.png', p), 'a/b/photo.png');
  assert.equal(resolveEmbed('photo.png', p), 'attachments/photo.png');
  assert.equal(resolveEmbed('b/photo.png', p), 'a/b/photo.png');
  assert.equal(resolveEmbed('plan.pdf', p), 'docs/Plan.PDF');
  assert.equal(resolveEmbed('absent.png', p), null);
  assert.equal(resolveEmbed('x.png', ['n/img/x.png'], 'n'), 'n/img/x.png');
  assert.equal(resolveEmbed('img/x.png', ['n/img/x.png'], 'n'), 'n/img/x.png');
});

test('choisit le dossier de dépôt', () => {
  assert.equal(attachDir(null, 'a'), 'attachments');
  assert.equal(attachDir('pas du json', 'a'), 'attachments');
  assert.equal(attachDir('{"attachmentFolderPath":"Médias/Pièces"}', 'a'), 'Médias/Pièces');
  assert.equal(attachDir('{"attachmentFolderPath":"/"}', 'a'), '');
  assert.equal(attachDir('{"attachmentFolderPath":"./pj"}', 'notes/x'), 'notes/x/pj');
  assert.equal(attachDir('{"attachmentFolderPath":"../dehors"}', 'a'), 'attachments');
  assert.equal(attachDir('{"attachmentFolderPath":".vaultimate"}', 'a'), 'attachments');
});

test('nomme sans casser les liens ni écraser', () => {
  assert.equal(safeName('mon [plan] #1: v2?.PDF'), 'mon -plan- -1- v2-.pdf');
  assert.equal(safeName('...'), 'fichier');
  assert.equal(pastedName('png', new Date(2026, 11, 15, 14, 30, 12)), 'Pasted image 20261215143012.png');
  assert.ok(isGenericName('image.png') && isGenericName('') && !isGenericName('vacances.png'));
  const taken = new Set(['attachments/a.png', 'attachments/a 1.png']);
  assert.equal(uniquePath('attachments', 'a.png', taken), 'attachments/a 2.png');
  assert.equal(uniquePath('', 'b.png', taken), 'b.png');
  assert.equal(embedLink('attachments/a.png', ['attachments/a.png']), '![[a.png]]');
  assert.equal(embedLink('attachments/a.png', ['attachments/a.png', 'x/A.png']), '![[attachments/a.png]]');
});

test('ajoute à la fin de la note sans rien changer d\'autre', () => {
  assert.equal(appendLines('texte', ['![[a.png]]']), 'texte\n![[a.png]]\n');
  assert.equal(appendLines('texte\n', ['![[a.png]]', '![[b.png]]']), 'texte\n![[a.png]]\n![[b.png]]\n');
  assert.equal(appendLines('', ['![[a.png]]']), '![[a.png]]\n');
  assert.equal(appendLines('a\r\nb\r\n', ['![[a.png]]', '![[b.png]]']), 'a\r\nb\r\n![[a.png]]\r\n![[b.png]]\r\n');
  assert.equal(appendLines('a\r\nb', ['![[a.png]]']), 'a\r\nb\r\n![[a.png]]\r\n');
});

test('formate les tailles', () => {
  assert.equal(fmtSize(512), '512 o');
  assert.equal(fmtSize(2048), '2 Ko');
  assert.equal(fmtSize(1.5 * 1024 * 1024), '1,5 Mo');
});

test('dit à l\'IA quels fichiers porte une note', () => {
  const idx = new Map([['attachments/photo.png', 2048]]);
  assert.equal(attachedNote('rien', idx), '');
  const out = attachedNote('![[photo.png]]\n![[photo.png]]\n![[perdu.pdf]]', idx);
  assert.match(out, /attachments\/photo\.png \(image, 2 Ko\)/);
  assert.match(out, /perdu\.pdf \(missing from the vault\)/);
  assert.equal(out.match(/photo\.png/g)?.length, 1);
});

test('read_note dit à l\'IA quels fichiers porte la note, et reste identique sans pièces jointes', () => {
  const files = new Map([['Projet/Idee.md', '# Idée\n\n![[photo.png]]\n![[plan.pdf]]\n'], ['Autre.md', 'rien']]);
  const base = { reg: buildRegistry(files), files, proposals: [] as Proposal[], client: 'test', now: 1 };
  const attached = new Map([['attachments/photo.png', 2048], ['attachments/plan.pdf', 400]]);
  const withFiles = runTool({ ...base, attached }, 'read_note', { path: 'Projet/Idee.md' }).text;
  assert.ok(withFiles.startsWith(files.get('Projet/Idee.md') as string));
  assert.match(withFiles, /attachments\/photo\.png \(image, 2 Ko\)/);
  assert.match(withFiles, /attachments\/plan\.pdf \(pdf, 400 o\)/);
  assert.equal(runTool({ ...base, attached }, 'read_note', { path: 'Autre.md' }).text, 'rien');
  assert.equal(runTool(base, 'read_note', { path: 'Projet/Idee.md' }).text, files.get('Projet/Idee.md'));
});
