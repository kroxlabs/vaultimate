/** Les scènes 3D se chargent à la demande : la bibliothèque three.js pèse un tiers de l'application et ne sert qu'aux vues 3D.
 *  Ce fichier ne l'importe jamais (types seulement) : chaque fonction ci-dessous a la signature de la scène qu'elle ouvre,
 *  rend tout de suite un objet utilisable, et rejoue ses appels quand le code de la scène est arrivé. */
import type { Handle3, Graph3 } from './kit3d';
import type { FeatScene } from './featuresScene';
import type { FNode } from './features';
import type { Scene3d } from './schemaScene';
import type { SHandle, SGraph } from './plugins/pkScene';
import type { Scene3 } from './kit';
import type { MktState } from './plugins/marketing';

export const NO_3D = 'La 3D n\'est pas disponible sur cet appareil (WebGL).';

type Call = [method: string, args: unknown[]];
const callOn = (target: object, [method, args]: Call): void => { (target as Record<string, (...a: unknown[]) => unknown>)[method]?.(...args); };

/** Un objet qui prend les appels tout de suite et les confie à la vraie scène dès qu'elle existe.
 *  Deux appels de suite à la même méthode : seul le dernier compte (un `set` périmé ne vaut pas la peine d'être rejoué). */
export function lazyScene<S extends object>(load: () => Promise<S>, onFail: (e: unknown) => void): S {
  let real: S | null = null, disposed = false;
  const waiting: Call[] = [];
  load().then((scene) => {
    if (disposed) { callOn(scene, ['dispose', []]); return; }
    real = scene;
    for (const c of waiting.splice(0)) callOn(scene, c);
  }).catch(onFail);
  return new Proxy({} as S, {
    get: (_target, method) => (...args: unknown[]): void => {
      if (typeof method !== 'string') return;
      if (method === 'dispose') { disposed = true; waiting.length = 0; if (real) callOn(real, [method, args]); return; }
      if (real) { callOn(real, [method, args]); return; }
      const last = waiting[waiting.length - 1];
      if (last?.[0] === method) last[1] = args; else waiting.push([method, args]);
    },
  });
}
const noWebGl = (host: HTMLElement) => (e: unknown): void => { console.error(e); host.textContent = NO_3D; };

export const mount3 = (host: HTMLElement, g: Graph3, onPick: (id: string) => void): Handle3 =>
  lazyScene(() => import('./kit3d').then((m) => m.mount3(host, g, onPick)), noWebGl(host));
export const mountFeatures = (host: HTMLElement, root: FNode, onSelect: (path: string) => void, startPath = ''): FeatScene =>
  lazyScene(() => import('./featuresScene').then((m) => m.mountFeatures(host, root, onSelect, startPath)), noWebGl(host));
export const mount3d = (host: HTMLElement, onSelect: (sel: string | null) => void): Scene3d =>
  lazyScene(() => import('./schemaScene').then((m) => m.mount3d(host, onSelect)), noWebGl(host));
export const mountMarketing = (host: HTMLElement, s0: MktState, act: (action: string, arg: string) => void): Scene3 =>
  lazyScene(() => import('./plugins/marketingScene').then((m) => m.mountMarketing(host, s0, act)), noWebGl(host));
export const mountScene = (host: HTMLElement, g0: SGraph, onPick: (id: string) => void, getSel: () => string, padRight = 0): SHandle =>
  lazyScene(() => import('./plugins/pkScene').then((m) => m.mountScene(host, g0, onPick, getSel, padRight)), noWebGl(host));
