import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pluginById, pluginByTool } from '../app/src/kit';
import { parse, serialize, blank, handle, action, sample, report, cadence, compare, hookType, layout3, view2d, view3d, detail, MIN_D, TOOLS, dayOf, addDays, type MktState } from '../app/src/plugins/marketing';
import { readFileSync } from 'node:fs';

const NOW = Date.parse('2026-12-09T10:00:00Z');
const TODAY = dayOf(NOW);
const ctx = { space: 'x', now: NOW, agents: [], mode: '2d' as const };
const withSample = (): MktState => { const s = blank(); assert.equal(action(s, 'sample', '', NOW, ''), true); return s; };
const call = (s: MktState, tool: string, args: Record<string, unknown>, client = 'claude-code 2.0') => handle(s, tool, args, client, NOW);

test('enregistré dans le kit, outils déclarés dans plugin-tools/marketing.json', () => {
  const p = pluginById('marketing'); assert.ok(p); assert.equal(p.env, 'studio'); assert.ok(p.view3d && p.mount3d);
  const defs = JSON.parse(readFileSync('app/plugin-tools/marketing.json', 'utf8')) as { name: string; inputSchema: { properties: Record<string, unknown> }; annotations: { title: string; readOnlyHint: boolean } }[];
  assert.deepEqual(defs.map((d) => d.name).sort(), TOOLS.slice().sort());
  for (const d of defs) { assert.ok(d.inputSchema.properties.space); assert.ok(d.annotations.title); assert.equal(typeof d.annotations.readOnlyHint, 'boolean'); assert.equal(pluginByTool(d.name)?.id, 'marketing'); }
});

test('lecture tolérante', () => {
  assert.deepEqual(parse(null).pieces, []); assert.deepEqual(parse('pas du json').pieces, []); assert.deepEqual(parse('[1,2]').pieces, []); assert.deepEqual(parse('null').pieces, []);
  const s = parse(JSON.stringify({ campaigns: [{ id: 'k', name: 'A' }, { id: 'k', name: 'dup' }, { name: 'sans id' }], pieces: [
    { id: 'a', title: 'T', hook: 'H', status: 'published', format: 'talking-head', platforms: ['TikTok', 'yt', 'zzz', 'tiktok'], planned: '2026-13-40', link: 'javascript:alert(1)', metrics: { views: '1 200', likes: -3 } },
    { id: 'b', hook: 'seulement une accroche', status: 'nimporte', format: 'xx' }, { id: 'a', title: 'doublon' }, { title: 'sans id' }, null, 42,
  ], requests: [{ id: 'q', text: 'idées', done: 'oui' }, { id: 'q2' }] }));
  assert.equal(s.campaigns.length, 1); assert.equal(s.pieces.length, 2);
  const a = s.pieces[0]; assert.equal(a.status, 'publié'); assert.equal(a.format, 'face-camera'); assert.deepEqual(a.platforms, ['tiktok', 'shorts']); assert.equal(a.planned, ''); assert.equal(a.link, ''); assert.equal(a.metrics?.views, 1200); assert.equal(a.metrics?.likes, 0);
  const b = s.pieces[1]; assert.equal(b.title, 'seulement une accroche'); assert.equal(b.status, 'idée'); assert.equal(b.format, 'autre');
  assert.equal(s.requests.length, 1); assert.equal(s.requests[0].done, false);
});

test('aller-retour serialize / parse (sans l\'état d\'interface)', () => {
  const s = withSample(); s.ui.sel = 'c01'; s.ui.cmp = true;
  const t = serialize(s); assert.ok(!t.includes('"ui"')); const back = parse(t);
  assert.deepEqual(back.pieces.map((p) => ({ ...p })), parse(serialize(back)).pieces); assert.deepEqual(back.campaigns, s.campaigns); assert.deepEqual(back.requests, s.requests); assert.equal(serialize(back), t);
  assert.equal(s.pieces.length, 31); assert.equal(s.pieces.filter((p) => p.status === 'publié').length, 20);
});

