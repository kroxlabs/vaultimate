import { js, shot, end, press, click, call, sleep, say, S } from './pilote.mjs'; import { execSync } from 'node:child_process'; import { mkdirSync } from 'node:fs';
const until = async (f, ms, what) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(400)) { const v = await f(); if (v) return v; } throw new Error('trop long : ' + what); };
const long = async (n, a) => { let t = await call(n, a); for (let i = 0; i < 4 && /still running/.test(t); i++) t = await call('task_result', { id: /task (\w+)/.exec(t)[1] }); return t; };
try {
  await sleep(2000); await js('localStorage.setItem("vh-apps-on","[\\"ide\\",\\"studio\\",\\"marketing\\"]");localStorage.setItem("vh-vaults",JSON.stringify([arguments[0]]));window.__TAURI__.core.invoke("studio_dir_get").then((i)=>window.__d=i.dir,(e)=>window.__d="E"+e)', S + '/projet'); await sleep(800);
  const dir = await js('return window.__d'); say('Studio :', dir); mkdirSync(dir + '/rush', { recursive: true });
  execSync(`ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=1080x1920:r=30:d=6 -f lavfi -i "sine=f=300:d=6" -c:v libx264 -preset ultrafast -c:a aac "${dir}/rush/plan.mp4"`);
  await js('window.__TAURI__.core.invoke("ai_save",{name:"cli",kind:"account",provider:"codex",url:"",model:"",key:null})').catch(() => {});
  await js('const p=JSON.parse(localStorage.getItem("vh-rights")||"{}");p.def="ecriture";p.agents={cli:{level:"ecriture",first:1,last:1,denied:0,lastDenied:""}};localStorage.setItem("vh-rights",JSON.stringify(p));location.reload()'); await sleep(2500);
  await js('window.__e=[];window.addEventListener("unhandledrejection",(e)=>window.__e.push(String(e.reason)));window.addEventListener("error",(e)=>window.__e.push(e.message));[...document.querySelectorAll("button,a")].find((x)=>/Passer le guide/.test(x.innerText))?.click()');
  await press({ vault: S + '/projet' }); await sleep(1200); await press({ tab: 'video' }); await sleep(1200);
  const L = (t) => t.slice(0, 260).replace(/\n/g, ' ⏎ ');
  say('outils', (await call('LIST')).length); say('rush_check', L(await long('rush_check', { path: 'rush/plan.mp4' })));
  const made = await long('video_edit', { name: 'Essai réel', format: 'vertical', operations: [{ op: 'add', track: 'video', tag: 'plan', src: 'rush/plan.mp4', dur: 4, fit: 'cover' }, { op: 'add', track: 'texte', tag: 'titre', text: 'Bonjour', start: 0, dur: 1.5 }] }); say('video_edit', L(made)); const id = /(v[0-9a-z]+) "/.exec(made)[1];
  say('captions', L(await long('video_captions', { id, words: [{ w: 'Voici', t: 1.6, end: 2 }, { w: 'le', t: 2, end: 2.2 }, { w: 'panier', t: 2.2, end: 2.9 }] })));
  await sleep(800); await shot('v1'); say('view', L(await long('video_view', { id, t: 1 }))); say('sheet', L(await long('video_sheet', { id }))); say('platform', L(await long('video_platform_check', { id, platform: 'tiktok' }))); say('deliver', L(await long('video_deliver', { id, network: 'tiktok' })));
  await click('[data-vd=export]'); await sleep(1200);
  say('choix :', await js('const l=[...document.querySelectorAll("select")].at(-1); const o=[...l.options].map(x=>x.value+"="+x.text); l.value=[...l.options].find(x=>x.value)?.value; l.dispatchEvent(new Event("change",{bubbles:true})); return o.join(" | ")'));
  await js('[...document.querySelectorAll("button")].find((b)=>/Confirmer et exporter/.test(b.innerText))?.click()'); await sleep(700); await shot('v2');
  const out = await until(() => { try { return execSync(`find "${dir}" "${S}/home/Downloads" -name "*.mp4" -newermt "-60 seconds" 2>/dev/null | grep -v plan`).toString().trim().split('\n')[0]; } catch { return ''; } }, 30000, 'export'); await sleep(2500);
  say('export :', out, execSync(`ffprobe -v error -show_entries stream=codec_name,width,height,duration -of compact "${out}"`).toString()); execSync(`ffmpeg -y -loglevel error -ss 1 -i "${out}" -frames:v 1 -vf scale=270:-1 ${S}/f1.png && ffmpeg -y -loglevel error -ss 2.5 -i "${out}" -frames:v 1 -vf scale=270:-1 ${S}/f2.png && convert ${S}/f1.png ${S}/f2.png +append ${S}/film.png`); await shot('v3');
} catch (e) { say('ÉCHEC', e.message); process.exitCode = 1; await shot('err').catch(() => {}); }
say('erreurs page', JSON.stringify(await js('return window.__e').catch(() => '?'))); await end(); process.exit(process.exitCode ?? 0);
