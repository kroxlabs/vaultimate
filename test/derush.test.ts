import test from 'node:test';
import assert from 'node:assert/strict';
import { derushOps, derushText, filmTime, isFiller, planDerush, sameSentence } from '../app/src/derush';

const sp = (from: number, to: number) => ({ from, to });

test('retire un long silence en gardant une respiration, jamais un court', () => {
  const p = planDerush(10, [sp(3, 5), sp(7, 7.3)], [], [], []);
  assert.deepEqual(p.removed.map((r) => [r.from, r.to, r.why]), [[3.15, 4.92, 'silence']]);
  assert.deepEqual(p.keep, [sp(0, 3.15), sp(4.92, 10)]);
  assert.equal(p.saved, 1.77);
});

test('retire le silence du début et de la fin', () => {
  const p = planDerush(10, [sp(0, 1.2), sp(9, 10)], [], [], []);
  assert.deepEqual(p.removed.map((r) => [r.from, r.to, r.why]), [[0, 1.12, 'début'], [9.15, 10, 'fin']]);
  assert.deepEqual(p.keep, [sp(1.12, 9.15)]);
});

test('garde la dernière prise quand une phrase est refaite', () => {
  const segs = [
    { start: 0, end: 4, text: "Bonjour à tous, aujourd'hui je vais vous montrer le dérush" },
    { start: 5, end: 9, text: "Bonjour à tous ! Aujourd'hui, je vais vous montrer le dérush." },
    { start: 10, end: 13, text: 'Et ça change tout.' },
  ];
  const p = planDerush(14, [], [], segs, []);
  assert.deepEqual(p.removed.map((r) => [r.from, r.to, r.why]), [[0, 4.92, 'reprise']]);
  assert.match(p.removed[0].note, /dernière prise/);
});

test('détecte un faux départ mais pas deux phrases différentes', () => {
  assert.ok(sameSentence('Alors je', 'Alors je vais vous montrer'));
  assert.ok(!sameSentence('Alors je vais vous montrer', 'Alors je'));
  assert.ok(!sameSentence('On commence par le plan', 'Ensuite on passe au montage final'));
  assert.ok(!sameSentence('Oui', 'Oui'));
});

test('retire les hésitations quand les mots sont horodatés', () => {
  assert.ok(isFiller('Euh') && isFiller('euuuh') && isFiller('hum') && !isFiller('heure') && !isFiller('ah'));
  const words = [{ start: 1, end: 1.4, text: 'euh' }, { start: 1.4, end: 1.9, text: 'bonjour' }, { start: 5, end: 5.05, text: 'euh' }];
  const p = planDerush(8, [], [], [], words);
  assert.deepEqual(p.removed.map((r) => [r.from, r.to, r.why]), [[0.98, 1.42, 'hésitation']]);
  assert.equal(planDerush(8, [], [], [], words, { fillers: false }).removed.length, 0);
});

test('capture d\'écran : seulement ce qui est silencieux ET figé', () => {
  const p = planDerush(40, [sp(10, 20)], [sp(12, 30)], [], [], { mode: 'screen' });
  assert.deepEqual(p.removed.map((r) => [r.from, r.to, r.why]), [[12.15, 19.92, 'gel']]);
  const talk = planDerush(40, [], [sp(12, 30)], [], [], { mode: 'screen' });
  assert.equal(talk.removed.length, 0, 'un écran fixe pendant qu\'on parle reste');
});

test('un petit morceau gardé entre deux coupes est retiré aussi', () => {
  const p = planDerush(20, [sp(2, 5), sp(5.2, 9)], [], [], []);
  assert.equal(p.removed.length, 1, 'il reste 0,43 s entre les deux : du bruit');
  assert.equal(p.removed[0].from, 2.15);
  assert.equal(p.removed[0].to, 8.92);
  assert.match(p.removed[0].note, /bruit/);
  assert.equal(planDerush(20, [sp(2, 5), sp(5.6, 9)], [], [], []).removed.length, 2, '0,83 s entre les deux : c\'est de la parole, on garde');
  assert.ok(p.keep.every((k) => k.to - k.from >= 0.5));
});

