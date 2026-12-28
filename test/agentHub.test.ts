import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blankHub, directory, endRun, hubView, blankHubUi, parseHub, route, serializeHub, startRun, wakeFor, type Conn, type Hub } from '../app/src/agentHub';
import { runAgent, toolsFor, type ToolDef, type ToolReply } from '../app/src/agentRun';
import { jobTool, type Job } from '../app/src/jobs';

const conns: Conn[] = [
  { name: 'gpt', kind: 'api', provider: 'openai', url: 'https://api.openai.com', model: 'm', hasKey: true },
  { name: 'claude-code', kind: 'account', provider: 'claude-code', url: '', model: '', hasKey: false },
  { name: 'wan', kind: 'generator', provider: 'generator', url: 'http://127.0.0.1:8188', model: 'wan-2.2', hasKey: false },
  { name: 'sans-cle', kind: 'api', provider: 'anthropic', url: 'https://api.anthropic.com', model: 'm', hasKey: false },
];
const NOW = new Date(2026, 11, 12, 15).getTime();
const job = (to: string, cap: string, by = 'claude'): Job => { const l: Job[] = []; jobTool(l, 'job_create', { title: 'T', to, cap }, by, NOW - 1000); return l[0]; };
const ready = (over: Partial<Hub['rules'][string]> = {}): Hub => { const h = blankHub(); h.rules['claude-code'] = { wake: true, tools: ['studio'], ask: false, perDay: 2, minutes: 30, ...over }; return h; };

test('choix : ce que vous dites, puis le réglage, puis personne', () => {
  const h = blankHub(); h.prefs.montage = 'claude-code';
  assert.equal(route(h, 'gpt', 'montage'), 'gpt');
  assert.equal(route(h, '', 'montage'), 'claude-code');
  assert.equal(route(h, undefined, 'script'), '');
  h.prefs.montage = 'gpt';
  assert.equal(route(h, '', 'montage'), 'gpt', 'changer le choix change qui reçoit');
});

test('réveil : jamais au-delà des règles', () => {
  const state = (h: Hub, j: Job) => wakeFor(h, conns, j, NOW);
  assert.equal(state(blankHub(), job('claude-code', 'montage')).state, 'none', 'non réveillable par défaut');
  assert.equal(state(ready(), job('claude-code', 'montage')).state, 'auto');
  assert.equal(state(ready({ ask: true }), job('claude-code', 'montage')).state, 'ask');
  assert.equal(state(ready(), job('claude-code', '')).state, 'ask', 'nature inconnue : on demande');
  assert.equal(state(ready(), job('claude-code', 'planifier')).state, 'blocked', 'outil non coché');
  assert.equal(state(ready(), job('claude-code', 'coder')).state, 'blocked');
  assert.equal(state(ready(), job('', 'montage')).state, 'none', 'travail sans destinataire');
  assert.equal(state(ready(), job('claude-code', 'montage', 'claude-code')).state, 'none', 'pas pour soi-même');
  for (const name of ['wan', 'sans-cle', 'inconnue']) { const h = ready(); h.rules[name] = h.rules['claude-code']; assert.equal(state(h, job(name, 'montage')).state, 'none', name); }
});

test('réveil : limite par jour, un seul à la fois, jamais deux essais sans vous', () => {
  const h = ready(), j = job('claude-code', 'montage');
  const run = startRun(h, j, 'claude-code', NOW);
  assert.equal(wakeFor(h, conns, job('claude-code', 'montage'), NOW).state, 'blocked');
  j.status = 'running'; j.taker = 'claude-code';
  assert.ok(endRun(run, j, 'ok', 'fini sans rendre', 10, NOW + 1000));
  assert.equal(run.status, 'failed');
  assert.equal(j.status, 'waiting');
  assert.equal(wakeFor(h, conns, j, NOW + 2000).state, 'ask', 'déjà essayé : on demande');
  const second = startRun(h, j, 'claude-code', NOW + 3000); j.status = 'done';
  assert.equal(endRun(second, j, 'ok', '', 0, NOW + 4000), false);
  assert.match((wakeFor(h, conns, job('claude-code', 'montage'), NOW + 5000) as { why: string }).why, /limite du jour/);
  const later = job('claude-code', 'montage'); later.created = NOW + 86_400_000;
  assert.equal(wakeFor(h, conns, later, later.created).state, 'auto', 'le lendemain, le compte repart');
});

