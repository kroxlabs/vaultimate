/** Recherche du Studio : tendances d'une niche, faits sourcés, médias libres de droits.
 *  Pur : tout est gardé dans `recherche.json` du dossier du Studio. L'IA cherche sur le web de son côté ; ici on range ce qu'elle trouve
 *  avec sa source, et on refuse ce qui n'en a pas : un fait sans lien ni date n'est qu'une rumeur, un média sans licence ne sert pas. */

export const RESEARCH_FILE = 'recherche.json';
export const RESEARCH_TOOLS = ['research'];
const MAX = 800;
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const slug = (s: string): string => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const URL_OK = /^https?:\/\/[^\s]+\.[^\s]+$/i;
type Out = { text: string; isError: boolean; dirty?: boolean; adopt?: { path: string; license: string; source: string; author: string; free: boolean } };
const ok = (text: string, dirty = false): Out => ({ text, isError: false, dirty });
const bad = (text: string): Out => ({ text, isError: true });
const today = (now: number): string => new Date(now).toISOString().slice(0, 10);

/* ---------- licences ---------- */
/** Licences que le Studio sait lire : `free` = utilisable sans autre démarche que de garder l'attribution demandée. */
export const LICENSES: Record<string, { label: string; free: boolean; attribution: boolean }> = {
  'cc0': { label: 'CC0 (domaine public)', free: true, attribution: false },
  'public-domain': { label: 'Domaine public', free: true, attribution: false },
  'cc-by': { label: 'CC BY (attribution)', free: true, attribution: true },
  'cc-by-sa': { label: 'CC BY-SA (attribution, partage identique)', free: true, attribution: true },
  'pexels': { label: 'Licence Pexels', free: true, attribution: false },
  'pixabay': { label: 'Licence Pixabay', free: true, attribution: false },
  'unsplash': { label: 'Licence Unsplash', free: true, attribution: false },
  'autre': { label: 'Autre (à lire soi-même)', free: false, attribution: true },
};
const licenseKey = (v: unknown): string => { const k = fold(clip(v, 30)).replace(/[\s_]+/g, '-'); return LICENSES[k] ? k : ''; };

/* ---------- données ---------- */
export type TrendKind = 'format' | 'hook' | 'son' | 'sujet';
export const TREND_KINDS: TrendKind[] = ['format', 'hook', 'son', 'sujet'];
export interface Trend { id: string; niche: string; kind: TrendKind; text: string; network: string; url: string; seen: string; ref: string; by: string }
export interface Finding { id: string; topic: string; claim: string; url: string; quote: string; accessed: string; state: 'à vérifier' | 'vérifié'; note: string; by: string }
export interface Candidate { id: string; topic: string; url: string; kind: 'video' | 'image' | 'son'; license: string; author: string; licenseUrl: string; state: 'candidat' | 'adopté' | 'écarté'; path: string; by: string }
export interface Research { trends: Trend[]; findings: Finding[]; candidates: Candidate[] }
export const emptyResearch = (): Research => ({ trends: [], findings: [], candidates: [] });

/* ---------- l'outil ---------- */
const uid = (list: { id: string }[], base: string): string => { let id = base || 'x'; for (let n = 2; list.some((i) => i.id === id); n++) id = `${base || 'x'}-${n}`; return id; };

function trends(r: Research, args: Record<string, unknown>, by: string, now: number): Out {
  const action = clip(args.action, 12) || 'list';
  if (action === 'list') {
    const q = fold(clip(args.niche, 80)), kind = clip(args.kind, 10);
    const l = r.trends.filter((t) => (!q || fold(t.niche).includes(q)) && (!kind || t.kind === kind));
    return ok(l.length ? `TRENDS (${l.length}):\n${l.slice(-60).map((t) => `${t.id} [${t.kind}] ${t.niche}${t.network ? ` / ${t.network}` : ''}: ${t.text} (seen ${t.seen}, ${t.url})${t.ref ? ` ref: ${t.ref}` : ''}`).join('\n')}` : 'No trend yet: research {part:"trends", action:"add", niche, kind: format|hook|son|sujet, text, url, network}.');
  }
  if (action === 'remove') { const n = r.trends.length; r.trends = r.trends.filter((t) => t.id !== clip(args.id, 60)); return r.trends.length < n ? ok('Trend removed.', true) : bad('unknown trend id'); }
  if (action !== 'add') return bad('action must be list, add or remove');
  const niche = clip(args.niche, 80), text = clip(args.text, 400), url = clip(args.url, 400), kind = clip(args.kind, 10) as TrendKind;
  if (!niche || !text) return bad('niche and text are required');
  if (!TREND_KINDS.includes(kind)) return bad(`kind must be one of ${TREND_KINDS.join(', ')}`);
  if (!URL_OK.test(url)) return bad('url is required: a trend with no link to the post or page where it was seen cannot be checked');
  if (r.trends.length >= MAX) return bad('too many trends: remove old ones');
  const seen = DATE.test(clip(args.seen, 10)) ? clip(args.seen, 10) : today(now);
  const t: Trend = { id: uid(r.trends, slug(`${niche}-${kind}-${text}`)), niche, kind, text, network: clip(args.network, 30), url, seen, ref: clip(args.ref, 60), by };
  r.trends.push(t);
  return ok(`Trend ${t.id} saved (seen ${seen}). To study the video itself: reference_add then reference_analyse.`, true);
}

