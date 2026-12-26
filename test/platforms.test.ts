import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLATFORMS, platformCheck, platformOf, platformText, wrapTitle } from '../app/src/platforms';
import { addBlock, fromModel } from '../app/src/video';

const tiktok = platformOf('tiktok')!;
const film = (dur: number, textY?: number) => {
  const v = fromModel('vide', 'Essai', 'vertical');
  addBlock(v, { track: 'video', tag: 'fond', dur, fill: '#000' });
  if (textY !== undefined) addBlock(v, { track: 'texte', tag: 'titre', start: 0, dur: 2, text: 'Un titre', y: textY });
  return v;
};

test('trois réseaux verticaux sont connus, tous en 1080 par 1920', () => {
  assert.deepEqual(PLATFORMS.map((p) => p.id), ['tiktok', 'shorts', 'reels']);
  assert.ok(PLATFORMS.every((p) => p.w === 1080 && p.h === 1920));
});

test('une vidéo trop longue ou un texte dans la zone du bas est signalé', () => {
  const shorts = platformOf('shorts')!;
  assert.equal(platformCheck(film(200), shorts)[0]!.level, 'erreur');
  assert.deepEqual(platformCheck(film(20, 0.5), tiktok), []);
  assert.match(platformCheck(film(20, 0.95), tiktok)[0]!.text, /zone du bas/);
  assert.match(platformCheck(film(20, 0.02), tiktok)[0]!.text, /zone du haut/);
  assert.match(platformText(film(20, 0.5), tiktok), /Rien à signaler/);
});

test('un film paysage est signalé pour un réseau vertical', () => {
  const v = fromModel('vide', 'Large', 'paysage');
  addBlock(v, { track: 'video', tag: 'fond', dur: 5, fill: '#000' });
  assert.match(platformCheck(v, tiktok)[0]!.text, /1920×1080/);
});

test('le titre de couverture se coupe aux espaces et finit par … quand il déborde', () => {
  const measure = (t: string) => t.length * 10;
  assert.deepEqual(wrapTitle('un deux trois quatre', 100, 4, measure), ['un deux', 'trois', 'quatre']);
  assert.deepEqual(wrapTitle('un deux trois quatre cinq six', 60, 2, measure), ['un', 'deux…']);
  assert.deepEqual(wrapTitle('   ', 100, 3, measure), []);
});
