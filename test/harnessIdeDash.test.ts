import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout, parseLayout, serializeLayout, move, toggle, section, bySection, agentRows, alerts, heat, ordered, ideDashView, WIDGETS, type DashIn } from '../app/src/ideDash';

const NOW = 1_000_000_000;
const base = (): DashIn => ({ wts: [], git: null, claims: [], tasks: [], calls: [], now: NOW });
const git = (changed: string[], head = 'aaa1111'): DashIn['git'] => ({ status: { branch: 'main', upstream: '', ahead: 0, behind: 0, changed: changed.map((f) => ['M', f] as [string, string]) }, remote: '', commits: [{ h: head, a: 'x', w: '', s: 'msg' }] });

test('disposition : valeurs par défaut, relecture tolérante, widgets manquants rajoutés', () => {
  assert.equal(defaultLayout().slots.length, WIDGETS.length);
  assert.deepEqual(parseLayout(null), defaultLayout());
  assert.deepEqual(parseLayout('pas du json'), defaultLayout());
  const l = parseLayout('{"auto":false,"slots":[{"id":"commits","on":false},{"id":"inconnu"},{"id":"commits"}]}');
  assert.equal(l.auto, false); assert.equal(l.slots[0].id, 'commits'); assert.equal(l.slots[0].on, false);
  assert.equal(l.slots.length, WIDGETS.length); assert.deepEqual(parseLayout(serializeLayout(l)), l);
});
test('déplacer et basculer', () => {
  const l = defaultLayout(); const id = l.slots[1].id;
  assert.equal(move(l, id, -1).slots[0].id, id); assert.equal(move(l, l.slots[0].id, -1), l);
  assert.equal(toggle(l, id, 'on').slots[1].on, false); assert.equal(toggle(l, id, 'wide').slots[1].wide, !l.slots[1].wide);
});
test('section du code', () => {
  assert.equal(section('README.md'), '(racine)'); assert.equal(section('app/main.ts'), 'app'); assert.equal(section('app/src/main.ts'), 'app/src'); assert.equal(section('.\\app\\src\\a.ts'), 'app/src');
  assert.deepEqual(bySection(['a/b/c.ts', 'a/b/d.ts', 'x.md']).map((s) => [s.section, s.files.length]), [['a/b', 2], ['(racine)', 1]]);
});
test('agents : section = fichiers modifiés + réservations, branche, appels', () => {
  const d = base(); d.wts = [{ agent: 'claude-pro', path: '', branch: 'agent/claude-pro', base: 'main', ahead: 2, behind: 1, dirty: 3, changed: ['app/src/a.ts', 'test/t.ts'] }];
  d.claims = [{ id: 'c', owner: 'claude-pro', paths: ['app/src-tauri'], task: '', note: '', t0: NOW - 1000, ttl: 30 }];
  d.calls = [{ t: NOW - 5000, tool: 'ask', client: 'claude-pro (v2)', error: false }, { t: NOW - 100000, tool: 'ask', client: 'codex', error: true }];
  const r = agentRows(d); assert.equal(r[0].name, 'claude-pro'); assert.deepEqual(r[0].sections, ['app/src', 'app/src-tauri', 'test']); assert.equal(r[0].behind, 1);
  assert.equal(r[1].name, 'codex'); assert.equal(r[1].branch, '');
});
test('alertes et chaleur : un événement fait remonter le widget', () => {
  const d = base(); assert.equal(alerts(d).length, 0); assert.ok(Object.values(heat(d)).every((v) => v === 0));
  d.wts = [{ agent: 'a', path: '', branch: 'b', base: 'main', ahead: 0, behind: 2, dirty: 0, changed: [] }];
  assert.match(alerts(d)[0].text, /en retard de 2 commits/); const h = heat(d); assert.ok(h.alertes > 100);
  const l = defaultLayout(); l.slots = l.slots.filter((s) => s.id !== 'alertes').concat(l.slots.filter((s) => s.id === 'alertes'));
  assert.equal(ordered(l, h)[0].id, 'alertes'); assert.equal(ordered({ ...l, auto: false }, h).at(-1)?.id, 'alertes');
  assert.ok(!ordered(toggle(l, 'alertes', 'on'), h).some((s) => s.id === 'alertes'));
});
test('nouveau commit et fichiers sans réservation', () => {
  const d = base(); d.git = git(['a/b.ts'], 'bbb2222'); d.seenHead = 'aaa1111'; assert.equal(heat(d).commits, 50); d.seenHead = 'bbb2222'; assert.equal(heat(d).commits, 0);
  d.claims = [{ id: 'c', owner: 'x', paths: ['zzz'], task: '', note: '', t0: NOW, ttl: 30 }]; assert.match(alerts(d)[0].text, /sans réservation/);
  d.claims[0].t0 = NOW - 29 * 60000 - 30000; assert.ok(alerts(d).some((a) => a.kind === 'expire'));
});
test('rendu : échappe le HTML, boutons de personnalisation seulement en édition', () => {
  const d = base(); d.wts = [{ agent: '<img src=x>', path: '', branch: 'b', base: 'main', ahead: 0, behind: 0, dirty: 0, changed: [] }];
  const html = ideDashView(defaultLayout(), d, false); assert.ok(!html.includes('<img src=x>')); assert.ok(!html.includes('data-dw-move'));
  assert.ok(ideDashView(defaultLayout(), d, true).includes('data-dw-move'));
  const l = toggle(defaultLayout(), 'commits', 'on'); assert.ok(ideDashView(l, d, true).includes('+ Derniers commits')); assert.ok(!ideDashView(l, d, false).includes('Derniers commits'));
});

