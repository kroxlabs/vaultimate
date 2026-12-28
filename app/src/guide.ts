/** Guide de premier démarrage : ouvrir ses notes, brancher son IA, commencer. Pur. */

import { langPick } from './shell';

export type GuideStep = 'notes' | 'ia' | 'fin';

const KEY = 'vh-guide';
export const guideDone = (): boolean => localStorage.getItem(KEY) === '1';
export const finishGuide = (): void => localStorage.setItem(KEY, '1');

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

const choice = (act: string, title: string, sub: string, first = false): string =>
  `<button class="gd-choice${first ? ' first' : ''}" data-guide="${act}"><b>${title}</b><span>${sub}</span></button>`;

export function guideView(step: GuideStep, o: { space: string; busy: boolean; error: string; desktop: boolean }): string {
  const dots = (['notes', 'ia', 'fin'] as const).map((s) => `<i class="${s === step ? 'on' : ''}"></i>`).join('');
  const body = step === 'notes'
    ? `<h1>Bienvenue dans Vaultimate</h1><p>Tes notes restent dans un dossier de ton ordinateur. Ce dossier s’appelle un <b>vault</b>.</p>
      <div class="gd-choices">${o.desktop ? choice('open', 'J’ai déjà un vault', 'Choisir mon dossier de notes (Obsidian ou un dossier de fichiers .md)', true) + choice('new', 'Créer un nouveau vault', 'Choisir ou créer un dossier vide : une première note y est ajoutée') : ''}${choice('demo', 'Essayer avec un exemple', 'Des données fictives, rien n’est écrit sur ton ordinateur', !o.desktop)}</div>`
    : step === 'ia'
      ? `<h1>${esc(o.space)} est ouvert</h1><p>Branche ton IA pour qu’elle lise tes notes et te propose des changements. Elle n’écrit rien sans ton accord.</p>
      <div class="gd-choices">${choice('connect', 'Tout brancher', 'Claude Code, le chat Claude et Codex, s’ils sont sur ce PC. Vaultimate restera actif en arrière-plan.', true)}${choice('skip', 'Plus tard', 'Tu la brancheras dans Outils › Connexions')}</div>`
      : `<h1>C’est prêt</h1><p>Parle à Claude comme d’habitude. Ici, quatre endroits utiles :</p>
      <ul class="gd-list"><li><b>Dashboard</b> : ce que contiennent tes notes, en direct.</li><li><b>Conflits</b> : quand deux notes se contredisent, tu tranches en un clic.</li><li><b>Mémoire</b> : ce que tes IA ont retenu.</li><li><b>En direct</b> : ce qu’elles font.</li></ul>
      <div class="gd-choices">${choice('done', 'Commencer', 'Ouvrir le Dashboard', true)}</div>`;
  return `<div class="gd" role="dialog" aria-modal="true" aria-label="Premier démarrage"><div class="gd-box"><img src="vaultimate.svg" alt="">${body}
    ${o.busy ? '<div class="cap">Lecture de tes notes…</div>' : ''}${o.error ? `<div class="err"><i class="adot"></i>${esc(o.error)}</div>` : ''}
    ${step === 'notes' ? langPick() : ''}<div class="gd-foot"><span class="gd-dots" aria-hidden="true">${dots}</span>${step === 'fin' ? '' : '<button class="gd-quit" data-guide="done">Passer le guide</button>'}</div></div></div>`;
}
