import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Job } from '../app/src/jobs';
import { ENVS, envOf, shownViews, type View } from '../app/src/nav';
import { asks, feedView, homeNav, isHome, parseLook, shopBar, themeOf, toolsView, when, type Feed } from '../app/src/shell';
import type { Plan } from '../app/src/team';

const NOW = 1_800_000_000_000;
const step = (o: object = {}) => ({ id: 's1', title: 'Corriger', details: '', cap: 'coder', to: 'codex', after: [], reviewer: 'claude-code', state: 'todo', job: '', review: '', redo: 0, note: '', tries: 0, ...o });
const plan = (o: object = {}): Plan => ({ id: 't1', goal: 'Corriger le panier', by: 'claude-code', space: 'boutique', status: 'proposed', steps: [step()], max: 4, auto: false, closings: 0, said: '', summary: '', created: NOW, updated: NOW, ...o }) as unknown as Plan;
const job = (o: object): Job => ({ id: 'j1', title: 'Relire', details: '', by: 'vous', to: '', taker: 'codex', status: 'review', progress: 0, note: '', result: '', files: [], check: true, log: [], created: NOW, updated: NOW, ...o }) as unknown as Job;
const feed = (o: Partial<Feed> = {}): Feed => ({ now: NOW, waits: [], works: [], plans: [], jobs: [], spent: [], wakes: [], proposals: [], schemas: [], drafts: [], conflicts: [], day: [], last: [], undo: [], linked: true, linking: false, linkRows: [], desktop: true, spaces: 1, ...o });

