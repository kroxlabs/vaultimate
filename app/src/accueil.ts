import { icon } from './nav';
/** Écran d'accueil : de grandes cartes graphiques plutôt qu'une liste d'environnements. Pur. */
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export interface AccueilData { spaces: number; notes: number; conflicts: number; agentCalls: number; connected: boolean; desktop: boolean }
const S = (inner: string): string => `<svg viewBox="0 0 160 90" width="100%" height="90" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">${inner}</svg>`;
const ART = {
  vault: S('<circle cx="30" cy="55" r="5" fill="currentColor"/><circle cx="80" cy="25" r="7" fill="currentColor"/><circle cx="125" cy="60" r="5" fill="currentColor"/><circle cx="95" cy="72" r="3" fill="currentColor"/><circle cx="50" cy="20" r="3"/><path d="M30 55L80 25L125 60M80 25L95 72M50 20L80 25M30 55L95 72" opacity=".6"/>'),
  ia: S('<rect x="15" y="30" width="34" height="30" rx="3"/><rect x="113" y="30" width="34" height="30" rx="3"/><circle cx="80" cy="45" r="11" fill="currentColor"/><path d="M49 45h20M91 45h22M32 30V18M130 30V18" opacity=".7"/>'),
  projet: S('<rect x="10" y="12" width="40" height="66" rx="2"/><rect x="60" y="12" width="40" height="66" rx="2"/><rect x="110" y="12" width="40" height="66" rx="2"/><rect x="15" y="20" width="30" height="10" fill="currentColor" opacity=".8"/><rect x="15" y="34" width="30" height="10" opacity=".6"/><rect x="65" y="20" width="30" height="10" fill="currentColor" opacity=".8"/><rect x="115" y="20" width="30" height="10" opacity=".6"/>'),
  code: S('<path d="M45 25L20 45l25 20M115 25l25 20-25 20M92 15L68 75"/>'),
  video: S('<rect x="10" y="12" width="140" height="48" rx="3"/><path d="M68 25l26 11-26 11z" fill="currentColor"/><path d="M10 74h140" opacity=".5"/><rect x="30" y="70" width="30" height="8" fill="currentColor"/><rect x="90" y="70" width="14" height="8" fill="currentColor" opacity=".6"/>'),
  schema: S('<rect x="12" y="10" width="42" height="22" rx="2"/><rect x="104" y="10" width="42" height="22" rx="2"/><rect x="58" y="58" width="42" height="22" rx="2" fill="currentColor" opacity=".85"/><path d="M33 32v14h47v12M125 32v14H80" opacity=".7"/>'),
};
interface Card { art: string; title: string; text: string; tab: string; btn: string }
const CARDS: Card[] = [
  { art: ART.vault, title: 'Mes connaissances', text: 'Tes notes en 3D, ce qu\'elles affirment et ce qui se contredit.', tab: 'galaxie', btn: 'Voir le vault' },
  { art: ART.ia, title: 'Mes IA', text: 'Branche Claude, Codex… vois ce qu\'elles font et parle-leur.', tab: 'connecteurs', btn: 'Connecter une IA' },
  { art: ART.projet, title: 'Mes projets', text: 'Tâches, planning et échanges entre IA, en colonnes.', tab: 'taches', btn: 'Ouvrir le projet' },
  { art: ART.code, title: 'Mon code', text: 'La structure du projet, les branches et ce que fait chaque IA.', tab: 'code', btn: 'OUVRIR L\'IDE' },
  { art: ART.video, title: 'Mes vidéos', text: 'Demande un montage à ton IA, retouche-le à la souris.', tab: 'video', btn: 'Ouvrir le montage' },
  { art: ART.schema, title: 'Mes schémas', text: 'Transforme une note ou un dossier en schéma lisible.', tab: 'etat', btn: 'Schématiser' },
];
export function accueilHtml(d: AccueilData): string {
  const steps = [
    { ok: d.spaces > 0, t: 'Ouvrir un dossier', why: 'Un vault de notes ou un projet de code.', act: '<button class="btn fill" data-tab="espaces">Choisir un dossier</button>' },
    { ok: d.connected, t: 'Connecter une IA', why: 'Elle pourra lire ton vault et te proposer des changements.', act: '<button class="btn fill" data-tab="connecteurs">Connecter</button>' },
    { ok: d.agentCalls > 0, t: 'Poser une question', why: 'Demande-lui quelque chose sur tes notes : tout apparaît en direct.', act: '<button class="btn" data-tab="flux">Voir le flux</button>' },
  ];
  const next = steps.findIndex((s) => !s.ok);
  const stepsHtml = steps.map((s, i) => `<div class="acc-step${s.ok ? ' ok' : i === next ? ' now' : ''}"><span class="acc-n">${s.ok ? '✓' : i + 1}</span><div><b>${s.t}</b><div class="cap" style="text-transform:none;letter-spacing:.02em">${s.why}</div></div>${i === next ? s.act : ''}</div>`).join('');
  return `<div class="cmd acc">
    <div class="fhead"><div><div class="cap">Bienvenue</div><div class="h1" style="font-size:38px">Que veux-tu faire ?</div></div>
      <button class="btn" data-pal-open>${icon('search')}<span>Tout chercher · Ctrl+K</span></button></div>
    ${next >= 0 ? `<div class="panel acc-steps"><div class="cap">Pour démarrer · ${steps.filter((s) => s.ok).length}/3</div>${stepsHtml}</div>` : `<div class="cap">${d.notes} notes · ${d.conflicts ? `<span style="color:var(--bad)"><i class="adot"></i>${d.conflicts} contradiction${d.conflicts > 1 ? 's' : ''}</span>` : 'aucune contradiction'} · ${d.agentCalls} appel${d.agentCalls > 1 ? 's' : ''} d'IA</div>`}
    <div class="acc-grid">${CARDS.map((c) => `<button class="acc-card" data-tab="${c.tab}">${c.art}<b translate="no">${esc(c.title)}</b><span>${esc(c.text)}</span><i>${esc(c.btn)} →</i></button>`).join('')}</div>
    ${d.desktop ? '' : '<div class="cap" style="text-transform:none">Aperçu navigateur : l\'application de bureau est nécessaire pour ouvrir tes dossiers et connecter des IA.</div>'}</div>`;
}
