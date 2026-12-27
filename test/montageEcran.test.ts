import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/** L'écran de montage a été allégé : chaque geste doit rester accessible, à l'écran ET pris en charge. */
test('montage : rien n’a été retiré en rangeant l’écran', () => {
  const s = readFileSync('app/src/videoCtl.ts', 'utf8'), click = s.slice(s.indexOf('private onClick('), s.indexOf('private copy()'));
  for (const act of ['tab', 'folder', 'ver-save', 'ver-restore', 'pick-on', 'slides', 'fx', 'save-model', 'drop-model', 'cutting', 'range-cut', 'range-keep', 'range-mark', 'cite-mark', 'import', 'model', 'view3d', 'media', 'add-text', 'follow', 'format', 'derush', 'replace', 'cite', 'film-set', 'export-menu', 'props-off', 'cut-back', 'home'])
    assert.ok(click.includes(`'${act}'`), `geste perdu : ${act}`);
  for (const act of ['play', 'undo', 'redo', 'split', 'copy', 'paste', 'dup', 'del']) { assert.ok(s.includes(`ib('${act}'`), `bouton perdu : ${act}`); assert.ok(click.includes(`'${act}'`)); }
  for (const act of ['export', 'export-draft', 'export-max', 'cancel']) assert.ok(s.includes(`data-vd="${act}"`), `export perdu : ${act}`);
  for (const t of ['media', 'text', 'anims', 'models', 'versions', 'rendus']) assert.ok(s.includes(`['${t}', '`), `panneau perdu : ${t}`);
});