test('les coupes sont données du film vers le début, aux bons instants', () => {
  const p = planDerush(30, [sp(5, 8), sp(20, 24)], [], [], []);
  // la source est posée à 2 s du film, lue à partir de 0 : décalage de 2 s
  const ops = derushOps({ start: 2, from: 0, dur: 30, speed: 1 }, p);
  assert.deepEqual(ops, [{ op: 'cut', from: 22.15, to: 25.92 }, { op: 'cut', from: 7.15, to: 9.92 }]);
  // vitesse ×2 : le film avance deux fois moins vite que la source
  assert.equal(filmTime({ start: 0, from: 0, dur: 15, speed: 2 }, 10), 5);
  // un plan qui ne lit que la fin du rush ignore les coupes avant lui
  const late = derushOps({ start: 0, from: 10, dur: 20, speed: 1 }, p);
  assert.deepEqual(late, [{ op: 'cut', from: 10.15, to: 13.92 }]);
});

test('le compte rendu dit combien, pourquoi, et comment revenir en arrière', () => {
  const p = planDerush(10, [sp(3, 5)], [], [], []);
  const t = derushText('rush/a.mp4', p, true);
  assert.match(t, /1 cut\(s\), 1\.77s removed of 10s/);
  assert.match(t, /silence de 2 s/);
  assert.match(t, /undone/);
  assert.match(derushText('rush/a.mp4', p, false), /nothing changed yet/);
});

import { bestTake, verifyPlan, derushText } from '../app/src/derush';
test('meilleure prise : la plus complète, sans hésitation ni trou, au lieu de la dernière', () => {
  const segs = [{ start: 0, end: 4, text: 'bonjour à tous je vous présente le produit' }, { start: 5, end: 8, text: 'bonjour à tous je vous présente le produit' }, { start: 9, end: 11, text: 'bonjour à tous je vous présente' }];
  const w = (a: number, b: number, n: number, filler = 0) => Array.from({ length: n }, (_, i) => ({ start: a + (i * (b - a)) / n, end: a + ((i + 0.8) * (b - a)) / n, text: i < filler ? 'euh' : 'mot' }));
  const takes = [{ seg: segs[0]!, words: w(0, 4, 8) }, { seg: segs[1]!, words: w(5, 8, 8, 3) }, { seg: segs[2]!, words: w(9, 11, 5) }];
  assert.equal(bestTake(takes), 0, 'la première est complète et propre : la plus tardive est tronquée, la deuxième hésite');
  const last = planDerush(12, [], [], segs, [], { pick: 'last' }), best = planDerush(12, [], [], segs.slice(0, 2), [...takes[0]!.words, ...takes[1]!.words], { pick: 'best', fillers: false });
  assert.ok(last.removed.some((r) => r.why === 'reprise' && r.note.includes('dernière')));
  assert.ok(best.removed.some((r) => r.why === 'reprise' && r.from >= 4.9 && r.note.includes('meilleure')), JSON.stringify(best.removed));
});

test('contrôle avant coupe : un retrait qui contient un mot, ou une coupe dans un mot, est signalé', () => {
  const words = [{ start: 1, end: 1.5, text: 'salut' }, { start: 2, end: 2.6, text: 'toi' }];
  const bad = { duration: 6, saved: 1, keep: [], removed: [{ from: 1.2, to: 2.2, why: 'silence' as const, note: '' }] };
  const c = verifyPlan(bad, words);
  assert.ok(c.some((x) => /would remove spoken/.test(x)) && c.some((x) => /inside « salut »/.test(x)), c.join('|'));
  const ok = { ...bad, removed: [{ from: 1.6, to: 1.9, why: 'silence' as const, note: '' }] };
  assert.deepEqual(verifyPlan(ok, words), []);
  assert.match(derushText('a.mp4', ok, false, [], []), /no cut falls inside a word/);
  assert.match(derushText('a.mp4', bad, false, [], c), /CHECK \(3 problem/);
});
