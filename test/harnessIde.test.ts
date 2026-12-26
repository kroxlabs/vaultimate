import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanes } from '../app/src/ideGraph';
import { scan, scanFiles, structureText } from '../app/src/ideScan';

const of = (files: [string, string][], group: string): string[] => scan(files.map(([path, text]) => ({ path, text }))).filter((i) => i.group === group).map((i) => `${i.method ? i.method + ' ' : ''}${i.label}`);

test('IDE : les pages viennent de l’emplacement des fichiers', () => {
  assert.deepEqual(of([['app/page.tsx', ''], ['app/(shop)/produits/[id]/page.tsx', ''], ['src/pages/contact.astro', ''], ['pages/_app.tsx', ''], ['src/routes/blog/+page.svelte', '']], 'pages'), ['/', '/blog', '/contact', '/produits/[id]']);
});

test('IDE : les API sont lues dans Next, Express, Python, Java et un tableau de routes', () => {
  const api = of([
    ['app/api/users/route.ts', 'export async function GET() {}\nexport const POST = 1;'],
    ['src/server.ts', "app.get('/health', h);\n// app.get('/exemple', h)\nconst R = { 'DELETE /v1/item': del };"],
    ['main.py', '@app.post("/login")\ndef login(): pass'],
    ['C.java', '@GetMapping("/orders")'],
  ], 'api');
  assert.deepEqual(api, ['GET /api/users', 'POST /api/users', 'GET /health', 'POST /login', 'GET /orders', 'DELETE /v1/item']);
});

test('IDE : tables, commandes, composants et scripts, avec leur ligne', () => {
  const files = [
    { path: 'db.sql', text: '-- base\nCREATE TABLE client (id INT PRIMARY KEY, nom TEXT);' },
    { path: 'src/lib.rs', text: '#[tauri::command]\npub fn lire() {}' },
    { path: 'src/components/Carte.tsx', text: '' },
    { path: 'package.json', text: '{ "scripts": { "dev": "vite" } }' },
  ];
  const items = scan(files);
  assert.deepEqual(items.map((i) => `${i.group}:${i.label}`).sort(), ['commands:lire', 'components:Carte', 'scripts:dev', 'tables:client']);
  assert.equal(items.find((i) => i.group === 'tables')!.line, 2);
  assert.match(structureText(items), /client · db\.sql:2/);
});

test('IDE : les dossiers générés et les tests ne sont pas lus', () => {
  const paths = ['src/a.ts', 'node_modules/x/b.ts', 'dist/c.js', 'test/d.ts', 'src/e.test.ts', 'logo.png'];
  assert.deepEqual(scanFiles(paths.map((p) => ({ p, d: false, s: 10 }))), ['src/a.ts']);
});

test('IDE : le dessin des branches ouvre puis referme une colonne', () => {
  const c = (h: string, ...p: string[]) => ({ h, p, r: '', a: '', w: '', s: '' });
  // m fusionne b dans a ; les deux partent de base.
  assert.deepEqual(lanes([c('m', 'a', 'b'), c('b', 'base'), c('a', 'base'), c('base')]).map((n) => n.lane), [0, 1, 0, 0]);
});
