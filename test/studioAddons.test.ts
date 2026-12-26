import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addonsHtml, sheetHtml, hostOf, mb, type Manifest } from '../app/src/studioAddonsView';
import { kindOf } from '../app/src/rights';
import { STUDIO_JOURNAL_TOOLS } from '../app/src/studioJournal';

const m = (kind: string, extra: Partial<Manifest> = {}): Manifest => ({ v: 1, id: 'x', name: '<b>Pluie</b>', version: '1.0', kind, license: { id: 'CC0-1.0' }, source: { url: 'https://freesound.org/s/1' }, files: [{ path: 'a.wav', url: 'https://cdn.freesound.org/a.wav', sha256: 'a'.repeat(64), bytes: 2_500_000 }], ...extra });

test('Outils : la fiche montre source, licence, taille, empreinte et échappe le texte', () => {
  const h = sheetHtml(m('bruitage'));
  assert.match(h, /freesound\.org/); assert.match(h, /CC0-1\.0/); assert.match(h, /2\.5 Mo/); assert.match(h, /aaaaaaaaaaaaaaaa…/);
  assert.match(h, /Données seulement/);
  const t = sheetHtml(m('outil', { run: { cmd: 'bin/w.exe', args: ['{args}'] }, access: { read: ['rush'], write: ['sons/voix'] } }));
  assert.match(t, /Contient du code/); assert.match(t, /bin\/w\.exe/); assert.match(t, /sons\/voix/);
  const page = addonsHtml({ installed: [], proposals: [{ manifest: m('bruitage'), by: 'claude', at: 0 }], open: '', msg: '', error: '', busy: false });
  assert.ok(!page.includes('<b>Pluie</b>') && page.includes('&lt;b&gt;Pluie'), 'nom échappé');
  assert.match(page, /data-ad="install"/);
  assert.equal(hostOf('https://a.b/c?d'), 'a.b'); assert.equal(mb(1_500_000_000), '1.50 Go');
});

test('Outils : déclarés, droits cohérents et journalisés', () => {
  const defs = JSON.parse(readFileSync('app/tools.json', 'utf8')) as { name: string; annotations: { readOnlyHint: boolean } }[];
  for (const n of ['addon_list', 'addon_propose', 'tool_run']) {
    const d = defs.find((x) => x.name === n); assert.ok(d, n);
    assert.equal(d!.annotations.readOnlyHint, kindOf(n) === 'read', n);
    assert.ok(STUDIO_JOURNAL_TOOLS.includes(n), `${n} journalisé`);
  }
  assert.equal(kindOf('addon_propose'), 'propose'); assert.equal(kindOf('tool_run'), 'write');
  assert.equal(defs.filter((x) => x.name === 'addon_install').length, 0, 'installer reste une action humaine, pas un outil d’IA');
});

import { elementsView } from '../app/src/toolsViews';
import { elementsBlank, allElements } from '../app/src/elements';
import { blank as mktBlank, view2d as mktView } from '../app/src/plugins/marketing';

test('Éléments : liste et rendu seulement, aucun code montré', () => {
  const st = elementsBlank(); st.sel = allElements(st)[0]!.id;
  const h = elementsView(st, '');
  assert.ok(!/JSON|<textarea|<pre class="out"|data-el-copy|data-el-form/.test(h), 'pas de JSON ni de formulaire de code');
  assert.match(h, /el-pv/, 'le rendu est montré');
});

test('Contenus : plus de champ idée ni demande, les consignes passent par le chat', () => {
  const h = mktView(mktBlank(), { space: 'x', now: Date.now(), agents: [], mode: '2d' } as never);
  assert.ok(!/name="hook" maxlength="220"|name="text" maxlength="600"/.test(h), 'champs retirés');
  assert.match(h, /dans le chat/);
  assert.equal(kindOf('consignes_read'), 'read'); assert.equal(kindOf('consignes_set'), 'propose');
  assert.ok(STUDIO_JOURNAL_TOOLS.includes('consignes_set'));
});

import { setSound, soundPanel } from '../app/src/videoCtl';
import { fromModel } from '../app/src/video';

test('Son du film : réglages en mots simples, mêmes valeurs que pour l’IA', () => {
  const v = { id: 'f', name: 'F', w: 1080, h: 1920, blocks: [] } as unknown as ReturnType<typeof fromModel> & object;
  const film = v as unknown as Parameters<typeof setSound>[0];
  setSound(film, 'snd-loud', { value: '-14' }); assert.deepEqual(film.loudness, { lufs: -14, peak: -1 });
  assert.match(soundPanel(film), /Réseaux sociaux/);
  setSound(film, 'snd-loud', { value: '' }); assert.equal(film.loudness, undefined);
  setSound(film, 'snd-duck', { value: '', checked: true }); assert.equal(film.duck, true);
  setSound(film, 'snd-voice', { value: 'voix' }); assert.equal(film.ducking!.depth, 9);
  setSound(film, 'snd-depth', { value: '15' }); assert.equal(film.ducking!.depth, 15);
  setSound(film, 'snd-voice', { value: '' }); assert.equal(film.ducking, undefined);
  assert.ok(!/LUFS|ducking|JSON/.test(soundPanel(film)), 'aucun jargon');
});