test('réglages relus prudemment, réveil interrompu signalé', () => {
  const h = parseHub(JSON.stringify({ rules: { a: { wake: 'oui', perDay: 9999, tools: ['studio', 'ide', 'x'] } }, prefs: { montage: '../x', script: 'gpt', rien: 'a' }, runs: [{ id: 'w1', job: 'j1', ai: 'a', status: 'running' }] }));
  assert.deepEqual(h.rules.a, { wake: false, tools: ['studio', 'ide'], ask: true, perDay: 50, minutes: 30 });
  assert.deepEqual(h.prefs, { script: 'gpt' });
  assert.equal(h.runs[0].status, 'failed');
  assert.deepEqual(parseHub(serializeHub(h)).prefs, h.prefs);
  assert.deepEqual(parseHub('pas du json'), blankHub());
});

test('annuaire et écran : noms échappés, clé jamais affichée', () => {
  const h = ready(); h.prefs.script = 'gpt';
  const d = directory(h, conns, ['codex']);
  assert.match(d, /script .*the user chose gpt/);
  assert.match(d, /codex .*not woken/);
  const html = hubView(h, conns, ['<img>'], blankHubUi(), NOW, () => 'il y a 1 min');
  assert.ok(!html.includes('<img>') && html.includes('&lt;img&gt;'));
  assert.ok(html.includes('type="password"') && !/value="sk-/.test(html));
});

const TOOLS = JSON.parse(readFileSync('app/tools.json', 'utf8')) as ToolDef[];

test('outils d’une IA réveillée : ceux de l’outil, sans délégation en chaîne', () => {
  const names = toolsFor(TOOLS, 'montage', []).map((t) => t.name);
  assert.ok(names.includes('video_edit') && names.includes('job_take'));
  assert.ok(!names.includes('job_create') && !names.includes('dev_files') && !names.includes('propose_edit'));
});

const anthropicTurns = [
  { stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 't1', name: 'job_take', input: { id: 'j1' } }, { type: 'tool_use', id: 't2', name: 'tool_interdit', input: {} }] },
  { stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: 'Fini.' }] },
];
const openaiTurns = [
  { usage: { total_tokens: 15 }, choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'job_take', arguments: '{"id":"j1"}' } }, { id: 't2', type: 'function', function: { name: 'job_take', arguments: '{cassé' } }] } }] },
  { usage: { total_tokens: 2 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Fini.' } }] },
];
for (const [provider, turns] of [['anthropic', anthropicTurns], ['openai', openaiTurns]] as const) {
  test(`boucle ${provider} : outil appelé, erreurs rendues à l’IA, fin`, async () => {
    const sent: Record<string, unknown>[] = [], called: string[] = [];
    const out = await runAgent({
      provider, system: 's', task: 'Do job j1.', tools: toolsFor(TOOLS, 'montage', []),
      chat: async (b) => { sent.push(JSON.parse(JSON.stringify(b))); return turns[sent.length - 1]; },
      call: async (n): Promise<ToolReply> => { called.push(n); return { text: 'pris', isError: false, images: [{ mime: 'image/png', data: 'AA' }] }; },
      halt: () => '',
    });
    assert.deepEqual(out, { ok: true, text: 'Fini.', tokens: 17 });
    assert.deepEqual(called, ['job_take'], 'ni outil hors liste, ni arguments cassés');
    const next = sent[1].messages as Record<string, unknown>[];
    if (provider === 'anthropic') {
      assert.equal((next[1].content as { type: string }[])[0].type, 'thinking', 'la réflexion repart telle quelle');
      const results = next[2].content as { tool_use_id: string; is_error: boolean }[];
      assert.deepEqual(results.map((r) => [r.tool_use_id, r.is_error]), [['t1', false], ['t2', true]]);
    } else {
      assert.deepEqual(next.filter((m) => m.role === 'tool').map((m) => m.tool_call_id), ['t1', 't2']);
      assert.match(String(next.find((m) => m.tool_call_id === 't1')?.content), /cannot be shown/);
    }
  });
}

test('boucle : arrêt demandé, refus, trop de tours', async () => {
  const base = { provider: 'anthropic', system: 's', task: 't', tools: [] as ToolDef[], call: async (): Promise<ToolReply> => ({ text: '', isError: false }) };
  assert.equal((await runAgent({ ...base, chat: async () => ({}), halt: () => 'Arrêté par vous.' })).text, 'Arrêté par vous.');
  assert.equal((await runAgent({ ...base, chat: async () => ({ stop_reason: 'refusal', content: [] }), halt: () => '' })).ok, false);
  assert.match((await runAgent({ ...base, chat: async () => ({ stop_reason: 'pause_turn', content: [] }), halt: () => '', maxTurns: 3 })).text, /3 tours/);
});

test('« Détailler » : l’IA réveillée pour relire du code peut lire la carte et proposer des noms', () => {
  const all = ['project_structure', 'project_describe', 'video_edit'].map((name) => ({ name, description: '', inputSchema: {} })) as ToolDef[];
  assert.deepEqual(toolsFor(all, 'relire-code', []).map((t) => t.name), ['project_structure', 'project_describe']);
});
