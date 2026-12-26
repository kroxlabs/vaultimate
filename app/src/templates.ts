/** Plugin Outils, volet templates : modèles de texte avec {{variables}} que l'humain et les agents remplissent. Pur, sans DOM. */
export interface Template { id: string; name: string; body: string; by: string; updated: number }
export interface TemplateState { items: Template[]; loaded: boolean; error: string; sel: string | null; values: Record<string, string> }
export const templatesBlank = (): TemplateState => ({ items: [], loaded: false, error: '', sel: null, values: {} });
const HUMAN = 'Vous', MAX_T = 100, MAX_BODY = 20000;
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '');
let seq = 0;

export const varsOf = (body: string): string[] => [...new Set([...body.matchAll(/\{\{\s*([\p{L}\p{N}_ .-]{1,40}?)\s*\}\}/gu)].map((m) => m[1].trim()))];
export function renderTemplate(body: string, values: Record<string, string>): { text: string; missing: string[] } {
  const missing: string[] = [];
  const text = body.replace(/\{\{\s*([\p{L}\p{N}_ .-]{1,40}?)\s*\}\}/gu, (_m, k: string) => { const key = k.trim(); const v = values[key]; if (v === undefined || v === '') { if (!missing.includes(key)) missing.push(key); return `{{${key}}}`; } return v; });
  return { text, missing };
}
export function parseTemplates(text: string | null): Template[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as unknown; if (!Array.isArray(raw)) return [];
    return (raw as Record<string, unknown>[]).filter((r) => r && typeof r.id === 'string' && typeof r.name === 'string' && typeof r.body === 'string' && r.name.trim())
      .slice(0, MAX_T).map((r) => ({ id: String(r.id).slice(0, 40), name: clip(r.name, 80).trim(), body: clip(r.body, MAX_BODY), by: clip(r.by, 40) || HUMAN, updated: Number(r.updated) || 0 }));
  } catch { return []; }
}
export const serializeTemplates = (t: Template[]): string => JSON.stringify(t, null, 1);
const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Crée ou met à jour (par nom). Un agent ne remplace jamais un modèle créé par l'humain ou par un autre agent. */
export function saveTemplate(st: TemplateState, v: { name: string; body: string; by: string }, now: number): Template | string {
  const name = clip(v.name, 80).trim(); if (!name) return 'Le nom est obligatoire.';
  if (!v.body.trim()) return 'Le modèle est vide.';
  const ex = st.items.find((t) => norm(t.name) === norm(name));
  if (ex) { if (v.by !== HUMAN && ex.by !== v.by) return `Le modèle « ${ex.name} » appartient à ${ex.by} : choisis un autre nom.`; ex.body = clip(v.body, MAX_BODY); ex.updated = now; return ex; }
  if (st.items.length >= MAX_T) return 'Trop de modèles.';
  const t: Template = { id: `m${now.toString(36)}${(seq++).toString(36)}`, name, body: clip(v.body, MAX_BODY), by: v.by, updated: now };
  st.items.unshift(t); return t;
}
export const removeTemplate = (st: TemplateState, id: string): void => { st.items = st.items.filter((t) => t.id !== id); if (st.sel === id) st.sel = null; };

export const TEMPLATE_TOOLS = ['template_list', 'template_render', 'template_save'];
export function templateTool(st: TemplateState, tool: string, a: Record<string, unknown>, client: string, now: number): { text: string; isError: boolean; dirty: boolean } {
  const who = (client.trim().split(/\s+/)[0] || 'agent').slice(0, 40);
  const bad = (text: string) => ({ text, isError: true, dirty: false });
  if (tool === 'template_list') return { text: st.items.length ? st.items.map((t) => `${t.name} (variables: ${varsOf(t.body).join(', ') || 'none'})`).join('\n') : 'No template.', isError: false, dirty: false };
  if (tool === 'template_render') {
    const t = st.items.find((x) => norm(x.name) === norm(String(a.name ?? '')) || x.id === a.name); if (!t) return bad('Unknown template name.');
    const vals: Record<string, string> = {}; if (a.values && typeof a.values === 'object') for (const [k, v] of Object.entries(a.values as Record<string, unknown>)) vals[k] = String(v);
    const r = renderTemplate(t.body, vals);
    return { text: r.text + (r.missing.length ? `\n\n(Missing values: ${r.missing.join(', ')})` : ''), isError: false, dirty: false };
  }
  if (tool === 'template_save') { const r = saveTemplate(st, { name: String(a.name ?? ''), body: String(a.body ?? ''), by: who }, now); return typeof r === 'string' ? bad(r) : { text: `Template "${r.name}" saved with variables: ${varsOf(r.body).join(', ') || 'none'}. The user sees it marked as yours.`, isError: false, dirty: true }; }
  return bad(`unknown tool: ${tool}`);
}