test('outils : ajout = proposition, l\'agent ne peut ni accepter, ni programmer, ni publier', () => {
  const s = withSample();
  let o = call(s, 'content_add', { title: 'X', hook: 'Pourquoi X ?', format: 'talking-head', platform: ['tiktok', 'instagram'], campaign: 'Lancement bêta', request: 'q-obsidian' });
  assert.equal(o.isError, false); assert.equal(o.dirty, true);
  const p = s.pieces[s.pieces.length - 1]; assert.equal(p.status, 'proposé'); assert.equal(p.by, 'claude-code'); assert.deepEqual(p.platforms, ['tiktok', 'reels']); assert.equal(p.campaign, 'k-lancement');
  assert.equal(s.requests[0].answers, 3);
  for (const status of ['idée', 'script', 'programmé', 'publié', 'proposé']) { o = call(s, 'content_update', { id: p.id, status }); assert.equal(o.isError, true, status); assert.equal(p.status, 'proposé'); }
  assert.equal(call(s, 'content_update', { id: p.id, script: 'ok' }).isError, false);
  // un agent qui se nomme « Vous » reste un agent
  o = call(s, 'content_add', { title: 'Y', hook: 'Y', platform: ['tiktok'] }, 'Vous'); assert.equal(s.pieces[s.pieces.length - 1].by, 'agent');
  // idée acceptée : l'agent peut avancer jusqu'à monté, pas au-delà
  const q = s.pieces.find((x) => x.id === 'c27'); assert.ok(q);
  assert.equal(call(s, 'content_update', { id: 'c27', status: 'script' }).isError, false); assert.equal(q.status, 'script');
  assert.equal(call(s, 'content_update', { id: 'c27', status: 'monté' }).isError, false);
  assert.equal(call(s, 'content_update', { id: 'c27', status: 'programmé' }).isError, true);
  assert.equal(call(s, 'content_update', { id: 'c27', status: 'published' }).isError, true); assert.equal(q.status, 'monté');
  assert.equal(call(s, 'content_update', { id: 'c27', published: TODAY }).isError, true);
  assert.equal(call(s, 'content_update', { id: 'c01', status: 'script' }).isError, true); // publié : verrouillé
  assert.equal(call(s, 'content_update', { id: 'c21', planned: TODAY }).isError, true); // programmé : la date est à l'humain
  // validation des champs
  assert.equal(call(s, 'content_add', { title: 'Z', platform: ['tiktok'] }).isError, true);
  assert.equal(call(s, 'content_add', { title: 'Z', hook: 'h', platform: [] }).isError, true);
  assert.equal(call(s, 'content_add', { title: 'Z', hook: 'h', platform: ['tiktok'], format: 'opéra' }).isError, true);
  assert.equal(call(s, 'content_add', { title: 'Z', hook: 'h', platform: ['tiktok'], planned: 'demain' }).isError, true);
  assert.equal(call(s, 'content_add', { title: 'Z', hook: 'h', platform: ['tiktok'], campaign: 'inconnue' }).isError, true);
  assert.equal(call(s, 'content_update', { id: 'nope', title: 'a' }).isError, true);
  assert.equal(call(s, 'content_update', { id: 'c27' }).isError, true);
});

