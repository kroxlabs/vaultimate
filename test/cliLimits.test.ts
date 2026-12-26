import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, contextUse, contextWindow, dollars, parseRateLimit, pct, resetText, windowName } from '../app/cli/limits';
import { readAccountTurn } from '../app/cli/account';
import { newConversation, type LoopEvent } from '../app/cli/loop';
import { readTurn } from '../app/cli/turn';
import type { SseEvent } from '../app/cli/sse';
import { command, newState, type Env } from '../app/cli/commands';
import { makeTheme, Renderer } from '../app/cli/ui';

const data = (v: unknown): SseEvent => ({ event: 'message', data: JSON.stringify(v) });
const exit = (code: number): SseEvent => ({ event: 'exit', data: JSON.stringify({ code, stderr: '' }) });
async function* feed(list: SseEvent[]): AsyncGenerator<SseEvent> { for (const e of list) yield e; }
const plain = makeTheme(false, false);
const clean = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');
const NOW = new Date(2026, 11, 15, 16, 20, 0).getTime();

test('les fenêtres de limite ont un nom lisible', () => {
  assert.equal(windowName('five_hour'), '5 heures'); assert.equal(windowName('seven_day'), '7 jours');
  assert.equal(windowName('seven_day_opus'), '7 jours (Opus)'); assert.equal(windowName(''), 'usage'); assert.equal(windowName('autre_chose'), 'autre chose');
});

test('l\'événement de limite d\'un compte Claude : ok, bientôt, atteinte ; forme inconnue ignorée', () => {
  const ev = (status: string, extra: object = {}) => ({ type: 'rate_limit_event', rate_limit_info: { status, rateLimitType: 'five_hour', resetsAt: 1_800_000_000, ...extra } });
  assert.deepEqual(parseRateLimit(ev('allowed')), { status: 'ok', window: '5 heures', resetsAt: 1_800_000_000_000, used: null });
  assert.equal(parseRateLimit(ev('allowed_warning', { utilization: 85 }))!.used, 0.85);
  assert.equal(parseRateLimit(ev('allowed_warning', { utilization: 0.5 }))!.used, 0.5);
  assert.equal(parseRateLimit(ev('rejected'))!.status, 'blocked');
  assert.equal(parseRateLimit({ type: 'rate_limit_event' }), null); assert.equal(parseRateLimit({ type: 'autre' }), null);
});

test('l\'heure de reprise se dit en heures et minutes', () => {
  assert.equal(resetText(NOW + 130 * 60000, NOW), 'à 18 h 30 (dans 2 h 10)');
  assert.equal(resetText(NOW + 5 * 60000, NOW), 'à 16 h 25 (dans 5 min)');
  assert.match(resetText(NOW + 3 * 86400000, NOW), /^le 18\/12 à 16 h 20 \(dans 3 j\)$/);
});

test('une limite se reconnaît dans le message d\'erreur, avec quoi faire', () => {
  const q = classify('Claude AI usage limit reached|1800000000')!;
  assert.equal(q.kind, 'quota'); assert.equal(q.resetsAt, 1_800_000_000_000); assert.match(q.hint, /\/modele/);
  assert.equal(classify('You\'ve hit your limit · resets 6pm (Europe/Paris)')!.resetsText, '6pm (Europe/Paris)');
  assert.equal(classify('Your workspace is out of credits')!.kind, 'credits');
  assert.equal(classify('HTTP 429 Too Many Requests')!.kind, 'taux');
  assert.equal(classify('overloaded_error')!.kind, 'surcharge');
  assert.equal(classify('prompt is too long: 250000 tokens > 200000 maximum')!.kind, 'contexte');
  assert.equal(classify('connection reset'), null); assert.equal(classify(''), null);
});

