#!/opt/node22/bin/node
// Faux « claude » / « codex » : un vrai client MCP, au comportement écrit d'avance.
import { readFileSync, appendFileSync } from 'node:fs';
const a = process.argv.slice(2), claude = process.argv[1].endsWith('claude');
const log = (x) => appendFileSync(process.env.HOME + '/agents.log', x + '\n');
if (a[0] === 'mcp') { log('installation ' + a.slice(1, 4).join(' ')); process.exit(0); }
if (a.includes('--version')) { console.log('9.9.9'); process.exit(0); }
let url, token;
if (claude) { const c = JSON.parse(readFileSync(a[a.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.vaultimate; url = c.url; token = c.headers.Authorization; }
else { url = /https?:\/\/127[^"' ]+/.exec(a.join(' '))[0]; token = 'Bearer ' + process.env.VAULTIMATE_TOKEN; }
let n = 0; const rpc = async (method, params) => { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) }); const j = JSON.parse(await r.text()); if (j.error) throw new Error(j.error.message); return j.result; };
const call = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); const t = r.content.map((c) => c.text ?? '').join('\n');
  appendFileSync(process.env.HOME + '/agents-full.log', t + '\n'); log(`${new Date().toISOString().slice(17, 22)} ${claude ? 'claude' : 'codex'} ${name} ${r.isError ? 'ERREUR ' : ''}${t.slice(0, 220).replace(/\n/g, ' ⏎ ')}`); return { t, e: r.isError }; };
try {
  await rpc('initialize', { protocolVersion: '2025-06-18' }); const tools = (await rpc('tools/list', {})).tools; log(`${claude ? 'claude' : 'codex'} voit ${tools.length} outils`);
  const job = /travail (\w+)/.exec(a.join(' '))[1], got = await call('job_take', { id: job });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (/The user gives this work to the team/.test(got.t)) {
    await call('search_notes', { query: 'panier quantité' }); await call('code_search', { query: 'calculer total' }); await call('ai_directory', {});
    log('interdit ? ' + (await call('job_create', { title: 'x' })).e);
    await call('team_plan', { goal: 'Total du panier juste, et documenté', steps: [{ id: 'calcul', title: 'Prendre en compte la quantité', details: 'calculerTotal ignore x.quantite.', cap: 'coder', to: 'codex', reviewer: 'claude-code' }, { id: 'doc', title: 'Écrire le mode d’emploi du panier', details: 'Un LISEZMOI.md court.', cap: 'coder', to: 'claude-code', reviewer: 'codex' }] });
    await call('job_update', { id: job, done: 'Deux étapes en parallèle, chacune relue par l’autre IA.' });
  } else if (/You lead plan/.test(got.t)) { const id = /lead plan (\w+)/.exec(got.t)[1]; await call('team_finish', { id, summary: 'Le total tient compte de la quantité (tests verts, relu). Le mode d’emploi est écrit. Reste à vous : relire et fusionner les deux branches.' }); await call('job_update', { id: job, done: 'Bilan rendu.' }); }
  else if (/asks for a correction/.test(got.t)) { await call('code_diff', {}); await call('code_edit', { path: 'src/panier.mjs', find: 'export function', replace: '/** Total du panier, quantités comprises. */\nexport function' }); await call('job_update', { id: job, done: 'Commentaire ajouté.' }); }
  else if (/mode d’emploi du panier/.test(got.t) && !/Review the work/.test(got.t)) { await wait(1500); await call('code_edit', { path: 'LISEZMOI.md', content: '# Panier\n\n`calculerTotal(panier)` additionne prix × quantité.\n' }); await call('job_update', { id: job, done: 'LISEZMOI.md écrit.' }); }
  else if (/Review the work/.test(got.t)) { const d = await call('code_diff', { agent: /another AI \(([\w-]+)\)/.exec(got.t)[1] }); const ok = /x\.quantite|LISEZMOI/.test(d.t); await call('job_update', { id: job, done: ok ? 'La quantité est prise en compte, rien d’autre ne change.' : 'La quantité manque.', verdict: ok ? 'ok' : 'redo' }); }
  else {
    await call('code_search', { query: 'calculer total panier' }); await call('code_read', { path: 'src/panier.mjs' });
    const again = /WHAT TO CHANGE/.test(got.t);
    if (!again) { await wait(1500); await call('code_edit', { path: 'src/panier.mjs', find: 's + x.prix, 0', replace: 's + x.prix * 1, 0' }); }
    else await call('code_edit', { path: 'src/panier.mjs', find: 'x.prix * 1', replace: 'x.prix * x.quantite' });
    await call('job_update', { id: job, done: 'Calcul corrigé, tout marche.' });
  }
} catch (e) { log('PANNE ' + e.message); console.error(e.message); process.exit(1); }
console.log(claude ? JSON.stringify({ result: 'fini', usage: { input_tokens: 10, output_tokens: 5 } }) : JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } }));
process.exit(0);
