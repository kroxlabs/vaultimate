import assert from 'node:assert/strict';
import { test } from 'node:test';
import { count, gestureHtml, gestureText, type Gesture } from '../app/src/gesture';
import { videoTool, type Video } from '../app/src/video';

test('geste : la phrase dit ce qui a vraiment changé', () => {
  const list: Video[] = []; const run = (operations: unknown[]): string => { const old = list[0] && (JSON.parse(JSON.stringify(list[0])) as Video); const r = videoTool(list, 'video_edit', { ...(list[0] ? { id: list[0].id } : { name: 'Pub' }), operations }, []); assert.equal(r.isError, false, r.text); return gestureText(old, list[0]!); };
  assert.match(run([]), /^crée « Pub »/);
  assert.equal(run([{ op: 'add', track: 'texte', text: 'Bonjour', tag: 'titre', start: 0, dur: 2 }]), 'ajoute #titre');
  assert.equal(run([{ op: 'update', tag: 'titre', set: { text: 'Salut', dur: 3 } }]), 'change le texte et la durée de #titre');
  assert.equal(run([{ op: 'add', track: 'texte', text: 'Fin', tag: 'fin', start: 3, dur: 1 }, { op: 'delete', tag: 'titre' }]), 'ajoute #fin et retire #titre');
  assert.equal(run([{ op: 'film', duck: true }]), 'règle le son du film');
});
test('gestes empilés : comptés, et leur texte est échappé', () => {
  const a: Gesture = { by: 'codex', text: 'ajoute #a', ids: ['1'], depth: 1, film: 'v', was: null }, b: Gesture = { ...a, by: '<b>', depth: 2, was: a };
  assert.equal(count(b), 2); assert.match(gestureHtml(b), /2 gestes à relire/); assert.ok(gestureHtml(b).includes('&lt;b&gt;')); assert.equal(gestureHtml(null), '');
});
