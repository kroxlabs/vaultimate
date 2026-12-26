import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS, helpSource, matching } from '../app/cli/catalog';
import { editorKey, fresh, menuItems, sent, type EditorState } from '../app/cli/editor';
import { createDecoder, type Key } from '../app/cli/keys';
import { KeyInput } from '../app/cli/tty';
import { cursorAt, renderInput, Screen, wrap } from '../app/cli/view';
import { makeTheme, userEcho, visible } from '../app/cli/ui';

const t = makeTheme(false, false);
const key = (name: string, extra: Partial<Key> = {}): Key => ({ name, sequence: name.length === 1 ? name : '', ...extra });
const type = (s: EditorState, text: string): EditorState => [...text].reduce((st, ch) => editorKey(st, key(ch)).s, s);

test('les touches : lettres, flèches, Entrée, Tab, Retour arrière, Ctrl, Alt, Maj+Tab', () => {
  const d = createDecoder();
  assert.deepEqual(d('a').map((k) => k.name), ['a']);
  assert.deepEqual(d('\x1b[A\x1b[B\x1b[C\x1b[D').map((k) => k.name), ['up', 'down', 'right', 'left']);
  assert.deepEqual(d('\x1bOA').map((k) => k.name), ['up']);
  assert.deepEqual(d('\r').map((k) => k.name), ['return']);
  assert.deepEqual(d('\x7f').map((k) => k.name), ['backspace']);
  assert.deepEqual(d('\x1b[3~').map((k) => k.name), ['delete']);
  assert.deepEqual(d('\x1b[H\x1b[F').map((k) => k.name), ['home', 'end']);
  assert.deepEqual(d('\x03').map((k) => [k.name, k.ctrl]), [['c', true]]);
  assert.deepEqual(d('\n').map((k) => [k.name, k.ctrl]), [['newline', true]]);
  assert.deepEqual(d('\x1b[1;5D').map((k) => [k.name, k.ctrl]), [['left', true]]);
  assert.deepEqual(d('\x1b[Z').map((k) => [k.name, k.shift]), [['tab', true]]);
  assert.deepEqual(d('\x1bb').map((k) => [k.name, k.meta]), [['b', true]]);
  assert.deepEqual(d('\x1b\r').map((k) => [k.name, k.meta]), [['newline', true]]);
  assert.deepEqual(d('\x1b[13;2u').map((k) => k.name), ['newline']);
  assert.deepEqual(d('\x1b').map((k) => k.name), ['escape']);
  assert.deepEqual(d('é').map((k) => k.sequence), ['é']);
});

test('une séquence coupée entre deux morceaux est reprise, un collage arrive en un seul événement', () => {
  const d = createDecoder();
  assert.deepEqual(d('\x1b['), []);
  assert.deepEqual(d('A').map((k) => k.name), ['up']);
  const p = d('\x1b[200~ligne 1\r\nligne 2');
  assert.deepEqual(p, []);
  const q = d(' suite\x1b[201~x');
  assert.deepEqual(q.map((k) => [k.name, k.text]), [['paste', 'ligne 1\nligne 2 suite'], ['x', undefined]]);
});

test('l\'éditeur : taper, déplacer, effacer, mots, début et fin de ligne', () => {
  let s = type(fresh(), 'bonjour monde');
  assert.equal(s.text, 'bonjour monde'); assert.equal(s.cursor, 13);
  s = editorKey(s, key('left')).s; s = editorKey(s, key('backspace')).s; assert.equal(s.text, 'bonjour mone');
  s = editorKey(s, key('w', { ctrl: true })).s; assert.equal(s.text, 'bonjour e');
  s = editorKey(s, key('a', { ctrl: true })).s; assert.equal(s.cursor, 0);
  s = editorKey(s, key('delete')).s; assert.equal(s.text, 'onjour e');
  s = editorKey(s, key('e', { ctrl: true })).s; s = editorKey(s, key('u', { ctrl: true })).s; assert.equal(s.text, '');
  s = type(fresh(), 'abc def'); s = editorKey(s, key('left', { ctrl: true })).s; assert.equal(s.cursor, 4);
  s = editorKey(s, key('k', { ctrl: true })).s; assert.equal(s.text, 'abc ');
});