test('fil vide : une phrase, aucune section', () => {
  const h = feedView(feed());
  assert.match(h, /Rien ne t’attend/); assert.doesNotMatch(h, /<section/);
});
test('fil : première ouverture, un seul geste', () => {
  const h = feedView(feed({ linked: false, spaces: 0 }));
  assert.match(h, /data-act="link-all"/); assert.match(h, /data-tab="espaces"/);
  assert.doesNotMatch(feedView(feed({ linked: false, desktop: false })), /link-all/);
  const after = feedView(feed({ linkRows: [{ ok: true, label: 'Claude Code', detail: '<b>relié' }] }));
  assert.match(after, /data-act="link-seen"/); assert.doesNotMatch(after, /link-all|<b>relié/);
});
test('fil : tout ce qui attend une réponse s’y répond sur place', () => {
  const f = feed({ plans: [plan(), plan({ id: 't2', status: 'running' })], spent: ['t2'], jobs: [job({}), job({ id: 'j2', plan: 't2' })], wakes: [{ id: 'j3', ai: 'codex', title: 'Traduire' }],
    proposals: [{ id: 'p1', by: 'codex', space: 'boutique', path: 'a.md', reason: 'Prix faux', find: '10', replace: '12' }], schemas: [{ key: 's|rapports|r1', title: 'Parcours', method: false }], conflicts: [{ space: 'v', label: 'boutique', n: 2 }] });
  assert.equal(asks(f).length, 7, 'le travail d’un plan ne se valide pas deux fois');
  const h = feedView(f);
  for (const a of ['data-team="approve|t1"', 'data-team="refuse|t1"', 'data-team="more|t2"', 'data-hub="wake|j3"', 'data-ok="p1"', 'data-no="p1"', 'data-ask-open="s|rapports|r1"', 'data-job="accept|j1"', 'data-solve="v"']) assert.ok(h.includes(a), a);
  assert.match(h, /7 choses t’attendent/);
});
test('fil : en cours, puis fait avec relecture et annulation', () => {
  const h = feedView(feed({ plans: [plan({ status: 'running', steps: [step({ state: 'working' })] }), plan({ id: 't2', status: 'done', summary: 'Tests verts', steps: [step({ state: 'done' })] })], undo: [{ id: 'c1', title: 'Prix', path: 'a.md', t: 0 }] }));
  assert.match(h, /Maintenant/); assert.match(h, /ChatGPT, en cours/); assert.match(h, /data-team-review="codex"/); assert.match(h, /data-undo="c1"/);
});
test('fil : les créneaux du jour restent discrets, et ne comptent pas comme une demande', () => {
  const f = feed({ day: [{ hours: '18h – 20h', title: '<b>Vaultimate', now: true }] }), h = feedView(f);
  assert.equal(asks(f).length, 0); assert.match(h, /Aujourd’hui/); assert.match(h, /data-tab="jour"/); assert.match(h, /&lt;b&gt;Vaultimate/); assert.match(h, /Rien ne t’attend/);
});
test('onglets : ouvrir une vue secondaire ne déplace pas les autres', () => {
  for (const e of ENVS) { const base = shownViews(e, '', false).shown.map((v) => v.view); for (const v of e.views) for (const all of [false, true]) assert.deepEqual(shownViews(e, v.view, all).shown.map((x) => x.view).slice(0, base.length), base, `${e.id} ${v.view}`); }
});
test('le texte d’une IA est échappé partout', () => {
  const x = '<img src=x onerror=alert(1)>"';
  const h = feedView(feed({ plans: [plan({ goal: x, by: x, steps: [step({ title: x, to: x })] }), plan({ id: 'b', status: 'running', goal: x, steps: [step({ title: x, state: 'working' })] }), plan({ id: 'c', status: 'done', goal: x, summary: x })], jobs: [job({ title: x, result: x }), job({ id: x, status: 'running', title: x, note: x })],
    wakes: [{ id: x, ai: x, title: x }], proposals: [{ id: x, by: x, space: x, path: x, reason: x, find: x, replace: x }], schemas: [{ key: x, title: x, method: true }], conflicts: [{ space: x, label: x, n: 1 }], undo: [{ id: x, title: x, path: x, t: 0 }] }));
  assert.doesNotMatch(h, /<img/); assert.doesNotMatch(h, /="<|=""&lt;img[^"]*"[^ >]/);
});
test('l’heure ne bouge pas à la seconde : l’écran ne se redessine pas sans raison', () => {
  assert.equal(when(NOW, NOW + 2000), when(NOW, NOW + 50_000));
  assert.equal(when(NOW, NOW + 3 * 60_000), 'il y a 3 min'); assert.equal(when(NOW, NOW + 30 * 3_600_000), 'hier');
});
test('apparence : suit le système, sauf choix contraire', () => {
  assert.equal(parseLook(null), 'auto'); assert.equal(themeOf('auto', true), 'console'); assert.equal(themeOf('auto', false), 'papier'); assert.equal(themeOf('clair', true), 'papier'); assert.equal(themeOf('sombre', false), 'console');
});
test('outils : chaque atelier installé, chaque lien mène à une vue qui existe', () => {
  const h = toolsView(ENVS, 'auto'), views = new Set<string>(ENVS.flatMap((e) => e.views.map((v) => v.view)));
  for (const [, v] of h.matchAll(/data-tab="([^"]+)"/g)) assert.ok(views.has(v), v);
  for (const [, e] of h.matchAll(/data-env="([^"]+)"/g)) assert.ok(ENVS.some((x) => x.id === e), e);
  assert.doesNotMatch(toolsView(ENVS.filter((e) => e.id !== 'studio'), 'auto'), /data-env="studio"/);
});
test('cadre : trois lieux, et un atelier rappelle ce qui attend', () => {
  assert.equal((homeNav('accueil', 0).match(/<button/g) ?? []).length, 3); assert.ok(isHome('memoire') && !isHome('code'));
  const env = envOf('code'), bar = (waiting: number): string => shopBar({ env, view: 'code', tabs: env.views.filter((v) => !v.more), more: 2, all: false, back: 'ateliers' as View, waiting, spaces: [{ id: 'a', label: '<b>' }], space: 'a', off: () => false, extra: '' });
  assert.match(bar(2), /2 choses t’attendent/); assert.doesNotMatch(bar(0), /sh-dot/); assert.match(bar(0), /data-tab="ateliers"/); assert.match(bar(0), /&lt;b&gt;/);
});
test('fil : une étape « Ton accord » passe avant tout le reste, dans la même liste', () => {
  const f = feed({ waits: [{ id: 'g', title: 'Choisir le sujet', note: 'claude : trois idées', actions: '<button data-gate="s|m~n">Ok</button>' }], jobs: [job({})] });
  assert.deepEqual(asks(f).map((a) => a.id), ['g', 'j1']); assert.match(feedView(f), /2 choses t’attendent/);
});
test('maintenant : objectif, étape et raison donnée par l’IA, sans répéter un travail déjà montré', () => {
  const w = { key: 'k', agent: 'Claude', goal: 'Article <i>', step: 'Écrire', last: 'Plan', why: 'Plus court', t: NOW, marks: ['a', 'b', 'c', 'd', 'e', 'f'].map((label, i) => ({ label, state: (i < 3 ? 'done' : i === 3 ? 'now' : 'todo') as 'done' | 'now' | 'todo' })), open: 's|methodes|m', space: 'x' };
  const h = feedView(feed({ works: [w] }));
  assert.match(h, /Maintenant/); assert.match(h, /3 sur 6 étapes/); assert.match(h, /raison donnée/); assert.match(h, /data-ask-open="s\|methodes\|m"/); assert.ok(!h.includes('<i>') && !h.includes('>a <span>')); assert.match(h, />d <span>en cours/);
  const session = { ...w, marks: [], open: '' };
  assert.doesNotMatch(feedView(feed({ works: [session], jobs: [job({ status: 'running', taker: 'claude-code' })] })), /Article/); assert.match(feedView(feed({ works: [session] })), /Écrire/);
});
