/**
 * Notes périmées ou archivées en retrait ; la plus récente passe très légèrement devant. Vault inventé :
 * la note périmée contient plus de mots de la question que la réunion qui donne le nouveau prix.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildIndex, search, splitNote, STALE_FACTOR } from '../src/core/agent/search';

const FILES: [string, string][] = [
  ['Grilles/Grille 2025 (périmé).md', '# Grille\nPrix du coffret : 45 € le coffret, prix public du coffret, prix du coffret.\n'],
  ['Réunions/2026-11-20 Point prix.md', '---\ndate: 2026-11-20\n---\n# Point prix\nNouveau prix du coffret décidé : 52 €.\n'],
  ['Divers/Autre.md', '# Autre\nRien à voir.\n'],
];

test('une note marquée périmée passe derrière la réunion qui donne le nouveau prix', () => {
  const hits = search(buildIndex(FILES), ['prix coffret']).hits;
  assert.equal(hits[0].path, 'Réunions/2026-11-20 Point prix.md');
});

test('le retrait est exactement le facteur annoncé (même texte, seule la propriété de statut change)', () => {
  const note = (front: string): [string, string][] => [['Grilles/Grille 2025.md', `${front}# Grille\nPrix du coffret : 45 €.\n`], ['Autre/Autre.md', '# Autre\nRien.\n']];
  const plain = search(buildIndex(note('')), ['prix coffret']).hits[0].score;
  const marked = search(buildIndex(note('---\nstatut: périmé\n---\n')), ['prix coffret']).hits[0].score;
  assert.ok(Math.abs(marked / plain - STALE_FACTOR) < 1e-9, `${marked} / ${plain}`);
});

test('détection : dossier d’archives, statut, nom ; une note ordinaire n’est pas touchée', () => {
  const doc = (path: string, text = '# X\nTexte.\n') => splitNote(path, text, 0).doc;
  assert.equal(doc('Archives/Vieille.md').stale, true);
  assert.equal(doc('Projets/Ancien/Vieille.md').stale, true);
  assert.equal(doc('Projets/Plan.md', '---\nstatut: obsolète\n---\n# Plan\n').stale, true);
  assert.equal(doc('Projets/Plan.md', '---\nstatus: archived\n---\n# Plan\n').stale, true);
  assert.equal(doc('Projets/Plan (outdated).md').stale, true);
  // Noms qui finissent par un « é » : le  ASCII de JavaScript ne les voyait pas.
  for (const name of ['Plan périmé', 'Grille 2025 (périmé)', 'Plan archivé', 'Plan remplacé', 'Plan_périmé']) assert.equal(doc(`Projets/${name}.md`).stale, true, name);
  assert.equal(doc('Projets/Plan.md').stale, undefined);
  // Des mots voisins ne déclenchent pas : « Archivistes », « Anciennetés » et un statut « en cours ».
  assert.equal(doc('Equipe/Archivistes.md').stale, undefined);
  assert.equal(doc('Projets/Plan.md', '---\nstatut: en cours\n---\n# Plan\n').stale, undefined);
});

test('la date vient des propriétés ou du nom ; sans date, aucun effet de récence', () => {
  assert.equal(splitNote('A/2026-11-20 x.md', '# x\n', 0).doc.day, Math.floor(Date.UTC(2026, 10, 20) / 86_400_000));
  assert.equal(splitNote('A/x.md', '---\ndate: 2026-01-05\n---\n# x\n', 0).doc.day, Math.floor(Date.UTC(2026, 0, 5) / 86_400_000));
  assert.equal(splitNote('A/x.md', '# x\n', 0).doc.day, undefined);
  assert.equal(splitNote('A/x.md', '---\ndate: 2026-13-40\n---\n# x\n', 0).doc.day, undefined);
});

test('à texte égal, la note datée la plus récente passe devant', () => {
  const body = '# Réunion\nLe budget du projet Orion est validé.\n';
  const index = buildIndex([['R/2025-01-10 a.md', body], ['R/2026-11-20 b.md', body]]);
  assert.equal(search(index, ['budget Orion']).hits[0].path, 'R/2026-11-20 b.md');
});

test('une requête qui nomme l’archive la trouve toujours (retrait, pas exclusion)', () => {
  const hits = search(buildIndex(FILES), ['Grille 2025 périmé']).hits;
  assert.ok(hits.some((h) => h.path === 'Grilles/Grille 2025 (périmé).md'));
});
