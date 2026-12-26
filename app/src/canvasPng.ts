/** Un canevas en PNG (base64, sans l'en-tête data:), sans bloquer l'écran pendant l'encodage : l'image est capturée tout de suite,
 *  le canevas peut donc être redessiné aussitôt après l'appel (c'est ce qui permet d'enchaîner les images d'une scène 3D). */
export function canvasPng(c: HTMLCanvasElement): Promise<string> {
  return new Promise((ok, ko) => {
    try {
      c.toBlob((b) => {
        if (!b) { ko(new Error('image PNG impossible')); return; }
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(',')[1] ?? '');
        r.onerror = () => ko(new Error('lecture de l\'image impossible'));
        r.readAsDataURL(b);
      }, 'image/png');
    } catch (e) { ko(e instanceof Error ? e : new Error(String(e))); }
  });
}
/** Un canevas en octets PNG, sans passer par du texte : c'est ce qui part tel quel vers le disque. Même remarque : le canevas peut être redessiné aussitôt. */
export function canvasPngBytes(c: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((ok, ko) => {
    try { c.toBlob((b) => { if (!b) ko(new Error('image PNG impossible')); else b.arrayBuffer().then(ok, ko); }, 'image/png'); }
    catch (e) { ko(e instanceof Error ? e : new Error(String(e))); }
  });
}
/** Exécute `n` tâches en gardant au plus `width` en cours à la fois ; s'arrête à la première erreur. */
export async function pool(n: number, width: number, task: (i: number) => Promise<void>, between?: (done: number) => Promise<void> | void): Promise<void> {
  const running = new Set<Promise<void>>(); let failed: unknown = null, done = 0;
  for (let i = 0; i < n && failed === null; i++) {
    const p: Promise<void> = task(i).then(() => { done++; }, (e) => { failed = e ?? new Error('échec'); }).then(() => { running.delete(p); });
    running.add(p);
    if (running.size >= width) await Promise.race(running);
    if (between) await between(done);
  }
  await Promise.all(running);
  if (failed !== null) throw failed instanceof Error ? failed : new Error(String(failed));
}