function findings(r: Research, args: Record<string, unknown>, by: string, now: number): Out {
  const action = clip(args.action, 12) || 'list';
  if (action === 'list') {
    const q = fold(clip(args.topic, 80)), l = r.findings.filter((f) => !q || fold(f.topic).includes(q));
    return ok(l.length ? `FACTS (${l.length}; only "vérifié" ones go in a script):\n${l.slice(-60).map((f) => `${f.id} [${f.state}] ${f.topic}: ${f.claim} — ${f.url} (read ${f.accessed})${f.quote ? ` « ${f.quote} »` : ''}`).join('\n')}` : 'No fact yet: research {part:"facts", action:"add", topic, claim, url, quote}.');
  }
  if (action === 'remove') { const n = r.findings.length; r.findings = r.findings.filter((f) => f.id !== clip(args.id, 60)); return r.findings.length < n ? ok('Fact removed.', true) : bad('unknown fact id'); }
  if (action === 'verify') {
    const f = r.findings.find((x) => x.id === clip(args.id, 60)); if (!f) return bad('unknown fact id');
    if (!f.quote) return bad('cannot be verified without the quote copied from the source (research {action:"update", id, quote})');
    f.state = 'vérifié'; if (args.note !== undefined) f.note = clip(args.note, 300);
    return ok(`Fact ${f.id} verified. Write it in the vault with its proof (propose_edit / fact) before using it in a script.`, true);
  }
  if (action === 'update') {
    const f = r.findings.find((x) => x.id === clip(args.id, 60)); if (!f) return bad('unknown fact id');
    if (args.claim !== undefined && clip(args.claim, 400)) { f.claim = clip(args.claim, 400); f.state = 'à vérifier'; }
    if (args.quote !== undefined) { f.quote = clip(args.quote, 400); f.state = 'à vérifier'; }
    if (args.note !== undefined) f.note = clip(args.note, 300);
    return ok(`Fact ${f.id} updated: back to "à vérifier" until verified again.`, true);
  }
  if (action !== 'add') return bad('action must be list, add, update, verify or remove');
  const topic = clip(args.topic, 80), claim = clip(args.claim, 400), url = clip(args.url, 400);
  if (!topic || !claim) return bad('topic and claim are required');
  if (!URL_OK.test(url)) return bad('url is required: a fact with no source is not kept');
  if (r.findings.length >= MAX) return bad('too many facts: remove old ones');
  const f: Finding = { id: uid(r.findings, slug(`${topic}-${claim}`)), topic, claim, url, quote: clip(args.quote, 400), accessed: today(now), state: 'à vérifier', note: clip(args.note, 300), by };
  r.findings.push(f);
  return ok(`Fact ${f.id} kept as "à vérifier". Copy the exact sentence from the source into quote, then verify it. A second independent source is better for a figure.`, true);
}

