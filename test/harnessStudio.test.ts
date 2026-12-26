import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCut, duplicateCut, montageBlank, parseMontage, serializeMontage, setAdjust, splitCut } from '../app/src/montage';
import { BG, EXPORTS, SCENE_TEMPLATES, STRUCTS, animLabel, newLayer, parsePlan, parseScenes, planFrom, planStats, poseAt, renderPlan, sceneTool, serializeScenes, studioOverview, mediaKind, safeName, type Probe } from '../app/src/studio';

const probe = (audio: boolean, d = 10): Probe => ({ duration: d, width: 1920, height: 1080, fps: 30, video: true, audio, vcodec: 'h264', size: 1e6 });
test('Montage : vitesse, volume, découpe, doublon, section, relecture du fichier', () => {
  const m = montageBlank(); const a = addCut(m, { src: 'a.mp4', start: 0, end: 10, by: 'Vous' }, 1); assert.ok(typeof a !== 'string');
  assert.equal(setAdjust(m, (a as { id: string }).id, { speed: '2', volume: 0.5, section: 'p1' }), null);
  assert.match(setAdjust(m, (a as { id: string }).id, { speed: 9 }) ?? '', /Vitesse/);
  assert.equal(splitCut(m, (a as { id: string }).id, '0:04', 2), null);
  assert.deepEqual(m.cuts.map((c) => [c.start, c.end, c.speed, c.section]), [[0, 4, 2, 'p1'], [4, 10, 2, 'p1']]);
  assert.match(splitCut(m, m.cuts[0].id, 9, 3) ?? '', /tomber dans/);
  assert.equal(duplicateCut(m, m.cuts[0].id, 4), null); assert.equal(m.cuts.length, 3);
  const back = parseMontage(serializeMontage(m.cuts)); assert.deepEqual(back.map((c) => [c.speed, c.volume, c.section]), m.cuts.map((c) => [c.speed, c.volume, c.section]));
  const img = addCut(m, { src: 'p.png', start: 0, end: 3, by: 'Vous', image: true }, 5); assert.ok(typeof img !== 'string');
  assert.match(splitCut(m, (img as { id: string }).id, 1, 6) ?? '', /image/);
});
test('Plan de vidéo : écart à la cible par section', () => {
  const plan = planFrom('short', 1)!; assert.equal(plan.sections.length, STRUCTS.find((x) => x.id === 'short')!.sections.length);
  const m = montageBlank(); addCut(m, { src: 'a.mp4', start: 0, end: 3, by: 'Vous', section: plan.sections[0].id }, 1); addCut(m, { src: 'b.mp4', start: 0, end: 40, by: 'Vous', section: plan.sections[1].id }, 2); addCut(m, { src: 'c.mp4', start: 0, end: 1, by: 'Vous' }, 3);
  const s = planStats(plan, m.cuts);
  assert.deepEqual(s.rows.map((r) => r.state), ['ok', 'long', 'vide']); assert.equal(s.loose, 1);
  assert.equal(parsePlan(JSON.stringify(plan))?.sections.length, 3); assert.equal(parsePlan('x'), null);
});
test('Scènes : calques nettoyés, animations, modèles, relecture défensive', () => {
  const l = newLayer('text', 1, { size: 9999, color: 'rouge', font: 'A"; drop', in: 'pop', out: 'typewriter', t0: 2, t1: 1 });
  assert.equal(l.size, 600); assert.equal(l.color, '#ffffff'); assert.ok(!/["';]/.test(l.font)); assert.equal(l.out, 'fade', 'typewriter n\'existe pas en sortie'); assert.ok(l.t1 > l.t0);
  const f = newLayer('text', 1, { t0: 0, t1: 4, in: 'fade', out: 'fade', animDur: 1, opacity: 1 });
  assert.equal(poseAt(f, 5), null); assert.equal(poseAt(f, 0)?.alpha, 0); assert.equal(poseAt(f, 2)?.alpha, 1); assert.ok((poseAt(f, 3.9)?.alpha ?? 1) < 0.5);
  const up = newLayer('text', 1, { in: 'slide-up', animDur: 1 }); assert.ok((poseAt(up, 0)?.dy ?? 0) > 50 && poseAt(up, 1)?.dy === 0);
  const tw = newLayer('text', 1, { in: 'typewriter', animDur: 1 }); assert.equal(poseAt(tw, 0.5)?.chars, Math.min(1, 0.5));
  for (const t of SCENE_TEMPLATES) { const sc = t.build(1); assert.ok(sc.layers.length >= 2, t.id); assert.equal(sc.status, 'validé'); }
  const sc = SCENE_TEMPLATES[0].build(1); const back = parseScenes(serializeScenes([sc])); assert.equal(back[0].layers.length, sc.layers.length);
  assert.deepEqual(parseScenes('pas du json'), []); assert.deepEqual(parseScenes('[{"id":"s1","layers":[{"type":"text","size":"x"}]}]')[0].layers[0].size, 64);
  assert.equal(animLabel('fade'), 'Fondu'); assert.equal(mediaKind('a/B.MP4'), 'video'); assert.equal(mediaKind('x.png'), 'image'); assert.equal(mediaKind('x.txt'), null); assert.equal(safeName('../a b/c?'), 'a bc');
});
test('Rendu : plan, calques de scène à l\'échelle, fond, avertissements', () => {
  const m = montageBlank(); addCut(m, { src: 'a.mp4', start: 0, end: 10, by: 'Vous' }, 1); addCut(m, { src: 'm.mp3', start: 0, end: 5, by: 'Vous' }, 2); addCut(m, { src: 'p.png', start: 0, end: 3, by: 'Vous', image: true }, 3);
  addCut(m, { src: 'x.mp4', start: 0, end: 2, by: 'agent' }, 4);
  const probes = new Map([['a.mp4', probe(true)]]);
  const sc = SCENE_TEMPLATES[0].build(1); sc.bg = '#000000'; sc.start = 1;
  const small = EXPORTS.find((e) => e.id === 'apercu')!;
  const p = renderPlan(m.cuts, [sc], probes, small); assert.ok(typeof p !== 'string');
  if (typeof p === 'string') return;
  assert.equal(p.clips.length, 2, 'audio seul ignoré, plan non validé ignoré'); assert.equal(p.clips[0].audio, true); assert.equal(p.clips[1].image, true);
  assert.equal(p.total, 13);
  assert.equal(p.overlays[0].layerId, BG); assert.equal(p.overlays[0].w, small.w);
  const titre = p.overlays.find((o) => o.layerId === sc.layers[0].id)!; assert.equal(titre.x, Math.round(sc.layers[0].x * 0.5)); assert.equal(titre.start, 1); assert.ok(titre.dy > 0, 'montée');
  assert.ok(p.warnings.some((w) => /audio seul/.test(w)));
  assert.match(renderPlan([], [], probes, small) as string, /Aucune coupe validée/);
});
test('Outils agent : aperçu du studio, scènes proposées à valider', () => {
  const scenes = parseScenes(null);
  assert.match(sceneTool(scenes, 'scene_propose', { layers: [] }, 'claude-code 2', 1).text, /non-empty/);
  const r = sceneTool(scenes, 'scene_propose', { name: 'Titre', layers: [{ type: 'text', text: 'Hello', x: 100, y: 100, size: 80, in: 'slide-up' }, { type: 'rect', fill: '#ff0000' }] }, 'claude-code 2', 2);
  assert.equal(r.isError, false); assert.equal(r.dirty, true); assert.equal(scenes[0].status, 'proposé'); assert.equal(scenes[0].by, 'claude-code');
  assert.match(sceneTool(scenes, 'scene_read', { id: scenes[0].id }, 'x', 3).text, /"Hello"/); assert.equal(sceneTool(scenes, 'scene_read', { id: 'zz' }, 'x', 3).isError, true);
  const m = montageBlank(); addCut(m, { src: 'a.mp4', start: 0, end: 10, by: 'Vous' }, 1);
  const o = studioOverview({ tools: { ffmpeg: 'ffmpeg version 6', ffprobe: true }, media: [{ path: 'a.mp4', size: 5e6, probe: probe(true, 65) }, { path: 'b.mp4', size: 1e6 }], cuts: m.cuts, plan: planFrom('short', 1), scenes, renders: ['rendu/x.mp4'], scripts: ['Brain/scripts/s1.md'], truncated: false });
  assert.match(o, /a\.mp4 {2}1920x1080 30fps h264 audio 1:05\.0/); assert.match(o, /b\.mp4 {2}not probed/); assert.match(o, /PLAN \(Vertical 30 s\)/); assert.match(o, /Brain\/scripts\/s1\.md/); assert.match(o, /only the user renders/);
});

/* ---- 0.0.22 : calques image + sous-titres ---- */
import { spokenText, scriptLines, autoTime, toSrt, newTrack, parseTracks, serializeTracks, subTool, shiftLines, overlaps, cleanStyle } from '../app/src/subs';
import { cleanLayer as cleanL, newLayer as newL, newScene as newS, renderPlan as rPlan, EXPORTS as EXP, sceneText as sText } from '../app/src/studio';

test('calque image : chemin assaini, ajustement validé', () => {
  const l = cleanL({ type: 'image', src: '..\\..\\etc/passwd', fit: 'cover' }, 1);
  assert.equal(l.type, 'image'); assert.ok(!l.src.includes('..') && !l.src.startsWith('/') && !l.src.includes('\\'));
  assert.equal(cleanL({ type: 'image', src: 'a/b.png', fit: 'zzz' }, 1).fit, 'contain');
  assert.match(sText(Object.assign(newS('S', 'x', 1), { layers: [newL('image', 1, { src: 'img/a.png' })] })), /image img\/a\.png/);
});
test('script : métadonnées, titres, commentaires et mise en forme retirés', () => {
  const md = '---\ntitre: x\n---\n# Titre\n\nBonjour **à tous**. Voici [[Note|le lien]] <!-- caché -->\n\n```js\ncode()\n```\n[Musique] Deuxième phrase ici !\n';
  const t = spokenText(md, true);
  assert.ok(!/Titre|caché|code|Musique|titre:/.test(t)); assert.match(t, /Bonjour à tous\. Voici le lien/);
  assert.match(spokenText(md, false), /\[Musique\]/);
});
test('découpage en phrases, paragraphes, longueur max', () => {
  const md = 'Première phrase. Deuxième phrase ! Et une troisième, un peu plus longue que les autres pour forcer la coupe.';
  const p = scriptLines(md, { mode: 'phrase', maxChars: 40, stage: true });
  assert.ok(p.length >= 4 && p.every((x) => x.length <= 60)); assert.equal(p[0], 'Première phrase.');
  assert.equal(scriptLines('A b.\n\nC d.', { mode: 'paragraphe', maxChars: 40, stage: true }).length, 2);
});
test('minutage : vitesse de lecture ou durée cible, SRT', () => {
  const a = autoTime(['un deux trois quatre', 'cinq'], { start: 0, wps: 2, minDur: 0.8, gap: 0.1 });
  assert.equal(a[0].t1, 2); assert.equal(a[1].t0, 2.1);
  const b = autoTime(['aaaa', 'bbbb'], { start: 0, wps: 2, minDur: 0.8, gap: 0, target: 10 });
  assert.equal(b[1].t1, 10);
  assert.match(toSrt(a), /^1\n00:00:00,000 --> 00:00:02,000\nun deux/);
});
test('pistes : sérialisation, décalage, chevauchement, outils agent', () => {
  const t = newTrack('T', autoTime(['a b', 'c d'], { start: 0, wps: 2, minDur: 1, gap: 0 }), 'Vous', 1);
  const back = parseTracks(serializeTracks([t])); assert.equal(back[0].lines.length, 2); assert.equal(back[0].status, 'validé');
  shiftLines(back[0].lines, -5); assert.equal(back[0].lines[0].t0, 0);
  assert.equal(overlaps([{ t0: 0, t1: 3, text: 'a' }, { t0: 2, t1: 4, text: 'b' }]), 1);
  const tracks: ReturnType<typeof parseTracks> = [];
  assert.equal(subTool(tracks, 'subtitle_propose', { lines: [] }, 'x', 1).isError, true);
  const r = subTool(tracks, 'subtitle_propose', { name: 'N', lines: [{ start: 0, end: 2, text: 'Salut' }, { start: 3, end: 2, text: 'rejet' }], style: { color: 'red', size: 9999 } }, 'claude-code 1.0', 5);
  assert.equal(r.dirty, true); assert.equal(tracks[0].status, 'proposé'); assert.equal(tracks[0].lines.length, 1); assert.equal(tracks[0].style.size, 300); assert.equal(tracks[0].style.color, '#ffffff');
  assert.match(subTool(tracks, 'subtitle_list', {}, 'x', 6).text, /Salut/);
});
test('rendu : seules les pistes validées passent, bornées à la durée', () => {
  const cuts = [{ id: 'c', src: 'a.mp4', label: 'a', start: 0, end: 10, status: 'validé', by: 'Vous', note: '' }] as never;
  const probes = new Map([['a.mp4', { duration: 10, video: true, audio: true, width: 1920, height: 1080, fps: 30 } as never]]);
  const ok = newTrack('ok', [{ t0: 1, t1: 4, text: 'a' }, { t0: 9, t1: 15, text: 'b' }, { t0: 12, t1: 13, text: 'c' }], 'Vous', 1);
  const prop = newTrack('p', [{ t0: 0, t1: 1, text: 'x' }], 'claude', 2);
  const p = rPlan(cuts, [], probes, EXP[0], [ok, prop]); if (typeof p === 'string') throw new Error(p);
  assert.equal(p.subs.length, 1); assert.equal(p.subs[0].lines.length, 2); assert.equal(p.subs[0].lines[1].end, p.total); assert.ok(p.warnings.some((w) => /après la fin/.test(w)));
  assert.equal(cleanStyle({ font: 'A";x' }).font, 'Ax');
});
