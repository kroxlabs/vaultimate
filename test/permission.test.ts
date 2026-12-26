import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  canRead, canWrite, checkSeal, cleanRules, judgeWrite, noteLevel, resolveLevel, seal, sealOf, strictest,
} from '../src/core/agent/permission';

const note = (props: string, body = 'Texte.\n') => `---\n${props}\n---\n${body}`;

test('permission : les quatre niveaux, lecture et écriture', () => {
  assert.deepEqual(['managed', 'ask', 'readonly', 'private'].map((l) => canRead(l as never)), [true, true, true, false]);
  assert.deepEqual(['managed', 'ask', 'readonly', 'private'].map((l) => canWrite(l as never)), [true, true, false, false]);
  assert.equal(strictest('ask', 'managed'), 'ask');
  assert.equal(strictest('readonly', 'private', 'ask'), 'private');
  assert.equal(strictest(), 'managed');
});

test('permission : la propriété ai de la note', () => {
  assert.deepEqual(noteLevel(note('ai: private')), { level: 'private', invalid: false });
  assert.deepEqual(noteLevel(note('AI: "readonly"')), { level: 'readonly', invalid: false });
  assert.deepEqual(noteLevel(note('ai: read-only # commentaire')), { level: 'readonly', invalid: false });
  assert.deepEqual(noteLevel(note('ai: ask')), { level: 'ask', invalid: false });
  assert.deepEqual(noteLevel(note('ai: managed')), { level: 'managed', invalid: false });
  assert.deepEqual(noteLevel(note('title: x')), { invalid: false });
  assert.deepEqual(noteLevel('ai: private\nsans propriétés'), { invalid: false });
  // Plusieurs valeurs (liste, doublon) : la plus restrictive.
  assert.equal(noteLevel(note('ai: [ask, private]')).level, 'private');
  assert.equal(noteLevel(note('ai:\n  - readonly\n  - ask')).level, 'readonly');
  assert.equal(noteLevel(note('ai: ask\nAi: readonly')).level, 'readonly');
});

test('permission : une valeur inconnue ferme la note au lieu de l’ouvrir', () => {
  assert.deepEqual(noteLevel(note('ai: privte')), { level: 'private', invalid: true });
  assert.deepEqual(noteLevel(note('ai: true')), { level: 'private', invalid: true });
  // Bloc de propriétés jamais fermé : la ligne compte quand même.
  assert.equal(noteLevel('---\nai: private\ntexte sans fin de bloc\n').level, 'private');
});

test('permission : dossiers et note, la plus restrictive gagne', () => {
  const rules = cleanRules([
    { folder: 'Projets', level: 'ask' }, { folder: 'Projets/Client', level: 'readonly' }, { folder: '/Journal/', level: 'private' },
    { folder: '../x', level: 'private' }, { folder: 'Y', level: 'nope' }, 'z',
  ]);
  assert.deepEqual(rules, [
    { folder: 'Projets', level: 'ask' }, { folder: 'Projets/Client', level: 'readonly' }, { folder: 'Journal', level: 'private' },
  ]);
  assert.deepEqual(resolveLevel('Libre.md', null, rules), { level: 'managed', source: 'default', invalid: false });
  assert.equal(resolveLevel('Projets/a.md', null, rules).level, 'ask');
  assert.deepEqual(resolveLevel('Projets/Client/a.md', null, rules), { level: 'readonly', source: 'folder', folder: 'Projets/Client', invalid: false });
  // Sans casse ni forme Unicode.
  assert.equal(resolveLevel('journal/2026.md', null, rules).level, 'private');
  // La note peut fermer davantage, jamais ouvrir.
  assert.equal(resolveLevel('Projets/a.md', note('ai: private'), rules).source, 'note');
  assert.equal(resolveLevel('Projets/Client/a.md', note('ai: managed'), rules).level, 'readonly');
  assert.equal(resolveLevel('Journal/a.md', note('ai: managed'), rules).level, 'private');
  // Un dossier au nom proche n'est pas concerné.
  assert.equal(resolveLevel('Projets2/a.md', null, rules).level, 'managed');
});

