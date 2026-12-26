// Pilote la vraie fenêtre (WebKitWebDriver) et parle au vrai serveur MCP. Lancé par lancer.sh.
import { spawn } from 'node:child_process'; import { appendFileSync, writeFileSync, readFileSync } from 'node:fs';
const S = process.env.ESSAI, env = { ...process.env, HOME: S + '/home', PATH: S + '/home/.local/bin:' + process.env.PATH, TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true', XDG_CONFIG_HOME: S + '/home/.config', XDG_DATA_HOME: S + '/home/.local/share', LIBGL_ALWAYS_SOFTWARE: '1', WEBKIT_DISABLE_DMABUF_RENDERER: '1', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
for (const k of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC|HTTPS?_PROXY|https?_proxy)/.test(k)) delete env[k];
const wd = spawn('WebKitWebDriver', ['--port=4567'], { env, stdio: 'ignore' });
const w = async (m, p, b) => { const r = await fetch('http://127.0.0.1:4567' + p, { method: m, body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(15000) }); const j = await r.json(); if (j.value?.error) throw new Error(j.value.error + ': ' + j.value.message.slice(0, 300)); return j.value; };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); await sleep(700);
const sid = (await w('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: process.env.ESSAI_APP, args: [] } } } })).sessionId;
export const js = (script, ...args) => w('POST', `/session/${sid}/execute/sync`, { script, args });
export const shot = async (n) => writeFileSync(`${S}/${n}.png`, Buffer.from(await w('GET', `/session/${sid}/screenshot`), 'base64'));
export const end = async () => { await w('DELETE', `/session/${sid}`).catch(() => {}); wd.kill(); };
export const press = (data) => js('const b=document.createElement("button");Object.assign(b.dataset,arguments[0]);document.getElementById("app").append(b);b.click();', data);
export const click = async (sel) => { if (!(await js('const e=document.querySelector(arguments[0]);if(!e)return false;e.click();return true', sel))) throw new Error('absent : ' + sel); };
export const link = () => JSON.parse(readFileSync(S + '/home/.vaultimate/cli.json', 'utf8'));
let n = 0; export const call = async (name, args = {}) => { const l = link(); const r = await fetch(`http://127.0.0.1:${l.port}/mcp?agent=cli`, { method: 'POST', headers: { authorization: 'Bearer ' + l.token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: name === 'LIST' ? 'tools/list' : 'tools/call', params: { name, arguments: args } }), signal: AbortSignal.timeout(32000) }); const j = JSON.parse(await r.text()); return j.error ? 'RPC ' + j.error.message : name === 'LIST' ? j.result.tools.map((t) => t.name) : (j.result.isError ? 'ERREUR ' : '') + j.result.content.map((c) => c.text ?? '[image]').join('\n'); };
const t0 = Date.now(); export const say = (...x) => { const l = ((Date.now() - t0) / 1000).toFixed(1) + 's ' + x.join(' '); appendFileSync(S + '/journal.txt', l + '\n'); };
export { S };
