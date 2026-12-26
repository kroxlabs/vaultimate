import test from 'node:test';
import assert from 'node:assert/strict';
import { createBusy, type BusyState } from '../app/src/busy';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const T = { show: 50, long: 1000, done: 100, gesture: 5000, noteOk: 60 };
const rig = () => {
  const states: BusyState[] = [], buttons: boolean[] = [];
  const b = createBusy({ state: (s) => states.push(s), button: (_e, on) => buttons.push(on) }, T);
  return { b, states, buttons };
};

test('chargement puis succès, bouton occupé pendant l’attente', async () => {
  const { b, states, buttons } = rig();
  b.click({});
  await b.track(async () => { await wait(400); return 1; })('x');
  assert.deepEqual(states, ['load', 'ok']); assert.deepEqual(buttons, [true, false]);
  await wait(400); assert.equal(states.at(-1), 'idle');
});

test('échec annoncé même si bref ; appel rapide silencieux ; appel de fond jamais montré', async () => {
  const { b, states } = rig();
  await b.track(async () => { await wait(150); })('fond');
  assert.deepEqual(states, []);
  b.click(null);
  await b.track(async () => 1)('vite'); assert.deepEqual(states, ['idle']);
  await assert.rejects(b.track(async () => { throw new Error('non'); })('rate'));
  assert.equal(states.at(-1), 'fail');
});

test('attente longue : on le dit', async () => {
  const { b, states } = rig();
  b.click(null);
  await b.track(async () => { await wait(2500); })('long');
  assert.deepEqual(states, ['load', 'long', 'ok']);
});

test('un travail long en plusieurs appels reste montré de bout en bout', async () => {
  const { b, states } = rig();
  await b.work(async () => { await wait(200); await wait(200); });
  assert.deepEqual(states, ['load', 'ok']);
  await assert.rejects(b.work(async () => { throw new Error('x'); }));
  assert.equal(states[states.length - 1], 'fail');
});
