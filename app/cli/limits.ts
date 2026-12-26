/** Limites, contexte et coût : ce que le CLI sait dire de la consommation. Pur (l'heure est donnée), donc testable. */

export type LimitKind = 'taux' | 'quota' | 'credits' | 'surcharge' | 'contexte';
export interface LimitNote { kind: LimitKind; title: string; hint: string; /** Heure de reprise (ms) quand le message la donne. */ resetsAt: number | null; /** Texte de reprise tel que le service l'écrit (« 6pm »), faute d'heure exacte. */ resetsText: string }

/** Une limite vue dans le flux d'un compte : où on en est sur une fenêtre de temps. */
export interface LimitInfo { status: 'ok' | 'warning' | 'blocked'; window: string; resetsAt: number | null; /** 0 à 1, si le compte le dit. */ used: number | null }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Le nom lisible d'une fenêtre de limite. */
export function windowName(raw: string): string {
  const r = raw.toLowerCase();
  if (r.includes('five_hour') || r === '5h') return '5 heures';
  if (r.includes('seven_day_opus')) return '7 jours (Opus)';
  if (r.includes('seven_day_sonnet')) return '7 jours (Sonnet)';
  if (r.includes('seven_day') || r === '7d') return '7 jours';
  if (r.includes('overage')) return 'dépassement';
  if (r.includes('minute')) return 'minute';
  return raw ? raw.replace(/_/g, ' ') : 'usage';
}

/** Lit l'événement de limite d'un flux de compte Claude (`rate_limit_event`). Tolérant : null si la forme n'est pas reconnue. */
export function parseRateLimit(v: Record<string, unknown>): LimitInfo | null {
  if (v.type !== 'rate_limit_event') return null;
  const i = obj(v.rate_limit_info);
  const s = String(i.status ?? '').toLowerCase();
  if (!s) return null;
  const status = s.includes('reject') || s.includes('block') || s.includes('exceed') ? 'blocked' : s.includes('warn') ? 'warning' : 'ok';
  const at = num(i.resetsAt);
  const used = typeof i.utilization === 'number' ? Math.max(0, Math.min(1, i.utilization > 1 ? i.utilization / 100 : i.utilization)) : null;
  return { status, window: windowName(String(i.rateLimitType ?? '')), resetsAt: at ? (at < 1e12 ? at * 1000 : at) : null, used };
}

/** « à 18 h 30 (dans 2 h 10) » ; « demain » au-delà de 20 h. */
export function resetText(at: number, now: number): string {
  const d = new Date(at);
  const hm = `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
  const left = Math.max(0, at - now);
  const min = Math.ceil(left / 60000);
  const rest = min >= 1440 ? `dans ${Math.round(min / 1440)} j` : min >= 60 ? `dans ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `dans ${Math.max(1, min)} min`;
  return `${left > 20 * 3600000 ? `le ${d.getDate()}/${d.getMonth() + 1} ` : ''}à ${hm} (${rest})`;
}

/** Reconnaît, dans un message d'erreur, une limite atteinte (par compte ou par clé) et dit quoi faire. null : une erreur ordinaire. */
export function classify(detail: string): LimitNote | null {
  const t = detail.toLowerCase();
  let kind: LimitKind | null = null;
  if (/out of credits|insufficient (credit|fund|balance)|credit balance|billing|payment required|\b402\b/.test(t)) kind = 'credits';
  else if (/usage limit|hit your limit|limit reached|quota|exceeded your (current )?(usage|quota|plan)|insufficient_quota/.test(t)) kind = 'quota';
  else if (/rate.?limit|too many requests|\b429\b/.test(t)) kind = 'taux';
  else if (/overloaded|\b529\b|\b503\b|capacity/.test(t)) kind = 'surcharge';
  else if (/context.{0,20}(length|window|limit)|prompt is too long|too many tokens|maximum context/.test(t)) kind = 'contexte';
  if (!kind) return null;
  // L'heure de reprise : « usage limit reached|1760000000 » (secondes) ou « resets 6pm ».
  const epoch = /\|\s*(\d{10})\b/.exec(detail);
  const said = /resets?\s+(?:at\s+)?([^\n·|]+?)(?:[.\n·|]|$)/i.exec(detail);
  const titles: Record<LimitKind, [string, string]> = {
    quota: ['Limite d\'usage atteinte', 'Attends la reprise ou change de connexion avec /modele.'],
    taux: ['Trop de requêtes d\'un coup', 'Patiente quelques secondes puis renvoie le message.'],
    credits: ['Plus de crédits sur ce compte', 'Ajoute des crédits chez le fournisseur ou change de connexion avec /modele.'],
    surcharge: ['Le service est saturé', 'Renvoie le message dans un instant, ou change de modèle avec /modele.'],
    contexte: ['La conversation dépasse la mémoire du modèle', '/nouveau repart d\'une conversation vide ; /contexte montre ce qui pèse.'],
  };
  return { kind, title: titles[kind][0], hint: titles[kind][1], resetsAt: epoch ? Number(epoch[1]) * 1000 : null, resetsText: said ? said[1].trim() : '' };
}

/** La mémoire du modèle, en jetons : donnée par le compte quand il la dit, sinon estimée d'après le nom. */
export function contextWindow(model: string, provider: string): number {
  const m = model.toLowerCase();
  if (/\[1m\]|-1m\b|1m-context/.test(m)) return 1_000_000;
  if (provider === 'openai' || provider === 'codex') return /gpt-5|codex|o3|o4/.test(m) ? 400_000 : /gpt-4\.1/.test(m) ? 1_000_000 : 128_000;
  if (/gemini/.test(m)) return 1_000_000;
  return 200_000;
}

/** La part de la mémoire du modèle déjà utilisée (0 à 1+), d'après l'entrée du dernier tour. */
export const contextUse = (lastIn: number, window: number): number => (window > 0 ? lastIn / window : 0);
export const pct = (x: number): string => `${Math.round(x * 100)} %`;
export const dollars = (usd: number): string => `${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)} $`.replace('.', ',');
