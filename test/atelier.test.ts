import test from 'node:test';
import assert from 'node:assert/strict';
import { atelierTool, characterReady, emptyAtelier, parseAtelier, serializeAtelier } from '../app/src/atelier';

const T = (a: ReturnType<typeof emptyAtelier>, tool: string, args: Record<string, unknown>) => atelierTool(a, tool, args, 'IA', Date.parse('2026-12-15'));

test('la chaîne se lit en entier et par étape', () => {
  const a = emptyAtelier();
  assert.match(T(a, 'production_chain', {}).text, /1\. idee.*9\. publication/s);
  assert.match(T(a, 'production_chain', { step: 'derush' }).text, /video_derush/);
  assert.equal(T(a, 'production_chain', { step: 'zzz' }).isError, true);
});

test('model_pick propose le meilleur et une alternative moins chère, sans inventer de note', () => {
  const a = emptyAtelier();
  const r = T(a, 'model_pick', { task: 'transcription' });
  assert.match(r.text, /BEST/); assert.match(r.text, /CHEAPER/); assert.match(r.text, /Not tested by us yet/);
  assert.equal(T(a, 'model_pick', { task: 'teleportation' }).isError, true);
  assert.match(T(a, 'model_pick', { task: 'lipsync' }).text, /consent/);
});

test('une note de test change le choix', () => {
  const a = emptyAtelier();
  const first = T(a, 'model_pick', { task: 'transcription' }).text.split('\n')[1];
  const r = T(a, 'model_pick', { action: 'rate', task: 'transcription', name: 'Whisper petit modèle (CPU)', score: 9, note: 'bon sur voix claire' });
  assert.equal(r.dirty, true);
  const after = T(a, 'model_pick', { task: 'transcription' }).text;
  assert.match(after.split('\n')[1], /petit modèle/); assert.notEqual(first, after.split('\n')[1]);
  assert.match(after, /9\/10/); assert.match(after, /2026-12-15/);
  assert.equal(T(a, 'model_pick', { action: 'rate', task: 'transcription', name: 'Inconnu', score: 5 }).isError, true);
  assert.equal(T(a, 'model_pick', { action: 'rate', task: 'transcription', name: 'Whisper (API)', score: 11 }).isError, true);
});

test('la banque d\'idées : ajouter, classer, résultats, retirer', () => {
  const a = emptyAtelier();
  assert.equal(T(a, 'idea_bank', { action: 'add' }).isError, true);
  T(a, 'idea_bank', { action: 'add', title: 'Dérush en 10 s', score: 7, network: 'tiktok' });
  T(a, 'idea_bank', { action: 'add', title: 'Dérush en 10 s', score: 9 });
  assert.deepEqual(a.ideas.map((i) => i.id), ['derush-en-10-s', 'derush-en-10-s-2']);
  assert.match(T(a, 'idea_bank', { action: 'list' }).text.split('\n')[1], /9\/10/);
  T(a, 'idea_bank', { action: 'update', id: 'derush-en-10-s', results: '12k vues' });
  assert.match(T(a, 'idea_bank', { action: 'list', query: 'tiktok' }).text, /12k vues/);
  assert.equal(T(a, 'idea_bank', { action: 'remove', id: 'nope' }).isError, true);
  T(a, 'idea_bank', { action: 'remove', id: 'derush-en-10-s' });
  assert.equal(a.ideas.length, 1);
});

test('un personnage réel n\'est utilisable qu\'avec un consentement complet', () => {
  const a = emptyAtelier();
  assert.equal(T(a, 'character', { action: 'save', name: 'Moi' }).isError, true, 'kind obligatoire');
  const r = T(a, 'character', { action: 'save', name: 'Léa', kind: 'réel', look: 'brune' });
  assert.match(r.text, /real person/);
  assert.match(T(a, 'character', { action: 'list' }).text, /NOT USABLE/);
  T(a, 'character', { action: 'save', name: 'Léa', kind: 'réel', consent: { who: 'Léa Martin', date: 'hier', scope: 'doublage', proof: 'mail' } });
  assert.ok(characterReady(a.characters[0]!), 'date invalide');
  const ok = T(a, 'character', { action: 'save', name: 'Léa', consent: { who: 'Léa Martin', date: '2026-12-01', scope: 'doublage FR', proof: 'mail du 1/12 dans le vault' } });
  assert.match(ok.text, /Usable/); assert.equal(a.characters.length, 1);
  T(a, 'character', { action: 'save', name: 'Robo', kind: 'inventé', voice: 'grave' });
  assert.match(T(a, 'character', { action: 'list' }).text, /robo.*usable/);
});

test('le fichier se relit tel quel, et un fichier abîmé n\'est pas pris pour vide', () => {
  const a = emptyAtelier(); T(a, 'idea_bank', { action: 'add', title: 'X' }); T(a, 'character', { action: 'save', name: 'R', kind: 'inventé' });
  assert.deepEqual(parseAtelier(serializeAtelier(a)), a);
  assert.deepEqual(parseAtelier(null), emptyAtelier());
  assert.throws(() => parseAtelier('{abîmé'));
});
