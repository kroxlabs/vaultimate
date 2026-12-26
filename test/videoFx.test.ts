import test from 'node:test';
import assert from 'node:assert/strict';
import { videoTool, renderSpec, videoText, type Video } from '../app/src/video';
import { parseBeat, cleanFx, nearestBeat } from '../app/src/videoFx';

const film = (): Video[] => { const l: Video[] = []; videoTool(l, 'video_edit', { name: 'F', model: 'vide', operations: [{ op: 'add', track: 'video', fill: '#222222', dur: 3, tag: 'a' }, { op: 'add', track: 'video', fill: '#333333', dur: 3, tag: 'b' }] }, []); return l; };
const spec = (v: Video): { beat?: { bpm: number }; clips: { fx?: string[] }[] } => renderSpec(v, () => true, () => ({ png: '', x: 0, y: 0 }), 'x', '') as never;

test('parseBeat borne et explique', () => {
  assert.deepEqual(parseBeat({ bpm: 120, first: 0.3 }), { bpm: 120, first: 0.3, every: 1 });
  assert.match(String(parseBeat({ bpm: 10 })), /between 40 and 220/); assert.match(String(parseBeat({ bpm: 100, every: 3 })), /1, 2, 4 or 8/);
  assert.deepEqual(cleanFx(['pulse', 'x', 'pulse', 'flash']), ['pulse', 'flash']);
});
test('effets : refus inconnu, avertissement sans tempo, transmis avec tempo', () => {
  const l = film(); const id = l[0].id;
  assert.equal(videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { fx: ['explosion'] } }] }, []).isError, true);
  const r = videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { fx: ['pulse', 'flash'] } }] }, []);
  assert.equal(r.isError, false); assert.match(r.text, /WARNING/); assert.match(r.text, /fx=pulse\+flash/);
  assert.equal(spec(l[0]).beat, undefined); assert.equal(spec(l[0]).clips[0].fx, undefined);
  assert.equal(videoTool(l, 'video_edit', { id, operations: [{ op: 'film', beat: { bpm: 5 } }] }, []).isError, true);
  const ok = videoTool(l, 'video_edit', { id, operations: [{ op: 'film', beat: { bpm: 128, first: 0.4, every: 2 } }] }, []);
  assert.equal(ok.isError, false); assert.doesNotMatch(ok.text, /WARNING/); assert.match(videoText(l[0]), /beat 128 BPM/);
  const s = spec(l[0]); assert.equal(s.beat?.bpm, 128); assert.deepEqual(s.clips[0].fx, ['pulse', 'flash']); assert.equal(s.clips[1].fx, undefined);
  // duck et beat dans la même opération ; effacer le tempo
  videoTool(l, 'video_edit', { id, operations: [{ op: 'film', duck: true, beat: null }] }, []);
  assert.equal(l[0].beat, undefined); assert.equal(l[0].duck, true);
  assert.equal(videoTool(l, 'video_edit', { id, operations: [{ op: 'film' }] }, []).isError, true);
});
test('un effet se garde quand on modifie autre chose, et se voit dans la localité', () => {
  const l = film(); const id = l[0].id;
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { fx: ['shake'] } }] }, []);
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { dur: 2 } }] }, []);
  assert.deepEqual(l[0].blocks.find((b) => b.tag === 'a')!.fx, ['shake']);
  assert.equal(videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { fx: [] } }], touches: ['b'] }, []).isError, true);
});
test('intensité des effets : bornée, gardée avec l’effet, transmise au rendu seulement quand elle change', () => {
  const l = film(); const id = l[0].id;
  videoTool(l, 'video_edit', { id, operations: [{ op: 'film', beat: { bpm: 120, first: 0 } }, { op: 'update', tag: 'a', set: { fx: ['pulse'] } }] }, []);
  const amount = (): number | undefined => (spec(l[0]).clips[0] as { fx_amount?: number }).fx_amount;
  assert.equal(amount(), undefined, 'réglage d’origine : rien d’envoyé');
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { fxamount: 1.5 } }] }, []);
  assert.equal(amount(), 1.5);
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { dur: 2 } }] }, []);
  assert.equal(amount(), 1.5, 'gardée quand on modifie autre chose');
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { fxamount: 50 } }] }, []);
  assert.equal(amount(), 2, 'bornée à 2');
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { fxamount: 0 } }] }, []);
  assert.equal(amount(), 0.2, 'bornée à 0,2');
  videoTool(l, 'video_edit', { id, operations: [{ op: 'update', tag: 'a', set: { fxamount: 1 } }] }, []);
  assert.equal(amount(), undefined, 'revenue à 1 : plus rien d’envoyé');
});
test('caler sur le tempo : la coupe d’un plan vidéo et le début d’un texte tombent sur un temps fort', () => {
  const l = film(); const id = l[0].id;
  assert.equal(videoTool(l, 'video_edit', { id, operations: [{ op: 'snap', tag: 'a' }] }, []).isError, true, 'sans tempo, refus clair');
  videoTool(l, 'video_edit', { id, operations: [{ op: 'film', beat: { bpm: 120, first: 0.1 } }, { op: 'update', tag: 'a', set: { dur: 2.9 } }] }, []);
  const r = videoTool(l, 'video_edit', { id, operations: [{ op: 'snap', tag: 'a' }] }, []);
  assert.equal(r.isError, false);
  const a = l[0].blocks.find((b) => b.tag === 'a')!;
  assert.equal(a.dur, 3.1 - a.start, 'fin du plan sur le temps fort 3,1 s (120 BPM : un temps toutes les 0,5 s, premier à 0,1 s)');
  videoTool(l, 'video_edit', { id, operations: [{ op: 'add', track: 'texte', text: 'Salut', start: 1.3, dur: 1, tag: 't' }, { op: 'snap', tag: 't' }] }, []);
  assert.equal(l[0].blocks.find((b) => b.tag === 't')!.start, 1.1);
});
test('temps forts : le plus proche, jamais avant zéro', () => {
  const b = { bpm: 60, first: 0.5, every: 2 };
  assert.equal(nearestBeat(2.4, b), 2.5); assert.equal(nearestBeat(0.1, b), 0.5); assert.equal(nearestBeat(4.6, b), 4.5);
});
