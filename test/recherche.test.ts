import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyResearch, parseResearch, researchTool, serializeResearch } from '../app/src/recherche';

const T = (r: ReturnType<typeof emptyResearch>, args: Record<string, unknown>) => researchTool(r, args, 'IA', Date.parse('2026-12-16'));

test('une tendance sans lien est refusée, avec lien elle est rangée et retrouvée par niche', () => {
  const r = emptyResearch();
  assert.equal(T(r, { part: 'trends', action: 'add', niche: 'cuisine', kind: 'hook', text: 'Stop de faire ça' }).isError, true);
  assert.equal(T(r, { part: 'trends', action: 'add', niche: 'cuisine', kind: 'zzz', text: 'x', url: 'https://tiktok.com/x/1' }).isError, true);
  const o = T(r, { part: 'trends', action: 'add', niche: 'cuisine', kind: 'hook', text: 'Stop de faire ça', url: 'https://www.tiktok.com/@a/video/1', network: 'tiktok' });
  assert.equal(o.isError, false); assert.equal(o.dirty, true);
  assert.match(T(r, { part: 'trends', niche: 'Cuisine' }).text, /Stop de faire ça.*2026-12-16/);
  assert.match(T(r, { part: 'trends', niche: 'sport' }).text, /No trend/);
});

test('un fait ne passe « vérifié » qu\'avec sa citation, et toute modification le remet en doute', () => {
  const r = emptyResearch();
  assert.equal(T(r, { part: 'facts', action: 'add', topic: 'sommeil', claim: 'Il faut 8 h' }).isError, true);
  const a = T(r, { part: 'facts', action: 'add', topic: 'sommeil', claim: 'Il faut 8 h', url: 'https://exemple.org/etude' });
  assert.match(a.text, /à vérifier/);
  const id = r.findings[0].id;
  assert.equal(T(r, { part: 'facts', action: 'verify', id }).isError, true);
  T(r, { part: 'facts', action: 'update', id, quote: 'adults need 7 to 9 hours' });
  assert.equal(T(r, { part: 'facts', action: 'verify', id }).isError, false);
  assert.equal(r.findings[0].state, 'vérifié');
  T(r, { part: 'facts', action: 'update', id, claim: 'Il faut 7 h' });
  assert.equal(r.findings[0].state, 'à vérifier');
});

test('un état « vérifié » sans citation ne survit pas à la relecture du fichier', () => {
  const r = parseResearch(JSON.stringify({ findings: [{ id: 'a', topic: 't', claim: 'c', url: 'https://x.org/a', state: 'vérifié', quote: '' }] }));
  assert.equal(r.findings[0].state, 'à vérifier');
});

test('un média exige licence connue, page de licence et auteur si la licence demande un crédit', () => {
  const r = emptyResearch();
  const base = { part: 'media', action: 'add', topic: 'mer', kind: 'video', url: 'https://www.pexels.com/video/1' };
  assert.equal(T(r, { ...base }).isError, true);
  assert.equal(T(r, { ...base, license: 'inconnue', licenseUrl: 'https://www.pexels.com/license/' }).isError, true);
  assert.equal(T(r, { ...base, license: 'cc-by', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' }).isError, true);
  assert.equal(T(r, { ...base, license: 'pexels', licenseUrl: 'https://www.pexels.com/license/' }).isError, false);
  assert.match(T(r, { part: 'media', action: 'licenses' }).text, /cc0.*pexels.*autre.*NOT free/s);
});

test('adopter un média donne la provenance à écrire ; une licence non libre reste à l\'humain', () => {
  const r = emptyResearch();
  T(r, { part: 'media', action: 'add', topic: 'mer', kind: 'video', url: 'https://www.pexels.com/video/1', license: 'pexels', licenseUrl: 'https://www.pexels.com/license/', author: 'Ana' });
  T(r, { part: 'media', action: 'add', topic: 'mer', kind: 'image', url: 'https://exemple.org/p', license: 'autre', licenseUrl: 'https://exemple.org/cgu', author: 'Bob' });
  assert.equal(T(r, { part: 'media', action: 'adopt', id: r.candidates[0].id }).isError, true);
  const o = T(r, { part: 'media', action: 'adopt', id: r.candidates[0].id, path: 'mer.mp4' });
  assert.deepEqual([o.adopt?.path, o.adopt?.free, o.adopt?.author], ['mer.mp4', true, 'Ana']);
  assert.match(o.adopt!.license, /pexels\.com\/license/i);
  const p = T(r, { part: 'media', action: 'adopt', id: r.candidates[1].id, path: 'p.jpg' });
  assert.equal(p.adopt?.free, false);
  assert.equal(r.candidates[0].state, 'adopté');
  assert.equal(T(r, { part: 'media', action: 'reject', id: r.candidates[1].id }).isError, false);
});

test('le fichier se relit tel qu\'il a été écrit et résiste au désordre', () => {
  const r = emptyResearch();
  T(r, { part: 'trends', action: 'add', niche: 'n', kind: 'son', text: 't', url: 'https://a.org/x' });
  T(r, { part: 'facts', action: 'add', topic: 't', claim: 'c', url: 'https://a.org/y' });
  assert.deepEqual(parseResearch(serializeResearch(r)), r);
  assert.deepEqual(parseResearch(null), emptyResearch());
  assert.deepEqual(parseResearch('{"trends":"x","findings":[1,null]}'), emptyResearch());
  assert.throws(() => parseResearch('{pas du json'));
  assert.match(T(r, {}).text, /1 trends, 1 facts/);
});
