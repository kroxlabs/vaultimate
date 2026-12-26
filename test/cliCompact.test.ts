import test from 'node:test';
import assert from 'node:assert/strict';
import { alternatives, compacted, fallbackChoice, summaryPrompt, switchable, transcript } from '../app/cli/compact';
import { classify } from '../app/cli/limits';
import { command, chatty, newState, type Env } from '../app/cli/commands';
import { accountOf } from '../app/cli/account';
import type { Conn } from '../app/cli/client';
import type { Msg } from '../app/cli/turn';

const conn = (name: string, kind: string, provider: string, model = 'm'): Conn => ({ name, kind, provider, url: '', model, hasKey: true });
const CONNS = [conn('claude-api', 'api', 'anthropic'), conn('gpt', 'api', 'openai'), conn('claude-pro', 'account', 'claude-code', ''), conn('sans-modele', 'api', 'anthropic', '')];
const convo = (): Msg[] => [
  { role: 'user', content: 'Que vaut le Nord ?' },
  { role: 'assistant', content: [{ type: 'text', text: 'Je regarde.' }, { type: 'tool_use', id: 't', name: 'ask', input: { question: 'Nord' } }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'Nord = 3 (notes/nord.md:4)' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'Le Nord vaut 3.' }] },
  { role: 'user', content: 'Et le Sud ?' },
  { role: 'assistant', content: [{ type: 'text', text: 'Le Sud vaut 5.' }] },
];

test('le résumé demandé contient la conversation, la consigne et le sujet à privilégier ; un gros texte garde début et fin', () => {
  const p = summaryPrompt(convo(), 'les valeurs');
  assert.match(p, /Résume la conversation/); assert.match(p, /Insiste sur : les valeurs/); assert.match(p, /Utilisateur : Que vaut le Nord \?/); assert.match(p, /Nord = 3/);
  assert.doesNotMatch(summaryPrompt(convo()), /Insiste sur/);
  const big = transcript([{ role: 'user', content: `DEBUT ${'x'.repeat(60_000)} FIN` }]);
  assert.ok(big.length < 41_000); assert.match(big, /^Utilisateur : DEBUT/); assert.match(big, /FIN$/); assert.match(big, /caractères omis au milieu/);
});

test('après compactage : le résumé, puis les deux derniers échanges ; toujours en alternance, première réponse d\'assistant jamais orpheline', () => {
  const m = compacted(convo(), '  Nord 3, Sud 5.  ');
  assert.deepEqual(m.map((x) => x.role), ['user', 'assistant', 'user', 'assistant']);
  assert.match(String(m[0].content), /Résumé de notre conversation[\s\S]*\nNord 3, Sud 5\.$/);
  assert.deepEqual([m[2].content, m[3].content], ['Et le Sud ?', 'Le Sud vaut 5.']);
  assert.deepEqual(compacted(convo(), 's', 1).map((x) => x.role), ['user', 'assistant'], 'une queue qui commence par l\'assistant est écartée');
  assert.equal(compacted([], 's').length, 2);
});

test('quelles limites se contournent, et vers où', () => {
  for (const [t, ok] of [['usage limit reached|1760000000', true], ['out of credits', true], ['429 too many requests', true], ['overloaded 529', true], ['prompt is too long', false], ['erreur banale', false]] as const) assert.equal(switchable(classify(t)), ok, t);
  assert.deepEqual(alternatives(CONNS, CONNS[1], chatty, (c) => accountOf(c) !== null).map((c) => c.name), ['claude-api', 'claude-pro'], 'clés d\'abord, puis comptes ; ni la connexion courante ni celle sans modèle');
});

test('bascule à la limite : propose les autres connexions, renvoie le choix, ou rien', async () => {
  let asked = ''; let items: { label: string; hint?: string }[] = []; const out: string[] = [];
  const mk = (pick: number | null, current: Conn | null = CONNS[0], conns = CONNS) => ({ conns, current, usable: chatty, isAccount: (c: Conn) => accountOf(c) !== null, choose: async (t: string, i: { label: string; hint?: string }[]) => { asked = t; items = i; return pick; }, out: (t: string) => out.push(t) });
  const quota = 'Claude AI usage limit reached|1760000000';
  const got = await fallbackChoice(quota, mk(0), classify(quota));
  assert.equal(got?.name, 'gpt'); assert.equal(asked, 'Limite d\'usage atteinte. Continuer ailleurs ?'); assert.deepEqual(items.map((i) => i.label), ['gpt', 'claude-pro', 'Rester ici']); assert.equal(items[1].hint, 'compte');
  assert.equal(await fallbackChoice(quota, mk(2), classify(quota)), null, 'Rester ici');
  assert.equal(await fallbackChoice(quota, mk(null), classify(quota)), null, 'Échap');
  assert.equal((await fallbackChoice(quota, mk(1), classify(quota)))?.name, 'claude-pro');
  asked = ''; assert.equal(await fallbackChoice('prompt is too long', mk(0), classify('prompt is too long')), null); assert.equal(asked, '', 'pas de question pour la mémoire pleine');
  assert.equal(await fallbackChoice(quota, mk(0, CONNS[0], [CONNS[0]]), classify(quota)), null); assert.match(out.join(''), /Aucune autre connexion utilisable/);
});

function setup(summary: string | null) {
  let out = ''; let prompt = '';
  const env = { out: (t: string) => { out += `${t}\n`; }, storeDir: '', system: '', agent: 'cli', app: {},
    summarize: async (p: string) => { prompt = p; return summary; } } as unknown as Env;
  return { env, out: () => out, prompt: () => prompt };
}

test('/compact remplace la conversation par son résumé, remet à zéro ce qui dépendait de l\'ancienne', async () => {
  const s = newState([], []); s.conv.messages = convo(); s.conv.lastIn = 90_000; s.session.id = 'sess'; s.sentCtx = 'x'; s.window = 200_000;
  const t = setup('Nord 3 ; Sud 5.');
  assert.equal(await command('/compact les valeurs', s, t.env), 'ok');
  assert.match(t.prompt(), /Insiste sur : les valeurs/); assert.equal(s.conv.messages.length, 4); assert.match(String(s.conv.messages[0].content), /Nord 3 ; Sud 5\./);
  assert.deepEqual([s.conv.lastIn, s.session.id, s.sentCtx, s.window], [undefined, '', '', 0]);
  assert.match(t.out(), /Conversation compactée : 6 messages → 4, environ [\d.  ]+ → [\d.  ]+ jetons/);
});

test('/compact : conversation vide, résumé en échec, ou pas de connexion — rien ne change', async () => {
  const empty = newState([], []); const e = setup('x'); await command('/compact', empty, e.env); assert.match(e.out(), /Rien à compacter/);
  const s = newState([], []); s.conv.messages = convo(); const f = setup(null); await command('/compact', s, f.env);
  assert.match(f.out(), /✗ Le résumé a échoué : la conversation est gardée/); assert.equal(s.conv.messages.length, 6);
  const g = setup('x'); delete (g.env as { summarize?: unknown }).summarize; await command('/compact', s, g.env); assert.match(g.out(), /✗ Le compactage demande une connexion/); assert.equal(s.conv.messages.length, 6);
  const h = setup('  '); await command('/compact', s, h.env); assert.match(h.out(), /✗ Le résumé a échoué/);
});
