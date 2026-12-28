/** La carte d'un projet, tirée du code sans IA : mêmes fichiers, même carte ; chaque lien a sa preuve. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMap, findBox, headline, layerOf, mapFiles, mapSchema, MAX_BOXES, sums, symbols, type CodeMap, type Source } from '../app/src/codeMap';
import { importGraph, parseImports } from '../app/src/schemaGen';

const src = (files: Record<string, string | null>): Source[] => Object.entries(files).map(([path, text]) => ({ path, text }));
const SHOP = src({
  'package.json': '{"name":"boutique"}',
  'web/package.json': '{"name":"@boutique/web","description":"Le site des clients"}',
  'web/src/main.ts': "/** Démarre le site. Suite du texte. */\nimport { cart } from './cart';\n/* import './faux';\n*/\nimport { price } from '@boutique/shared';import '@boutique/shared/style.css';\nfetch('/api/orders');\ninvoke('save_order');\nexport const start = () => cart;\n",
  'web/src/cart.ts': '// Le panier du client.\nexport const cart = 1;\nexport interface Line { id: string }\n',
  'shared/package.json': '{"name":"@boutique/shared"}',
  'shared/src/index.ts': 'export const price = 2;\n',
  'server/app.ts': "import express from 'express';\napp.post('/api/orders', save);\nconst q = `insert into orders (id) values (1)`;\n",
  'server/schema.sql': 'create table orders (\n id int\n);\n',
  'desktop/src/lib.rs': '//! Le programme de bureau.\nmod store;\n#[tauri::command]\npub fn save_order() { crate::store::put(); }\n',
  'desktop/src/store.rs': 'pub fn put() {}\n',
});
const link = (m: CodeMap, from: string, to: string) => m.links.find((l) => l.from === from && l.to === to);

test('Mêmes fichiers, même carte, quel que soit l’ordre de lecture', () => {
  const a = buildMap('Boutique', SHOP), b = buildMap('Boutique', [...SHOP].reverse());
  assert.deepEqual([...a.nodes], [...b.nodes]); assert.deepEqual(a.links, b.links); assert.deepEqual([...a.kids], [...b.kids]);
});

test('Les liens sont réels et prouvés : import, paquet du projet, adresse appelée, action, liste de données', () => {
  const m = buildMap('Boutique', SHOP);
  assert.deepEqual(link(m, 'web/src/main.ts', 'web/src/cart.ts'), { from: 'web/src/main.ts', to: 'web/src/cart.ts', line: 2, how: 'import', name: '' });
  assert.equal(link(m, 'web/src/main.ts', 'shared/src/index.ts')?.line, 5, 'un commentaire de plusieurs lignes ne décale pas la preuve');
  assert.deepEqual([link(m, 'web/src/main.ts', 'server/app.ts')?.line, link(m, 'web/src/main.ts', 'server/app.ts')?.how], [6, 'appel']);
  assert.equal(link(m, 'web/src/main.ts', 'desktop/src/lib.rs')?.name, 'save_order');
  assert.deepEqual([link(m, 'server/app.ts', 'server/schema.sql')?.line, link(m, 'server/app.ts', 'server/schema.sql')?.how], [3, 'donnée']);
  assert.ok(link(m, 'desktop/src/lib.rs', 'desktop/src/store.rs')); assert.ok(!m.links.some((l) => l.to.includes('faux')));
  assert.deepEqual(m.outside.map((x) => x.name), ['express'], 'le paquet du projet n’est pas une bibliothèque');
});

test('Une couche : ses cases, les liens remontés à leur étage, et ce qui la relie au reste', () => {
  const m = buildMap('Boutique', SHOP), top = layerOf(m)!; assert.deepEqual(top.nodes.map((n) => n.id), ['d:desktop/src', 'f:package.json', 'd:server', 'd:shared', 'd:web'].filter((i) => top.nodes.some((n) => n.id === i)));
  assert.ok(top.links.some((l) => l.from === 'd:web' && l.to === 'd:server' && l.n === 1 && l.proofs[0]!.line === 6));
  const web = layerOf(m, 'd:web')!; assert.deepEqual(web.trail.map((n) => n.label), ['Boutique', 'web']); assert.equal(web.at.note, 'Le site des clients');
  assert.deepEqual(web.uses.map((l) => l.to).sort(), ['d:desktop/src', 'd:server', 'd:shared']); assert.deepEqual(layerOf(m, 'd:server')!.usedBy.map((l) => l.from), ['d:web']);
  assert.match(sums(m.nodes.get('d:server')!), /2 fichiers · 1 service · 1 liste de données/); assert.equal(layerOf(m, 'rien'), null);
});

