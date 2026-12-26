import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { plugins } from '../app/src/kit';
import '../app/src/plugins/index';
import { appsView, catalog, closedTool, install, installedList, isOn, needsSetup, notInstalled, setupView, uninstall, viewOn, isExtra, studioMore, STUDIO_FIRST, type AppDef, type ToolInfo } from '../app/src/apps';

const apps = catalog([
  { id: 'marketing', label: 'Contenu et marketing', about: 'x', env: 'projet', tools: ['content_add'] },
  { id: 'decisions', label: 'Registre de décisions', about: 'x', env: 'vault', tools: ['decision_log'] },
]);
const get = (id: string) => apps.find((a) => a.id === id)!;

test('Plugins : rien n’est installé au départ, et ce qu’on installe est retenu', () => {
  for (const raw of [null, '', 'pas du json', '{"a":1}']) assert.ok(apps.every((a) => !isOn(a, notInstalled(apps, raw))));
  const off = install(notInstalled(apps, null), get('ide'));
  const again = notInstalled(apps, installedList(apps, off));
  assert.deepEqual(apps.filter((a) => isOn(a, again)).map((a) => a.id), ['ide']);
});

test('Plugins : le Studio arrive avec ses Contenus', () => {
  const full = catalog([{ id: 'marketing', label: 'Contenus', about: 'x', env: 'studio', tools: ['content_add'] }]);
  const off = install(notInstalled(full, null), full.find((a) => a.id === 'studio')!);
  assert.ok(isOn(full.find((a) => a.id === 'marketing')!, off));
});

test('Plugins : retirer cache les vues et ferme les outils, réinstaller les rend', () => {
  let off = uninstall(new Set<string>(), get('studio'));
  assert.equal(viewOn(apps, off, 'studio', 'video'), false);
  assert.equal(viewOn(apps, off, 'vault', 'plugins'), true);
  assert.equal(closedTool(apps, off, 'video_edit')?.id, 'studio');
  assert.equal(closedTool(apps, off, 'task_list'), undefined);
  assert.equal(closedTool(apps, off, 'vault_overview'), undefined);
  off = install(off, get('studio'));
  assert.equal(closedTool(apps, off, 'video_edit'), undefined);
});

test('Plugins : un complément suit son module, et l’installer ramène le module', () => {
  let off = uninstall(new Set<string>(), get('projet'));
  assert.equal(isOn(get('marketing'), off), false);
  assert.equal(closedTool(apps, off, 'content_add') !== undefined, true);
  assert.equal(isOn(get('decisions'), off), true);
  off = install(off, get('marketing'));
  assert.ok(isOn(get('projet'), off) && isOn(get('marketing'), off));
  off = uninstall(off, get('marketing'));
  assert.equal(viewOn(apps, off, 'projet', 'plug:marketing'), false);
  assert.equal(viewOn(apps, off, 'projet', 'taches'), true);
});

const studioApps = (): AppDef[] => catalog([{ id: 'marketing', label: 'Contenu et marketing', about: 'x', env: 'studio', tools: ['content_add'] }]);
test('installation : le Studio et ses compléments demandent une vraie préparation, pas les autres modules', () => {
  const apps = studioApps(), off = notInstalled(apps, null), get = (id: string) => apps.find((a) => a.id === id)!;
  assert.equal(needsSetup(off, get('studio')), true);
  assert.equal(needsSetup(off, get('marketing')), true, 'un complément installe le Studio avec lui');
  assert.equal(needsSetup(off, get('ide')), false);
  assert.equal(needsSetup(install(off, get('studio')), get('studio')), false, 'déjà installé');
});