import { specFiles, miniMd, specView, devBlank } from '../app/src/dev';
test('spec/readme : sélection des documents et markdown sûr', () => {
  const e = (p: string) => ({ p, d: false, s: 1 });
  assert.deepEqual(specFiles([e('src/a.ts'), e('docs/guide.md'), e('README.md'), e('node_modules/x/README.md'), e('SPEC.md'), e('app/ARCHITECTURE.md')]), ['README.md', 'SPEC.md', 'app/ARCHITECTURE.md', 'docs/guide.md']);
  const h = miniMd('# Titre <b>\n- a **gras** `c`\n```\n<script>x</script>\n```');
  assert.ok(h.includes('Titre &lt;b&gt;') && h.includes('<b>gras</b>') && h.includes('&lt;script&gt;') && !h.includes('<script>'));
  const d = devBlank(); d.tree = { entries: [e('README.md')], truncated: false }; d.preview = { path: 'README.md', text: '# Salut' };
  assert.ok(specView(d, true).includes('Salut')); assert.ok(specView(d, false).includes('application de bureau'));
});

import { progress, statusOf, parseFeatures, serializeFeatures, addNode, updateNode, removeNode, find, featureTool, layout3d, listText, countLeaves, rootBlank } from '../app/src/features';
import { exampleFeatures } from './helpers/featuresExample';
test('fonctionnalités : avancement et état déduits des enfants', () => {
  const r = rootBlank(); const a = addNode(r, '', 'Domaine A') as ReturnType<typeof addNode> & object;
  addNode(r, 'domaine-a', 'x', 'fait'); addNode(r, 'domaine-a', 'y', 'a-faire'); addNode(r, 'domaine-a', 'z', 'partiel');
  assert.equal(progress(a), 0.5); assert.equal(statusOf(a), 'partiel'); updateNode(r, 'domaine-a/y', { status: 'bloque' }); assert.equal(statusOf(a), 'bloque');
  for (const id of ['x', 'y', 'z']) updateNode(r, `domaine-a/${id}`, { status: 'fait' }); assert.equal(statusOf(a), 'fait'); assert.equal(progress(r), 1); assert.equal(countLeaves(r), 3);
});
test('fonctionnalités : lecture robuste, identifiants uniques, suppression', () => {
  assert.equal(parseFeatures('nope'), null); assert.equal(parseFeatures(null), null);
  const r = parseFeatures('{"title":"R","children":[{"title":"A","status":"zzz"},{"title":"A"},{"nothing":1}]}') as NonNullable<ReturnType<typeof parseFeatures>>;
  assert.deepEqual(r.children.map((c) => c.id), ['a', 'a-2']); assert.equal(r.children[0].status, undefined);
  assert.deepEqual(parseFeatures(serializeFeatures(r)), r); assert.ok(removeNode(r, 'a-2')); assert.ok(!removeNode(r, 'a-2')); assert.equal(find(r, 'a')?.title, 'A');
});
test('fonctionnalités : outils MCP', () => {
  const r = exampleFeatures(); assert.match(featureTool(r, 'feature_list', { depth: 1 }).text, /Vault et moteur de faits \[vault-et-moteur-de-faits\]/);
  const t = featureTool(r, 'feature_update', { path: 'securite/csp-stricte', status: 'fait', tested: true }); assert.ok(t.dirty && !t.isError); assert.equal(find(r, 'securite/csp-stricte')?.status, 'fait');
  assert.ok(featureTool(r, 'feature_update', { path: 'nope', status: 'fait' }).isError); assert.ok(featureTool(r, 'feature_update', { path: 'securite', status: 'oops' }).isError);
  assert.ok(featureTool(r, 'feature_add', { path: 'securite', title: 'Nouveau', status: 'a-faire' }).dirty); assert.ok(featureTool(r, 'feature_add', { path: 'zzz', title: 'N' }).isError);
  assert.match(listText(r, 'securite'), /Sécurité/);
});
test('fonctionnalités : un projet neuf part d’un arbre vide, à son nom', () => {
  const r = rootBlank('Mon site'); assert.equal(r.title, 'Mon site'); assert.equal(r.children.length, 0); assert.match(featuresView(r, '', false), /Rien ici pour l’instant/);
});
test('fonctionnalités : placement 3D déterministe, sans superposition', () => {
  const r = exampleFeatures(); const a = layout3d(r), b = layout3d(r); assert.deepEqual(a, b); let n = 0; const walkN = (x: typeof r): void => { n++; x.children.forEach(walkN); }; walkN(r); assert.equal(a.length, n);
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) assert.ok(Math.hypot(a[i].x - a[j].x, a[i].y - a[j].y, a[i].z - a[j].z) > 0.6, `${a[i].path} / ${a[j].path}`);
});

import { visibleSet } from '../app/src/featuresScene';
import { crumbsOf, featuresView } from '../app/src/featuresView';
test('fonctionnalités 3D : ensemble visible selon le point ouvert, fil d\'Ariane, panneau', () => {
  const r = exampleFeatures(); const pl = layout3d(r);
  const v0 = visibleSet(pl, ''); assert.equal(v0.get(''), 'focus'); assert.equal(v0.get('securite'), 'enfant'); assert.equal(v0.get('securite/csp-stricte'), 'petit');
  const v1 = visibleSet(pl, 'securite'); assert.equal(v1.get(''), 'ancetre'); assert.equal(v1.get('securite/csp-stricte'), 'enfant'); assert.equal(v1.get('studio-montage'), undefined);
  assert.deepEqual(crumbsOf(r, 'securite/csp-stricte').map((c) => c.title), ['Vaultimate', 'Sécurité', 'CSP stricte']);
  const html = featuresView(r, 'securite/csp-stricte', false); assert.ok(html.includes('data-feat-set="fait"') && html.includes('id="fx3d"')); assert.ok(!featuresView(r, 'securite', true).includes('data-feat-set'));
});