test('mémoire du modèle, pourcentages, dollars', () => {
  assert.equal(contextWindow('claude-sonnet-4', 'anthropic'), 200_000); assert.equal(contextWindow('sonnet[1m]', 'anthropic'), 1_000_000);
  assert.equal(contextWindow('gpt-5', 'openai'), 400_000); assert.equal(contextWindow('gpt-4o', 'openai'), 128_000);
  assert.equal(pct(contextUse(50_000, 200_000)), '25 %'); assert.equal(contextUse(1, 0), 0);
  assert.equal(dollars(0.0421), '0,04 $'); assert.equal(dollars(0.004), '0,0040 $');
});

test('la réflexion est lue dans les flux : API Anthropic, compte Claude (fil et bloc entier), Codex', async () => {
  const th: string[] = [];
  await readTurn('anthropic', feed([data({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Je cherche.' } }), data({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Voilà' } })]), () => {}, (s) => th.push(s));
  assert.deepEqual(th, ['Je cherche.']);
  const seen: LoopEvent[] = [];
  await readAccountTurn('claude', feed([data({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Hmm' } } }), data({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Hmm' }] } }), data({ type: 'result', result: 'ok', usage: {} }), exit(0)]), newConversation(), (e) => seen.push(e));
  assert.equal(seen.filter((e) => e.t === 'think').length, 1, 'pas de doublon entre le fil et le bloc entier');
  const cx: LoopEvent[] = [];
  await readAccountTurn('codex', feed([data({ type: 'item.completed', item: { type: 'reasoning', text: 'Plan' } }), data({ type: 'item.completed', item: { type: 'agent_message', text: 'Fait' } }), exit(0)]), newConversation(), (e) => cx.push(e));
  assert.deepEqual(cx.filter((e) => e.t === 'think'), [{ t: 'think', s: 'Plan\n' }]);
});

test('un compte Claude annonce limites, coût et mémoire', async () => {
  const seen: LoopEvent[] = [];
  const conv = newConversation();
  await readAccountTurn('claude', feed([
    data({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'five_hour', resetsAt: 1_800_000_000, utilization: 0.9 } }),
    data({ type: 'result', result: 'ok', total_cost_usd: 0.05, modelUsage: { 'claude-sonnet': { contextWindow: 1_000_000 } }, usage: { input_tokens: 10 } }), exit(0)]), conv, (e) => seen.push(e));
  assert.deepEqual(seen.find((e) => e.t === 'limits'), { t: 'limits', info: { status: 'warning', window: '5 heures', resetsAt: 1_800_000_000_000, used: 0.9 } });
  assert.deepEqual(seen.find((e) => e.t === 'meta'), { t: 'meta', costUsd: 0.05, window: 1_000_000 });
});

function render(events: LoopEvent[], opts = {}): string {
  let out = ''; const r = new Renderer(plain, (s) => { out += s; }, false, () => NOW, opts);
  r.begin(); for (const e of events) r.event(e); return out;
}
const usage = (i: number, o = 0, c = 0) => ({ input: i, output: o, cacheRead: c, cacheWrite: 0 });

test('la réflexion s\'affiche avant la réponse : quelques lignes, complète ou masquée', () => {
  const think = [{ t: 'think', s: 'un\ndeux\ntrois\nquatre\ncinq\nsix' }, { t: 'text', s: 'Réponse.\n' }, { t: 'end', reason: 'done', detail: '' }] as LoopEvent[];
  const court = render(think);
  assert.match(court, /^∴ Réflexion · 6 lignes\n  │ un\n  │ deux\n  │ trois\n  │ quatre\n  │ … \+2 lignes \(\/reflexion complet\)\n● Réponse\./);
  assert.match(render(think, { think: 'complet' }), /│ six\n● Réponse/);
  assert.doesNotMatch(render(think, { think: 'masque' }), /∴|un\n/);
  assert.match(render([{ t: 'think', s: 'x' }, { t: 'tool', name: 'ask', args: {} }, { t: 'end', reason: 'done', detail: '' }]), /^∴ Réflexion · 1 ligne\n  │ x\n● ask/);
});

