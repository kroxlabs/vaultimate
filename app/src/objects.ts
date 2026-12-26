/** Couche d'objets typés : une « chose » du vault vue comme un objet lisible par une IA (champs, types, preuves, liens, manques).
 *  Les types viennent d'un manifeste de plugin, JSON déclaratif : aucun code à écrire pour ajouter « trade », « source », « client ». Pur. */
import { factsFor, slots, type Entity, type Fact, type Registry } from '../../src/core/facts/registry';

export type FieldType = 'text' | 'number' | 'date' | 'ref' | 'bool';
export interface FieldDef { key: string; label: string; type?: FieldType }
export interface KindDef { id: string; label: string; /** dossier (préfixe, sans accent ni casse) où vivent les choses de ce type */ folder: string; fields: FieldDef[] }
export interface Manifest { id: string; name: string; version: string; kinds: KindDef[] }

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const FIELD_TYPES = new Set<string>(['text', 'number', 'date', 'ref', 'bool']);
const slug = (s: string): string => fold(s).replace(/ /g, '-').slice(0, 40);

/** Lit un manifeste : tolérant, jamais d'exception ; ce qui est mal formé est ignoré. */
export function parseManifests(text: string | null): Manifest[] {
  if (!text) return [];
  let raw: unknown; try { raw = JSON.parse(text); } catch { return []; }
  const list = Array.isArray(raw) ? raw : [raw];
  const out: Manifest[] = [];
  for (const m of list as Record<string, unknown>[]) {
    if (!m || typeof m !== 'object' || !Array.isArray(m.kinds)) continue;
    const kinds: KindDef[] = [];
    for (const k of m.kinds as Record<string, unknown>[]) {
      if (!k || typeof k.label !== 'string' || typeof k.folder !== 'string' || !Array.isArray(k.fields)) continue;
      const fields: FieldDef[] = [];
      for (const f of k.fields as Record<string, unknown>[]) {
        if (!f || typeof f.key !== 'string' || !f.key.trim()) continue;
        fields.push({ key: f.key.trim().slice(0, 60), label: typeof f.label === 'string' && f.label.trim() ? f.label.trim().slice(0, 60) : f.key.trim().slice(0, 60), type: typeof f.type === 'string' && FIELD_TYPES.has(f.type) ? (f.type as FieldType) : 'text' });
        if (fields.length >= 40) break;
      }
      const label = k.label.trim().slice(0, 40); if (!label || !fold(k.folder)) continue;
      kinds.push({ id: typeof k.id === 'string' && k.id.trim() ? slug(k.id) : slug(label), label, folder: fold(k.folder), fields });
      if (kinds.length >= 30) break;
    }
    if (!kinds.length) continue;
    out.push({ id: typeof m.id === 'string' && m.id.trim() ? slug(m.id) : `plugin-${out.length + 1}`, name: typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 60) : 'Plugin', version: typeof m.version === 'string' ? m.version.slice(0, 20) : '0', kinds });
    if (out.length >= 20) break;
  }
  return out;
}
export const serializeManifests = (m: Manifest[]): string => JSON.stringify(m, null, 1);

/** Exemple fourni : un type « Trade » pour montrer le format. */
export const EXAMPLE_MANIFEST: Manifest = { id: 'trading', name: 'Trading', version: '1', kinds: [{ id: 'trade', label: 'Trade', folder: 'trades', fields: [{ key: 'actif', label: 'Actif' }, { key: 'sens', label: 'Sens' }, { key: 'entrée', label: 'Entrée', type: 'number' }, { key: 'sortie', label: 'Sortie', type: 'number' }, { key: 'date', label: 'Date', type: 'date' }] }] };

/** Dossier complet d'une chose : celui de sa note, sinon son dossier de premier niveau. */
export const dirOf = (e: Entity): string => (e.path && e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : e.folder || '');

/** Le type d'une chose : le plus précis (dossier le plus long) dont le dossier est un préfixe du sien. Sans manifeste : dossier. */
export function kindOf(manifests: Manifest[], folder: string): { manifest: Manifest; kind: KindDef } | undefined {
  const f = fold(folder); let best: { manifest: Manifest; kind: KindDef } | undefined;
  for (const m of manifests) for (const k of m.kinds) {
    if (!` ${f} `.includes(` ${k.folder} `)) continue;
    if (!best || k.folder.length > best.kind.folder.length) best = { manifest: m, kind: k };
  }
  return best;
}

