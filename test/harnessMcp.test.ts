import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRegistry } from '../src/core/facts/registry';
import { runTool, type Proposal } from '../app/src/mcp';
import { demoVault } from '../app/src/demo';

const ctx = () => { const files = demoVault(); return { reg: buildRegistry(files), files, proposals: [] as Proposal[], client: 'test 1', now: 1 }; };

test('MCP : répond avec les faits, les conflits et les notes', () => {
    const c = ctx();
    assert.match(runTool(c, 'vault_overview', {}).text, /notes/);
    const conf = runTool(c, 'list_conflicts', {});
    assert.match(conf.text, /Nord/); assert.match(conf.text, /134/); assert.match(conf.text, /143/);
    assert.match(runTool(c, 'ask', { question: 'Quelle est la récolte de Nord ?' }).text, /Nord/);
    const path = [...c.files.keys()][0];
    assert.equal(runTool(c, 'read_note', { path }).text, c.files.get(path));
    assert.equal(runTool(c, 'read_note', { path: '../x.md' }).isError, true);
    // Le résumé ne parle des contradictions que si le module « Faits » est installé (la recherche : test/rag.test.ts).
    assert.doesNotMatch(runTool(c, 'vault_overview', {}).text, /list_conflicts/);
    assert.match(runTool({ ...c, facts: true }, 'vault_overview', {}).text, /list_conflicts/);
    assert.equal(runTool(c, 'rm', {}).isError, true);
});
test('MCP : propose_edit ne modifie rien et refuse les propositions ambiguës', () => {
    const c = ctx();
    const before = JSON.stringify([...c.files]);
    const path = [...c.files].find(([, t]) => t.includes('134 kg'))![0];
    const ok = runTool(c, 'propose_edit', { path, find: '134 kg', replace: '135 kg', reason: 'test' });
    assert.equal(ok.isError, false);
    assert.equal(JSON.stringify([...c.files]), before);
    assert.equal(c.proposals.length, 1);
    assert.match(runTool(c, 'proposal_status', { id: c.proposals[0].id }).text, /pending/);
    assert.equal(runTool(c, 'propose_edit', { path, find: 'zzz absent', replace: 'x', reason: 'r' }).isError, true);
    assert.equal(runTool(c, 'propose_edit', { path, find: '134 kg', replace: 'x', reason: '' }).isError, true);
    assert.equal(runTool(c, 'propose_edit', { path: 'nope.md', find: 'a', replace: 'b', reason: 'r' }).isError, true);
});
