import assert from 'node:assert/strict';
import { test } from 'node:test';
import { active, claimTool, normPath, parseClaims, serializeClaims, unclaimed, type Claim } from '../app/src/claims';

const T = 1_000_000;
test('chemins normalisés, sorties du dossier refusées', () => {
  assert.equal(normPath('.\\src\\a/'), 'src/a'); assert.equal(normPath('/src/**'), 'src'); assert.equal(normPath('.'), ''); assert.equal(normPath('../x'), null);
});
test('deux agents ne réservent pas le même dossier ; le même agent renouvelle', () => {
  const cl: Claim[] = [];
  const a = claimTool(cl, 'claim_create', { paths: ['src/api'], note: 'routes', minutes: 30 }, 'claude-code 2.0', T); assert.equal(a.isError, false); assert.equal(cl.length, 1);
  const b = claimTool(cl, 'claim_create', { paths: ['src/api/users.ts'] }, 'codex 1', T + 1000); assert.equal(b.isError, true); assert.match(b.text, /claude-code/); assert.match(b.text, /message_post/);
  assert.equal(claimTool(cl, 'claim_create', { paths: ['src/ui'] }, 'codex 1', T + 1000).isError, false);
  assert.equal(claimTool(cl, 'claim_create', { paths: ['src/api'], minutes: 90 }, 'claude-code 2.0', T + 2000).isError, false); assert.equal(cl.filter((c) => c.owner === 'claude-code').length, 1); assert.equal(cl[0].ttl, 90);
  assert.equal(claimTool(cl, 'claim_create', { paths: ['.'] }, 'x', T).isError, true);
  assert.equal(claimTool(cl, 'claim_create', { paths: ['../etc'] }, 'x', T).isError, true);
});
test('expiration, libération par le propriétaire seulement, humain libère tout', () => {
  const cl: Claim[] = []; claimTool(cl, 'claim_create', { paths: ['a'], minutes: 10 }, 'claude', T); const id = cl[0].id;
  assert.equal(claimTool(cl, 'claim_release', { id }, 'codex', T).isError, true);
  assert.equal(claimTool(cl, 'claim_release', { id }, 'Vous', T).isError, false); assert.equal(cl.length, 0);
  claimTool(cl, 'claim_create', { paths: ['a'], minutes: 10 }, 'claude', T); assert.equal(active(cl, T + 11 * 60000).length, 0);
  assert.equal(claimTool(cl, 'claim_create', { paths: ['a'] }, 'codex', T + 11 * 60000).isError, false);
});
test('fichiers modifiés sans réservation, relecture du fichier', () => {
  const cl: Claim[] = []; claimTool(cl, 'claim_create', { paths: ['src/api'] }, 'claude', T);
  assert.deepEqual(unclaimed(['src/api/a.ts', 'src/ui/b.ts', 'README.md'], cl), ['src/ui/b.ts', 'README.md']);
  const back = parseClaims(serializeClaims(cl)); assert.deepEqual(back, cl); assert.deepEqual(parseClaims('pas du json'), []);
  assert.match(claimTool(cl, 'claim_list', {}, 'x', T).text, /claude: src\/api/);
});

import { safeClient, agentName } from '../app/src/project';
import { montageBlank, addCut } from '../app/src/montage';
import { claimTool as claimT } from '../app/src/claims';
test('sécurité : un agent ne peut pas se faire passer pour l\'humain', () => {
  for (const c of ['Vous', 'vous/1.0', 'VOUS 2', 'Vous​']) { const n = agentName(safeClient(c)); assert.notEqual(n.toLowerCase(), 'vous'); }
  assert.equal(safeClient('claude-code 2.1'), 'claude-code 2.1'); assert.equal(safeClient(''), 'agent'); assert.equal(safeClient('a b<script>'), 'a b<script>'.replace(/^a/, 'a'));
  assert.equal(agentName(safeClient('x/y z')), 'x_y');
  // la validation humaine ne peut pas être contournée par le nom
  const m = montageBlank(); const who = agentName(safeClient('Vous 1.0'));
  const cut = addCut(m, { src: 'a.mp4', start: 0, end: 3, by: who }, 1); assert.ok(typeof cut !== 'string'); assert.equal((cut as { status: string }).status, 'proposé');
  const claims: ReturnType<typeof parseClaims> = []; claimT(claims, 'claim_create', { paths: ['a'] }, safeClient('claude'), 1);
  assert.equal(claimT(claims, 'claim_release', { id: claims[0].id }, safeClient('Vous'), 2).isError, true, 'un faux « Vous » ne libère pas la réservation d\'un autre');
});
