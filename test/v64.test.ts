/*
 * Copyright 2026 Krox Labs. AGPL-3.0-only.
 */
import { strict as assert } from 'node:assert';
import path from 'node:path';
import { test } from 'node:test';
import { analyse, grouped, wakeAct, wakeSaid } from '../app/src/flux';
import { buildEvents, firstSentence } from '../src/core/direct/otel';

const ctx = { vault: '/Users/marie/Notes', project: '/Users/marie/Notes', home: '/Users/marie', path: path.posix, now: 1000 };
const hook = (name: string, extra: Record<string, unknown>) => ({ session_id: 's1', hook_event_name: name, ...extra });

test('en direct : la phrase de l’IA, puis ses actions rangées dessous, sans noms techniques', () => {
  assert.equal(firstSentence('## Titre\n\nJe vérifie **le dépôt** avant de livrer.\n\nSuite.'), 'Je vérifie le dépôt avant de livrer.');
  assert.equal(firstSentence('```\ncode\n```'), '');
  const at = (now: number, name: string, extra: Record<string, unknown>) => buildEvents(hook(name, extra), { ...ctx, now });
  const events = [
    ...at(1000, 'MessageDisplay', { delta: 'Je vérifie le dépôt avant de livrer.\n', index: 0 }),
    ...at(1100, 'MessageDisplay', { delta: 'La suite du même message.\n', index: 1 }),
    ...at(2000, 'PreToolUse', { tool_name: 'PowerShell', tool_input: { command: 'git status', description: 'Vérifier le dépôt' } }),
    ...at(3000, 'PreToolUse', { tool_name: 'Read', tool_input: { file_path: '/Users/marie/Notes/a.md' } }),
    ...at(4000, 'PreToolUse', { tool_name: 'Read', tool_input: { file_path: '/Users/marie/Notes/b.md' } }),
    ...at(5000, 'PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Quelle version publier ?' }] } }),
  ];
  const [g, ...rest] = grouped(analyse([events.map((e) => JSON.stringify(e)).join('\n')]).lines);
  assert.equal(rest.length, 0);
  assert.equal(g.say!.target, 'Je vérifie le dépôt avant de livrer.');
  assert.deepEqual(g.acts.map((l) => `${l.verb} ${l.target}`), [
    'L’IA fait une commande PowerShell pour vérifier le dépôt', 'L’IA lit a.md, b.md', 'L’IA te pose une question Quelle version publier ?',
  ]);
  // La phrase qui n'est pas en tête de message n'est pas gardée.
  assert.ok(!JSON.stringify(events).includes('La suite'));
});

test('en direct : une IA réveillée apparaît avec la demande reçue et ce qu’elle fait', () => {
  const [g] = grouped([wakeSaid('gpt', 'Claude lui demande : Relire', 'w1', 10), wakeAct('gpt', 'read_note', 'a.md', 'w1', 20, false)]);
  assert.equal(g.say!.target, 'Claude lui demande : Relire');
  assert.equal(g.acts[0].verb, 'gpt : travaille dans Vaultimate (ta mémoire)');
});