test('plusieurs lignes : \\ puis Entrée, Ctrl+J, Alt+Entrée ; ↑↓ se déplacent dans le texte avant l\'historique', () => {
  let s = type(fresh(), 'a\\');
  s = editorKey(s, key('return')).s; assert.equal(s.text, 'a\n');
  s = type(s, 'b'); s = editorKey(s, key('newline', { ctrl: true })).s; s = type(s, 'c'); assert.equal(s.text, 'a\nb\nc');
  s = editorKey(s, key('up')).s; assert.equal(s.cursor, 3); s = editorKey(s, key('up')).s; assert.equal(s.cursor, 1);
  s = editorKey(s, key('down')).s; assert.equal(s.cursor, 3);
  assert.equal(editorKey(fresh(), key('newline', { meta: true })).s.text, '\n');
  assert.equal(editorKey(fresh(), { name: 'paste', sequence: '', text: 'x\ny' }).s.text, 'x\ny');
  assert.equal(editorKey(type(fresh(), 'ok'), key('return')).action, 'submit');
  assert.equal(editorKey(fresh(), key('return')).action, null, 'un message vide ne part pas');
});

test('l\'historique : ↑ remonte, ↓ redescend jusqu\'au brouillon, sans doublon consécutif', () => {
  let s = fresh(['un', 'deux']); s = type(s, 'brouillon');
  s = editorKey(s, key('up')).s; assert.equal(s.text, 'deux');
  s = editorKey(s, key('up')).s; assert.equal(s.text, 'un');
  s = editorKey(s, key('up')).s; assert.equal(s.text, 'un', 'le plus ancien est une butée');
  s = editorKey(s, key('down')).s; assert.equal(s.text, 'deux');
  s = editorKey(s, key('down')).s; assert.equal(s.text, 'brouillon');
  assert.deepEqual(sent({ ...fresh(['a']), text: 'a' }).history, ['a']);
  assert.deepEqual(sent({ ...fresh(['a']), text: ' b ' }).history, ['a', 'b']);
  assert.equal(sent({ ...fresh(), text: 'x' }).text, '');
});

test('le menu des commandes : s\'ouvre avec /, filtre par nom ou alias, ↑↓, Tab complète, Entrée lance', () => {
  let s = type(fresh(), '/');
  assert.equal(menuItems(s).length, COMMANDS.length);
  s = type(s, 'mode'); assert.deepEqual(menuItems(s).map((c) => c.name), ['modele']);
  assert.deepEqual(menuItems(type(fresh(), '/help')).map((c) => c.name), ['aide'], 'un alias retrouve la commande');
  assert.equal(menuItems(type(fresh(), '/modele x')).length, 0, 'plus de menu dès qu\'il y a un argument');
  assert.equal(menuItems(type(fresh(), 'bonjour')).length, 0);
  s = type(fresh(), '/c'); const first = menuItems(s)[0].name;
  s = editorKey(s, key('down')).s; assert.equal(s.menu, 1); s = editorKey(s, key('up')).s; s = editorKey(s, key('up')).s; assert.equal(s.menu, menuItems(s).length - 1, 'le menu tourne');
  s = type(fresh(), '/mod'); s = editorKey(s, key('tab')).s; assert.equal(s.text, '/modele ', 'une commande à argument garde l\'espace');
  s = type(fresh(), '/ag'); s = editorKey(s, key('tab')).s; assert.equal(s.text, '/agents');
  const run = editorKey(type(fresh(), '/mo'), key('return'));
  assert.equal(run.action, 'submit'); assert.equal(run.s.text, '/modele');
  assert.ok(first);
});

