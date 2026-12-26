import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Updates } from '../app/src/updates';
// @ts-expect-error script sans types
import { latestJson } from '../scripts/latest-json.mjs';

test('Bouton : caché tant que rien n’est publié, montré ensuite, erreur dite', async () => {
  let offer: unknown = null, broke = false, said = '';
  const calls: [string, unknown][] = [];
  const u = new Updates(async (c, a) => { calls.push([c, a]); if (c === 'update_check') { if (broke) throw new Error('réseau'); return offer; } throw new Error('signature refusée'); }, () => {}, (w) => { said = w; });
  await u.check(); assert.equal(u.button(), '');
  offer = { version: '0.0.80', notes: '<b>x</b>' };
  await u.check(); assert.match(u.button(), /Mettre à jour · 0\.0\.80/); assert.ok(!u.button().includes('<b>'));
  broke = true; await u.check(); assert.match(u.button(), /0\.0\.80/);
  await u.install(); assert.match(said, /signature refusée/); assert.equal(u.installing, false);
  assert.ok(calls.every(([, a]) => a === undefined), 'aucune session n’est envoyée');
});

test('L’application n’a plus ni compte, ni verrou, ni expiration, ni adresse du serveur', () => {
  const text = [...readdirSync('app/src').filter((f) => f.endsWith('.ts')).map((f) => `app/src/${f}`), 'app/build.mjs', 'app/src-tauri/tauri.conf.json', 'app/src-tauri/src/update.rs'].map((f) => readFileSync(f, 'utf8')).join('\n');
  for (const gone of [/account\.locked/, /src\/license\//, /vaultimate\.app/, /HARNESS_EXPIRES/, /VA_ACCOUNT/]) assert.ok(!gone.test(text), String(gone));
});

test('latest.json : format attendu par Tauri, refus sans signature', () => {
  const o = latestJson({ repo: 'nom/depot', version: '1.2.3', file: 'C:/x/Vaultimate_1.2.3_x64-setup.exe', signature: ' abc\n', date: new Date(0) });
  assert.equal(o.platforms['windows-x86_64'].signature, 'abc');
  assert.equal(o.platforms['windows-x86_64'].url, 'https://github.com/nom/depot/releases/download/v1.2.3/Vaultimate_1.2.3_x64-setup.exe');
  assert.throws(() => latestJson({ repo: 'nom/depot', version: '1.2.3', file: 'a.exe', signature: '' }), /Signature/);
  assert.throws(() => latestJson({ repo: 'pas-un-depot', version: '1.2.3', file: 'a.exe', signature: 'x' }), /Dépôt/);
});
