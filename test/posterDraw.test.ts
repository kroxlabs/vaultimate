import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromTemplate, layer, TEMPLATES, type Poster } from '../app/src/poster';
import { renderPosterCanvas } from '../app/src/posterDraw';
import { drawLayer, textHeight } from '../app/src/studioDraw';
import type { PLayer } from '../app/src/poster';

/** Faux contexte de dessin : note chaque appel et chaque propriété posée, dans l'ordre. Deux dessins qui
 *  produisent la même suite d'appels donnent la même image, octet pour octet. */
function recorder(): { ctx: CanvasRenderingContext2D; log: string[] } {
  const log: string[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(t, key: string) {
      if (key === 'measureText') return (s: string) => { log.push(`measureText ${s}`); return { width: s.length * 10 }; };
      if (key in t) return t[key];
      return (...a: unknown[]) => { log.push(`${key}(${a.map((x) => JSON.stringify(x)).join(',')})`); };
    },
    set(t, key: string, v) { t[key] = v; log.push(`${key}=${JSON.stringify(v)}`); return true; },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, log };
}
(globalThis as unknown as { document: unknown }).document = { createElement: () => ({ getContext: () => recorder().ctx }) };

/** Copie figée de l'ancien `render` de posterCtl.ts (avant l'extraction) : la référence de la comparaison. */
function renderAvant(ctx: CanvasRenderingContext2D, p: { bg: string; layers: PLayer[] }, w: number, h: number, k: number): void {
  ctx.fillStyle = p.bg; ctx.fillRect(0, 0, w, h);
  for (const l of p.layers) {
    const box = l.type === 'text' ? { ...l, h: textHeight(l, 1) } : l;
    drawLayer(ctx, box, k, { alpha: l.opacity, dx: 0, dy: 0, scale: 1, chars: 1 }, { x: l.x * k, y: l.y * k });
  }
}

const posters = (): Poster[] => {
  const all = TEMPLATES.map((t, i) => fromTemplate(t, 1080, 1350, `T${i}`, i + 1));
  all[1].layers.push(layer({ type: 'image', tag: 'photo', src: 'img/x.png', x: 0, y: 0, w: 400, h: 300, fit: 'cover' }, 9));
  all[2].layers.push(layer({ type: 'text', tag: 'long', text: 'Un texte très long qui doit passer à la ligne plusieurs fois\nsur deux paragraphes', x: 50, y: 900, w: 300, size: 40, opacity: 0.5 }, 9));
  return all;
};

test('Affiche : le dessin extrait fait exactement les mêmes appels que l’ancien', () => {
  for (const p of posters()) for (const k of [1, 0.5, 2]) {
    const a = recorder(), b = recorder();
    renderAvant(a.ctx, p, p.w * k, p.h * k, k);
    renderPosterCanvas(b.ctx, p, p.w * k, p.h * k, k);
    assert.ok(a.log.length >= 2);
    assert.deepEqual(b.log, a.log, `${p.name} x${k}`);
  }
});

test('Affiche : le dessin signale chaque image à charger, sans changer le dessin', () => {
  const p = posters()[1]; const wanted: string[] = [];
  const a = recorder(), b = recorder();
  renderPosterCanvas(a.ctx, p, 100, 100, 1);
  renderPosterCanvas(b.ctx, p, 100, 100, 1, (s) => wanted.push(s));
  assert.deepEqual(wanted, ['img/x.png']);
  assert.deepEqual(b.log, a.log);
});

import { planView, viewCaption } from '../app/src/posterView';
import { posterTool } from '../app/src/poster';

test('poster_view : géométrie, zoom et refus', () => {
  const list = posters(); const id = list[1].id;
  const full = planView(list, { id }) as Exclude<ReturnType<typeof planView>, string>;
  assert.equal(full.outH, 1024); assert.equal(full.outW, Math.round(1080 * 1024 / 1350));
  const z = planView(list, { id, zoom: { x: 0, y: 0.5, w: 1, h: 0.25 }, max: 512 }) as Exclude<ReturnType<typeof planView>, string>;
  assert.equal(z.outW, 512); assert.equal(z.offY, 675); assert.equal(Math.round(z.outH), Math.round(1350 * 0.25 * 512 / 1080));
  for (const bad of [{ id: 'nope' }, { id, max: 100 }, { id, max: 5000 }, { id, which: 'pending' }, { id, which: 'x' }, { id, zoom: { x: 0.9, y: 0, w: 0.5, h: 1 } }, { id, zoom: { x: 0 } }])
    assert.equal(typeof planView(list, bad), 'string', JSON.stringify(bad));
});

test('poster_view : la vue montre la proposition sans toucher à l’affiche', () => {
  const list = posters(); const p = list[1]; const before = JSON.stringify(list);
  posterTool(list, 'poster_propose', { id: p.id, tag: 'titre', changes: { text: 'Neuf' } }, 'agent', 5);
  const v = planView(list, { id: p.id, which: 'pending' }) as Exclude<ReturnType<typeof planView>, string>;
  assert.ok(viewCaption(v, 'Studio/rendus/a.png').includes('"Neuf"'));
  assert.ok(viewCaption(v, 'Studio/rendus/a.png').includes('Studio/rendus/a.png'));
  const cur = planView(list, { id: p.id }) as Exclude<ReturnType<typeof planView>, string>;
  assert.ok(!viewCaption(cur).includes('"Neuf"'));
  list[1].pending = undefined; delete list[1].pending;
  assert.equal(JSON.stringify(list), before);
});
