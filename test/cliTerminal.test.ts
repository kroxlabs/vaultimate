import test from 'node:test';
import assert from 'node:assert/strict';
import { KeyInput, runTty, type TtyDeps } from '../app/cli/tty';
import { makeTheme } from '../app/cli/ui';
import { VTerm } from './vterm';

const tick = async (n = 6): Promise<void> => { for (let i = 0; i < n; i++) await new Promise((r) => { setImmediate(r); }); };
const KEY = { enter: '\r', esc: '\x1b', up: '\x1b[A', down: '\x1b[B', back: '\x7f', tab: '\t', ctrlC: '\x03', ctrlD: '\x04' };

function session(handle?: TtyDeps['handle'], history: string[] = []) {
  const vt = new VTerm(80);
  let feed: (c: string) => void = () => {};
  const keys = new KeyInput({ setRawMode: () => {}, resume: () => {}, pause: () => {}, on: (_e, f) => { feed = f as (c: string) => void; }, off: () => {} }, { write: (s) => { vt.write(s); } });
  const saved: string[][] = []; const seen: string[] = [];
  const done = runTty({
    theme: makeTheme(false, false), keys, write: (s) => { vt.write(s); }, width: () => 80,
    footer: async () => ({ left: '? pour les raccourcis', right: 'claude · sonnet' }),
    banner: { version: '0.0.70', connection: () => 'compte claude', cwd: '~/projet' },
    history: { load: () => history, save: (h) => { saved.push(h); } },
    handle: handle ?? (async (line) => { seen.push(line); }),
  });
  return { vt, type: (s: string) => feed(s), done, saved, seen };
}

test('à l\'ouverture : bandeau, zone de saisie entre deux filets, pied avec l\'aide et la connexion', async () => {
  const s = session(); await tick();
  const t = s.vt.screen();
  assert.ok(t.some((l) => l.includes('Vaultimate  0.0.70')), 'bandeau');
  const i = t.findIndex((l) => l.startsWith('─'));
  assert.equal(t[i + 1], '>'); assert.match(t[i + 2], /^─+$/); assert.match(t[i + 3], /^ {2}\? pour les raccourcis +claude · sonnet$/);
  assert.equal(s.vt.cursor().col, 2, 'le curseur est après « > »');
  s.type(KEY.ctrlD); await s.done;
});

test('taper s\'affiche dans la zone ; Retour arrière et Échap effacent ; le dessin ne laisse pas de restes', async () => {
  const s = session(); await tick();
  s.type('bonjour'); await tick(2);
  assert.equal(s.vt.screen().find((l) => l.startsWith('> ')), '> bonjour'); assert.equal(s.vt.cursor().col, 9);
  s.type(KEY.back); s.type(KEY.back); await tick(2); assert.equal(s.vt.screen().find((l) => l.startsWith('> ')), '> bonjo');
  s.type(KEY.esc); await tick(2); assert.equal(s.vt.screen().find((l) => l.startsWith('>')), '>');
  assert.equal(s.vt.screen().filter((l) => l.startsWith('─')).length, 2, 'toujours une seule zone de saisie');
  s.type(KEY.ctrlD); await s.done;
});

test('« / » ouvre le menu sous la zone ; filtrer, descendre, Tab complète ; Échap efface', async () => {
  const s = session(); await tick();
  s.type('/'); await tick(2);
  assert.match(s.vt.text(), /\/aide +afficher l'aide/); assert.match(s.vt.text(), /… 2\d commandes \(↑↓\)/, 'huit lignes visibles, le reste se défile');
  s.type('mode'); await tick(2);
  const menu = s.vt.screen().filter((l) => l.startsWith('  /'));
  assert.equal(menu.length, 1); assert.match(menu[0], /^ {2}\/modele \[nom\[:modèle\]\] +choisir la connexion/);
  assert.doesNotMatch(s.vt.text(), /pour les raccourcis/, 'le menu prend la place du pied');
  s.type(KEY.tab); await tick(2); assert.equal(s.vt.screen().find((l) => l.startsWith('> ')), '> /modele'); assert.equal(s.vt.cursor().col, 10, 'l\'espace après la commande est bien là');
  assert.equal(s.vt.screen().filter((l) => l.startsWith('  /')).length, 0, 'plus de menu avec un argument');
  s.type(KEY.esc); await tick(2); assert.match(s.vt.text(), /pour les raccourcis/);
  s.type(KEY.ctrlD); await s.done;
});

test('Entrée envoie : le message reste affiché, la réponse suit, une nouvelle zone apparaît en bas, l\'historique est gardé', async () => {
  let reply: (s: string) => void = () => {};
  const s = session(async (line) => { reply(`réponse à ${line}`); }, ['ancien']);
  reply = (t) => { s.vt.write(`● ${t}\n`); };
  await tick(); s.type('salut'); await tick(2); s.type(KEY.enter); await tick(8);
  const t = s.vt.screen();
  const echo = t.findIndex((l) => l === '> salut'); const rep = t.findIndex((l) => l.includes('● réponse à salut'));
  assert.ok(echo >= 0 && rep > echo, 'message puis réponse, dans l\'ordre');
  assert.equal(t.filter((l) => l.startsWith('─')).length, 2, 'l\'ancienne zone a disparu, une seule nouvelle');
  assert.equal(t.at(-3), '>'); assert.deepEqual(s.saved.at(-1), ['ancien', 'salut']);
  s.type(KEY.up); await tick(2); assert.equal(s.vt.screen().find((l, i) => l.startsWith('> ') && i > rep), '> salut', '↑ rappelle le dernier message');
  s.type(KEY.esc); s.type(KEY.ctrlD); await s.done;
});

test('Échap pendant le travail interrompt (le signal est levé) ; les autres touches sont ignorées', async () => {
  let aborted = false; let release: () => void = () => {};
  const s = session((_line, signal) => new Promise((res) => { release = () => res(); signal.addEventListener('abort', () => { aborted = true; res(); }); }));
  await tick(); s.type('long'); s.type(KEY.enter); await tick(4);
  s.type('x'); await tick(2); assert.equal(aborted, false);
  s.type(KEY.esc); await tick(4); assert.equal(aborted, true); release();
  await tick(6);
  assert.equal(s.vt.screen().find((l, i, a) => l.startsWith('>') && i > a.indexOf('> long')), '>', 'la nouvelle zone est vide : le « x » a été ignoré');
  s.type(KEY.ctrlD); await s.done;
});

test('un collage de plusieurs lignes arrive en un bloc ; Ctrl+C efface puis quitte au second appui', async () => {
  const s = session(); await tick();
  s.type('\x1b[200~ligne 1\r\nligne 2\x1b[201~'); await tick(2);
  const t = s.vt.screen(); const i = t.findIndex((l) => l === '> ligne 1');
  assert.ok(i >= 0 && t[i + 1] === '  ligne 2', 'deux lignes dans la zone');
  s.type(KEY.ctrlC); await tick(2); assert.equal(s.vt.screen().find((l) => l.startsWith('>')), '>');
  s.type(KEY.ctrlC); await tick(2); assert.match(s.vt.text(), /Ctrl\+C encore pour quitter/);
  s.type(KEY.ctrlC); await s.done;
});

test('/quitter rend la main ; un message vide ne part pas', async () => {
  const s = session(async (line) => (line === '/quitter' ? 'quit' : undefined)); await tick();
  s.type(KEY.enter); await tick(3); assert.deepEqual(s.seen, []);
  s.type('/quitter'); s.type(KEY.enter); await s.done;
});
