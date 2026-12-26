// Photographie chaque écran de la nouvelle interface, clair puis sombre, et vérifie les gestes de base.
import { readdirSync } from 'node:fs';
import { S, call, click, end, js, press, say, shot, sleep } from './pilote.mjs';
let code = 0; const expect = (ok, what) => { say(ok ? '✓' : 'RATÉ', what); if (!ok) code = 1; };
const h1 = () => js('return document.querySelector("h1")?.innerText ?? ""');
try {
  await sleep(1500); await js('localStorage.setItem("vh-guide","1");localStorage.setItem("vh-look","clair");localStorage.setItem("vh-apps-on",JSON.stringify(["ide","studio","marketing","projet","schema","rapports","methodes","faits"]));localStorage.setItem("vh-vaults",JSON.stringify([arguments[0]]));localStorage.setItem("vh-open",JSON.stringify([arguments[0]]));location.reload()', S + '/projet'); await sleep(2500);
  await js('window.__e=[];window.addEventListener("unhandledrejection",(e)=>window.__e.push(String(e.reason)));window.addEventListener("error",(e)=>window.__e.push(e.message))');
  await shot('01-debut'); expect(await js('return !!document.querySelector("[data-act=link-all]")'), 'première ouverture : « Tout brancher » est là');
  await click('[data-act=link-all]'); await sleep(2500); await shot('01b-branche'); expect(await js('return document.querySelectorAll(".sh-linked li").length') === 4, 'branché en un clic, depuis l’accueil');
  await click('[data-act=link-seen]'); await sleep(200); expect(await js('return !document.querySelector(".sh-start")'), 'la carte de départ s’efface');
  if (!/projet/.test(await call('list_spaces'))) say('projet non rouvert seul');
  await call('memory_save', { kind: 'preference', text: 'Réponses courtes, en français', project: '' });
  say(await call('team_plan', { goal: 'Corriger le total du panier', steps: [{ id: 's1', title: 'Corriger le calcul et ajouter un test', details: 'x', cap: 'coder', to: 'codex', reviewer: 'claude-code' }, { id: 's2', title: 'Documenter la règle', details: 'y', cap: 'notes', to: 'claude-code', after: ['s1'] }] }));
  await press({ tab: 'accueil' }); await sleep(500); await shot('02-accueil'); expect(/^1 chose/.test(await h1()), 'le plan attend : ' + await h1());
  await js('document.querySelector("[data-tab=memoire]").focus()'); await sleep(2600); expect(await js('return document.activeElement?.dataset.tab') === 'memoire', 'le clavier garde sa place');
  await click('[data-tab=memoire]'); await sleep(300); await shot('03-memoire'); await click('.sh-nav [data-tab=ateliers]'); await sleep(300); await shot('04-outils');
  let n = 5; const seen = [];
  for (const id of await js('return [...document.querySelectorAll(".sh-shops [data-env]")].map((b)=>b.dataset.env)')) {
    await press({ tab: 'ateliers' }); await click(`.sh-shops [data-env="${id}"]`); await sleep(900); await shot(`${String(n++).padStart(2, '0')}-${id}`);
    const back = await js('const b=document.querySelector(".sh-back");return !!b&&!document.querySelector(".sh-nav")'); seen.push(id); if (!back) expect(false, id + ' sans bouton Retour'); else { await click('.sh-back'); await sleep(120); if (!/Outils/.test(await h1())) expect(false, id + ' : Retour ne ramène pas aux outils'); }
  }
  expect(seen.length > 0, 'ateliers ouverts puis refermés : ' + seen.join(', '));
  for (const t of ['connecteurs', 'travaux', 'flux', 'equipe', 'vosoutils', 'espaces', 'plugins', 'permissions', 'guide']) { await press({ tab: t }); await sleep(350); await shot(`${n++}-${t}`); const wide = await js('return document.documentElement.scrollWidth>innerWidth'); if (wide) expect(false, t + ' déborde'); }
  await press({ tab: 'ateliers' }); await sleep(100); await click('[data-pick=sombre]'); await sleep(200); expect(await js('return document.getElementById("app").dataset.theme') === 'console', 'le sombre s’applique');
  await shot('90-outils-sombre'); await press({ tab: 'accueil' }); await sleep(200); await shot('91-accueil-sombre'); await press({ tab: 'code' }); await sleep(900); await shot('92-code-sombre');
  await press({ palOpen: '' }); await sleep(300); await shot('93-recherche'); await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
  await press({ tab: 'accueil' }); await sleep(200); await click('[data-team^=approve]'); await sleep(400); await shot('94-en-cours'); expect(await js('return !!document.querySelector(".sh-live")'), '« Ok, vas-y » lance l’équipe depuis le fil');
  const e = await js('return window.__e'); expect(!e.length, 'aucune erreur dans la page ' + JSON.stringify(e)); say(readdirSync(S).filter((x) => x.endsWith('.png')).length, 'captures');
} catch (e) { say('ÉCHEC', String(e)); await shot('99-echec').catch(() => {}); code = 1; } finally { await end(); } process.exit(code);
