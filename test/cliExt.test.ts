import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogText, invocation, loadAll, parseFrontmatter, readMod, renderCommand, runLoadSkill, scanSkills, skillBody, skillMessage, slug } from '../app/cli/ext';
import { githubUrl, install, readExt, stage, writeExt } from '../app/cli/modstore';
import { modsCommand, skillsCommand, type ModIO } from '../app/cli/modcmd';
import { builtin, matching, registerExtra } from '../app/cli/catalog';
import { makeTheme } from '../app/cli/ui';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'vlt-ext-'));
const put = (file: string, text: string): void => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text); };
const skill = (root: string, dir: string, name: string, desc: string, body = 'Étape 1. Étape 2.'): void => put(join(root, dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n\n${body}\n`);

test('l\'en-tête d\'un skill : clés simples, valeurs entre guillemets, texte sur plusieurs lignes', () => {
  const r = parseFrontmatter('---\nname: "Mon skill"\ndescription: >\n  Fait ceci\n  puis cela\nversion: 2\n---\nCorps');
  assert.deepEqual(r.meta, { name: 'Mon skill', description: 'Fait ceci puis cela', version: '2' });
  assert.equal(r.body, 'Corps');
  assert.deepEqual(parseFrontmatter('Pas d\'en-tête').meta, {});
});

test('scanSkills : un skill par dossier, nom nettoyé, description repêchée dans le texte à défaut', () => {
  const root = tmp();
  skill(root, 'a', 'Relecture Pro', 'Relit un texte');
  put(join(root, 'b', 'SKILL.md'), '# Titre\n\nJe fais des plans.');
  put(join(root, 'c', 'autre.txt'), 'rien');
  const l = scanSkills(root, 'perso');
  assert.deepEqual(l.map((s) => [s.name, s.description]).sort(), [['b', 'Je fais des plans.'], ['relecture-pro', 'Relit un texte']]);
  rmSync(root, { recursive: true, force: true });
});

test('un mod : commandes, skills, couleurs valides ; le reste est refusé avec une raison', () => {
  const d = tmp();
  put(join(d, 'mod.json'), JSON.stringify({ name: 'Mon mod', version: '1.0', commands: [{ name: '/Relis', description: 'relire', prompt: 'Relis : $ARGUMENTS' }, { name: 'mauvais nom', prompt: 'x' }, { name: 'vide', prompt: '' }], skills: '../dehors', theme: { amber: '#ff8800', bleu: '000000', mint: 'zzz' }, instructions: 'Sois bref.' }));
  const m = readMod(d, 'mon-mod');
  assert.deepEqual(m.commands.map((c) => c.name), ['relis']);
  assert.deepEqual(m.theme, { amber: 'FF8800' });
  assert.equal(m.skillsDir, null);
  assert.ok(m.problems.some((p) => /skills/.test(p)));
  assert.equal(m.problems.filter((p) => /ignorée/.test(p)).length, 4);
  assert.equal(readMod(join(d, 'rien'), 'x').problems.length, 1);
  put(join(d, 'cassé', 'mod.json'), '{ pas du json');
  assert.match(readMod(join(d, 'cassé'), 'c').problems[0], /JSON/);
});

test('loadAll : projet avant perso avant mods ; un mod coupé ne charge rien ; les commandes ne masquent pas celles du CLI', () => {
  const home = tmp(); const project = tmp();
  skill(join(project, '.vaultimate', 'skills'), 'x', 'plan', 'version projet');
  skill(join(home, 'skills'), 'x', 'plan', 'version perso');
  skill(join(home, 'skills'), 'y', 'resume', 'résumer');
  put(join(home, 'mods', 'm1', 'mod.json'), JSON.stringify({ name: 'm1', commands: [{ name: 'aide', prompt: 'x' }, { name: 'traduis', prompt: 'Traduis' }], instructions: 'Tutoie.', theme: { mint: '112233' } }));
  skill(join(home, 'mods', 'm1', 'skills'), 'z', 'mod-skill', 'du mod');
  put(join(home, 'mods', 'm2', 'mod.json'), JSON.stringify({ name: 'm2', commands: [{ name: 'autre', prompt: 'x' }], instructions: 'Vouvoie.' }));
  const l = loadAll({ home, project, disabled: ['m2'], reserved: new Set(['aide']) });
  assert.deepEqual(l.skills.map((s) => `${s.name}:${s.source}`), ['plan:projet', 'resume:perso', 'mod-skill:mod:m1']);
  assert.deepEqual(l.commands.map((c) => c.name), ['traduis']);
  assert.ok(l.mods.find((m) => m.id === 'm1')!.problems.some((p) => /aide/.test(p)));
  assert.equal(l.instructions, '[m1] Tutoie.');
  assert.deepEqual(l.theme, { mint: '112233' });
  assert.equal(l.mods.find((m) => m.id === 'm2')!.enabled, false);
});

test('les skills de Claude ne sont lus que si on les partage', () => {
  const home = tmp(); const claude = tmp();
  skill(claude, 'k', 'perso-claude', 'un skill de Claude');
  assert.equal(loadAll({ home, project: home }).skills.length, 0);
  assert.equal(loadAll({ home, project: home, claude }).skills[0].source, 'claude');
});

test('ce qui part vers le modèle : la liste (nom + usage), le corps à la demande, le même pour tous', () => {
  const root = tmp();
  skill(root, 'a', 'relire', 'Relit un texte', 'Lis tout.\nCorrige.');
  const [s] = scanSkills(root, 'perso');
  assert.match(catalogText([s]), /load_skill[\s\S]*- relire : Relit un texte/);
  assert.equal(catalogText([]), '');
  assert.equal(skillBody(s), 'Lis tout.\nCorrige.');
  assert.match(runLoadSkill([s], { name: 'Relire' }).text, /Skill relire :\n\nLis tout/);
  const bad = runLoadSkill([s], { name: 'inconnu' });
  assert.equal(bad.isError, true); assert.match(bad.text, /Disponibles : relire/);
  assert.match(skillMessage(s, 'Corps', 'mon texte'), /<skill name="relire">\nCorps\n<\/skill>[\s\S]*Ma demande : mon texte/);
  writeFileSync(s.file, '---\nname: relire\ndescription: d\n---\n' + 'x'.repeat(40000));
  assert.match(skillBody(s)!, /tronqué/);
});

test('les commandes d\'un mod : $ARGUMENTS, $1 $2, sinon ajouté à la fin', () => {
  assert.equal(renderCommand({ name: 'a', description: '', prompt: 'Traduis : $ARGUMENTS' }, ' bonjour le monde '), 'Traduis : bonjour le monde');
  assert.equal(renderCommand({ name: 'a', description: '', prompt: 'De $1 vers $2' }, 'fr en'), 'De fr vers en');
  assert.equal(renderCommand({ name: 'a', description: '', prompt: 'Résume' }, 'ce texte'), 'Résume\n\nce texte');
  assert.equal(renderCommand({ name: 'a', description: '', prompt: 'Résume' }, ''), 'Résume');
});

test('invocation : /skill nom, /nom, commande de mod ; autre chose reste aux commandes du CLI', () => {
  const home = tmp();
  skill(join(home, 'skills'), 'r', 'relire', 'Relit');
  put(join(home, 'mods', 'm', 'mod.json'), JSON.stringify({ name: 'm', commands: [{ name: 'traduis', prompt: 'Traduis : $ARGUMENTS' }] }));
  const l = loadAll({ home, project: home });
  assert.equal((invocation('/skill relire mon texte', l) as { request: string }).request, 'mon texte');
  assert.equal((invocation('/relire x', l) as { kind: string }).kind, 'skill');
  assert.deepEqual(invocation('/traduis salut', l), { kind: 'command', text: 'Traduis : salut', mod: 'm' });
  assert.deepEqual(invocation('/skill zzz', l), { kind: 'missing', name: 'zzz' });
  assert.equal(invocation('/inconnu', l), null);
  assert.equal(invocation('bonjour', l), null);
});

test('le menu « / » montre aussi les commandes des mods, après celles du CLI', () => {
  registerExtra([{ name: 'traduis', desc: 'traduire' }]);
  assert.deepEqual(matching('tra').map((c) => c.name), ['traduis']);
  assert.ok(builtin('usage') && builtin('skill') && !builtin('traduis'));
  registerExtra([]);
});

test('les couleurs d\'un mod remplacent celles de la palette (24 bits)', () => {
  const t = makeTheme(true, true, { amber: '112233' });
  assert.ok(t.amber('x').includes('38;2;17;34;51'));
  assert.ok(t.mint('x').includes('154;216;190'));
});

test('githubUrl : proprietaire/depot ou adresse https GitHub, rien d\'autre', () => {
  assert.equal(githubUrl('kxrwx/mon-mod'), 'https://github.com/kxrwx/mon-mod.git');
  assert.equal(githubUrl('https://github.com/a/b.git'), 'https://github.com/a/b.git');
  assert.equal(githubUrl('--upload-pack=x/y'), null);
  assert.equal(githubUrl('http://evil.test/a/b'), null);
  assert.equal(githubUrl('a/b/c'), null);
});

function io(over: Partial<ModIO> = {}): { io: ModIO; lines: string[]; asked: string[][] } {
  const home = tmp(); const lines: string[] = []; const asked: string[][] = [];
  return { lines, asked, io: { out: (s) => { lines.push(s); }, home, dir: join(home, 'cli'), cwd: home, confirm: async (l) => { asked.push(l); return true; }, ...over } };
}

test('installer un mod local : résumé montré, accord demandé, copié, visible dans la liste', async () => {
  const src = tmp();
  put(join(src, 'mod.json'), JSON.stringify({ name: 'Traducteur', version: '1.2.0', description: 'Traduit', commands: [{ name: 'traduis', prompt: 'Traduis : $ARGUMENTS' }], instructions: 'Reste fidèle.' }));
  skill(join(src, 'skills'), 's', 'glossaire', 'Termes');
  const t = io();
  await modsCommand(`installer ${src}`, t.io);
  assert.match(t.asked[0].join('\n'), /Traducteur 1\.2\.0[\s\S]*\/traduis[\s\S]*glossaire[\s\S]*Reste fidèle[\s\S]*lu le contenu/);
  assert.ok(existsSync(join(t.io.home, 'mods', 'traducteur', 'mod.json')));
  assert.match(t.lines.join('\n'), /installé : 1 commande\(s\), 1 skill\(s\)/);
  t.lines.length = 0;
  await modsCommand('', t.io);
  assert.match(t.lines.join('\n'), /Mods \(1\)[\s\S]*traducteur 1\.2\.0/);
  t.lines.length = 0;
  await modsCommand(`installer ${src}`, t.io);
  assert.match(t.lines.join('\n'), /déjà installé/);
  await modsCommand('desactiver traducteur', t.io);
  assert.deepEqual(readExt(t.io.dir).disabled, ['traducteur']);
  assert.equal(loadAll({ home: t.io.home, project: t.io.home, disabled: readExt(t.io.dir).disabled }).commands.length, 0);
  await modsCommand('activer traducteur', t.io);
  assert.deepEqual(readExt(t.io.dir).disabled, []);
  await modsCommand('retirer traducteur', t.io);
  assert.ok(!existsSync(join(t.io.home, 'mods', 'traducteur')));
});

test('refus à l\'accord : rien n\'est copié', async () => {
  const src = tmp(); put(join(src, 'mod.json'), JSON.stringify({ name: 'refuse' }));
  const t = io({ confirm: async () => false });
  await modsCommand(`installer ${src}`, t.io);
  assert.ok(!existsSync(join(t.io.home, 'mods', 'refuse')));
  assert.match(t.lines.join('\n'), /annulée/);
});

test('un dossier avec seulement un SKILL.md devient un mod ; un dossier vide est refusé', async () => {
  const one = tmp(); skill(one, '.', 'plan-video', 'Planifie une vidéo');
  const t = io();
  await modsCommand(`installer ${one}`, t.io);
  const l = loadAll({ home: t.io.home, project: t.io.home });
  assert.deepEqual(l.skills.map((s) => s.name), ['plan-video']);
  const t2 = io();
  await modsCommand(`installer ${tmp()}`, t2.io);
  assert.match(t2.lines.join('\n'), /✗.*pas un mod/);
  await assert.rejects(stage('pas/un/depot/valide', tmp()), /ni un dossier/);
});

test('nouveau : crée un mod d\'exemple qui se charge sans problème', async () => {
  const t = io();
  await modsCommand('nouveau mon-essai', t.io);
  const m = loadAll({ home: t.io.home, project: t.io.home }).mods[0];
  assert.deepEqual([m.id, m.problems.length, m.commands[0].name], ['mon-essai', 0, 'relis']);
  await modsCommand('nouveau mon-essai', t.io);
  assert.match(t.lines.join('\n'), /existe déjà/);
});

test('/skills : la liste, et le partage des skills de Claude se règle et se retient', () => {
  const t = io();
  skill(join(t.io.home, 'skills'), 'a', 'relire', 'Relit un texte');
  skillsCommand('', t.io);
  assert.match(t.lines.join('\n'), /Skills \(1\)[\s\S]*relire\s+\[perso\] Relit/);
  skillsCommand('claude oui', t.io);
  assert.equal(readExt(t.io.dir).claudeSkills, true);
  skillsCommand('claude non', t.io);
  assert.equal(readExt(t.io.dir).claudeSkills, false);
  writeExt(t.io.dir, { disabled: [], claudeSkills: false });
  assert.equal(slug('Été Chaud!'), 'ete-chaud');
});