test('le bilan : durée, jetons, outils, mémoire du modèle, coût ; alerte à 80 %', () => {
  const o = render([{ t: 'usage', turn: usage(1000, 200, 3000), total: usage(0) }, { t: 'meta', costUsd: 0.042, window: 200_000 }, { t: 'end', reason: 'done', detail: '' }]);
  assert.match(o, /◆ 0,0 s · 4.000 ↑ 200 ↓ · mémoire 2 % · 0,04 \$/);
  const full = render([{ t: 'usage', turn: usage(170_000), total: usage(0) }, { t: 'end', reason: 'done', detail: '' }], { window: 200_000 });
  assert.match(full, /mémoire 85 %/); assert.match(full, /◆ Mémoire du modèle à 85 % · \/compact la résume, \/nouveau repart de zéro/);
  assert.doesNotMatch(render([{ t: 'usage', turn: usage(100_000), total: usage(0) }, { t: 'end', reason: 'done', detail: '' }], { window: 200_000 }), /Mémoire du modèle à/);
});

test('une limite atteinte s\'affiche en clair, avec la reprise et quoi faire', () => {
  const o = clean(render([{ t: 'end', reason: 'error', detail: 'Claude AI usage limit reached|' + String(Math.floor((NOW + 130 * 60000) / 1000)) }]));
  assert.match(o, /^◆ Limite d'usage atteinte\n  ⎿ Reprise à 18 h 30 \(dans 2 h 10\)\.\n  ⎿ Attends la reprise ou change de connexion avec \/modele\./);
  assert.match(clean(render([{ t: 'end', reason: 'error', detail: 'You\'ve hit your limit · resets 6pm' }])), /Reprise : 6pm\./);
  assert.match(clean(render([{ t: 'end', reason: 'error', detail: 'Your workspace is out of credits' }])), /◆ Plus de crédits/);
  assert.match(render([{ t: 'end', reason: 'error', detail: 'réseau coupé' }]), /^✗ réseau coupé/);
  const warn = clean(render([{ t: 'limits', info: { status: 'warning', window: '5 heures', resetsAt: NOW + 3_600_000, used: 0.9 } }]));
  assert.match(warn, /◆ Limite 5 heures bientôt atteinte \(90 % utilisés\) · reprise à 17 h 20 \(dans 1 h 00\)/);
  assert.match(clean(render([{ t: 'limits', info: { status: 'blocked', window: '7 jours', resetsAt: null, used: null } }])), /◆ Limite atteinte · 7 jours/);
  assert.equal(render([{ t: 'limits', info: { status: 'ok', window: '5 heures', resetsAt: null, used: null } }]), '');
});

test('/usage résume la conversation et les limites ; /reflexion règle l\'affichage', async () => {
  const s = newState([], []); let out = '';
  const env = { out: (t: string) => { out += `${t}\n`; } } as unknown as Env;
  s.conv.usage = usage(1000, 200, 9000); s.conv.turns = 3; s.conv.lastIn = 20_000; s.conv.cost = 0.12;
  s.limits['5 heures'] = { status: 'warning', window: '5 heures', resetsAt: NOW + 3_600_000, used: 0.82 };
  assert.equal(await command('/usage', s, env), 'ok');
  assert.match(out, /Cette conversation/); assert.match(out, /Tours +3/); assert.match(out, /10.000 jetons \(dont 9.000 lus en cache : 90 %\)/);
  assert.match(out, /Mémoire +10 % de 200.000 jetons \(estimé\)/); assert.match(out, /Coût +0,12 \$ \(donné par le compte\)/);
  assert.match(out, /5 heures +bientôt atteinte · 82 % utilisés · reprise à/);
  out = ''; await command('/reflexion complet', s, env); assert.equal(s.think, 'complet'); assert.match(out, /Réflexion : complet/);
  await command('/reflexion off', s, env); assert.equal(s.think, 'masque');
  out = ''; await command('/reflexion bof', s, env); assert.match(out, /✗/); assert.equal(s.think, 'masque');
  out = ''; await command('/limites', s, env); assert.match(out, /Limites du compte/);
  const vide = newState([], []); out = ''; await command('/usage', vide, env); assert.match(out, /Aucune limite vue/);
});