test('Jusqu’au contenu : ce que le fichier fait, avec sa ligne ; un fichier pas lu est dit', () => {
  const m = buildMap('Boutique', [...SHOP, { path: 'web/src/enorme.ts', text: null }]), f = layerOf(m, 'f:web/src/cart.ts')!;
  assert.deepEqual(f.nodes.map((n) => [n.label, n.kind, n.line]), [['cart', 'fonction', 2], ['Line', 'forme', 3]]); assert.equal(f.at.note, 'Le panier du client');
  assert.deepEqual(m.unread, ['web/src/enorme.ts']); assert.match(m.nodes.get('f:web/src/enorme.ts')!.note, /pas lu/);
  assert.equal(findBox(m, 'web/src/cart.ts')?.id, 'f:web/src/cart.ts'); assert.equal(findBox(m, './web/')?.id, 'd:web'); assert.equal(findBox(m, '')?.id, ''); assert.equal(findBox(m, 'inconnu'), undefined);
});

test('Jamais plus d’une douzaine de cases par couche, et aucun fichier perdu', () => {
  const files: Record<string, string> = {}; for (let i = 0; i < 40; i++) files[`src/${'abcdefghijklmnopqrstuvwxyz'[i % 26]}x${i}/z.ts`] = ''; // des noms sans parenté
  for (let i = 0; i < 90; i++) files[`src/lib/${String.fromCharCode(97 + (i % 26))}q${i}.ts`] = i ? `import './${String.fromCharCode(97 + ((i - 1) % 26))}q${i - 1}';` : '';
  for (const p of ['videoCut', 'videoPlay', 'videoStore']) files[`src/lib/${p}.ts`] = ''; files['src/big.ts'] = Array.from({ length: 200 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const m = buildMap('Grand', src(files)); for (const [id, k] of m.kids) assert.ok(k.length <= MAX_BOXES, `${id} : ${k.length}`);
  assert.equal([...m.nodes.values()].filter((n) => n.kind === 'fichier').length, Object.keys(files).length); assert.equal(m.nodes.get('')!.files, Object.keys(files).length);
  assert.ok(m.nodes.has('m:src/lib#video'), 'les fichiers d’une même famille vont ensemble'); assert.equal([...m.nodes.keys()].filter((i) => i.startsWith('c:src/big.ts#')).length, 200);
  for (const n of m.nodes.values()) if (n.id) assert.ok(m.nodes.has(n.parent) && m.kids.get(n.parent)!.includes(n.id));
});

test('Un ajout ne renomme pas les autres cases', () => {
  const a = buildMap('B', SHOP), b = buildMap('B', [...SHOP, ...src({ 'web/src/menu.ts': "import './cart';" })]);
  for (const id of a.nodes.keys()) assert.ok(b.nodes.has(id), id);
});

test('Le résumé vient de l’en-tête du fichier, pas d’une licence', () => {
  assert.equal(headline("#!/usr/bin/env node\n'use strict';\n// Lance le site. Et plus."), 'Lance le site'); assert.equal(headline('/* eslint-disable */\nx'), ''); assert.equal(headline('// Copyright 2026'), ''); assert.equal(headline('"""Lit les notes du dossier."""\nx=1'), 'Lit les notes du dossier'); assert.equal(headline('const a = 1;'), '');
  assert.deepEqual(symbols('a.py', 'def lire():\n  pass\nclass Note:\n  pass\n').map((s) => [s.name, s.line]), [['lire', 1], ['Note', 3]]);
});

test('Lignes des imports : Python, Rust, Go ; dossiers et secrets écartés', () => {
  assert.deepEqual(parseImports('a.py', '"""x\ny"""\nimport os, a.b\nfrom .c import d\n').map((i) => i.line), [3, 3, 4]);
  assert.equal(parseImports('a.rs', '/* a\nb */\nuse crate::store::put;\n').find((i) => i.spec === 'crate::store::put')?.line, 3);
  const g = importGraph(src({ 'go.mod': 'module x.io/app\n', 'main.go': 'package main\nimport (\n "fmt"\n "x.io/app/db"\n)\n', 'db/db.go': 'package db\n' }) as { path: string; text: string }[]); assert.deepEqual(g.deps, [{ from: 'main.go', to: 'db/', line: 2 }]);
  assert.deepEqual(mapFiles(['a.ts', 'node_modules/x.ts', '.github/a.js', 'dist/b.js', 'x.d.ts', 'q.min.js', 'n.md', 's.sql', '.env'].map((p) => ({ p, d: false }))), ['a.ts', 's.sql']);
});

test('La carte devient un schéma à étages, des parties aux fichiers', () => {
  const g = mapSchema(buildMap('B', SHOP), { kind: 'code', path: '' }); assert.ok(g.nodes.some((n) => n.key === 'f:web/src/cart.ts' && n.inside)); assert.ok(!g.nodes.some((n) => n.key.startsWith('c:'))); assert.ok(g.edges.some((e) => e.from === 'f:web/src/main.ts' && e.to === 'f:server/app.ts'));
  const seen = new Set<string>(); for (const n of g.nodes) { assert.ok(!n.inside || seen.has(n.inside), 'une case vient avant son contenu'); seen.add(n.key); }
});
