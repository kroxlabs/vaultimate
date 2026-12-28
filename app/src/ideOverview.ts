/** IDE « Vue d'ensemble » : le projet en français courant, et sa structure en schéma retouchable. Pur. */
import { GROUPS, type Group, type Item } from './ideScan';
import type { Task } from './project';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export const WORDS: Record<Group, [string, string]> = {
  pages: ['Écrans et pages', 'Une page que les visiteurs peuvent ouvrir.'],
  api: ['Services', 'Une demande que l’application sait traiter.'],
  tables: ['Données gardées', 'Une liste d’informations enregistrées.'],
  commands: ['Actions de l’application', 'Une action que l’application sait faire.'],
  components: ['Morceaux d’écran', 'Un élément réutilisé sur plusieurs écrans.'],
  scripts: ['Automatismes', 'Une tâche lancée pour construire ou vérifier le projet.'],
};
export type Descriptions = Record<string, string>;
export function parseDescriptions(text: string | null): Descriptions {
  try { const o = JSON.parse(text ?? '{}') as Record<string, unknown>; return Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string').slice(0, 3000)) as Descriptions; } catch { return {}; }
}
/** Une phrase par élément, écrite par une IA ; rend ce qui a été retenu. */
export function describe(all: Descriptions, items: unknown): number {
  let n = 0;
  for (const x of Array.isArray(items) ? items.slice(0, 500) : []) {
    const o = (x ?? {}) as { label?: unknown; sentence?: unknown };
    if (typeof o.label === 'string' && o.label && typeof o.sentence === 'string' && o.sentence.trim()) { all[o.label.slice(0, 120)] = o.sentence.trim().slice(0, 240); n++; }
  }
  return n;
}
/** `get_user_list` ou `/produits/[id]` en quelque chose qui se lit. */
export const readable = (label: string): string => {
  const t = label.replace(/\[\.{0,3}\w+\]|:\w+/g, '…').replace(/^\/|\/$/g, '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\//g, ' › ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : 'Accueil';
};

export interface Overview { name: string; items: Item[] | null; commits: { a: string; w: string; s: string }[]; changed: number; tasks: Task[]; descriptions: Descriptions; open: string; error: string }
export function overviewHtml(o: Overview): string {
  const head = `<div class="fhead"><div><div class="cap">IDE · ${esc(o.name)}</div><div class="h1" style="font-size:34px">Vue d’ensemble</div></div>${o.items?.length ? '<div class="btns"><button class="btn fill" data-ide-schema>Voir en schéma</button></div>' : ''}</div>`;
  if (o.error) return `<div class="cmd">${head}<div class="empty">${esc(o.error)}</div></div>`;
  if (!o.items) return `<div class="cmd">${head}<div class="empty">Lecture du projet…</div></div>`;
  const groups = GROUPS.map(([g]) => ({ g, list: o.items!.filter((i) => i.group === g) })).filter((x) => x.list.length);
  const doing = o.tasks.filter((t) => t.status === 'doing' || t.status === 'blocked');
  return `<div class="cmd">${head}
    <div class="kpis" style="grid-template-columns:repeat(${Math.max(1, Math.min(4, groups.length))},minmax(0,1fr))">${groups.slice(0, 4).map((x) => `<div class="kpi"><div class="cap">${WORDS[x.g][0]}</div><div class="kn mono">${x.list.length}</div></div>`).join('')}</div>
    <div class="panel"><div class="cap">En ce moment</div>${doing.length ? doing.slice(0, 8).map((t) => `<div class="row"><span translate="no">${esc(t.title)}</span><span class="cap">${esc(t.owner)}${t.status === 'blocked' ? ' · <span class="flag">bloqué</span>' : ''}</span></div>`).join('') : '<div class="cap" style="text-transform:none">Aucune tâche en cours.</div>'}${o.changed ? `<div class="cap" style="text-transform:none">${o.changed} fichier(s) modifié(s), pas encore enregistrés dans l’historique.</div>` : ''}</div>
    ${o.commits.length ? `<div class="panel"><div class="cap">Ce qui a changé récemment</div>${o.commits.slice(0, 8).map((c) => `<div class="row"><span>${esc(c.s)}</span><span class="cap" style="text-transform:none">${esc(c.a)} · ${esc(c.w)}</span></div>`).join('')}</div>` : ''}
    ${groups.map((x) => `<div class="panel"><button class="ovh" data-ov="${x.g}" aria-expanded="${o.open === x.g}"><span>${WORDS[x.g][0]} <span class="cap">${x.list.length}</span></span><span>${o.open === x.g ? '▾' : '▸'}</span></button>
      ${o.open === x.g ? x.list.slice(0, 200).map((i) => `<div class="row"><span><b>${esc(readable(i.label))}</b></span><span class="cap" style="text-transform:none">${esc(o.descriptions[i.label] ?? WORDS[x.g][1])}</span></div>`).join('') : ''}</div>`).join('')}
    ${groups.length ? '<div class="cap" style="text-transform:none">Demande à une IA : « explique-moi chaque partie du projet en une phrase ». Ses phrases remplacent les phrases générales.</div>' : '<div class="empty">Rien de reconnu dans ce dossier pour l’instant.</div>'}</div>`;
}
/** La structure en étapes et liens : le projet, ses familles, quelques éléments de chacune. */
export function structureFlow(o: Overview): { title: string; summary: string; nodes: { id: string; label: string; kind: string; note?: string }[]; edges: string[] } {
  const nodes: { id: string; label: string; kind: string; note?: string }[] = [{ id: 'projet', label: o.name, kind: 'done' }], edges: string[] = [];
  for (const [g] of GROUPS) {
    const list = (o.items ?? []).filter((i) => i.group === g); if (!list.length) continue;
    nodes.push({ id: g, label: `${WORDS[g][0]} (${list.length})`, kind: g === 'tables' ? 'data' : 'decision' }); edges.push(`projet -> ${g}`);
    list.slice(0, 4).forEach((i, k) => { nodes.push({ id: `${g}${k}`, label: readable(i.label), kind: g === 'tables' ? 'data' : 'step', note: o.descriptions[i.label] }); edges.push(`${k ? `${g}${k - 1}` : g} -> ${g}${k}`); });
  }
  return { title: `Structure de ${o.name}`, summary: 'Les grandes parties du projet, et quelques exemples de chacune.\nDéplace, commente, puis renvoie à ton IA.', nodes: nodes.slice(0, 40), edges };
}
