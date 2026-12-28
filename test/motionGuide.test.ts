/** Guides livrés, comparaison de mouvement et accents d'une musique : ce que l'IA reçoit. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GUIDES, guideList, guideTool } from '../app/src/motionGuide';
import { motionText } from '../app/src/motionCompare';
import { parseTempo, tempoText } from '../app/src/tempo';
import { transcriptText } from '../app/src/transcript';
import { SLOW_TOOLS } from '../app/src/tasks';
import { kindOf } from '../app/src/rights';
import { VIDEO_TOOLS } from '../app/src/video';

const tools = JSON.parse(readFileSync('app/tools.json', 'utf8')) as { name: string; inputSchema: { properties: { topic?: { enum: string[] } } } }[];
test('guides : la liste reste courte, chaque guide se lit seul, et l’outil annonce les mêmes', () => {
  assert.ok(guideList().length < 1200, String(guideList().length)); assert.deepEqual(tools.find((t) => t.name === 'motion_guide')!.inputSchema.properties.topic!.enum, GUIDES.map((g) => g.id));
  for (const g of GUIDES) { const o = guideTool({ topic: ` ${g.id.toUpperCase()} ` }); assert.equal(o.isError, false); assert.ok(o.text.length > 400 && o.text.length < 2400, `${g.id} ${o.text.length}`); }
  assert.equal(guideTool({}).text, guideList()); assert.equal(guideTool({ topic: 'x' }).isError, true);
});
test('guides : ils ne citent que des outils qui existent', () => {
  const known = new Set(tools.map((t) => t.name)); for (const g of GUIDES) for (const [m] of g.text.matchAll(/\b(?:video|audio|reference|storyboard|motion|element|sfx|music)_[a-z_]+\b/g)) assert.ok(known.has(m), `${g.id} : ${m}`);
});
test('comparaison : le sens du retard est dit, les outils sont en lecture', () => {
  const r = { seconds: 3, fps: 24, late: 0.3, rhythm: 0.95, amount: 0.5, mismatch: 4.2, worst: [{ t: 0.6, mismatch: 12 }], reference: [0, 1], copy: [0, 0.5], sheet: 'rendus/comparaison.png' };
  assert.match(motionText('a.mp4', 'b.mp4', r), /moves 0\.3 s LATER[\s\S]*moves less[\s\S]*0\.6 s \(12 %\)/); assert.match(motionText('a', 'b', { ...r, late: -0.2 }), /0\.2 s EARLIER/); assert.match(motionText('a', 'b', { ...r, late: 0 }), /same time/);
  assert.equal(kindOf('motion_compare'), 'read'); assert.equal(kindOf('motion_guide'), 'read'); assert.ok(SLOW_TOOLS.includes('motion_compare') && VIDEO_TOOLS.includes('motion_compare'));
});
test('musique : coups forts et montée donnés en temps du film ; une ancienne mesure marche encore', () => {
  const t = parseTempo({ bpm: 120, confidence: 0.9, first_beat: 0, beats: [0, 0.5, 1, 1.5, 2], duration: 20, hits: [{ t: 4, force: 1 }, { t: 5, force: 0.1 }, { t: 12, force: 0.8 }, { bad: 1 }], parts: [{ from: 0, to: 10, energy: 0.3 }, { from: 10, to: 20, energy: 1 }] })!;
  const s = tempoText('m.wav', t, { at: 1, from: 2, to: 15 }); assert.match(s, /Strongest hits[^\n]*: 3 \(1\), 11 \(0\.8\)\./); assert.match(s, /rises most at 9 s/);
  assert.doesNotMatch(tempoText('m.wav', parseTempo({ bpm: 120, beats: [0, 0.5] })!), /Strongest|Parts of/);
});
test('transcription : les mots retirés sont annoncés', () => { const r = { words: [{ w: 'Hi', t: 1, end: 1.2 }], language: 'en', model: 'm', seconds: 1 }; assert.match(transcriptText({ ...r, skipped: 3 }), /langue en[\s\S]*3 mot\(s\) retiré/); assert.doesNotMatch(transcriptText(r), /retiré/); });