test('outils : chiffres, campagnes, demandes, liste, inbox', () => {
  const s = withSample();
  assert.equal(call(s, 'content_metrics', { id: 'c27', views: 10 }).isError, true); // pas publié
  assert.equal(call(s, 'content_metrics', { id: 'c01', views: -1 }).isError, true);
  assert.equal(call(s, 'content_metrics', { id: 'c01' }).isError, true);
  const o = call(s, 'content_metrics', { id: 'c01', views: 50000, likes: 2000 }); assert.equal(o.isError, false);
  const c01 = s.pieces.find((p) => p.id === 'c01'); assert.equal(c01?.metrics?.views, 50000); assert.equal(c01?.metricsBy, 'claude-code');
  assert.match(call(s, 'campaign_set', { name: 'Nouvelle', goal: 'g' }).text, /created/); assert.equal(s.campaigns.length, 4);
  assert.match(call(s, 'campaign_set', { name: 'nouvelle', audience: 'devs' }).text, /updated/); assert.equal(s.campaigns.length, 4);
  assert.equal(call(s, 'campaign_set', {}).isError, true);
  assert.match(call(s, 'campaign_list', {}).text, /Lancement bêta/);
  const r = call(s, 'content_ideas_request', { text: 'Des idées sur la sécurité' }); assert.equal(r.dirty, true); assert.equal(s.requests.length, 2);
  const inbox = call(s, 'marketing_inbox', {}); assert.match(inbox.text, /sécurité/); assert.match(inbox.text, /3 proposal/); assert.match(inbox.text, /Setup 3 IA|rejected/i);
  const list = call(s, 'content_list', { status: 'publié', platform: 'shorts' }); assert.equal(list.isError, false); assert.ok(!list.text.includes('c31'));
  assert.equal(call(s, 'content_list', { status: 'bof' }).isError, true);
  assert.equal(call(s, 'nope', {}).isError, true);
});

test('actions humaines : accepter, refuser, avancer, publier, enregistrer', () => {
  const s = withSample();
  assert.equal(action(s, 'ok', 'c28', NOW, ''), true); const c28 = s.pieces.find((p) => p.id === 'c28'); assert.equal(c28?.status, 'idée'); assert.equal(c28?.acceptedBy, 'Vous');
  assert.equal(action(s, 'no', 'c29', NOW, ''), true); assert.equal(s.pieces.find((p) => p.id === 'c29')?.status, 'abandonné');
  assert.equal(action(s, 'ok', 'c01', NOW, ''), false); // déjà publié
  assert.equal(action(s, 'next', 'c28', NOW, ''), true); assert.equal(c28?.status, 'script');
  assert.equal(action(s, 'move', 'c28|publié', NOW, ''), true); assert.equal(c28?.published, TODAY);
  assert.equal(action(s, 'save', 'c28', NOW, JSON.stringify({ hook: 'Nouvelle accroche', p_tiktok: 'true', p_reels: 'false', p_shorts: 'false', p_autre: 'false', m_views: '1200', link: 'https://x.y/z', shots: '- a\n\nb' })), true);
  assert.equal(c28?.hook, 'Nouvelle accroche'); assert.deepEqual(c28?.platforms, ['tiktok']); assert.equal(c28?.metrics?.views, 1200); assert.equal(c28?.metricsBy, 'Vous'); assert.deepEqual(c28?.shots, ['a', 'b']);
  assert.equal(action(s, 'add', '', NOW, JSON.stringify({ hook: '  Mon idée  ' })), true); const last = s.pieces[s.pieces.length - 1]; assert.equal(last.status, 'idée'); assert.equal(last.by, 'Vous'); assert.equal(last.hook, 'Mon idée');
  assert.equal(action(s, 'add', '', NOW, '{}'), false); assert.equal(action(s, 'add', '', NOW, 'cassé'), false);
  assert.equal(action(s, 'sel', 'c02', NOW, ''), false); assert.equal(s.ui.sel, 'c02'); assert.equal(action(s, 'sel', 'inconnu', NOW, ''), false); assert.equal(s.ui.sel, '');
  assert.equal(action(s, 'sample', '', NOW, ''), false); // déjà des données
});

