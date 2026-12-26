import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyAtelier, characterTool } from '../app/src/atelier';
import { emptyRendus, generatedMark, parseRendus, renduTool, serializeRendus, spent } from '../app/src/rendus';

const now = Date.parse('2026-12-16');
const setup = () => {
  const a = emptyAtelier();
  characterTool(a, { action: 'save', id: 'luna', name: 'Luna', kind: 'inventé' }, 'IA', now);
  characterTool(a, { action: 'save', id: 'paul', name: 'Paul', kind: 'réel' }, 'IA', now);
  return a;
};
const T = (r: ReturnType<typeof emptyRendus>, a: ReturnType<typeof emptyAtelier>, args: Record<string, unknown>) => renduTool(r, a, args, 'IA', now);

test('une personne réelle sans consentement bloque le rendu, avec consentement il passe', () => {
  const a = setup(), r = emptyRendus();
  const p = { action: 'propose', task: 'lipsync', characters: ['paul'], estimate: 2, basis: '0,1 €/s x 20 s' };
  assert.match(T(r, a, p).text, /REFUSED.*real person/);
  characterTool(a, { action: 'save', id: 'paul', consent: { who: 'Paul', date: '2026-12-01', scope: 'une vidéo', proof: 'mail du 1er' } }, 'IA', now);
  assert.equal(T(r, a, p).isError, false);
});

test('un rendu visage ou voix doit nommer un personnage ou se dire inventé', () => {
  const a = setup(), r = emptyRendus();
  assert.match(T(r, a, { action: 'propose', task: 'face-swap', estimate: 1, basis: 'x' }).text, /character ids/);
  assert.equal(T(r, a, { action: 'propose', task: 'avatar', invented: true, estimate: 1, basis: 'x' }).isError, false);
  assert.equal(T(r, a, { action: 'propose', task: 'avatar', characters: ['inconnu'], estimate: 1, basis: 'x' }).isError, true);
});

test('le coût doit être annoncé : estimation, base de calcul, tâche locale gratuite sans rendu', () => {
  const a = setup(), r = emptyRendus();
  assert.equal(T(r, a, { action: 'propose', task: 'video-generee' }).isError, true);
  assert.match(T(r, a, { action: 'propose', task: 'video-generee', estimate: 3 }).text, /basis/);
  assert.match(T(r, a, { action: 'propose', task: '3d', model: 'Scène three.js dans le Studio', estimate: 0 }).text, /free/);
  assert.equal(T(r, a, { action: 'propose', task: 'zzz', estimate: 0 }).isError, true);
});

test('rien ne se rapporte sans accord de l\'humain ; le compteur additionne les coûts réels', () => {
  const a = setup(), r = emptyRendus();
  T(r, a, { action: 'propose', task: 'video-generee', estimate: 4, basis: '0,2 €/s x 20 s' });
  assert.equal(T(r, a, { action: 'report', id: 'r1', cost: 4, out: 'a.mp4' }).isError, true);
  assert.equal(T(r, a, { action: 'approve', id: 'r1' }).isError, true);
  assert.equal(T(r, a, { action: 'approve', id: 'r1', said: 'ok vas-y' }).isError, false);
  assert.equal(T(r, a, { action: 'approve', id: 'r1', said: 'ok' }).isError, true);
  const o = T(r, a, { action: 'report', id: 'r1', cost: 5.5, out: 'a.mp4' });
  assert.match(o.text, /more than 20%/);
  assert.deepEqual(o.generated, { path: 'a.mp4', source: 'Vidéo générée par API (Runway, Kling, Veo) (render r1)' });
  T(r, a, { action: 'propose', task: 'image', estimate: 1, basis: 'x' });
  T(r, a, { action: 'approve', id: 'r2', said: 'oui' });
  T(r, a, { action: 'report', id: 'r2', failed: true, cost: 0.5 });
  assert.deepEqual(spent(r), { EUR: 5.5 });
  assert.match(T(r, a, { action: 'list' }).text, /spent: 5\.5 EUR/);
});

test('un consentement retiré après la proposition bloque aussi l\'approbation', () => {
  const a = setup(), r = emptyRendus();
  characterTool(a, { action: 'save', id: 'paul', consent: { who: 'Paul', date: '2026-12-01', scope: 's', proof: 'p' } }, 'IA', now);
  T(r, a, { action: 'propose', task: 'clone-voix', characters: ['paul'], estimate: 1, basis: 'x' });
  a.characters.find((c) => c.id === 'paul')!.consent = undefined;
  assert.match(T(r, a, { action: 'approve', id: 'r1', said: 'oui' }).text, /REFUSED/);
});

test('le fichier se relit, et la marque « généré » suit la provenance', () => {
  const a = setup(), r = emptyRendus();
  T(r, a, { action: 'propose', task: 'image', estimate: 1, basis: 'x' });
  assert.deepEqual(parseRendus(serializeRendus(r)), r);
  assert.deepEqual(parseRendus('{"jobs":[1,{"id":"x","task":"zzz"}]}'), emptyRendus());
  assert.throws(() => parseRendus('pas json'));
  assert.equal(generatedMark(['own', 'generated']), 'Contenu en partie généré par IA');
  assert.equal(generatedMark(['own', null]), undefined);
});

test('le bouton de l\'écran approuve comme l\'humain, avec les mêmes contrôles', async () => {
  const { humanSaid, waitingJobs, spentText } = await import('../app/src/rendus');
  const a = setup(), r = emptyRendus();
  T(r, a, { action: 'propose', task: 'image', estimate: 1, basis: 'x' });
  assert.equal(waitingJobs(r).length, 1);
  const o = renduTool(r, a, { action: 'approve', id: 'r1', said: humanSaid(now) }, 'humain', now);
  assert.equal(o.isError, false);
  assert.match(r.jobs[0].said, /bouton.*2026-12-16/);
  assert.equal(waitingJobs(r).length, 0);
  assert.equal(spentText(r), 'nothing yet');
  T(r, a, { action: 'propose', task: 'image', estimate: 1, basis: 'x' });
  assert.equal(renduTool(r, a, { action: 'refuse', id: 'r2' }, 'humain', now).isError, false);
  assert.equal(r.jobs[1].state, 'refusé');
});
