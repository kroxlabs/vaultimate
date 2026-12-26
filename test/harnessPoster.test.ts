import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accept, FORMATS, fromTemplate, parsePosters, pdfFromJpeg, posterTool, refuse, resize, slug, TEMPLATES, type Poster } from '../app/src/poster';

test('Affiche : changer de format puis revenir ne rétrécit rien', () => {
  const p = fromTemplate(TEMPLATES[1], 1080, 1350, 'A', 1);
  const sizes = p.layers.map((l) => l.size);
  for (const id of ['story', 'paysage', 'a4', 'carre', 'portrait']) { const f = FORMATS.find((x) => x.id === id)!; resize(p, f.w, f.h); }
  p.layers.forEach((l, i) => assert.ok(Math.abs(l.size - sizes[i]) <= 2, `${l.tag} ${sizes[i]} -> ${l.size}`));
});

test('Affiche : une IA propose, rien ne change sans accord', () => {
  const list: Poster[] = [fromTemplate(TEMPLATES[1], 1080, 1350, 'A', 1)];
  const id = list[0].id, before = list[0].layers.find((l) => l.tag === 'titre')!.text;
  const r = posterTool(list, 'poster_propose', { id, tag: '#titre', changes: { text: 'Nouveau', tag: 'pirate' } }, 'claude-code 2', 2);
  assert.equal(r.isError, false);
  assert.equal(list[0].layers.find((l) => l.tag === 'titre')!.text, before);
  accept(list[0]);
  assert.equal(list[0].layers.find((l) => l.tag === 'titre')!.text, 'Nouveau');
  assert.equal(posterTool(list, 'poster_propose', { id, tag: 'absent', changes: { text: 'x' } }, 'a', 3).isError, true);
  assert.equal(posterTool(list, 'poster_propose', { id: 'inconnu', layers: [{ type: 'text' }] }, 'a', 3).isError, true);
});

test('Affiche : une nouvelle affiche refusée disparaît, la sauvegarde se relit', () => {
  const list: Poster[] = [];
  posterTool(list, 'poster_propose', { name: 'Promo', format: 'story', layers: [{ type: 'text', tag: 'titre', text: 'Salut' }] }, 'claude-code', 1);
  const back = parsePosters(JSON.stringify(list));
  assert.equal(back[0].h, 1920); assert.equal(back[0].pending!.layers[0].tag, 'titre');
  refuse(back, back[0]); assert.equal(back.length, 0);
});

test('Affiche : le PDF a la taille du papier et un index juste', () => {
  const pdf = new TextDecoder('latin1').decode(pdfFromJpeg(new Uint8Array([255, 216, 255, 217]), 2480, 3508, [210, 297]));
  assert.match(pdf, /^%PDF-1\.4/); assert.match(pdf, /MediaBox \[0 0 595\.28 841\.89\]/);
  const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]); assert.equal(pdf.slice(xref, xref + 4), 'xref');
  assert.equal(slug('Été : -30 % !'), 'ete-30');
});

