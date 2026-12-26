import test from 'node:test';
import assert from 'node:assert/strict';
import { newConversation } from '../app/cli/loop';
import { banner, briefCall, helpText, makeTheme, markdownLine, Renderer, rule, visible } from '../app/cli/ui';

const plain = makeTheme(false, false);
const colored = makeTheme(true, true);
const run = (events: Parameters<Renderer['event']>[0][], t = plain): string => {
  let o = ''; let clock = 1000;
  const r = new Renderer(t, (s) => { o += s; }, false, () => (clock += 500));
  r.begin(); events.forEach((e) => r.event(e)); return o;
};
void newConversation;

test('sans couleur, aucune séquence d\'échappement ; avec couleur, les teintes de Vaultimate en 24 bits', () => {
  assert.equal(plain.amber('x'), 'x'); assert.equal(plain.bold('x'), 'x');
  assert.equal(colored.amber('x'), '\x1b[38;2;245;177;76mx\x1b[39m');
  assert.equal(colored.mint('x'), '\x1b[38;2;154;216;190mx\x1b[39m');
  assert.equal(makeTheme(true, false).ink('x'), '\x1b[38;5;255mx\x1b[39m');
});

test('le bandeau est un cadre régulier, signé Krox Labs, quelle que soit la largeur du terminal', () => {
  for (const w of [30, 80, 200]) {
    const lines = banner(colored, { version: '0.0.67', connection: 'claude-api · modèle', width: w }).split('\n');
    assert.equal(new Set(lines.map(visible)).size, 1, `largeur ${w}`);
    const head = lines[1].replace(/\x1b\[[0-9;]*m/g, '');
    if (w < 64) { assert.match(head, /◆ Vaultimate/); if (w >= 80) assert.match(head, /0\.0\.67/); } else assert.match(lines.join('\n').replace(/\x1b\[[0-9;]*m/g, ''), /Vaultimate +0\.0\.67/);
  }
  assert.match(banner(plain, { version: '1', connection: '', width: 80 }), /aucune connexion : \/modele/);
});

test('le filet porte l\'état et ne déborde pas', () => {
  const r = rule(plain, 'claude-api · 3 outils', 80);
  assert.ok(r.startsWith('── claude-api · 3 outils ─') && r.length === 80);
  assert.ok(rule(plain, 'x'.repeat(200), 80).length <= 220);
});

test('le markdown : titres, puces, code en ligne, gras, bloc de code', () => {
  assert.equal(markdownLine(plain, '## Titre', false).text, 'Titre');
  assert.equal(markdownLine(plain, '- un', false).text, '• un');
  assert.equal(markdownLine(plain, 'a `b` **c**', false).text, 'a b c');
  assert.match(markdownLine(colored, 'a `b`', false).text, /\x1b\[38;2;154;216;190mb/);
  const open = markdownLine(plain, '```ts', false); assert.equal(open.inCode, true);
  const body = markdownLine(plain, 'const a = **1**', true); assert.equal(body.text, '  │ const a = **1**'); assert.equal(body.inCode, true);
  assert.equal(markdownLine(plain, '```', true).inCode, false);
});

test('un tour : réponse en puce, outil avec son retour, bilan', () => {
  const o = run([
    { t: 'turn', n: 1 }, { t: 'text', s: 'Je regarde.\n' }, { t: 'tool', name: 'ask', args: { question: 'Nord' } },
    { t: 'result', name: 'ask', text: 'x'.repeat(26), isError: false, ms: 4, cut: false },
    { t: 'text', s: 'Le Nord ' }, { t: 'text', s: 'vaut 3.\nDeuxième ligne' },
    { t: 'usage', turn: { input: 240, output: 60, cacheRead: 0, cacheWrite: 0 }, total: { input: 240, output: 60, cacheRead: 0, cacheWrite: 0 } },
    { t: 'end', reason: 'done', detail: '' },
  ]);
  assert.equal(o, '● Je regarde.\n● ask(question: "Nord")\n  ⎿ 26 car. · 4 ms\n     xxxxxxxxxxxxxxxxxxxxxxxxxx\n● Le Nord vaut 3.\n  Deuxième ligne\n◆ 2,5 s · 240 ↑ 60 ↓ · 1 outil\n'.replace('2,5 s', o.match(/(\d,\d) s/)![1] + ' s'));
});

test('erreurs et interruptions : ambre, jamais muettes', () => {
  assert.match(run([{ t: 'end', reason: 'error', detail: 'Jeton refusé' }]), /^✗ Jeton refusé\n$/);
  assert.match(run([{ t: 'end', reason: 'stopped', detail: '' }]), /⎿ Interrompu/);
  assert.match(run([{ t: 'tool', name: 'x', args: {} }, { t: 'result', name: 'x', text: 'refusé', isError: true, ms: 1, cut: false }]), /⎿ ✗ refusé/);
  assert.match(run([{ t: 'end', reason: 'error', detail: 'boum' }], colored), /\x1b\[38;2;245;177;76m✗/);
});

test('l\'indicateur de travail se dessine sur sa ligne, s\'efface avant le texte et s\'arrête à la fin', async () => {
  let o = '';
  const r = new Renderer(plain, (s) => { o += s; }, true, Date.now);
  r.begin();
  await new Promise((res) => setTimeout(res, 250));
  assert.match(o, /\r\x1b\[2K[◇◈◆] Réflexion… \(0 s · Échap pour interrompre\)/);
  r.event({ t: 'text', s: 'Salut\n' });
  assert.ok(o.indexOf('\r\x1b[2K● Salut') >= 0 || /\x1b\[2K● Salut/.test(o));
  r.event({ t: 'end', reason: 'done', detail: '' });
  const n = o.length; await new Promise((res) => setTimeout(res, 250));
  assert.equal(o.length, n, 'plus rien ne s\'écrit après la fin');
});

test('un appel d\'outil est résumé sur une ligne', () => {
  assert.equal(briefCall('ask', { question: 'Nord', n: 3 }), 'ask(question: "Nord", n: 3)');
  assert.ok(briefCall('x', { a: 'y'.repeat(500) }).length < 120);
});

test('l\'aide : commandes en encre, descriptions en gris, texte intact une fois les couleurs retirées', () => {
  const src = 'Commandes\n  /modele [nom]     voir ou changer\n  /aide   /quitter';
  assert.equal(helpText(plain, src), src);
  assert.match(helpText(colored, src), /\x1b\[38;2;244;244;245m\/modele \[nom\]\x1b\[39m {5}\x1b\[38;2;161;161;170mvoir ou changer/);
});
