import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

interface Verifier { filesOfNsis(script: string): string[]; inspect(paths: string[]): { name: string; ok: boolean; required: boolean }[] }
const load = async (): Promise<Verifier> => (await import(pathToFileURL(resolve('scripts/verifier-installeur.mjs')).href)) as Verifier;

const SCRIPT = [
  '  File "${MAINBINARYSRCPATH}"',
  '  File /a "/oname=ffmpeg.exe" "C:\\build\\binaries\\ffmpeg-x86_64-pc-windows-msvc.exe"',
  '  File /a "/oname=tesseract\\tessdata\\fra.traineddata" "C:\\build\\fra.traineddata"',
  '  Delete "$INSTDIR\\ancien.exe"',
].join('\n');

test('lit les fichiers que le script NSIS dépose, et rien d\'autre', async () => {
  const { filesOfNsis } = await load();
  assert.deepEqual(filesOfNsis(SCRIPT), ['${MAINBINARYSRCPATH}', 'ffmpeg.exe', 'C:\\build\\binaries\\ffmpeg-x86_64-pc-windows-msvc.exe', 'tesseract\\tessdata\\fra.traineddata', 'C:\\build\\fra.traineddata']);
});

test('signale ffmpeg et ffprobe manquants dans un installeur sans eux', async () => {
  const { inspect } = await load();
  const byName = Object.fromEntries(inspect(['vaultimate.exe']).map((c) => [c.name, c]));
  assert.equal(byName['Application'].ok, true);
  assert.equal(byName['ffmpeg'].ok, false);
  assert.equal(byName['ffmpeg'].required, true);
  assert.equal(byName['ffprobe'].ok, false);
});

test('reconnaît ffmpeg, ffprobe, licences et Tesseract quand ils sont livrés', async () => {
  const { inspect } = await load();
  const present = ['vaultimate.exe', 'ffmpeg.exe', 'ffprobe.exe', 'ffmpeg-licence\\LICENSE.txt', 'tesseract\\tesseract.exe', 'tesseract\\tessdata\\eng.traineddata', 'tesseract\\tessdata\\fra.traineddata', 'tesseract-licences\\VERSIONS.txt', 'licences\\LICENSE.txt', 'licences\\composants\\RUST-CRATES.txt', 'licences\\composants\\NODE-LICENSE.txt', 'whisper\\whisper-cli.exe', 'whisper\\ggml-small-q5_1.bin', 'whisper\\whisper-vad-speech-segments.exe', 'whisper\\silero-vad.bin', 'whisper-licences\\VERSION.txt'];
  assert.ok(inspect(present).every((c) => c.ok));
});

test('le bilan de l\'auto-test dit OK, ÉCHEC ou ABSENT (facultatif) pour chaque composant', async () => {
  const { installReportText } = await import('../app/src/apps');
  const text = installReportText({ ready: true, steps: [
    { id: 'ffmpeg', label: 'ffmpeg', ok: true, detail: 'version 7' },
    { id: 'tesseract', label: 'Tesseract', ok: false, optional: true, detail: 'absent' },
  ] });
  assert.match(text, /^Studio prêt\./);
  assert.match(text, /OK — ffmpeg : version 7/);
  assert.match(text, /ABSENT \(facultatif\) — Tesseract/);
  const bad = installReportText({ ready: false, steps: [{ id: 'export', label: 'Export', ok: false, detail: 'encodeur absent' }] });
  assert.match(bad, /PAS prêt/);
  assert.match(bad, /ÉCHEC — Export/);
});

test('refuse les bibliothèques GPL ou LGPL livrées sans leurs sources', async () => {
  const { refused } = (await import(pathToFileURL(resolve('scripts/verifier-installeur.mjs')).href)) as { refused(paths: string[]): string[] };
  assert.deepEqual(refused(['tesseract\\libjbig-0.dll', 'tesseract\\libunistring-5.dll', 'tesseract\\tesseract.exe', 'vaultimate.exe']), ['tesseract\\libjbig-0.dll', 'tesseract\\libunistring-5.dll']);
});

test('la configuration de l’installeur livre les trois programmes, et les mises à jour visent le dépôt affiché dans l’Aide', async () => {
  const { readFileSync } = await import('node:fs'), { SOURCE_URL, aboutHtml } = await import('../app/src/about');
  const conf = JSON.parse(readFileSync('app/src-tauri/tauri.installateur.conf.json', 'utf8')) as { bundle: { externalBin: string[] } };
  assert.deepEqual(conf.bundle.externalBin, ['binaries/ffmpeg', 'binaries/ffprobe', 'binaries/vaultimate']);
  const main = JSON.parse(readFileSync('app/src-tauri/tauri.conf.json', 'utf8')) as { plugins: { updater: { endpoints: string[] } } };
  assert.deepEqual(main.plugins.updater.endpoints, [`${SOURCE_URL}/releases/latest/download/latest.json`]); assert.match(aboutHtml('1.2.3'), /AGPL-3\.0/); assert.ok(aboutHtml('1.2.3').includes(SOURCE_URL));
});

test('lit la version inscrite dans le programme', async () => {
  const { versionOf } = (await import(pathToFileURL(resolve('scripts/verifier-installeur.mjs')).href)) as { versionOf(b: Buffer): string };
  assert.equal(versionOf(Buffer.concat([Buffer.from('MZ'), Buffer.from('ProductVersion\0\0' + '1.2.3\0', 'utf16le')])), '1.2.3'); assert.equal(versionOf(Buffer.from('rien')), '');
});
