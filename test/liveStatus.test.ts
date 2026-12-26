import test from 'node:test';
import assert from 'node:assert/strict';
import { liveLine, LIVE_TEXT } from '../app/src/liveStatus';
import { VIDEO_TOOLS } from '../app/src/video';
import { MARKER_TOOLS } from '../app/src/markers';

test('Suivre l’IA : ce qu’elle fait en mots simples, effacé après un moment', () => {
  assert.equal(liveLine(null, 0), '');
  assert.equal(liveLine({ by: 'Claude', tool: 'video_edit', at: 0, done: false }, 10), 'Claude construit le montage…');
  assert.match(liveLine({ by: 'Claude', tool: 'video_view', at: 0, done: true }, 10), /dernière action, regarde le rendu/);
  assert.equal(liveLine({ by: 'Claude', tool: 'video_edit', at: 0, done: false }, 200_000), '');
  for (const t of [...VIDEO_TOOLS.filter((x) => x !== 'video_deliver'), ...MARKER_TOOLS]) assert.ok(LIVE_TEXT[t], `${t} a une phrase`);
});