test('installation : le compte rendu dit ce qui est prêt ou ce qui manque, et propose ffmpeg quand il manque', () => {
  const apps = studioApps();
  const ready = setupView({ app: 'studio', running: false, steps: [{ id: 'ffmpeg', label: 'ffmpeg', ok: true, detail: 'ffmpeg 9' }] }, apps);
  assert.match(ready, /est prêt/); assert.doesNotMatch(ready, /winget/);
  const broken = setupView({ app: 'studio', running: false, steps: [{ id: 'ffmpeg', label: 'ffmpeg', ok: false, detail: 'ffmpeg est introuvable' }] }, apps);
  assert.match(broken, /n’est pas installé/); assert.match(broken, /winget install/);
  assert.match(setupView({ app: 'studio', running: true, steps: [] }, apps), /en cours/);
  assert.equal(setupView(null, apps), '');
});

test('installation : pendant la préparation les boutons sont bloqués et celui du module affiche « Installation… »', () => {
  const apps = studioApps(), html = appsView(apps, notInstalled(apps, null), { app: 'studio', running: true, steps: [] });
  assert.match(html, /Installation…/); assert.ok(!/data-app-add="ide"[^>]*>/.test(html) || /data-app-add="ide"[^>]*disabled/.test(html));
});

test('installation : un texte venu du moteur est échappé dans le compte rendu', () => {
  const html = setupView({ app: 'studio', running: false, steps: [{ id: 'x', label: '<b>', ok: false, detail: '<img onerror=1>' }] }, studioApps());
  assert.doesNotMatch(html, /<img/); assert.match(html, /&lt;img/);
});

test('modules : sans rien installer, une IA ne reçoit que le socle, et peut toujours parler et lire un résultat long', () => {
  const all = (JSON.parse(readFileSync('app/tools.json', 'utf8')) as { name: string }[]).map((t) => t.name);
  const full = catalog([]), open = (off: Set<string>) => all.filter((t) => !closedTool(full, off, t));
  const none = open(notInstalled(full, null));
  for (const t of ['search_notes', 'read_note', 'propose_edit', 'message_post', 'message_read', 'task_result', 'job_create', 'job_take', 'agent_list']) assert.ok(none.includes(t), t);
  for (const t of ['task_list', 'diagram_edit', 'music_make', 'voice_say', 'photo_cutout', 'rush_proxy', 'ask', 'worktree_create']) assert.ok(!none.includes(t), t);
  assert.deepEqual(open(new Set()), all, 'tout installé : rien ne manque');
});

const ALL = JSON.parse(readFileSync('app/tools.json', 'utf8')) as ToolInfo[];
test('Studio léger : le parcours d’un film d’emblée, le reste par studio_more', () => {
  const names = ALL.map((t) => t.name); for (const t of STUDIO_FIRST) assert.ok(names.includes(t) && !isExtra(t), t);
  const list = studioMore(ALL, {}) as { text: string }; for (const t of ['music_make', 'poster_propose', 'video_reframe']) assert.match(list.text, new RegExp(`- ${t}: `));
  assert.ok(!list.text.includes('- video_edit:') && !list.text.includes('- task_list:'));
  assert.match((studioMore(ALL, { name: 'music_make' }) as { text: string }).text, /"seconds"/);
  assert.deepEqual(studioMore(ALL, { name: 'music_make', args: { seconds: 5 } }), { run: 'music_make', args: { seconds: 5 } });
  for (const bad of [{ name: 'video_edit', args: {} }, { name: 'propose_edit', args: {} }, { name: 'x' }, { name: 'music_make', args: 'x' }]) assert.equal((studioMore(ALL, bad) as { isError: boolean }).isError, true, JSON.stringify(bad));
  const weight = (l: ToolInfo[]): number => Math.round(JSON.stringify(l).length / 4), full = catalog(plugins());
  assert.ok(weight(ALL.filter((t) => STUDIO_FIRST.includes(t.name))) < 6500);
  const core = weight(ALL.filter((t) => !closedTool(full, notInstalled(full, null), t.name)));
  assert.ok(core < 5000, `${core} : le socle reste léger : préférez une option à un outil de plus`);
});
