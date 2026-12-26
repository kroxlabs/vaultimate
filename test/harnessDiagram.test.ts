import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagramTool, parseDiagrams, svgFile, type Diagram } from '../app/src/diagram';
import { generate, toMermaid, toPlantUml, toSql } from '../app/src/diagramIO';

const names = (d: Diagram): string[] => d.nodes.map((n) => n.name);
const links = (d: Diagram): string[] => d.links.map((l) => `${d.nodes.find((n) => n.id === l.from)!.name} ${l.kind} ${d.nodes.find((n) => n.id === l.to)!.name}`);

test('Diagramme : un fichier SQL donne les tables, les clés et les liens', () => {
  const d = generate('bdd', 'B', [{ path: 'a.sql', text: 'CREATE TABLE client (id SERIAL PRIMARY KEY, nom TEXT);\nCREATE TABLE commande (id INT, client_id INT REFERENCES client(id), total DECIMAL(10,2), PRIMARY KEY (id));' }]);
  assert.deepEqual(names(d), ['client', 'commande']);
  assert.deepEqual(links(d), ['client 1-n commande']);
  assert.deepEqual(d.nodes[1].fields.map((f) => `${f.name}:${f.type}:${f.key}`), ['id:INT:pk', 'client_id:INT:fk', 'total:DECIMAL(10,2):']);
  assert.match(toSql(d), /ALTER TABLE commande ADD FOREIGN KEY \(client_id\) REFERENCES client\(id\);/);
});

test('Diagramme : Prisma, plusieurs à plusieurs et table de liaison en SQL', () => {
  const d = generate('bdd', 'B', [{ path: 's.prisma', text: 'model Post {\n  id Int @id\n  tags Tag[]\n  authorId Int\n  author User @relation(fields: [authorId], references: [id])\n}\nmodel Tag {\n  id Int @id\n  posts Post[]\n}\nmodel User {\n  id Int @id\n  posts Post[]\n}\n' }]);
  assert.deepEqual(links(d).sort(), ['Post n-n Tag', 'User 1-n Post']);
  assert.match(toSql(d), /CREATE TABLE Post_Tag/);
});

test('Diagramme : les classes du code donnent héritage, méthodes et associations', () => {
  const d = generate('classes', 'C', [{ path: 'a.ts', text: 'export class A { d: D; run(): void { if (x) { y(); } } }\nexport class B extends A {}\nexport class D {}' }, { path: 'b.py', text: 'class C(A):\n    def go(self):\n        self.n = 1\n' }]);
  assert.deepEqual(names(d), ['A', 'B', 'D', 'C']);
  assert.deepEqual(d.nodes[0].methods, ['run()']);
  assert.ok(links(d).includes('B heritage A') && links(d).includes('C heritage A') && links(d).includes('A association D'));
  assert.match(toMermaid(d), /A <\|-- B/);
  assert.match(toPlantUml(d), /B --\|> A/);
});

test('Diagramme : une note donne les cas d’utilisation et l’arbre des fonctions', () => {
  const md = '- En tant que client, je veux payer en ligne.\n## Panier\n- [x] Ajouter\n';
  assert.deepEqual(links(generate('fonctionnel', 'F', [{ path: 'n.md', text: md }])), ['Client utilise Payer en ligne']);
  const tree = generate('features', 'F', [{ path: 'n.md', text: md }]);
  assert.equal(tree.nodes.find((n) => n.name === 'Ajouter')!.status, 'fait');
});

test('Diagramme : un diagramme Mermaid exporté se relit à l’identique', () => {
  const d = generate('bdd', 'B', [{ path: 'a.sql', text: 'CREATE TABLE a (id INT PRIMARY KEY);CREATE TABLE b (id INT PRIMARY KEY, a_id INT REFERENCES a(id));' }]);
  const again = generate('bdd', 'B', [{ path: 'n.md', text: '```mermaid\n' + toMermaid(d) + '```\n' }]);
  assert.deepEqual(links(again), links(d));
});

test('Diagramme : l’IA modifie tout ou rien', () => {
  const list: Diagram[] = [];
  assert.equal(diagramTool(list, 'diagram_edit', { kind: 'bdd', operations: [{ op: 'add_node', name: 'a' }, { op: 'add_node', name: 'b' }, { op: 'add_link', from: 'a', to: 'b' }] }).isError, false);
  const id = list[0].id, before = JSON.stringify(list);
  assert.equal(diagramTool(list, 'diagram_edit', { id, operations: [{ op: 'delete_node', node: 'a' }, { op: 'delete_node', node: 'zzz' }] }).isError, true);
  assert.equal(JSON.stringify(list), before);
  assert.equal(parseDiagrams(JSON.stringify(list))[0].links.length, 1);
});

test('Diagramme : le SVG exporté n’a pas d’attribut en double', () => {
  const list: Diagram[] = [];
  diagramTool(list, 'diagram_edit', { kind: 'bdd', operations: [{ op: 'add_node', name: 'a<&>', fields: [{ name: 'id', type: 'INT', key: 'pk' }] }] });
  for (const tag of svgFile(list[0]).svg.match(/<[a-z][^>]*>/g)!) {
    const attrs = [...tag.matchAll(/\s([\w-]+)="/g)].map((m) => m[1]);
    assert.equal(new Set(attrs).size, attrs.length, tag);
  }
});
