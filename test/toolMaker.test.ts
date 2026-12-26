import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OwnState } from '../app/src/ownPanel';
import { check, blankPolicy, kindOf, OWN_LENT, setLevel } from '../app/src/rights';
import { answerText, draftAsks, leaks, lineDiff, listText, signs, useOf, wrote, type Draft } from '../app/src/toolMaker';

const draft = (o: Partial<Draft> = {}): Draft => ({ kind: 'tool', id: 'meteo', by: 'claude-code', why: 'Donne la météo', at: 1, hash: 'h1', changed: false, env: [], missing: [], title: 'Météo', description: 'x', command: ['node', 'main.mjs'], readOnly: true, files: [{ path: 'main.mjs', before: null, after: 'console.log(1)', binary: false }], ...o });
const state = (o: Partial<OwnState> = {}): OwnState => ({ root: '', tools: [], servers: [], drafts: [], error: '', ...o });
const ui = (o = {}): Parameters<typeof draftAsks>[1] => ({ open: '', busy: '', error: {}, later: new Set<string>(), ...o });
const server = { name: 'notion', target: 'npx', remote: false, env: [], headers: [], hash: 'h', problem: '', on: true, changed: false, listed: true, missing: [], keys: [], tools: [{ name: 'mcp_notion_a', tool: 'a', readOnly: true, hash: '1', on: false, changed: false }, { name: 'mcp_notion_b', tool: 'b', readOnly: false, hash: '2', on: false, changed: false }] };

test('tool_use mène à l’outil lui-même, jamais à un outil de Vaultimate', () => {
  assert.deepEqual(useOf({ name: 'ma-meteo', args: { v: 1 } }), { tool: 'user_ma_meteo', args: { v: 1 } });
  assert.equal(useOf({ name: 'mcp_a_b' })?.tool, 'mcp_a_b'); assert.equal(useOf({ name: 'propose_edit' })?.tool, 'user_propose_edit');
  for (const n of ['', 'user_', '../x', 'user_a b']) assert.equal(useOf({ name: n }), null, n);
});
test('droits : proposer est permis en lecture, se servir d’un outil qui modifie ne l’est pas', () => {
  assert.equal(kindOf('tool_write'), 'propose'); assert.equal(kindOf('tool_connect'), 'propose'); assert.equal(kindOf('tool_list'), 'read'); assert.equal(kindOf('user_meteo'), 'write');
  assert.ok(check(blankPolicy(), 'x', 'tool_write', 1).ok);
  const p = blankPolicy(); setLevel(p, 'a', 'lecture', 1); setLevel(p, 'b', 'lecture', 1); OWN_LENT.set('user_meteo', ['a']);
  assert.ok(check(p, 'a', 'user_meteo', 1).ok, 'accepté pour cette IA'); assert.ok(!check(p, 'b', 'user_meteo', 1).ok, 'pas pour une autre'); assert.ok(!check(p, 'a', 'code_merge_x', 1).ok, 'ses autres droits ne bougent pas');
  setLevel(p, 'a', 'bloque', 1); assert.ok(!check(p, 'a', 'user_meteo', 1).ok, 'une IA bloquée le reste'); OWN_LENT.clear();
});
test('une clé écrite en dur est vue, où qu’elle soit', () => {
  const k = ['sk', 'ant', 'api03', 'A'.repeat(40)].join('-');
  assert.ok(leaks({ files: [{ path: 'a', content: `const k = "${k}"` }] }) && leaks({ headers: { a: k } })); assert.ok(!leaks({ env: ['METEO_KEY'], files: [{ content: 'print(1)' }] }));
});
test('la carte dit ce que le code touche', () => {
  const of = (after: string): string[] => signs(draft({ files: [{ path: 'main.py', before: null, after, binary: false }] }));
  assert.deepEqual(of('import json, sys\nprint(json.load(sys.stdin)["a"])'), []);
  assert.match(of('import urllib.request').join(), /internet/); assert.match(of('await fetch(u)').join(), /internet/);
  assert.match(of('open("x", "w").write("a")').join(), /fichiers/); assert.match(of('import subprocess').join(), /programmes/); assert.match(of('exec(base64.b64decode(x))').join(), /difficile/);
});
test('la carte : ajouter, demander la clé, voir le code, et rien d’exécutable', () => {
  const x = '<img src=x onerror=alert(1)>"', d = draft({ missing: ['METEO_KEY'], env: ['METEO_KEY'] });
  const a = draftAsks(state({ drafts: [d] }), ui())[0];
  assert.match(a.title, /Nouvel outil : Météo/); assert.match(a.body, /type="password" name="METEO_KEY"/); assert.doesNotMatch(a.body, /console\.log/); assert.match(a.actions, /form="mk-tool\|meteo\|h1"/);
  assert.match(draftAsks(state({ drafts: [d] }), ui({ open: 'tool|meteo|h1' }))[0].body, /console\.log\(1\)/);
  assert.doesNotMatch(draftAsks(state({ drafts: [draft({ hash: 'h2' })] }), ui({ open: 'tool|meteo|h1' }))[0].body, /console/, 'un brouillon refait se rouvre à la demande');
  const bad = draftAsks(state({ drafts: [draft({ title: x, by: x, why: x, env: [x], missing: [x], files: [{ path: x, before: x, after: x + 'b', binary: false }] }), draft({ kind: 'server', id: 's', target: x, settings: [x], remote: true })] }), ui({ open: 'tool|meteo|h1', error: { 'tool|meteo|h1': x } }));
  for (const b of bad) assert.doesNotMatch(b.body + b.actions, /<img/);
});
test('une modification montre seulement ce qui change', () => {
  assert.deepEqual(lineDiff('a\nb\nc', 'a\nX\nc').map(([k, l]) => k + l), [' a', '-b', '+X', ' c']);
  assert.deepEqual(lineDiff('', 'a').filter(([k]) => k === '+').length, 1); assert.ok(lineDiff('x\n'.repeat(4000), 'y\n'.repeat(4000)).length > 0);
  assert.match(draftAsks(state({ drafts: [draft({ changed: true })] }), ui())[0].actions, /Appliquer/);
});
test('un service branché demande ensuite ce que les IA peuvent faire', () => {
  const l = draftAsks(state({ servers: [server] }), ui()); assert.equal(l.length, 1); assert.match(l[0].actions, /data-mk="read\|notion"/); assert.match(l[0].note, /dont 1 peut/);
  assert.equal(draftAsks(state({ servers: [server] }), ui({ later: new Set(['notion']) })).length, 0);
});
test('l’IA sait où elle en est', () => {
  assert.match(wrote('tool', { id: 'meteo', name: 'user_meteo', changed: false, missing: ['K1'], warn: '' }), /Nothing runs yet.*K1.*never in the chat/);
  assert.equal(answerText(state({ drafts: [draft()] }), 'meteo'), null); assert.match(answerText(state(), 'meteo') ?? '', /refused/);
  assert.match(answerText(state({ servers: [server] }), 'notion') ?? '', /not allowed its tools yet/); assert.match(listText(state()), /not added any tool yet[\s\S]*HOW TO MAKE A TOOL/);
});
