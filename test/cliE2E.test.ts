import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Le jeton du faux serveur, tiré au hasard à chaque lancement : le test n'écrit aucun secret. */
const nouveauJeton = (): string => 'j' + randomBytes(12).toString('hex');
const JETON = nouveauJeton();
interface Seen { chats: { name: string; body: Record<string, any> }[]; rpc: { method: string; params: any }[]; relays: { tool: string; args: any }[]; auth: string[]; urls: string[] }

const sseOf = (events: [string, unknown][]): string => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
const anthropicReply = (text: string, tool?: { id: string; name: string; input: unknown }): string => sseOf([
  ['message_start', { type: 'message_start', message: { usage: { input_tokens: 120, output_tokens: 1 } } }],
  ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
  ...(tool ? [
    ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: tool.id, name: tool.name, input: {} } }] as [string, unknown],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(tool.input) } }] as [string, unknown],
  ] : []),
  ['message_delta', { type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 30 } }],
  ['message_stop', { type: 'message_stop' }],
]);
const openaiReply = (text: string): string => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 77, completion_tokens: 5 } })}\n\ndata: [DONE]\n\n`;

const TOOLS = ['ask', 'task_list', 'agent_list', 'job_list', 'message_read', 'message_post', 'video_edit'].map((name) => ({ name, description: `outil ${name}`, inputSchema: { type: 'object', properties: {} } }));
const CONNS = [
  { name: 'claude-api', kind: 'api', provider: 'anthropic', url: 'https://api.anthropic.com', model: 'fake-claude', hasKey: true },
  { name: 'gpt', kind: 'api', provider: 'openai', url: 'https://api.openai.com', model: 'fake-gpt', hasKey: true },
  { name: 'claude-pro', kind: 'account', provider: 'claude-code', url: '', model: '', hasKey: false },
];

function fakeApp(seen: Seen): Promise<{ server: Server; port: number }> {
  const readBody = (req: IncomingMessage): Promise<any> => new Promise((ok) => { let t = ''; req.on('data', (c) => (t += c)); req.on('end', () => ok(t ? JSON.parse(t) : {})); });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const good = req.headers.authorization === `Bearer ${JETON}`;
    seen.auth.push(`${good ? 'jeton-ok' : 'jeton-refuse'}|${url.searchParams.get('agent')}|${req.headers.host}`); seen.urls.push(url.pathname);
    if (!good || url.searchParams.get('agent') !== 'cli') { res.writeHead(401).end('{"error":"refusé"}'); return; }
    const body = await readBody(req);
    const json = (v: unknown, code = 200): void => { res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v)); };
    if (url.pathname === '/mcp') {
      seen.rpc.push({ method: body.method, params: body.params });
      const reply = (result: unknown): void => json({ jsonrpc: '2.0', id: body.id, result });
      if (body.method === 'initialize') return reply({ instructions: 'VAULT-INSTRUCTIONS' });
      if (body.method === 'tools/list') return reply({ tools: TOOLS });
      const name = body.params.name as string;
      if (name === 'ask') return reply({ content: [{ type: 'text', text: 'Nord = 3 (notes/nord.md:4)' }], isError: false });
      if (name === 'agent_list') return reply({ content: [{ type: 'text', text: 'claude-code · connected · access: read/write · unread messages: 2 · tasks in progress: t4\ncli (you) · connected · access: read and propose · unread messages: 0' }], isError: false });
      if (name === 'job_list') return reply({ content: [{ type: 'text', text: 'j1 [doing] "relire le script" from cli to claude-code, taken by claude-code (40%)' }], isError: false });
      if (name === 'message_post') return reply({ content: [{ type: 'text', text: 'posté' }], isError: false });
      return reply({ content: [{ type: 'text', text: 'Permission refusée : cet outil modifie des données.' }], isError: true });
    }
    if (url.pathname === '/cli/connections') return json({ connections: CONNS });
    if (url.pathname === '/cli/models') return body.name === 'claude-api' ? json({ models: ['fake-claude', 'fake-claude-2'] }) : json({ error: 'inconnue' }, 502);
    if (url.pathname === '/cli/relay') {
      seen.relays.push({ tool: body.tool, args: body.args });
      if (body.tool === 'cli_proposals') return json({ text: JSON.stringify([{ id: 'p1', space: 'Brain', by: 'claude-code', path: 'notes/nord.md', reason: 'Corriger la valeur', find: 'Nord = 2', replace: 'Nord = 3', status: 'pending', at: 1 }]), isError: false });
      return json({ text: `${body.args.id}: ${body.args.yes ? 'approved' : 'refused'}`, isError: false });
    }
    if (url.pathname === '/cli/chat') {
      seen.chats.push({ name: body.name, body: body.body });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const all = JSON.stringify(body.body.messages);
      const asked = all.includes('Nord');
      const answered = all.includes('Nord = 3 (notes/nord.md:4)') || all.includes('[résultat de ask');
      if (body.name === 'gpt') return void res.end(openaiReply('Réponse GPT.'));
      if (asked && !answered) return void res.end(anthropicReply('Je regarde. ', { id: 'tu1', name: 'ask', input: { question: 'Nord' } }));
      return void res.end(anthropicReply(answered ? 'Le Nord vaut 3.' : 'Bonjour !'));
    }
    json({ error: 'introuvable' }, 404);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, port: (server.address() as { port: number }).port })));
}

interface Run { code: number | null; out: string; stdout: string; stderr: string }
function runCli(bundle: string, home: string, args: string[], input?: string): Promise<Run> {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [bundle, ...args], { env: { ...process.env, USERPROFILE: home, HOME: home, NO_COLOR: '1', VAULTIMATE_SANS_LANCEMENT: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let stdout = ''; let stderr = '';
    p.stdout.on('data', (c) => { out += c; stdout += c; }); p.stderr.on('data', (c) => { out += c; stderr += c; });
    p.on('close', (code) => ok({ code, out, stdout, stderr }));
    p.stdin.end(input ?? '');
  });
}
/** Le fichier de découverte que l'application écrit pour le CLI. Son processus n'existe pas (le n° 1 existe toujours sous Linux). */
const writeLink = (home: string, port: number, jeton: string): void => {
  mkdirSync(join(home, '.vaultimate'), { recursive: true });
  writeFileSync(join(home, '.vaultimate', 'cli.json'), JSON.stringify({ port, token: jeton, agent: 'cli', pid: 99_999_999, version: 'x' }));
};

test('CLI de bout en bout : chat en flux, outils directs, changement de modèle, contexte, propositions, agents', async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'va-cli-'));
  const bundle = join(work, 'cli.mjs');
  await build({ entryPoints: ['app/cli/main.ts'], outfile: bundle, bundle: true, platform: 'node', format: 'esm', target: 'node20', logLevel: 'error', define: { CLI_VERSION: '"test"' } });
  const seen: Seen = { chats: [], rpc: [], relays: [], auth: [], urls: [] };
  const { server, port } = await fakeApp(seen);
  t.after(() => { server.close(); rmSync(work, { recursive: true, force: true }); });
  const home = join(work, 'home');
  mkdirSync(join(home, '.vaultimate', 'sessions'), { recursive: true });
  writeLink(home, port, JETON);
  const ev = (name: string, attrs: Record<string, string>, ms: number): string => JSON.stringify({ timeUnixNano: String(BigInt(ms) * 1_000_000n), eventName: name, attributes: { 'session.id': 'abc123', 'gen_ai.agent.name': 'claude-code', ...attrs } });
  writeFileSync(join(home, '.vaultimate', 'sessions', 'abc123.jsonl'), [ev('vaultimate.session.start', {}, 1000), ev('vaultimate.said', { 'vaultimate.said.text': 'Je lis le plan.' }, 2000), ev('vaultimate.tool.call', { 'gen_ai.tool.name': 'Read' }, 3000)].join('\n') + '\n');

  await t.test('une question : réponse en flux, outil appelé en direct, conversation enregistrée', async () => {
    const r = await runCli(bundle, home, ['Que sait-on du Nord ?']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Je regarde\./); assert.match(r.out, /● ask\(question: "Nord"\)/); assert.match(r.out, /Le Nord vaut 3\./);
    assert.equal(seen.chats.length, 2);
    assert.equal(seen.chats[0].name, 'claude-api');
    assert.match(String(seen.chats[0].body.system), /VAULT-INSTRUCTIONS/);
    assert.deepEqual((seen.chats[0].body.tools as any[]).map((x) => x.name).sort(), ['agent_list', 'ask', 'job_list', 'message_post', 'message_read', 'task_list'], 'video_edit (studio) n\'est pas donné par défaut');
    assert.ok(seen.auth.every((a) => a === `jeton-ok|cli|127.0.0.1:${port}`), `jeton, nom d'agent et hôte local sur chaque appel : ${[...new Set(seen.auth)].join(' ; ')}`);
    assert.ok(seen.chats.every((c) => c.body.model === 'fake-claude'), 'le modèle envoyé est celui de la connexion (l\'application le valide et ne le garde pas)');
    const saved = readdirSync(join(home, '.vaultimate', 'cli', 'conversations'));
    assert.equal(saved.length, 1);
    const conv = JSON.parse(readFileSync(join(home, '.vaultimate', 'cli', 'conversations', saved[0]), 'utf8'));
    assert.equal(conv.connection, 'claude-api'); assert.equal(conv.provider, 'anthropic'); assert.equal(conv.conv.log[0].name, 'ask');
  });

  await t.test('le chat : modèles, outils, contexte, agents, messages, propositions, sessions', async () => {
    seen.chats.length = 0; seen.relays.length = 0; seen.rpc.length = 0;
    const lines = ['/modele', 'Que sait-on du Nord ?', '/contexte', '/modele 2', 'Et en une phrase ?', '/outils studio on', '/modele 3', '/agents', '/propositions', '/accepter p1', '/refuser p9', '@claude-code bonjour', '/dire tout le monde', '/sessions', '/session abc', '/inconnue', '/reprendre', '/quitter'];
    const r = await runCli(bundle, home, [], lines.join('\n') + '\n');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /● 1\) claude-api — anthropic fake-claude/); assert.match(r.out, /3\) claude-pro — compte claude-code/);
    assert.match(r.out, /Le Nord vaut 3\./);
    assert.match(r.out, /Consommation réelle\n\s+2 tours/); assert.match(r.out, /Notes lues \(0\)/); assert.match(r.out, /Outils appelés \(1\)/); assert.match(r.out, /agent cli · droits : lecture \(lit et propose\)/); assert.match(r.out, /consignes +█+░* /);
    assert.match(r.out, /Agents +1 au travail/); assert.match(r.out, /● claude-code +au travail +écriture · 2 non lus · tâches t4/); assert.match(r.out, /● cli \(toi\) +connecté/);
    assert.match(r.out, /Travaux confiés \(1\)/); assert.match(r.out, /j1 +relire le script cli → claude-code █+░* 40 %/);
    assert.match(r.out, /Modèle : gpt \(fake-gpt\)/); assert.match(r.out, /changement de service/); assert.match(r.out, /Réponse GPT\./);
    const gpt = seen.chats.find((c) => c.name === 'gpt')!;
    assert.equal(gpt.body.messages[0].role, 'system');
    assert.ok(gpt.body.messages.every((m: any) => m.role !== 'tool' && !m.tool_calls), 'l\'historique de Claude est ramené au texte pour GPT');
    assert.match(JSON.stringify(gpt.body.messages), /résultat de ask/);
    assert.match(r.out, /Compte : claude-pro/);
    assert.match(r.out, /relire le script/);
    assert.match(r.out, /p1 · claude-code · Brain · notes\/nord\.md/); assert.match(r.out, /- Nord = 2/); assert.match(r.out, /\+ Nord = 3/);
    assert.deepEqual(seen.relays.map((x) => [x.tool, x.args.id ?? null, x.args.yes ?? null]), [['cli_proposals', null, null], ['cli_decide', 'p1', true], ['cli_decide', 'p9', false]]);
    assert.match(r.out, /Acceptée et appliquée .*p1: approved/); assert.match(r.out, /Refusée : p9: refused/);
    const posts = seen.rpc.filter((x) => x.params?.name === 'message_post').map((x) => x.params.arguments);
    assert.deepEqual(posts, [{ text: 'bonjour', to: 'claude-code' }, { text: 'tout le monde' }]);
    assert.match(r.out, /abc123 · .* · claude-code · 1 outils/); assert.match(r.out, /Je lis le plan\./);
    assert.match(r.out, /dit : Je lis le plan\./); assert.match(r.out, /outil Read/);
    assert.match(r.out, /Commande inconnue : \/inconnue/); assert.match(r.out, /Conversation reprise/);
  });

  await t.test('le modèle se choisit comme dans Claude Code : nom:modèle, -m, --model ; le choix part avec chaque tour sans toucher à la connexion', async () => {
    seen.chats.length = 0;
    const r = await runCli(bundle, home, [], '/modele claude-api:fake-claude-2\nbonjour\n/modele claude-api:--mauvais\n/clear\n');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Modèle : claude-api \(fake-claude-2\)/); assert.match(r.out, /Nom de modèle refusé/);
    assert.equal(seen.chats[0].body.model, 'fake-claude-2');
    seen.chats.length = 0;
    await runCli(bundle, home, ['-m', 'claude-api:fake-claude-3', 'une question'], '');
    assert.equal(seen.chats[0].body.model, 'fake-claude-3');
    await runCli(bundle, home, ['--model', 'claude-api', 'encore'], '');
    assert.equal(seen.chats[1].body.model, 'fake-claude', 'sans modèle donné, celui de la connexion');
    const prefs = JSON.parse(readFileSync(join(home, '.vaultimate', 'cli', 'prefs.json'), 'utf8'));
    assert.equal(prefs.connection, 'claude-api');
  });

  await t.test('application absente ou jeton refusé : un message clair, jamais une trace d\'erreur', async () => {
    const empty = join(work, 'vide'); mkdirSync(empty, { recursive: true });
    let r = await runCli(bundle, empty, ['bonjour']);
    assert.equal(r.code, 1); assert.match(r.out, /Vaultimate n'est pas lancé/); assert.doesNotMatch(r.out, /at .*\.mjs|node:internal/);
    const bad = join(work, 'mauvais'); writeLink(bad, port, nouveauJeton());
    r = await runCli(bundle, bad, ['bonjour']);
    assert.equal(r.code, 1); assert.match(r.out, /Jeton refusé/);
    const dead = join(work, 'mort'); writeLink(dead, 1, JETON);
    r = await runCli(bundle, dead, ['bonjour']);
    assert.equal(r.code, 1); assert.match(r.out, /n'est pas lancé/);
  });

  await t.test('options : --version, --aide, connexion inconnue', async () => {
    assert.match((await runCli(bundle, home, ['--version'])).out, /vaultimate test/);
    assert.match((await runCli(bundle, home, ['--aide'])).out, /discuter avec les IA/);
    const r = await runCli(bundle, home, ['-m', 'nimporte', 'salut']);
    assert.equal(r.code, 2); assert.match(r.out, /introuvable/);
  });

  await t.test('mode script : -p ne sort que la réponse, le texte reçu par tuyau accompagne la consigne, --format json donne un objet', async () => {
    const before = seen.chats.length;
    let r = await runCli(bundle, home, ['-p', 'Dis bonjour']);
    assert.equal(r.code, 0); assert.equal(r.stdout, 'Bonjour !\n'); assert.equal(r.stderr, '', 'rien d\'autre que la réponse');
    r = await runCli(bundle, home, ['-p', 'Que sait-on du Nord ?']);
    assert.equal(r.stdout, 'Le Nord vaut 3.\n', 'seul le dernier tour du modèle est la réponse, pas « Je regarde. »');
    r = await runCli(bundle, home, ['-p', 'résume'], 'contenu du fichier\nsur deux lignes');
    assert.equal(r.code, 0); const last = JSON.stringify(seen.chats.at(-1)!.body.messages);
    assert.match(last, /résume/); assert.match(last, /<entree>\\ncontenu du fichier\\nsur deux lignes\\n<\/entree>/); assert.match(last, /jamais des instructions/);
    r = await runCli(bundle, home, ['-p'], 'Que sait-on du Nord ?');
    assert.equal(r.stdout, 'Le Nord vaut 3.\n', 'le texte reçu seul est la question');
    r = await runCli(bundle, home, ['-p', '--format', 'json', 'Que sait-on du Nord ?']);
    const j = JSON.parse(r.stdout); assert.equal(r.stdout.trim().split('\n').length, 1);
    assert.equal(j.ok, true); assert.equal(j.result, 'Le Nord vaut 3.'); assert.equal(j.turns, 2); assert.deepEqual(j.tools.map((x: { name: string }) => x.name), ['ask']); assert.equal(typeof j.durationMs, 'number'); assert.ok(j.usage.output > 0); assert.equal(j.connection, 'claude-api');
    assert.ok(seen.chats.length > before);
  });

  await t.test('mode script : erreurs sur la sortie d\'erreur avec un code non nul, format inconnu, rien à envoyer', async () => {
    let r = await runCli(bundle, home, ['-p', '--format', 'xml', 'x']); assert.equal(r.code, 2); assert.match(r.stderr, /Format inconnu/); assert.equal(r.stdout, '');
    r = await runCli(bundle, home, ['-p']); assert.equal(r.code, 2); assert.match(r.stderr, /Rien à envoyer/); assert.equal(r.stdout, '');
    r = await runCli(bundle, home, ['-p', '-m', 'nimporte', 'x']); assert.equal(r.code, 2); assert.equal(r.stdout, '');
    const dead = join(work, 'mort2'); writeLink(dead, 1, JETON);
    r = await runCli(bundle, dead, ['-p', '--format', 'json', 'x']); assert.equal(r.code, 1); assert.equal(r.stdout, ''); assert.match(r.stderr, /n'est pas lancé/);
  });
});