test('accroches, cadence, comparaison, rapport', () => {
  assert.equal(hookType('POV : ton IA…'), 'pov'); assert.equal(hookType('Tu codes encore seul ?'), 'question'); assert.equal(hookType('Comment donner une mémoire à Claude'), 'tuto');
  assert.equal(hookType('Arrêtez de copier-coller'), 'contre-pied'); assert.equal(hookType('Jour 41 du build'), 'chiffre'); assert.equal(hookType('J\'ai laissé deux IA'), 'histoire'); assert.equal(hookType('Le moment clé'), 'affirmation');
  const s = withSample(); const c = cadence(s, NOW);
  assert.equal(c.weeks.length, 8); assert.equal(c.weeks.reduce((a, b) => a + b, 0), 20);
  assert.equal(c.next?.id, 'c21'); assert.equal(c.gapSoon, true); // prochain dans 4 jours
  assert.ok(c.gaps.some((g) => !g.future && g.days === 6)); assert.ok(c.gaps.some((g) => g.future));
  const r = report(s, NOW, 28); assert.match(r, /By format/); assert.match(r, /By hook type/); assert.match(r, /ALERT: nothing planned/); assert.match(r, /Top pieces/);
  s.pieces.find((p) => p.id === 'c22')!.planned = addDays(TODAY, 1); assert.equal(cadence(s, NOW).gapSoon, false);
  const e = blank(); assert.equal(cadence(e, NOW).gapSoon, true); assert.equal(cadence(e, NOW).next, null);
  const cmp = compare(s, NOW); assert.equal(cmp.n, 20); assert.ok(cmp.byFormat.length >= 3); assert.ok(cmp.byFormat[0].median >= cmp.byFormat[cmp.byFormat.length - 1].median);
  assert.match(report(blank(), NOW), /No published piece/);
  assert.equal(call(s, 'marketing_report', { period: 'n' }).isError, false);
});

test('3D : disposition déterministe, sans chevauchement, publiés au-dessus du pipeline', () => {
  const s = withSample(); const a = layout3(s, NOW), b = layout3(parse(serialize(s)), NOW);
  assert.deepEqual(a.points, b.points);
  for (let i = 0; i < a.points.length; i++) for (let j = i + 1; j < a.points.length; j++) {
    const p = a.points[i], q = a.points[j]; assert.ok(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) >= MIN_D - 1e-9, `${p.id} / ${q.id}`);
  }
  const pub = a.points.filter((p) => p.kind === 'pub'), pipe = a.points.filter((p) => p.kind === 'pipe');
  assert.equal(pub.length, 20); assert.equal(pipe.length, 10); // l'abandonné n'est pas dessiné
  assert.ok(Math.min(...pub.map((p) => p.y)) > Math.max(...pipe.map((p) => p.y)) - 1e-9 || Math.min(...pub.map((p) => p.y)) >= 3.2);
  assert.ok(a.points.filter((p) => p.kind === 'echo').length > 0);
  assert.ok(pub.every((p) => p.x <= 0)); assert.ok(a.gaps.length > 0);
  assert.equal(layout3(blank(), NOW).points.length, 0);
});

test('vues : HTML échappé, bandeau À valider, alerte, détail', () => {
  const s = withSample(); const evil = '<img src=x onerror=alert(1)>"\'';
  call(s, 'content_add', { title: evil, hook: evil, platform: ['tiktok'], script: evil }); s.campaigns[0].message = evil; s.requests[0].text = evil;
  const id = s.pieces[s.pieces.length - 1].id; s.pieces[s.pieces.length - 1].campaign = s.campaigns[0].id; s.ui.sel = id;
  for (const html of [view2d(s, ctx), view3d(s, { ...ctx, mode: '3d' }), detail(s, NOW)]) { assert.ok(!html.includes('<img'), 'non échappé'); assert.ok(!html.includes('"\''), 'guillemets'); }
  const h = view2d(s, ctx);
  assert.match(h, /Quoi publier cette semaine/); assert.match(h, /À valider · 4 idées/); assert.match(h, /data-pk="marketing\|ok\|/); assert.match(h, /Rien de prévu dans les 3 prochains jours/); assert.match(h, /pk-mkt-drawer/);
  assert.match(view3d(s, { ...ctx, mode: '3d' }), /id="pk3d"/);
  assert.match(view2d(blank(), ctx), /Charger un exemple/);
});
