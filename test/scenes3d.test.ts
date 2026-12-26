import test from 'node:test';
import assert from 'node:assert/strict';
import { lazyScene } from '../app/src/scenes3d';

interface Fake { set(v: string): void; focus(v: string): void; dispose(): void }
const later = <T>(): { promise: Promise<T>; resolve: (v: T) => void } => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => (resolve = r)); return { promise, resolve }; };
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 5));
const recorder = (log: string[]): Fake => ({ set: (v) => log.push(`set:${v}`), focus: (v) => log.push(`focus:${v}`), dispose: () => log.push('dispose') });

test('scène 3D à la demande : les appels faits avant l\'arrivée du code sont rejoués dans l\'ordre', async () => {
  const log: string[] = [], code = later<Fake>(), scene = lazyScene<Fake>(() => code.promise, () => undefined);
  scene.set('a'); scene.focus('x'); scene.set('b');
  assert.deepEqual(log, []);
  code.resolve(recorder(log)); await settle();
  assert.deepEqual(log, ['set:a', 'focus:x', 'set:b']);
});

test('scène 3D à la demande : deux appels de suite à la même méthode, seul le dernier est rejoué', async () => {
  const log: string[] = [], code = later<Fake>(), scene = lazyScene<Fake>(() => code.promise, () => undefined);
  scene.set('a'); scene.set('b'); scene.set('c');
  code.resolve(recorder(log)); await settle();
  assert.deepEqual(log, ['set:c']);
});

test('scène 3D à la demande : une fois le code arrivé, les appels passent directement', async () => {
  const log: string[] = [], scene = lazyScene<Fake>(() => Promise.resolve(recorder(log)), () => undefined);
  await settle();
  scene.set('a'); scene.focus('b');
  assert.deepEqual(log, ['set:a', 'focus:b']);
});

test('scène 3D à la demande : fermée avant l\'arrivée du code, la scène est détruite dès qu\'elle arrive et rien n\'est rejoué', async () => {
  const log: string[] = [], code = later<Fake>(), scene = lazyScene<Fake>(() => code.promise, () => undefined);
  scene.set('a'); scene.dispose();
  code.resolve(recorder(log)); await settle();
  assert.deepEqual(log, ['dispose']);
});

test('scène 3D à la demande : un chargement qui échoue est signalé, sans planter les appels suivants', async () => {
  const failures: unknown[] = [], scene = lazyScene<Fake>(() => Promise.reject(new Error('hors ligne')), (e) => failures.push(e));
  scene.set('a'); await settle();
  assert.equal(failures.length, 1); assert.match(String(failures[0]), /hors ligne/);
  assert.doesNotThrow(() => { scene.set('b'); scene.dispose(); });
});

test('scène 3D à la demande : une méthode absente de la scène est ignorée', async () => {
  const log: string[] = [], scene = lazyScene<Fake & { extra?: () => void }>(() => Promise.resolve(recorder(log)), () => undefined);
  await settle();
  assert.doesNotThrow(() => (scene as unknown as { inconnue(): void }).inconnue());
  assert.deepEqual(log, []);
});