function media(r: Research, args: Record<string, unknown>, by: string): Out {
  const action = clip(args.action, 12) || 'list';
  if (action === 'licenses') return ok(`LICENSES the Studio knows:\n${Object.entries(LICENSES).map(([k, v]) => `${k}: ${v.label}${v.free ? '' : ' — NOT free: read it and decide yourself'}${v.attribution ? ' (credit the author)' : ''}`).join('\n')}`);
  if (action === 'list') {
    const q = fold(clip(args.topic, 80)), l = r.candidates.filter((c) => (!q || fold(c.topic).includes(q)) && (args.state === undefined || c.state === args.state));
    return ok(l.length ? `FREE MEDIA (${l.length}):\n${l.slice(-60).map((c) => `${c.id} [${c.state}] ${c.kind} ${c.topic}: ${c.url} — ${LICENSES[c.license]?.label ?? c.license}${c.author ? `, ${c.author}` : ''}${c.path ? ` → ${c.path}` : ''}`).join('\n')}` : 'No media yet: research {part:"media", action:"add", topic, kind, url, license, author, licenseUrl}.');
  }
  if (action === 'add') {
    const url = clip(args.url, 400), kind = clip(args.kind, 6), lic = licenseKey(args.license), lurl = clip(args.licenseUrl, 400), topic = clip(args.topic, 80);
    if (!URL_OK.test(url)) return bad('url of the media page is required');
    if (!['video', 'image', 'son'].includes(kind)) return bad('kind must be video, image or son');
    if (!lic) return bad(`license is required, one of: ${Object.keys(LICENSES).join(', ')}`);
    if (!URL_OK.test(lurl)) return bad('licenseUrl is required: the page that states the license, so the human can check it');
    if (!topic) return bad('topic is required');
    if (LICENSES[lic].attribution && !clip(args.author, 200)) return bad(`${LICENSES[lic].label} asks to credit the author: author is required`);
    if (r.candidates.length >= MAX) return bad('too many media: remove old ones');
    const c: Candidate = { id: uid(r.candidates, slug(`${topic}-${kind}`)), topic, url, kind: kind as Candidate['kind'], license: lic, author: clip(args.author, 200), licenseUrl: lurl, state: 'candidat', path: '', by };
    r.candidates.push(c);
    return ok(`Media ${c.id} kept as candidate (${LICENSES[lic].label}${LICENSES[lic].free ? '' : ', not free: needs the human'}). Download it into the Studio folder (the human does it if you cannot), then research {part:"media", action:"adopt", id, path}.`, true);
  }
  const c = r.candidates.find((x) => x.id === clip(args.id, 60)); if (!c) return bad(`unknown media "${clip(args.id, 60)}" (research {part:"media", action:"list"})`);
  if (action === 'reject') { c.state = 'écarté'; return ok(`Media ${c.id} set aside.`, true); }
  if (action === 'adopt') {
    const path = clip(args.path, 300); if (!path) return bad('path is required: the file once it is in the Studio folder (video_list shows them)');
    c.state = 'adopté'; c.path = path;
    const l = LICENSES[c.license];
    const o = ok(`Media ${c.id} adopted as ${path}.`, true);
    o.adopt = { path, license: `${l.label} — ${c.licenseUrl}`, source: c.url, author: c.author, free: l.free };
    return o;
  }
  return bad('action must be list, licenses, add, adopt, reject');
}

export function researchTool(r: Research, args: Record<string, unknown>, by: string, now: number): Out {
  const part = clip(args.part, 10) || 'all';
  if (part === 'trends') return trends(r, args, by, now);
  if (part === 'facts') return findings(r, args, by, now);
  if (part === 'media') return media(r, args, by);
  if (part === 'all') {
    return ok(`RESEARCH: ${r.trends.length} trends, ${r.findings.length} facts (${r.findings.filter((f) => f.state === 'vérifié').length} verified), ${r.candidates.length} media (${r.candidates.filter((c) => c.state === 'adopté').length} adopted).\nRules: every trend has a link; every fact has a link and a copied quote before it is verified; every media has a license and the page that states it. Use part: trends | facts | media.`);
  }
  return bad('part must be trends, facts or media');
}

/* ---------- fichier ---------- */
export function parseResearch(text: string | null | undefined): Research {
  if (!text) return emptyResearch();
  let raw: unknown; try { raw = JSON.parse(text); } catch { throw new Error(`${RESEARCH_FILE} is unreadable`); }
  const r = isObj(raw) ? raw : {}, arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
  return {
    trends: arr(r.trends).filter((x) => clip(x.id, 60) && TREND_KINDS.includes(x.kind as TrendKind)).slice(0, MAX).map((x) => ({ id: clip(x.id, 60), niche: clip(x.niche, 80), kind: x.kind as TrendKind, text: clip(x.text, 400), network: clip(x.network, 30), url: clip(x.url, 400), seen: clip(x.seen, 10), ref: clip(x.ref, 60), by: clip(x.by, 40) })),
    findings: arr(r.findings).filter((x) => clip(x.id, 60) && clip(x.claim, 400)).slice(0, MAX).map((x) => ({ id: clip(x.id, 60), topic: clip(x.topic, 80), claim: clip(x.claim, 400), url: clip(x.url, 400), quote: clip(x.quote, 400), accessed: clip(x.accessed, 10), state: x.state === 'vérifié' && clip(x.quote, 400) ? 'vérifié' : 'à vérifier', note: clip(x.note, 300), by: clip(x.by, 40) })),
    candidates: arr(r.candidates).filter((x) => clip(x.id, 60) && licenseKey(x.license)).slice(0, MAX).map((x) => ({ id: clip(x.id, 60), topic: clip(x.topic, 80), url: clip(x.url, 400), kind: x.kind === 'video' || x.kind === 'son' ? x.kind : 'image', license: licenseKey(x.license), author: clip(x.author, 200), licenseUrl: clip(x.licenseUrl, 400), state: x.state === 'adopté' || x.state === 'écarté' ? x.state : 'candidat', path: clip(x.path, 300), by: clip(x.by, 40) })),
  };
}
export const serializeResearch = (r: Research): string => JSON.stringify({ v: 1, ...r }, null, 1);
