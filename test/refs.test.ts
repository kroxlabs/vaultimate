import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addRef, emptyLibrary, libraryText, parseLibrary, removeRef, saveStyle, serializeLibrary, styleStats } from '../app/src/refs';
import { refsHtml } from '../app/src/refsCtl';
import type { RefSheet } from '../app/src/reference';
import { REF_TOOLS, VIDEO_TOOLS } from '../app/src/video';

const sheet = (path: string, duration: number, avgS: number, bpm: number): RefSheet => ({
  path, duration, width: 1080, height: 1920, fps: 30, audio: true, cuts: [], shots: 1, minS: avgS, maxS: avgS, avgS, cutsPer10s: 2, firstCutS: null,
  firstSoundS: 0, lufs: -14, lra: 4, peak: -1, silentShare: 0, longestSilence: 0, t: 1, tempo: { bpm, confidence: 0.8, first_beat: 0 },
});

test('références : fichier, image et lien ; une seconde fois complète sans doublon', () => {
  const l = emptyLibrary(), media = ['medias/references/a.mp4', 'medias/references/b.png', 'medias/references/c.mp3'];
  assert.equal(addRef(l, { path: 'medias/references/a.mp4' }, 'Vous', 1, media).item?.kind, 'video');
  assert.equal(addRef(l, { path: 'medias/references/b.png' }, 'Vous', 2, media).item?.kind, 'image');
  assert.equal(addRef(l, { url: 'https://vm.tiktok.com/x/', note: 'rythme' }, 'Vous', 3, media).item?.kind, 'link');
  addRef(l, { url: 'https://vm.tiktok.com/x/', observation: 'plans longs' }, 'Claude', 4, media);
  assert.equal(l.items.length, 3);
  assert.deepEqual([l.items[0].note, l.items[0].seen, l.items[0].by], ['rythme', 'plans longs', 'Vous']);
  for (const bad of [{ url: 'javascript:alert(1)' }, { path: 'medias/references/c.mp3' }, { path: 'ailleurs.mp4' }, {}]) assert.equal(addRef(l, bad, 'x', 5, media).isError, true, JSON.stringify(bad));
  assert.equal(l.items.length, 3);
});

test('styles : médianes des vidéos mesurées ; retirer une référence la retire du style', () => {
  const l = emptyLibrary();
  for (const n of ['a', 'b', 'c']) addRef(l, { path: `medias/references/${n}.mp4` }, 'Vous', n.charCodeAt(0), null);
  assert.equal(saveStyle(l, { name: 'Pub Apple', refs: ['inconnue'] }, 'IA', 1).isError, true);
  assert.equal(saveStyle(l, { name: 'Pub Apple', refs: l.items.map((i) => i.id), recipe: 'un objet par plan' }, 'IA', 1).isError, false);
  saveStyle(l, { name: 'pub apple', recipe: 'un seul objet par plan' }, 'IA', 2);
  assert.equal(l.styles.length, 1);
  assert.equal(l.styles[0].refs.length, 3);
  const sheets = [sheet('medias/references/a.mp4', 20, 2, 80), sheet('medias/references/b.mp4', 40, 4, 90)];
  const st = styleStats(l, l.styles[0], sheets);
  assert.deepEqual([st.measured, st.videos, st.duration, st.shot, st.bpm], [2, 3, 30, 3, 85]);
  assert.match(libraryText(l, sheets, 'PUB APPLE').text, /un seul objet par plan/);
  assert.equal(libraryText(l, sheets, 'autre').isError, true);
  assert.equal(removeRef(l, l.items[0].id), true);
  assert.equal(l.styles[0].refs.length, 2);
});

test('bibliothèque : relue à l’identique, et un fichier abîmé n’est jamais pris pour vide', () => {
  const l = emptyLibrary();
  addRef(l, { url: 'https://exemple.fr/pub' }, 'Vous', 1, null);
  saveStyle(l, { name: 'edit', refs: [l.items[0].id] }, 'IA', 2);
  assert.deepEqual(parseLibrary(serializeLibrary(l)), l);
  assert.deepEqual(parseLibrary(null), emptyLibrary());
  assert.throws(() => parseLibrary('{oups'));
});

test('écran : le texte déposé est échappé ; les quatre outils sont déclarés', () => {
  const l = emptyLibrary();
  addRef(l, { url: 'https://exemple.fr/a', title: '<img src=x>', note: '</textarea><b>' }, 'Vous', 1, null);
  const html = refsHtml({ lib: l, sheets: [], picked: new Set(), url: '', note: '', name: '', busy: '', error: '', confirm: '', desktop: true });
  assert.ok(!html.includes('<img src=x>') && !html.includes('</textarea><b>'));
  const defs = (JSON.parse(readFileSync('app/tools.json', 'utf8')) as { name: string }[]).map((t) => t.name);
  for (const t of REF_TOOLS) assert.ok(defs.includes(t) && VIDEO_TOOLS.includes(t), t);
});
