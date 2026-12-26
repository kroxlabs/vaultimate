import test from 'node:test';
import assert from 'node:assert/strict';
import { addUse, byConnection, columns, dayKey, gauge, lastDays, monthRow, spark, usagePanel, type UsageView } from '../app/cli/charts';
import { makeTheme, visible } from '../app/cli/ui';

const t = makeTheme(false, false);
const NOW = new Date(2026, 11, 15, 12).getTime();
const DAY = 86400000;

test('une jauge : 0 vide, 1 pleine, et les huitièmes montrent même 3 %', () => {
  assert.equal(gauge(t, 0, 10), '░'.repeat(10));
  assert.equal(gauge(t, 1, 10), '█'.repeat(10));
  assert.equal(gauge(t, 0.5, 10), '█████' + '░'.repeat(5));
  assert.match(gauge(t, 0.03, 10), /^[▁▂▃]░{9}$/);
  assert.equal(visible(gauge(t, 2, 10)), 10, 'au-delà de 100 % elle ne déborde pas');
  assert.equal(visible(gauge(t, NaN, 10)), 10);
});

test('les couleurs de la jauge montent avec le niveau : menthe, ambre, ambre gras', () => {
  const c = makeTheme(true, true);
  assert.ok(gauge(c, 0.3, 10).includes('154;216;190'));
  assert.ok(gauge(c, 0.75, 10).includes('245;177;76'));
  assert.ok(gauge(c, 0.95, 10).includes('\x1b[1m'));
});

test('la courbe : une colonne par valeur, la plus haute au maximum, les zéros en blanc', () => {
  assert.equal(spark(t, [0, 4, 8]), ' ▄█');
  assert.equal(spark(t, [], 5), '·');
  assert.equal(spark(t, [1, 2, 3, 4], 2), '▆█');
});

test('l\'histogramme : autant de colonnes que de valeurs, la plus haute pleine, étiquettes dessous', () => {
  const rows = columns(t, [0, 5, 10], ['13', '14', '15'], 4);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].trim(), '██');
  assert.equal(rows[3], '   ██ ██');
  assert.equal(rows[5], '13 14 15');
});

test('le registre des jours : cumule par connexion, garde 90 jours, relit les 14 derniers', () => {
  let days = addUse({}, NOW, 'claude', { in: 1000, out: 200 });
  days = addUse(days, NOW, 'claude', { in: 500, out: 100, cost: 0.02 });
  days = addUse(days, NOW - DAY, 'gpt', { in: 300, out: 50 });
  assert.deepEqual(days[dayKey(NOW)].claude, { in: 1500, out: 300, cost: 0.02, turns: 2 });
  const l = lastDays(days, NOW, 14);
  assert.equal(l.length, 14);
  assert.equal(l[13].total, 1800);
  assert.equal(l[12].total, 350);
  assert.equal(l[0].total, 0);
  assert.deepEqual(byConnection(days, NOW, 14).map((c) => c.name), ['claude', 'gpt']);
  let many = {};
  for (let i = 0; i < 120; i++) many = addUse(many, NOW - i * DAY, 'c', { in: 1, out: 1 });
  assert.equal(Object.keys(many).length, 90);
});

const view = (over: Partial<UsageView> = {}): UsageView => ({
  connection: 'claude', turns: 3, tools: 5, usage: { input: 1000, output: 400, cacheRead: 3000, cacheWrite: 0 },
  memory: { used: 40000, window: 200000, estimated: false }, cost: 0.1234, costKnown: true,
  series: [{ in: 1000, out: 100 }, { in: 2000, out: 300 }, { in: 1000, out: 0 }], limits: [], days: {}, now: NOW, width: 100, ...over,
});

test('le panneau /usage : mémoire en jauge, cache, courbes par tour, limites et jours', () => {
  const lim = { '5 heures': { status: 'warning' as const, window: '5 heures', resetsAt: NOW + 3600000, used: 0.82 } };
  const days = addUse(addUse({}, NOW, 'claude', { in: 4000, out: 400 }), NOW - 2 * DAY, 'gpt', { in: 2000, out: 100 });
  const out = usagePanel(t, view({ limits: Object.entries(lim), days }));
  assert.match(out, /Mémoire\s+[█▁-▇]+░+ 20 %/);
  assert.match(out, /75 % en cache/);
  assert.match(out, /Tour par tour/);
  assert.match(out, /5 heures\s+[█▁-▇]+░+\s+82 %\s+bientôt atteinte · reprise/);
  assert.match(out, /14 derniers jours/);
  assert.match(out, /aujourd'hui 4\s400/);
  assert.match(out, /Par connexion/);
  assert.match(out, /claude\s+█+/);
  assert.match(out, /0,12 \$/);
});

test('le panneau /usage sans rien : dit ce qui manque au lieu de dessiner du vide', () => {
  const out = usagePanel(t, view({ turns: 0, tools: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, memory: null, cost: 0, costKnown: false, series: [] }));
  assert.match(out, /Aucune limite vue/);
  assert.match(out, /Rien d'enregistré encore/);
  assert.match(out, /non communiqué/);
  assert.doesNotMatch(out, /Tour par tour/);
});

test('l\'axe des dates : le mois apparaît au début de la série et à chaque changement de mois', () => {
  const keys = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'];
  assert.equal(monthRow(keys), 'déc         janv');
  const days = lastDays({}, new Date(2027, 0, 3, 12).getTime(), 6);
  assert.deepEqual(days.map((d) => d.label), ['29', '30', '31', '1', '2', '3']);
  const out = usagePanel(t, view({ days: addUse({}, new Date(2026, 11, 15, 12).getTime(), 'claude', { in: 10, out: 1 }) }));
  assert.match(out, /\n {2}déc\s*\n?/);
  assert.match(out, / 2  3  4  5  6  7  8  9 10 11 12 13 14 15\n {2}déc/);
});