test('Affiche : « touches » refuse tout ce qui change hors de ce qui est déclaré', () => {
  const list: Poster[] = [fromTemplate(TEMPLATES[1], 1080, 1350, 'A', 1)];
  const p = list[0], id = p.id;
  const copy = () => JSON.parse(JSON.stringify(p.layers)) as Record<string, unknown>[];
  const l = copy(); (l.find((x) => x.tag === 'titre') as Record<string, unknown>).text = 'Neuf';
  assert.equal(posterTool(list, 'poster_propose', { id, layers: l, touches: ['titre'] }, 'a', 5).isError, false);
  assert.equal(p.pending!.layers.find((x) => x.tag === 'titre')!.text, 'Neuf');
  delete p.pending;
  const m = copy(); (m.find((x) => x.tag === 'titre') as Record<string, unknown>).text = 'Neuf'; (m.find((x) => x.tag === 'details') as Record<string, unknown>).y = 5;
  const r = posterTool(list, 'poster_propose', { id, layers: m, touches: ['titre'] }, 'a', 5);
  assert.equal(r.isError, true); assert.match(r.text, /#details \(changed: y\)/); assert.equal(p.pending, undefined);
  assert.equal(posterTool(list, 'poster_propose', { id, layers: m, touches: ['#titre', 'details'] }, 'a', 5).isError, false);
  delete p.pending;
  const bg = posterTool(list, 'poster_propose', { id, layers: copy(), bg: '#123456', touches: ['titre'] }, 'a', 5);
  assert.match(bg.text, /background/);
  assert.equal(posterTool(list, 'poster_propose', { id, layers: copy(), bg: '#123456', touches: ['bg'] }, 'a', 5).isError, false);
  assert.equal(posterTool(list, 'poster_propose', { id, layers: copy(), touches: 'titre' }, 'a', 5).isError, true);
});

import { addRequest, noteRetouch, resolveRequest } from '../app/src/poster';

test('Affiche : une demande de retouche suit son cycle, seul l’humain la clôt', () => {
  const list: Poster[] = [fromTemplate(TEMPLATES[1], 1080, 1350, 'A', 1)]; const p = list[0], id = p.id;
  assert.equal(addRequest(p, 'absent', 'x', 1), null); assert.equal(addRequest(p, 'titre', '   ', 1), null);
  const r = addRequest(p, '#titre', 'Plus gros', 2)!;
  assert.match(posterTool(list, 'poster_read', { id }, 'a').text, new RegExp(`OPEN REQUESTS[\\s\\S]*${r.id} #titre: "Plus gros"`));
  assert.match(posterTool(list, 'poster_list', {}, 'a').text, /1 open request/);
  assert.equal(posterTool(list, 'poster_propose', { id, tag: 'surtitre', changes: { size: 50 }, resolves: r.id }, 'a', 3).isError, true);
  assert.equal(posterTool(list, 'poster_propose', { id, tag: 'titre', changes: { size: 200 }, resolves: 'rien' }, 'a', 3).isError, true);
  assert.equal(posterTool(list, 'poster_propose', { id, tag: 'titre', changes: { size: 200 }, resolves: r.id }, 'a', 3).isError, false);
  assert.equal(r.status, 'prise'); assert.doesNotMatch(posterTool(list, 'poster_read', { id }, 'a').text, /OPEN REQUESTS/);
  refuse(list, p); assert.equal(r.status, 'ouverte');
  // Version complète : la demande limite le changement à sa zone.
  const all = JSON.parse(JSON.stringify(p.layers)) as Record<string, unknown>[];
  all.find((x) => x.tag === 'titre')!.size = 200; all.find((x) => x.tag === 'details')!.size = 90;
  assert.match(posterTool(list, 'poster_propose', { id, layers: all, resolves: r.id }, 'a', 4).text, /#details/);
  all.find((x) => x.tag === 'details')!.size = p.layers.find((x) => x.tag === 'details')!.size;
  assert.equal(posterTool(list, 'poster_propose', { id, layers: all, resolves: r.id }, 'a', 4).isError, false);
  accept(p); assert.equal(r.status, 'acceptee');
  assert.equal(resolveRequest(p, r.id), true); assert.equal(r.status, 'resolue'); assert.equal(resolveRequest(p, r.id), null);
  // Retouche humaine après acceptation : la clôture dit « avec retouches ».
  const r2 = addRequest(p, 'titre', 'Autre', 5)!; r2.status = 'acceptee';
  const before = JSON.parse(JSON.stringify(p.layers)); noteRetouch(p, before); assert.equal(r2.retouched, undefined);
  p.layers.find((x) => x.tag === 'surtitre')!.x += 4; noteRetouch(p, before); assert.equal(r2.retouched, undefined);
  p.layers.find((x) => x.tag === 'titre')!.x += 4; noteRetouch(p, before); assert.equal(resolveRequest(p, r2.id), false);
  assert.equal(parsePosters(JSON.stringify(list))[0].requests!.length, 2);
});
