// Tout depuis le chat : le crochet de Claude Code, la mémoire commune, l'accord donné en mots, le pont du chat de bureau.
import { js, shot, end, press, click, call as asCli, link, sleep, say, S } from './pilote.mjs'; import { spawn, execSync } from 'node:child_process'; import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'; import { fileURLToPath } from 'node:url';
const home = S + '/home', env = { ...process.env, HOME: home, PATH: home + '/.local/bin:' + process.env.PATH, XDG_CONFIG_HOME: home + '/.config', XDG_DATA_HOME: home + '/.local/share' };
const until = async (f, ms, what) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(300)) { const v = await f(); if (v) return v; } throw new Error('trop long : ' + what); };
const expect = (ok, what) => { say(ok ? '✓' : '✗ RATÉ', what); if (!ok) process.exitCode = 1; };
// Ce que fait Claude Code à chaque message de l'utilisateur.
const user = (prompt) => new Promise((ok) => { const c = spawn(process.execPath, [fileURLToPath(new URL('../../app/src-tauri/src/memoire.mjs', import.meta.url))], { env }); let o = ''; c.stdout.on('data', (x) => { o += x; }); c.on('close', () => ok(o)); c.stdin.end(JSON.stringify({ prompt, cwd: S + '/projet' })); });
let n = 0; const as = (agent) => async (name, args = {}) => { const token = JSON.parse(readFileSync(execSync(`find ${home}/.config -name mcp-agents.json`).toString().trim(), 'utf8'))[agent]; const r = await fetch(`http://127.0.0.1:${link().port}/mcp?agent=${agent}`, { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) }); const j = JSON.parse(await r.text()); return j.error ? 'RPC ' + j.error.message : (j.result.isError ? 'ERREUR ' : '') + j.result.content.map((c) => c.text).join('\n'); };
try {
  await sleep(2000); mkdirSync(home + '/.config/Claude', { recursive: true }); writeFileSync(home + '/.config/Claude/claude_desktop_config.json', '{"theme":"dark"}');
  await js('localStorage.setItem("vh-apps-on","[\\"ide\\"]");1');
  for (const a of ['codex', 'claude-code']) await js('window.__TAURI__.core.invoke("ai_save",{name:arguments[0],kind:"account",provider:arguments[0],url:"",model:"",key:null})', a);
  await js('window.__TAURI__.core.invoke("code_test_set",{root:arguments[0],line:"node test.mjs"});window.__TAURI__.core.invoke("mcp_agent_token",{agent:"claude-code"}).catch(()=>0)', S + '/projet'); await sleep(500); await js('location.reload()'); await sleep(2500);
  await js('window.__e=[];window.addEventListener("unhandledrejection",(e)=>window.__e.push(String(e.reason)));window.addEventListener("error",(e)=>window.__e.push(e.message));[...document.querySelectorAll("button,a")].find((x)=>/Passer le guide/.test(x.innerText))?.click()');   const claude = as('claude-code');
  expect(/^Vaultimate rule/.test(await user('Le total du panier est faux. Au fait, réponds-moi toujours en deux phrases.')), 'le crochet donne la règle');
  expect(!/projet/.test(await claude('list_spaces')), 'le projet n’est pas encore ouvert');
  say(await claude('memory_save', { kind: 'preference', text: 'Réponses en deux phrases au plus' })); say(await claude('memory_save', { kind: 'lesson', text: 'Le total du panier doit multiplier prix par quantité' })); say(await claude('memory_save', { kind: 'state', text: 'mot de passe : Zx9!kfPq2024secret' }));
  say(await claude('team_plan', { goal: 'Corriger le total du panier', steps: [{ title: 'Corriger le calcul', details: 'calculerTotal ignore x.quantite.', cap: 'coder', to: 'codex', reviewer: 'claude-code' }] }));
  expect(/projet/.test(await claude('list_spaces')), 'Vaultimate a ouvert seul le projet où l’utilisateur parle');
  expect(/has not written since/.test(await claude('team_start', { id: 't1', user_said: 'ok' })), 'Claude ne peut pas se dire oui tout seul');
  const next = await user('ok vas-y'); expect(/deux phrases/.test(next), 'la préférence revient toute seule au message suivant');
  expect(/not in their last message/.test(await claude('team_start', { id: 't1', user_said: 'oui fusionne tout' })), 'ni inventer les mots');
  expect(/started/.test(await claude('team_start', { id: 't1', user_said: 'ok vas-y' })), 'le vrai « ok » lance l’équipe');
  let t = ''; for (let i = 0; i < 12 && !/All steps are closed/.test(t); i++) {
    t = await claude('team_wait', { id: 't1' }); const mine = /YOUR TURN.*job_take \{id:"(\w+)"/.exec(t)?.[1];
    if (mine) { await claude('job_take', { id: mine }); const d = await claude('code_diff', { agent: 'codex' }); say('Claude relit dans le chat :', /^\+.*x\.quantite/m.test(d) ? 'la quantité y est' : 'il manque la quantité'); await claude('job_update', { id: mine, done: 'Relu.', verdict: /x\.quantite/.test(d) ? 'ok' : 'redo' }); }
  } expect(/All steps are closed/.test(t) && /tests PASS/.test(t), 'travail fait, testé, relu');
  say(await claude('team_finish', { id: 't1', summary: 'Total corrigé.', learned: ['Lancer node test.mjs avant de rendre un changement du panier'] }));
  expect(/Shared memory[\s\S]*multiplier prix/.test(readFileSync(home + '/agents-full.log', 'utf8')), 'codex a reçu la mémoire avec son travail');
  await press({ tab: 'connecteurs' }); await sleep(600); await click('[data-act=link-all]'); await until(() => js('return !document.querySelector("[data-act=link-all]").disabled'), 15000, 'tout brancher'); say(await js('return document.querySelector("[data-act=link-all]").closest(".decide").innerText.split("\\n").filter((l)=>/^[✓○]/.test(l)).join(" | ")')); await shot('c1');
  expect(/UserPromptSubmit/.test(readFileSync(home + '/.claude/settings.json', 'utf8')), 'Claude Code relié, rappel de mémoire posé');
  const conf = JSON.parse(readFileSync(home + '/.config/Claude/claude_desktop_config.json', 'utf8')), v = conf.mcpServers.vaultimate; expect(conf.theme === 'dark' && v.args[0] === '--mcp-stdio', 'chat de bureau configuré, ses autres réglages gardés');
  const p = spawn(v.command, v.args, { env: { ...env, ...v.env } }), got = []; let buf = ''; p.stdout.on('data', (x) => { buf += x; const l = buf.split('\n'); buf = l.pop(); got.push(...l.filter(Boolean).map((y) => JSON.parse(y))); });
  const ask = async (id, method, params) => { p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); return until(() => got.find((x) => x.id === id), 12000, method); };
  const init = await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } }); p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); expect(/HOW THE USER WORKS/.test(init.result.instructions), 'le chat de bureau reçoit la façon de travailler');
  say('outils vus par le chat :', (await ask(2, 'tools/list', {})).result.tools.length); const m = (await ask(3, 'tools/call', { name: 'memory_search', arguments: { query: 'panier total' } })).result.content[0].text; say(m); expect(/multiplier prix/.test(m) && /node test\.mjs/.test(m) && !/Zx9/.test(m), 'même mémoire dans le chat de bureau, leçon comprise, sans secret'); p.stdin.end();
  await press({ tab: 'memoire' }); await sleep(700); await shot('c2'); await press({ tab: 'travaux' }); await sleep(500); await shot('c3');
} catch (e) { say('ÉCHEC', e.message); process.exitCode = 1; await shot('err').catch(() => {}); }
say('erreurs page', JSON.stringify(await js('return window.__e').catch(() => '?'))); await end(); process.exit(process.exitCode ?? 0);