test('? ouvre les raccourcis sur une ligne vide ; Échap efface ou ferme ; Ctrl+C efface puis quitte au second appui ; Ctrl+D quitte', () => {
  let s = editorKey(fresh(), key('?')).s; assert.equal(s.shortcuts, true); assert.equal(s.text, '');
  s = editorKey(s, key('escape')).s; assert.equal(s.shortcuts, false);
  assert.equal(editorKey(type(fresh(), 'a?'), key('b')).s.text, 'a?b', 'un ? au milieu du texte est un ?');
  s = type(fresh(), 'texte'); s = editorKey(s, key('escape')).s; assert.equal(s.text, '');
  s = type(fresh(), 'texte'); s = editorKey(s, key('c', { ctrl: true })).s; assert.equal(s.text, ''); assert.equal(s.armed, false);
  const one = editorKey(fresh(), key('c', { ctrl: true })); assert.equal(one.s.armed, true); assert.equal(one.action, null);
  assert.equal(editorKey(one.s, key('c', { ctrl: true })).action, 'exit');
  assert.equal(editorKey(editorKey(one.s, key('x')).s, key('c', { ctrl: true })).action, null, 'une autre touche désarme');
  assert.equal(editorKey(fresh(), key('d', { ctrl: true })).action, 'exit');
  assert.equal(editorKey(type(fresh(), 'a'), key('d', { ctrl: true })).action, null);
});

test('la vue : deux filets, « > », pied avec l\'aide à gauche et la connexion à droite, jamais plus large que l\'écran', () => {
  const f = renderInput(t, type(fresh(), 'salut'), { width: 60, left: '? pour les raccourcis', right: 'claude-api · modèle' });
  assert.equal(f.lines.length, 4);
  assert.equal(f.lines[0], '─'.repeat(59)); assert.equal(f.lines[1], '> salut'); assert.equal(f.lines[2], '─'.repeat(59));
  assert.match(f.lines[3], /^ {2}\? pour les raccourcis +claude-api · modèle$/);
  assert.deepEqual([f.row, f.col], [1, 7]);
  assert.ok(f.lines.every((l) => visible(l) <= 59));
});

test('la vue : texte long coupé, curseur au bon endroit, lignes multiples, menu et raccourcis à la place du pied', () => {
  const rows = wrap('abcdefghij\nxy', 4);
  assert.deepEqual(rows.map((r) => r.text), ['abcd', 'efgh', 'ij', 'xy']);
  assert.deepEqual(cursorAt(rows, 4), { row: 1, col: 0 });
  assert.deepEqual(cursorAt(rows, 10), { row: 2, col: 2 });
  assert.deepEqual(cursorAt(rows, 11), { row: 3, col: 0 });
  assert.deepEqual(cursorAt(wrap('', 10), 0), { row: 0, col: 0 });
  const long = renderInput(t, type(fresh(), 'x'.repeat(100)), { width: 40, left: '', right: '' });
  assert.ok(long.lines.length > 4); assert.ok(long.lines.every((l) => visible(l) <= 39));
  const m = renderInput(t, type(fresh(), '/mo'), { width: 80, left: 'AIDE', right: '' });
  assert.match(m.lines.join('\n'), /\/modele \[nom\[:modèle\]\] +choisir la connexion/); assert.doesNotMatch(m.lines.join('\n'), /AIDE/);
  const sc = renderInput(t, editorKey(fresh(), key('?')).s, { width: 80, left: 'AIDE', right: '' }).lines.join('\n');
  assert.match(sc, /commandes[\s\S]*historique/); assert.match(sc, /nouvelle ligne/); assert.doesNotMatch(sc, /AIDE/);
  const n = renderInput(t, fresh(), { width: 80, left: 'AIDE', right: '', notice: 'Ctrl+C encore pour quitter' }).lines.at(-1)!;
  assert.match(n, /Ctrl\+C encore pour quitter/);
});

test('l\'écran se redessine sur place : remonte, efface vers le bas, réécrit, replace le curseur', () => {
  let out = ''; const sc = new Screen((s) => { out += s; });
  sc.draw({ lines: ['a', 'b', 'c'], row: 1, col: 3 });
  assert.equal(out, 'a\nb\nc\x1b[1A\x1b[4G');
  out = ''; sc.draw({ lines: ['a', 'b'], row: 0, col: 2 });
  assert.equal(out, '\x1b[1A\r\x1b[Ja\nb\x1b[1A\x1b[3G');
  out = ''; sc.erase(); assert.equal(out, '\r\x1b[J'); out = ''; sc.erase(); assert.equal(out, '', 'rien à effacer deux fois');
});

