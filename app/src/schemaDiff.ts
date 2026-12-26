/** Ce qui a changé dans le schéma depuis le point de référence (ce qui a été généré ou montré à l'agent en dernier) : ajouts, suppressions, renommages, liens déplacés, commentaires. Pur. */
import type { Baseline, Layer, SchemaState, SComment } from './schema';

export interface SDiff {
  since: number; by: string;
  added: { id: string; label: string; kind: string; by: string }[];
  removed: { id: string; label: string }[];
  renamed: { id: string; from: string; to: string }[];
  retyped: { id: string; label: string; from: string; to: string }[];
  regrouped: { id: string; label: string; from: string; to: string }[];
  edgesAdded: { id: string; text: string; by: string }[];
  edgesRemoved: { id: string; text: string }[];
  relinked: { id: string; before: string; after: string }[];
  comments: { target: string; on: string; by: string; text: string }[];
}
export const diffCount = (d: SDiff): number => d.added.length + d.removed.length + d.renamed.length + d.retyped.length + d.regrouped.length + d.edgesAdded.length + d.edgesRemoved.length + d.relinked.length + d.comments.length;

/** Compare l'état courant au point de référence ; `layer` limite à une couche. Sans référence, tout compte comme ajouté. */
export function diff(s: SchemaState, layer?: Layer, base?: Baseline | null): SDiff {
  const b = base === undefined ? s.baseline : base;
  const bn = new Map((b?.nodes ?? []).map((n) => [n.id, n])), be = new Map((b?.edges ?? []).map((e) => [e.id, e]));
  const inL = (ls: Layer[]): boolean => !layer || ls.includes(layer);
  const labNow = new Map(s.nodes.map((n) => [n.id, n.label])), labThen = new Map((b?.nodes ?? []).map((n) => [n.id, n.label]));
  const lab = (id: string): string => labNow.get(id) ?? labThen.get(id) ?? '?';
  const labB = (id: string): string => labThen.get(id) ?? labNow.get(id) ?? '?';
  const d: SDiff = { since: b?.at ?? 0, by: b?.by ?? '', added: [], removed: [], renamed: [], retyped: [], regrouped: [], edgesAdded: [], edgesRemoved: [], relinked: [], comments: [] };
  const newComments = (cs: SComment[] | undefined, seen: number, target: string, on: string): void => { for (const c of (cs ?? []).slice(seen)) d.comments.push({ target, on, by: c.by, text: c.text }); };
  for (const n of s.nodes) {
    if (!inL(n.layers)) continue;
    const o = bn.get(n.id);
    if (!o || !inL(o.layers)) { d.added.push({ id: n.id, label: n.label, kind: n.kind, by: n.by }); newComments(n.comments, 0, `n:${n.id}`, n.label); continue; }
    if (o.label !== n.label) d.renamed.push({ id: n.id, from: o.label, to: n.label });
    if (o.kind && o.kind !== n.kind) d.retyped.push({ id: n.id, label: n.label, from: o.kind, to: n.kind });
    if ((o.group ?? '') !== (n.group ?? '')) d.regrouped.push({ id: n.id, label: n.label, from: o.group ?? '', to: n.group ?? '' });
    newComments(n.comments, o.nc, `n:${n.id}`, n.label);
  }
  const now = new Map(s.nodes.map((n) => [n.id, n]));
  for (const o of b?.nodes ?? []) { if (!inL(o.layers)) continue; const n = now.get(o.id); if (!n || !inL(n.layers)) d.removed.push({ id: o.id, label: o.label }); }
  for (const e of s.edges) {
    if (layer && e.layer !== layer) continue;
    const o = be.get(e.id), text = `${lab(e.from)} → ${lab(e.to)}${e.label ? ` (${e.label})` : ''}`;
    if (!o || o.layer !== e.layer) { d.edgesAdded.push({ id: e.id, text, by: e.by }); newComments(e.comments, 0, `e:${e.id}`, text); continue; }
    if (o.from !== e.from || o.to !== e.to || o.label !== e.label) d.relinked.push({ id: e.id, before: `${labB(o.from)} → ${labB(o.to)}${o.label ? ` (${o.label})` : ''}`, after: text });
    newComments(e.comments, o.nc, `e:${e.id}`, text);
  }
  const eNow = new Set(s.edges.map((e) => e.id));
  for (const o of b?.edges ?? []) { if (layer && o.layer !== layer) continue; if (!eNow.has(o.id)) d.edgesRemoved.push({ id: o.id, text: `${labB(o.from)} → ${labB(o.to)}${o.label ? ` (${o.label})` : ''}` }); }
  return d;
}

/** Texte pour un agent (anglais, comme les autres outils). */
export function diffText(d: SDiff): string {
  if (!diffCount(d)) return 'No change since you last looked.';
  const sec = (t: string, a: string[]): string => (a.length ? `## ${t} (${a.length})\n${a.map((x) => `- ${x}`).join('\n')}\n` : '');
  return [
    sec('Comments (feedback, read these first)', d.comments.map((c) => `on "${c.on}" by ${c.by}: ${c.text}`)),
    sec('Added', d.added.map((n) => `[${n.kind}] ${n.label}${n.by === 'Vous' ? ' (by the user)' : n.by === 'auto' ? ' (generated)' : ` (by ${n.by})`}`)),
    sec('Removed by the user', d.removed.map((n) => n.label)),
    sec('Renamed', d.renamed.map((r) => `${r.from} → ${r.to}`)),
    sec('Kind changed', d.retyped.map((r) => `${r.label}: ${r.from} → ${r.to}`)),
    sec('Group / lane changed', d.regrouped.map((r) => `${r.label}: ${r.from || '(none)'} → ${r.to || '(none)'}`)),
    sec('Links added', d.edgesAdded.map((e) => `${e.text}${e.by === 'Vous' ? ' (by the user)' : ''}`)),
    sec('Links removed', d.edgesRemoved.map((e) => e.text)),
    sec('Links moved', d.relinked.map((r) => `${r.before}  ⇒  ${r.after}`)),
  ].filter(Boolean).join('\n').trim();
}