export interface ObjField {
  key: string; label: string; type: string; value: string | null; date: string; standing: string;
  source: { path: string; line: number } | null; conflict: boolean; replaced: { value: string; date: string; standing: string; path: string; line: number }[];
  /** déclaré par le type mais jamais écrit */ declared: boolean;
}
export interface Obj {
  id: string; label: string; kind: string; kindLabel: string; plugin: string | null; folder: string; path: string | null;
  fields: ObjField[]; missing: string[]; conflicts: number; links: string[]; spaces?: string[];
}

const fieldOf = (s: ReturnType<typeof slots>[number]): ObjField => ({
  key: s.attr || '·', label: s.current.attrLabel || 'phrase', type: s.vtype, value: s.current.value, date: s.current.date, standing: s.current.standing,
  source: { path: s.current.path, line: s.current.line }, conflict: s.conflict.length > 0,
  replaced: s.others.filter((f) => !s.conflict.includes(f)).slice(0, 6).map((f: Fact) => ({ value: f.value, date: f.date, standing: f.standing, path: f.path, line: f.line })), declared: false,
});

/** L'objet complet d'une chose. Les champs déclarés par son type passent en premier, même vides (c'est ce qui manque qui compte). */
export function buildObj(reg: Registry, ent: Entity, manifests: Manifest[]): Obj {
  const sl = slots(factsFor(reg, ent.key));
  const k = kindOf(manifests, dirOf(ent));
  const used = new Set<number>(); const fields: ObjField[] = []; const missing: string[] = [];
  if (k) for (const d of k.kind.fields) {
    const want = fold(d.key);
    const i = sl.findIndex((s, j) => !used.has(j) && (fold(s.attr) === want || fold(s.current.attrLabel) === want));
    if (i >= 0) { used.add(i); const f = fieldOf(sl[i]); f.label = d.label; f.declared = true; f.type = d.type ?? f.type; fields.push(f); }
    else { missing.push(d.label); fields.push({ key: want, label: d.label, type: d.type ?? 'text', value: null, date: '', standing: '', source: null, conflict: false, replaced: [], declared: true }); }
  }
  sl.forEach((s, i) => { if (!used.has(i)) fields.push(fieldOf(s)); });
  const links = [...(reg.links.get(ent.key) ?? [])].map((x) => reg.entities.get(x)?.label ?? x).sort((a, b) => a.localeCompare(b, 'fr'));
  return { id: ent.key, label: ent.label, kind: k?.kind.id ?? 'note', kindLabel: k?.kind.label ?? (ent.folder || '(racine)'), plugin: k?.manifest.id ?? null, folder: ent.folder || '(racine)', path: ent.path ?? null, fields, missing, conflicts: fields.filter((f) => f.conflict).length, links };
}

/** Texte compact pour un agent : l'objet en lignes courtes, preuves comprises. */
export function objText(o: Obj): string {
  const out = [`${o.label} · ${o.kindLabel}${o.plugin ? ` [plugin ${o.plugin}]` : ''} · ${o.folder}${o.path ? ` · ${o.path}` : ''}`];
  for (const f of o.fields) {
    if (f.value === null) { out.push(`- ${f.label} (${f.type}): NOT WRITTEN (declared by the type)`); continue; }
    out.push(`- ${f.label} (${f.type}): ${f.value}${f.conflict ? '  ▲ CONFLICT (same rank and date, see explain)' : ''}  [${f.source?.path}:${f.source?.line}${f.date ? `, ${f.date}` : ''}, ${f.standing}]${f.replaced.length ? `  replaced: ${f.replaced.map((r) => r.value).join(' | ')}` : ''}`);
  }
  if (o.links.length) out.push(`LINKED TO (${o.links.length}): ${o.links.slice(0, 30).join(', ')}`);
  if (o.missing.length) out.push(`MISSING FIELDS: ${o.missing.join(', ')}`);
  return out.join('\n');
}