test('la pile de touches : le dernier preneur reçoit, le précédent reprend quand il rend la main', () => {
  let handler: (c: Buffer | string) => void = () => {}; let raw: boolean | null = null; let wrote = '';
  const keys = new KeyInput({ setRawMode: (b) => { raw = b; }, resume: () => {}, pause: () => {}, on: (_e, f) => { handler = f; }, off: () => {} }, { write: (s) => { wrote += s; } });
  keys.start(); assert.equal(raw, true); assert.match(wrote, /\x1b\[\?2004h/);
  const got: string[] = [];
  const offA = keys.push((k) => got.push(`A:${k.name}`));
  handler('x');
  const offB = keys.push((k) => got.push(`B:${k.name}`));
  handler('y'); offB(); handler('z'); offA(); handler('w');
  assert.deepEqual(got, ['A:x', 'B:y', 'A:z']);
  keys.stop(); assert.equal(raw, false); assert.match(wrote, /\x1b\[\?2004l/);
});

test('le message envoyé reste dans l\'historique de l\'écran, pleine largeur, avec « > »', () => {
  const e = userEcho(t, 'bonjour\nsuite', 30).split('\n');
  assert.equal(e[0], '> bonjour'.padEnd(29)); assert.equal(e[1], '  suite'.padEnd(29));
  assert.match(userEcho(makeTheme(true, true), 'x', 20), /\x1b\[48;2;22;22;27m/);
});

test('l\'aide et le menu viennent de la même liste', () => {
  const h = helpSource();
  for (const c of COMMANDS) assert.ok(h.includes(`/${c.name}`), c.name);
  assert.ok(matching('').length === COMMANDS.length && matching('zzz').length === 0);
  assert.equal(new Set(COMMANDS.map((c) => c.name)).size, COMMANDS.length);
});

import { colorOf, logoRows, LOGO_COLS, LOGO_ROWS, STILL, to256 } from '../app/cli/logo';
import { introStates, playIntro, wantsIntro } from '../app/cli/intro';
import { banner, shimmer } from '../app/cli/ui';

test('le logo : un hexagone de 20 × 12 cases, trois faces, symétrique en forme, sans couleur = blocs', () => {
  const rows = logoRows(STILL, 'plain');
  assert.equal(rows.length, LOGO_ROWS); assert.ok(rows.every((r) => [...r].length === LOGO_COLS));
  assert.match(rows[0], /^ +[▄█]+ +$/); assert.match(rows[5], /^█{20}$/);
  assert.equal(rows[0].trim().length < rows[5].trim().length, true, 'plus étroit en haut qu\'au milieu');
  const mirrored = rows.map((r) => [...r].map((c) => (c === ' ' ? 0 : 1)).join(''));
  assert.ok(mirrored.every((m) => m === [...m].reverse().join('')), 'la silhouette est symétrique');
  const c = logoRows(STILL, 'truecolor').join('');
  assert.match(c, /38;2;244;244;245/); assert.match(c, /38;2;161;161;170/); assert.match(c, /82;82;91/);
  assert.match(logoRows(STILL, '256').join(''), /38;5;\d+/); assert.doesNotMatch(logoRows(STILL, '256').join(''), /;2;\d+;\d+;\d+m/);
});

test('le logo : apparition face par face et reflet ambre', () => {
  const dessus = { face: 'top', diag: 0.5 } as const; const droite = { face: 'right', diag: 0.5 } as const;
  assert.equal(colorOf(null, STILL), null);
  assert.equal(colorOf(dessus, { reveal: 0, glint: null }), null);
  assert.notEqual(colorOf(dessus, { reveal: 0.2, glint: null }), null);
  assert.equal(colorOf(droite, { reveal: 0.5, glint: null }), null, 'la face droite vient en dernier');
  assert.deepEqual(colorOf(droite, STILL), [82, 82, 91]);
  const lit = colorOf(dessus, { reveal: 1, glint: 0.5 })!; const off = colorOf(dessus, { reveal: 1, glint: 0.9 })!;
  assert.ok(lit[2] < off[2], 'le reflet tire vers l\'ambre (moins de bleu)'); assert.deepEqual(off, [244, 244, 245]);
  assert.equal(colorOf({ face: 'edge', diag: 0.5 }, { reveal: 1, glint: 0.5 })![0], 24, 'les arêtes ne brillent pas');
  assert.ok(to256([245, 177, 76]) >= 16 && to256([5, 5, 7]) >= 16 && to256([161, 161, 170]) >= 232);
});

test('le bandeau : logo à gauche, texte à droite, cadre régulier ; compact quand le terminal est étroit', () => {
  const t0 = makeTheme(false, false);
  for (const w of [64, 80, 100, 160]) {
    const lines = banner(t0, { version: '0.0.69', connection: 'claude · sonnet', width: w, cwd: 'C:\\dossier' }).split('\n');
    assert.equal(lines.length, LOGO_ROWS + 2); assert.equal(new Set(lines.map(visible)).size, 1, `largeur ${w}`);
    assert.match(lines[3], /Vaultimate +0\.0\.69/); assert.match(lines[6], /● claude · sonnet/); assert.match(lines[12], /K by Krox Labs/);
    assert.match(lines[1], /[▄█]/, 'le logo est là');
  }
  for (const w of [30, 44, 59]) { const l = banner(t0, { version: '0.0.69', connection: '', width: w }).split('\n'); assert.equal(new Set(l.map(visible)).size, 1); assert.doesNotMatch(l.join(''), /[▄█▀]/); assert.match(l.join('\n'), /aucune connexion/); }
});

test('l\'ouverture : le coffre se monte puis un reflet passe, l\'image finale est immobile, le curseur revient', async () => {
  const st = introStates();
  assert.ok(st[0].reveal < 0.2 && st[0].glint === null); assert.equal(st.at(-1)!.glint! > 1, true);
  let out = ''; const waits: number[] = [];
  await playIntro(makeTheme(true, true), { version: '0.0.69', connection: 'x', width: 80 }, (s) => { out += s; }, async (ms) => { waits.push(ms); });
  assert.equal(waits.length, st.length); assert.ok(waits.reduce((a, b) => a + b, 0) < 1500, 'moins de 1,5 s');
  assert.match(out, /^\x1b\[\?25l/); assert.match(out, /\x1b\[\?25h$/);
  assert.ok((out.match(/\x1b\[14A/g) ?? []).length >= st.length, 'chaque image redessine le bandeau sur place');
  const last = out.slice(out.lastIndexOf('\x1b[14A'));
  assert.doesNotMatch(last, /38;2;24[0-9];1[7-9][0-9];[0-9]{2}m/, 'l\'image finale n\'a plus de reflet ambre');
  const th = makeTheme(true, true);
  assert.equal(wantsIntro(th, {}, true), true); assert.equal(wantsIntro(th, { VAULTIMATE_SANS_ANIMATION: '1' }, true), false);
  assert.equal(wantsIntro(th, { CI: 'true' }, true), false); assert.equal(wantsIntro(th, {}, false), false); assert.equal(wantsIntro(makeTheme(false, false), {}, true), false);
});

test('l\'indicateur : un reflet ambre de trois lettres traverse le texte', () => {
  const th = makeTheme(true, true);
  const s = shimmer(th, 'Réflexion…', 4);
  assert.equal(s.replace(/\x1b\[[0-9;]*m/g, ''), 'Réflexion…');
  assert.equal((s.match(/38;2;245;177;76/g) ?? []).length, 3);
  assert.notEqual(shimmer(th, 'Réflexion…', 5), s, 'le reflet avance');
  assert.equal((shimmer(th, 'Réflexion…', 0).match(/38;2;245;177;76/g) ?? []).length <= 3, true);
  assert.equal(shimmer(makeTheme(false, false), 'abc', 1), 'abc');
});
