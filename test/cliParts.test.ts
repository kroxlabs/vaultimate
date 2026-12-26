import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError, readLink } from '../app/cli/client';
import { contextReport, fmt, notesTouched, statusLine, type ContextInput } from '../app/cli/context';
import { newConversation, type Conversation } from '../app/cli/loop';
import { parseArgs } from '../app/cli/repl';
import { listSessions, parseEvent, recent, since, summarize } from '../app/cli/sessions';
import * as store from '../app/cli/store';
import { flatten } from '../app/cli/turn';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'va-part-'));
const ev = (name: string, attrs: Record<string, string>, ms: number, agent = 'claude-code'): string => JSON.stringify({ timeUnixNano: String(BigInt(ms) * 1_000_000n), eventName: name, attributes: { 'gen_ai.agent.name': agent, ...attrs } });

test('fichier de découverte : absent, abîmé ou incomplet donne un message clair', () => {
  const d = tmp();
  try {
    assert.throws(() => readLink(join(d, 'nope.json')), (e) => e instanceof AppError && /n'est pas lancé/.test(e.message));
    writeFileSync(join(d, 'a.json'), '{pas du json'); assert.throws(() => readLink(join(d, 'a.json')), /illisible/);
    writeFileSync(join(d, 'b.json'), JSON.stringify({ port: 1 })); assert.throws(() => readLink(join(d, 'b.json')), /incomplet/);
    writeFileSync(join(d, 'c.json'), JSON.stringify({ port: 47821, token: 'x', agent: 'cli', pid: 2 }));
    assert.deepEqual(readLink(join(d, 'c.json')), { port: 47821, token: 'x', agent: 'cli', pid: 2 });
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('options de la ligne de commande', () => {
  assert.deepEqual(parseArgs([]), { mod: null, print: false, format: 'text', doctor: false, noLaunch: false, help: false, version: false, model: '', resume: null, tools: null, prompt: '' });
  assert.equal(parseArgs(['-m', 'gpt', 'Bonjour', 'le', 'monde']).prompt, 'Bonjour le monde');
  assert.equal(parseArgs(['-m', 'gpt']).model, 'gpt');
  assert.equal(parseArgs(['-r']).resume, ''); assert.equal(parseArgs(['-r', 'abc12']).resume, 'abc12'); assert.equal(parseArgs(['-r', 'Une question']).resume, '');
  assert.deepEqual(parseArgs(['--outils', 'memoire, studio']).tools, ['memoire', 'studio']);
  assert.equal(parseArgs(['--aide']).help, true); assert.equal(parseArgs(['-v']).version, true);
});

test('conversations enregistrées : écriture, lecture, liste triée, identifiants refusés, fichier abîmé ignoré', () => {
  const d = tmp();
  try {
    const conv: Conversation = { ...newConversation(), messages: [{ role: 'user', content: '  Que   sait-on du Nord ?  ' }] };
    assert.equal(store.titleOf(conv), 'Que sait-on du Nord ?');
    store.save(d, { id: 'aaa1', title: 'ancienne', created: 1, updated: 10, connection: 'x', provider: 'anthropic', on: ['memoire'], conv });
    store.save(d, { id: 'bbb2', title: 'récente', created: 2, updated: 20, connection: 'y', provider: 'openai', on: [], conv });
    writeFileSync(join(d, 'conversations', 'ccc3.json'), '{abîmé');
    assert.deepEqual(store.list(d).map((m) => m.id), ['bbb2', 'aaa1']);
    assert.equal(store.load(d, 'aaa1').conv.messages.length, 1);
    for (const bad of ['../x', 'a/b', 'A B', '', 'x'.repeat(30)]) { assert.throws(() => store.load(d, bad), /invalide/, bad); assert.throws(() => store.save(d, { id: bad, title: '', created: 0, updated: 0, connection: '', provider: '', on: [], conv }), /invalide/, bad); }
    assert.throws(() => store.load(d, 'ccc3'), /introuvable ou illisible/);
    assert.deepEqual(store.readPrefs(d), {}); store.writePrefs(d, { connection: 'gpt', on: ['projet'] }); assert.deepEqual(store.readPrefs(d), { connection: 'gpt', on: ['projet'] });
    assert.match(store.newId(1_700_000_000_000), /^[a-z0-9]{1,24}$/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('historique : les deux formats d\'appel d\'outil sont ramenés à du texte, les rôles alternent', () => {
  const claude = [
    { role: 'user', content: 'Le Nord ?' },
    { role: 'assistant', content: [{ type: 'text', text: 'Je cherche.' }, { type: 'tool_use', id: 't1', name: 'ask', input: { question: 'Nord' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Nord = 3' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Il vaut 3.' }] },
  ];
  const flat = flatten(claude);
  assert.deepEqual(flat.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.match(String(flat[1].content), /Je cherche\.\n\[appel de ask \{"question":"Nord"\}\]/); assert.match(String(flat[2].content), /résultat de ask : Nord = 3/);
  const gpt = [
    { role: 'user', content: 'Le Nord ?' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ask', arguments: '{"question":"Nord"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'Nord = 3' },
    { role: 'assistant', content: 'Il vaut 3.' },
  ];
  assert.deepEqual(flatten(gpt).map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.match(String(flatten(gpt)[2].content), /résultat de ask : Nord = 3/);
  const long = flatten([{ role: 'user', content: 'x' }, { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'a', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'y'.repeat(5000) }] }]);
  assert.ok(String(long[2].content).length < 700, 'un long résultat est coupé');
  assert.equal(flatten([{ role: 'assistant', content: 'orphelin' }, { role: 'user', content: 'a' }])[0].role, 'user', 'le premier message est celui de l\'utilisateur');
});

test('sessions suivies : lecture, résumé, suivi en continu, fichiers hostiles', () => {
  const d = tmp();
  try {
    const file = join(d, 'abc123.jsonl');
    writeFileSync(file, [ev('vaultimate.session.start', {}, 1000), ev('vaultimate.said', { 'vaultimate.said.text': 'Je lis\u0007 le plan.' }, 2000), ev('vaultimate.tool.call', { 'gen_ai.tool.name': 'Read' }, 3000, 'Explore'), 'pas du json', '{"eventName":42}'].join('\n') + '\n');
    writeFileSync(join(d, 'mauvais nom.jsonl'), ev('vaultimate.session.start', {}, 1)); writeFileSync(join(d, 'note.txt'), 'x');
    const l = listSessions(d);
    assert.deepEqual(l.map((x) => x.id), ['abc123']);
    assert.deepEqual([l[0].agents, l[0].calls, l[0].lastSaid], [['claude-code', 'Explore', '?'].filter((a) => l[0].agents.includes(a)), 1, 'Je lis  le plan.']);
    assert.equal(parseEvent('{"eventName":"vaultimate.said","attributes":{"vaultimate.said.text":"a\\u001b[31mb"}}')?.text, 'a [31mb', 'les caractères de contrôle sont retirés');
    assert.equal(parseEvent('[]'), null); assert.equal(parseEvent('x'), null);
    const r = recent('abc', 10, d);
    assert.equal(r.id, 'abc123'); assert.ok(r.lines[0].includes('session ouverte') && r.lines.some((x) => x.includes('dit : Je lis') && x.includes('claude-code')) && r.lines.some((x) => x.includes('outil Read')), r.lines.join('|'));
    assert.throws(() => recent('zzz', 5, d), /introuvable/); assert.throws(() => recent('a', 5, d), /introuvable/, 'moins de 3 caractères : pas de début accepté');
    writeFileSync(join(d, 'abc999.jsonl'), ev('vaultimate.session.start', {}, 1)); assert.throws(() => recent('abc', 5, d), /Plusieurs/);
    // Suivi : seulement ce qui s'ajoute, jamais une ligne coupée.
    const first = since('abc123', undefined, d);
    assert.ok(first.pos > 0);
    assert.deepEqual(since('abc123', first.pos, d).lines, []);
    appendFileSync(file, ev('vaultimate.said', { 'vaultimate.said.text': 'Suite.' }, 4000) + '\n' + ev('vaultimate.said', { 'vaultimate.said.text': 'incomplète' }, 5000));
    const next = since('abc123', first.pos, d);
    assert.equal(next.lines.length, 1); assert.match(next.lines[0], /Suite\./);
    appendFileSync(file, '\n');
    assert.match(since('abc123', next.pos, d).lines[0], /incomplète/);
    assert.deepEqual(since('absente', 0, d), { lines: [], pos: 0 });
    assert.equal(summarize('x', '', 5).last, null);
    assert.deepEqual(listSessions(join(d, 'nulle-part')), []);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('contexte : ce que le modèle voit, ce qu\'il a lu, ce que ça consomme', () => {
  const conv = newConversation();
  conv.turns = 3; conv.usage = { input: 1000, output: 250, cacheRead: 4000, cacheWrite: 500 };
  conv.messages.push({ role: 'user', content: 'x'.repeat(400) });
  conv.log.push(
    { turn: 1, name: 'read_note', args: { path: 'notes/a.md' }, chars: 1234, cut: false, isError: false, ms: 12 },
    { turn: 1, name: 'read_note', args: { path: 'notes/a.md' }, chars: 10, cut: false, isError: false, ms: 5 },
    { turn: 2, name: 'propose_edit', args: { path: 'notes/b.md', find: 'x', replace: 'y', reason: 'z' }, chars: 80, cut: false, isError: false, ms: 7 },
    { turn: 3, name: 'video_edit', args: {}, chars: 70_000, cut: true, isError: true, ms: 99 },
  );
  assert.deepEqual(notesTouched(conv), { read: ['notes/a.md'], proposed: ['notes/b.md'] });
  const input: ContextInput = { connection: 'claude-api', model: 'claude-x', provider: 'anthropic', agent: 'cli', system: 'S'.repeat(800), tools: [{ name: 'ask', description: 'd', inputSchema: {} }], on: ['memoire'], conv };
  const text = contextReport(input, 'lecture');
  assert.match(text, /Connexion : claude-api \(claude-x, anthropic\)/); assert.match(text, /Agent : cli · lecture/);
  assert.match(text, /consignes\s+200 jetons/); assert.match(text, /outils\s+\d+ jetons\s+\(1 outils\)/); assert.match(text, /historique\s+\d+ jetons\s+\(1 messages\)/);
  assert.match(text, /● memoire/); assert.match(text, /○ studio/);
  assert.match(text, /3 tours, 5 500 jetons envoyés \(dont 4 000 relus du cache\), 250 reçus/);
  assert.match(text, /Notes lues \(1\) : notes\/a\.md/); assert.match(text, /Modifications proposées \(1\) : notes\/b\.md/);
  assert.match(text, /Appels d'outils \(4, 1 en erreur ou refusés\)/); assert.match(text, /tour 3 · video_edit \{\} → 70 000 car\. \(coupé\) ✗ · 99 ms/);
  assert.equal(fmt(1234567), '1 234 567');
  assert.equal(statusLine(input), 'claude-api · claude-x · 5 500 ↑ 250 ↓ · 4 outils appelés');
  assert.equal(statusLine({ ...input, connection: '', model: '', conv: newConversation() }), 'aucune connexion · aucun tour · 0 outil appelé');
});
