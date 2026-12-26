import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CARDS, STUDIO, cardOfTool, loggedTools, toolsOf } from '../app/src/toolCard';
import { kindOf } from '../app/src/rights';
import { VIDEO_TOOLS } from '../app/src/video';
import { POSTER_TOOLS } from '../app/src/poster';
import { MARKER_TOOLS } from '../app/src/markers';

const raw = JSON.parse(readFileSync('app/tools.json', 'utf8')) as { name: string }[] | { tools: { name: string }[] };
const known = new Set((Array.isArray(raw) ? raw : raw.tools).map((t) => t.name));

test('fiche d’outil : chaque outil existe, une seule fois, avec son droit', () => {
  for (const c of CARDS) {
    const all = toolsOf(c);
    assert.equal(new Set(all).size, all.length, `${c.id} : doublon`);
    for (const t of all) assert.ok(known.has(t), `${t} n’est pas dans app/tools.json`);
    for (const t of c.read) assert.equal(kindOf(t), 'read', t);
    for (const t of c.propose) assert.equal(kindOf(t), 'propose', t);
    for (const t of c.write) assert.equal(kindOf(t), 'write', t);
    for (const t of [...c.unlogged, ...c.capabilities.flatMap((x) => x.tools)]) assert.ok(all.includes(t), `${t} absent de la fiche ${c.id}`);
  }
});

test('fiche du Studio : tous les outils vidéo, affiche et repères, journalisés, dans un vault interne', () => {
  for (const t of [...VIDEO_TOOLS, ...POSTER_TOOLS, ...MARKER_TOOLS]) { assert.equal(cardOfTool(t), STUDIO, t); assert.ok(loggedTools(STUDIO).includes(t), t); }
  assert.deepEqual(STUDIO.space, { kind: 'own', visibility: 'internal' });
  assert.equal(cardOfTool('read_note'), undefined);
});
