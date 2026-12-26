import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScript, scriptToVideo, readingTime, type Script } from '../app/src/scriptImport';
import { total } from '../app/src/video';

test('un script sans scène ou sans texte est refusé avec la raison exacte', () => {
  assert.match(parseScript({}) as string, /scenes is required/);
  assert.match(parseScript({ scenes: [{ lines: [] }] }) as string, /scene 1: lines is required/);
  assert.match(parseScript({ scenes: [{ lines: [{ text: 'ok' }, { who: 'Léa' }] }] }) as string, /scene 1, line 2: text is required/);
  assert.match(parseScript({ scenes: Array.from({ length: 31 }, () => ({ lines: ['a'] })) }) as string, /at most 30/);
});

test('une réplique donnée en simple texte est acceptée', () => {
  const s = parseScript({ title: 'Léa', scenes: [{ lines: ['Bonjour !'] }] }) as Script;
  assert.deepEqual(s.scenes[0]!.lines, [{ text: 'Bonjour !' }]);
});

test('le temps de lecture reste entre 1,5 et 8 secondes', () => {
  assert.equal(readingTime('Oui'), 1.5);
  assert.equal(readingTime(Array(100).fill('mot').join(' ')), 8);
  assert.equal(readingTime('un deux trois quatre cinq six'), 2.4);
});

test('le film a un plan par scène, les répliques à la suite, les voix calées et la musique sous tout', () => {
  const script = parseScript({ title: 'Histoire', hook: 'Tu ne devineras jamais', music: 'sons/musiques/calme-78bpm.wav', scenes: [
    { lines: [{ who: 'Léa', text: 'Salut tout le monde', dur: 2, voice: 'sons/voix/a.wav' }, { who: 'Max', text: 'Salut Léa', dur: 2 }] },
    { dur: 10, fill: '#112233', lines: [{ who: 'Léa', text: 'Fin' }] },
  ] }) as Script;
  const v = scriptToVideo(script);
  const by = (tag: string) => v.blocks.find((b) => b.tag === tag)!;
  assert.equal(v.h, 1920);
  assert.equal(by('accroche').start, 0);
  assert.equal(by('s1-l1').start, 3);
  assert.equal(by('s1-l2').start, 5);
  assert.equal(by('scene-1').dur, 4);
  assert.equal(by('scene-2').dur, 10);
  assert.equal(by('s2-l1').start, 7);
  assert.equal(by('voix-s1-l1').src, 'sons/voix/a.wav');
  assert.equal(by('voix-s1-l1').start, 3);
  assert.equal(by('musique').dur, 17);
  assert.equal(by('s1-l1').text, 'Léa : Salut tout le monde');
  assert.notEqual(by('s1-l1').color, by('s1-l2').color, 'un personnage, une couleur');
  assert.equal(by('s1-l1').color, by('s2-l1').color);
  assert.equal(v.duck, true);
  assert.equal(total(v), 17);
});