test('permission : sceau posé, vérifié, rompu', () => {
  const plain = 'Juste du texte.\n';
  const sealed = seal(plain);
  assert.match(sealed, /^---\nai-seal: v1-[0-9a-f]{16}\n---\nJuste du texte\.\n$/);
  assert.equal(checkSeal(sealed), 'ok');
  assert.equal(checkSeal(sealed.replace('texte', 'textes')), 'broken');
  assert.equal(checkSeal(plain), 'none');
  const withProps = seal(note('title: A\nai: ask'));
  assert.equal(checkSeal(withProps), 'ok');
  // Fins de ligne Windows et marque d'ordre des octets : même sceau.
  assert.equal(checkSeal(`﻿${withProps.replace(/\n/g, '\r\n')}`), 'ok');
  // Resceller remplace l'ancien sceau.
  const twice = seal(withProps.replace('Texte.', 'Autre.'));
  assert.equal((twice.match(/ai-seal/g) ?? []).length, 1);
  assert.equal(checkSeal(twice), 'ok');
  assert.equal(checkSeal(note('ai-seal: n-importe-quoi')), 'invalid');
  assert.equal(checkSeal(note('ai-seal: v1-0000000000000000\nai-seal: v1-0000000000000001')), 'invalid');
  assert.notEqual(sealOf('a'), sealOf('b'));
});

test('permission : jugement d’une écriture par niveau', () => {
  const rules = cleanRules([{ folder: 'Lecture', level: 'readonly' }, { folder: 'Prive', level: 'private' }, { folder: 'Demander', level: 'ask' }]);
  const write = (path: string, before: string | null, after: string | null) => judgeWrite({ paths: [path], before, after }, rules);
  assert.deepEqual(write('Libre.md', null, 'x'), { refuse: [], approve: [] });
  assert.deepEqual(write('Demander/a.md', 'x', 'y').approve, [{ code: 'ai-ask', path: 'Demander/a.md' }]);
  assert.deepEqual(write('Lecture/a.md', 'x', 'y').refuse, [{ code: 'ai-readonly', path: 'Lecture/a.md' }]);
  assert.deepEqual(write('Prive/a.md', null, 'x').refuse, [{ code: 'ai-private', path: 'Prive/a.md' }]);
  // Le niveau de la note avant l'écriture compte : retirer « ai: readonly » ne la libère pas.
  assert.deepEqual(write('a.md', note('ai: readonly'), 'texte').refuse, [{ code: 'ai-readonly', path: 'a.md' }]);
  // Une corbeille sur une note privée.
  assert.deepEqual(write('a.md', note('ai: private'), null).refuse, [{ code: 'ai-private', path: 'a.md' }]);
  // Déplacement vers un dossier fermé : la destination compte aussi.
  assert.deepEqual(judgeWrite({ paths: ['a.md', 'Lecture/a.md'], before: null, after: null }, rules).refuse, [{ code: 'ai-readonly', path: 'Lecture/a.md' }]);
});

test('permission : changer ai ou le sceau demande toujours l’accord', () => {
  const v = judgeWrite({ paths: ['a.md'], before: note('title: x'), after: note('title: x\nai: private') }, []);
  // Ajouter « private » ferme la note : refusé à l'agent (elle deviendrait illisible pour lui), et signalé.
  assert.deepEqual(v.refuse, [{ code: 'ai-private', path: 'a.md' }]);
  assert.ok(v.approve.some((r) => r.code === 'ai-permission-change'));
  const ask = judgeWrite({ paths: ['a.md'], before: note('ai: ask'), after: note('ai: managed') }, []);
  assert.ok(ask.approve.some((r) => r.code === 'ai-permission-change'));
  assert.ok(ask.approve.some((r) => r.code === 'ai-ask'));
  const sealed = seal(note('title: x'));
  const s = judgeWrite({ paths: ['a.md'], before: sealed, after: sealed.replace('Texte', 'Autre') }, []);
  assert.deepEqual(s.approve.map((r) => r.code), ['ai-sealed']);
  const broken = judgeWrite({ paths: ['a.md'], before: sealed.replace('Texte', 'Modifié'), after: sealed }, []);
  assert.deepEqual(broken.approve.map((r) => r.code), ['ai-sealed', 'ai-seal-broken']);
});
