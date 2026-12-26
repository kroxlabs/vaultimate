/** Ce que le modèle voit et ce que ça coûte : la vue « contexte » et la barre d'état. Pur. */
import { familyOf, FAMILIES } from './families';
import type { Conversation, ToolDef } from './loop';
import type { Usage } from './turn';

export interface ContextInput { connection: string; model: string; provider: string; agent: string; system: string; tools: ToolDef[]; on: string[]; conv: Conversation }

/** Une estimation, pas un compte : environ 4 caractères par jeton. Les vrais chiffres viennent du service (consommation). */
export const approx = (chars: number): number => Math.ceil(chars / 4);
export const fmt = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export const totalIn = (u: Usage): number => u.input + u.cacheRead + u.cacheWrite;

const size = (v: unknown): number => JSON.stringify(v)?.length ?? 0;
const short = (v: unknown, n = 70): string => { const t = JSON.stringify(v) ?? ''; return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const DENIED = /^(Permission refusée|Accès refusé|Permission denied)/i;

/** Chemins de notes touchés par les appels (lus ou proposés). */
export function notesTouched(conv: Conversation): { read: string[]; proposed: string[] } {
  const read = new Set<string>(), proposed = new Set<string>();
  for (const l of conv.log) {
    const p = typeof l.args.path === 'string' ? l.args.path : typeof l.args.note === 'string' ? l.args.note : '';
    if (!p || l.isError) continue;
    (l.name === 'propose_edit' ? proposed : read).add(p);
  }
  return { read: [...read], proposed: [...proposed] };
}

export function statusLine(i: ContextInput): string {
  const last = i.conv.turns ? `${fmt(totalIn(i.conv.usage))} ↑ ${fmt(i.conv.usage.output)} ↓` : 'aucun tour';
  return `${i.connection || 'aucune connexion'}${i.model ? ` · ${i.model}` : ''} · ${last} · ${i.conv.log.length} outil${i.conv.log.length > 1 ? 's' : ''} appelé${i.conv.log.length > 1 ? 's' : ''}`;
}

export function contextReport(i: ContextInput, rightsLine = ''): string {
  const L: string[] = [];
  const toolChars = size(i.tools.map((t) => ({ n: t.name, d: t.description, s: t.inputSchema })));
  const histChars = size(i.conv.messages);
  L.push(`Connexion : ${i.connection || '—'}${i.model ? ` (${i.model}, ${i.provider})` : ''}`);
  L.push(`Agent : ${i.agent}${rightsLine ? ` · ${rightsLine}` : ''}`);
  L.push('');
  L.push('Ce que le modèle reçoit à chaque tour (estimation, ~4 caractères par jeton) :');
  L.push(`  consignes  ${fmt(approx(i.system.length)).padStart(8)} jetons`);
  L.push(`  outils     ${fmt(approx(toolChars)).padStart(8)} jetons  (${i.tools.length} outils)`);
  L.push(`  historique ${fmt(approx(histChars)).padStart(8)} jetons  (${i.conv.messages.length} messages)`);
  const fams = FAMILIES.map(([id, label]) => `${i.on.includes(id) ? '●' : '○'} ${id} (${label})`);
  L.push(`  familles d'outils : ${fams.join(' · ')}`);
  L.push('');
  const u = i.conv.usage;
  L.push(`Consommation réelle (comptée par le service) : ${i.conv.turns} tour${i.conv.turns > 1 ? 's' : ''}, ${fmt(totalIn(u))} jetons envoyés (dont ${fmt(u.cacheRead)} relus du cache), ${fmt(u.output)} reçus.`);
  const { read, proposed } = notesTouched(i.conv);
  L.push('');
  L.push(`Notes lues (${read.length}) : ${read.length ? read.join(', ') : 'aucune'}`);
  if (proposed.length) L.push(`Modifications proposées (${proposed.length}) : ${proposed.join(', ')}`);
  const denied = i.conv.log.filter((l) => l.isError).length;
  L.push('');
  L.push(`Appels d'outils (${i.conv.log.length}${denied ? `, ${denied} en erreur ou refusés` : ''}) :`);
  for (const l of i.conv.log.slice(-25)) L.push(`  tour ${l.turn} · ${l.name} ${short(l.args)} → ${fmt(l.chars)} car.${l.cut ? ' (coupé)' : ''}${l.isError ? ' ✗' : ''} · ${l.ms} ms`);
  if (i.conv.log.length > 25) L.push(`  … ${i.conv.log.length - 25} appels plus anciens non listés`);
  return L.join('\n');
}

export const familyCounts = (tools: ToolDef[]): Record<string, number> => tools.reduce<Record<string, number>>((m, t) => { const f = familyOf(t.name) || 'autres'; m[f] = (m[f] ?? 0) + 1; return m; }, {});
export { DENIED };
