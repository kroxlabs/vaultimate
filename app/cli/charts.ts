/** Les graphiques du CLI : jauges, courbes en caractères, histogramme par jour. Purs : les chiffres et l'heure sont donnés. */
import { fmt } from './context';
import { dollars, pct, resetText, type LimitInfo } from './limits';
import type { Theme } from './ui';

/** Ce que le CLI retient de la consommation, par jour puis par connexion. */
export interface DayUse { in: number; out: number; cost: number; turns: number }
export type UsageDays = Record<string, Record<string, DayUse>>;
export interface Point { in: number; out: number }

const EIGHTHS = ' ▁▂▃▄▅▆▇█';

/** La couleur d'une jauge selon le niveau : calme jusqu'à 70 %, ambre ensuite, ambre gras au-delà de 90 %. */
export function level(t: Theme, ratio: number): (s: string) => string {
  return ratio >= 0.9 ? (s) => t.bold(t.amber(s)) : ratio >= 0.7 ? t.amber : t.mint;
}

/** Une jauge de `n` cases avec huitièmes de case : lisible même à 3 %. */
export function gauge(t: Theme, ratio: number, n = 24, tone?: (s: string) => string): string {
  const r = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const eighths = Math.round(r * n * 8);
  const full = Math.floor(eighths / 8);
  const part = eighths % 8;
  const body = '█'.repeat(full) + (part ? EIGHTHS[part] : '');
  return (tone ?? level(t, r))(body) + t.faint('░'.repeat(Math.max(0, n - full - (part ? 1 : 0))));
}

/** Une courbe d'une ligne : une colonne par valeur, la plus haute au maximum. */
export function spark(t: Theme, values: number[], n = 40): string {
  const v = values.slice(-n);
  const max = Math.max(...v, 0);
  if (!v.length || max <= 0) return t.faint('·'.repeat(Math.min(n, Math.max(1, v.length))));
  return t.ink(v.map((x) => (x <= 0 ? ' ' : EIGHTHS[Math.max(1, Math.round((x / max) * 8))])).join(''));
}

/** Un histogramme en colonnes : `height` lignes, une colonne (deux caractères) par valeur, étiquettes dessous. Renvoie les lignes. */
export function columns(t: Theme, values: number[], labels: string[], height = 5): string[] {
  const max = Math.max(...values, 0);
  const rows: string[] = [];
  for (let r = height; r >= 1; r--) {
    const line = values.map((v) => {
      const h = max > 0 ? (v / max) * height : 0;
      if (h >= r) return '██';
      if (h > r - 1) return `${EIGHTHS[Math.max(1, Math.round((h - (r - 1)) * 8))]}${EIGHTHS[Math.max(1, Math.round((h - (r - 1)) * 8))]}`;
      return '  ';
    });
    rows.push(line.map((c, i) => (c.trim() ? (values[i] === max ? t.amber(c) : t.ink(c)) : c)).join(' '));
  }
  rows.push(t.faint(values.map(() => '──').join(' ')));
  rows.push(t.mute(labels.map((l) => l.padStart(2).slice(-2)).join(' ')));
  return rows;
}

/* ---------- jours ---------- */

const MONTHS = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
/** La ligne des mois sous les numéros de jour : le mois au premier jour affiché et à chaque début de mois, aligné sur les colonnes (3 caractères par jour). */
export function monthRow(keys: string[]): string {
  let row = '';
  keys.forEach((k, i) => {
    const [, m, d] = k.split('-').map(Number);
    if (i && d !== 1) return;
    const at = i * 3;
    if (row.length > at) return;
    row = row.padEnd(at) + MONTHS[m - 1];
  });
  return row;
}

export const dayKey = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Ajoute un tour d'usage au registre des jours, en gardant 90 jours. */
export function addUse(days: UsageDays, at: number, connection: string, u: { in: number; out: number; cost?: number }): UsageDays {
  const key = dayKey(at);
  const next: UsageDays = { ...days };
  const day = { ...(next[key] ?? {}) };
  const cur = day[connection] ?? { in: 0, out: 0, cost: 0, turns: 0 };
  day[connection] = { in: cur.in + u.in, out: cur.out + u.out, cost: cur.cost + (u.cost ?? 0), turns: cur.turns + 1 };
  next[key] = day;
  const keep = Object.keys(next).sort().slice(-90);
  return Object.fromEntries(keep.map((k) => [k, next[k]]));
}

/** Les `n` derniers jours, le plus ancien d'abord, avec le total de chacun. */
export function lastDays(days: UsageDays, now: number, n: number): { key: string; label: string; total: number; cost: number }[] {
  const out: { key: string; label: string; total: number; cost: number }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i);
    const key = dayKey(d.getTime());
    const rows = Object.values(days[key] ?? {});
    out.push({ key, label: String(d.getDate()), total: rows.reduce((s, r) => s + r.in + r.out, 0), cost: rows.reduce((s, r) => s + r.cost, 0) });
  }
  return out;
}

/** Total par connexion sur les `n` derniers jours, du plus gros au plus petit. */
export function byConnection(days: UsageDays, now: number, n: number): { name: string; total: number; cost: number; turns: number }[] {
  const keys = new Set(lastDays(days, now, n).map((d) => d.key));
  const sum = new Map<string, { total: number; cost: number; turns: number }>();
  for (const [k, conns] of Object.entries(days)) {
    if (!keys.has(k)) continue;
    for (const [name, u] of Object.entries(conns)) {
      const c = sum.get(name) ?? { total: 0, cost: 0, turns: 0 };
      c.total += u.in + u.out; c.cost += u.cost; c.turns += u.turns; sum.set(name, c);
    }
  }
  return [...sum.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.total - a.total);
}

/* ---------- le panneau /usage ---------- */

export interface UsageView {
  connection: string;
  turns: number; tools: number;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  memory: { used: number; window: number; estimated: boolean } | null;
  cost: number; costKnown: boolean;
  series: Point[];
  limits: [string, LimitInfo][];
  days: UsageDays;
  now: number;
  width: number;
}

export function usagePanel(t: Theme, v: UsageView): string {
  const L: string[] = [];
  const key = (s: string): string => t.mute(s.padEnd(12));
  const bar = Math.max(12, Math.min(32, v.width - 52));
  const inAll = v.usage.input + v.usage.cacheRead + v.usage.cacheWrite;
  L.push(`${t.ink('◆')} ${t.bold(t.ink('Usage'))}  ${t.soft(v.connection || 'aucune connexion')}`);
  L.push('');
  L.push(t.bold(t.ink('Cette conversation')));
  L.push(`  ${key('Tours')}${t.ink(`${v.turns} · ${v.tools} outil${v.tools > 1 ? 's' : ''} appelé${v.tools > 1 ? 's' : ''}`)}`);
  L.push(`  ${key('Entrée')}${t.ink(`${fmt(inAll)} jetons`)}${v.usage.cacheRead ? t.mute(`  dont ${fmt(v.usage.cacheRead)} relus du cache`) : ''}`);
  if (inAll) L.push(`  ${' '.repeat(12)}${gauge(t, v.usage.cacheRead / inAll, bar, t.mint)} ${t.soft(`${pct(v.usage.cacheRead / inAll)} en cache`)}`);
  L.push(`  ${key('Sortie')}${t.ink(`${fmt(v.usage.output)} jetons`)}`);
  if (v.memory) {
    const r = v.memory.used / v.memory.window;
    L.push(`  ${key('Mémoire')}${gauge(t, r, bar)} ${level(t, r)(pct(r))} ${t.mute(`de ${fmt(v.memory.window)}${v.memory.estimated ? ' (estimé)' : ''}`)}`);
  }
  L.push(`  ${key('Coût')}${v.cost ? t.ink(dollars(v.cost)) : t.mute(v.costKnown ? '0 $' : 'non communiqué')}`);
  if (v.series.length > 1) {
    L.push('');
    L.push(t.soft('Tour par tour'));
    L.push(`  ${key('entrée')}${spark(t, v.series.map((p) => p.in), 48)} ${t.mute(`max ${fmt(Math.max(...v.series.map((p) => p.in)))}`)}`);
    L.push(`  ${key('sortie')}${spark(t, v.series.map((p) => p.out), 48)} ${t.mute(`max ${fmt(Math.max(...v.series.map((p) => p.out)))}`)}`);
  }
  L.push('');
  L.push(t.bold(t.ink('Limites du compte')));
  if (!v.limits.length) L.push(`  ${t.mute('Aucune limite vue pour l\'instant (les comptes les annoncent en répondant).')}`);
  for (const [name, i] of v.limits) {
    const r = i.used ?? (i.status === 'blocked' ? 1 : i.status === 'warning' ? 0.85 : 0);
    const state = i.status === 'blocked' ? 'atteinte' : i.status === 'warning' ? 'bientôt atteinte' : 'ok';
    const reset = i.resetsAt ? `reprise ${resetText(i.resetsAt, v.now)}` : '';
    L.push(`  ${key(name)}${gauge(t, r, bar)} ${level(t, r)((i.used !== null ? pct(i.used) : state).padStart(6))}  ${t.mute([i.used !== null ? state : '', reset].filter(Boolean).join(' · '))}`);
  }
  const days = lastDays(v.days, v.now, 14);
  const week = days.slice(-7);
  const sum = (a: { total: number }[]): number => a.reduce((s, d) => s + d.total, 0);
  L.push('');
  L.push(t.bold(t.ink('14 derniers jours')) + t.mute('  jetons par jour, toutes connexions'));
  if (!sum(days)) L.push(`  ${t.mute('Rien d\'enregistré encore : chaque conversation s\'ajoute ici.')}`);
  else {
    const cols = columns(t, days.map((d) => d.total), days.map((d) => d.label), 5);
    // Aujourd'hui, en ambre, sur la ligne des numéros ; en dessous, le mois (il change au milieu de la série).
    cols[cols.length - 1] = t.mute(days.map((d, i) => (i === days.length - 1 ? '\u0000' : d.label.padStart(2))).join(' ')).replace('\u0000', `${t.amber(days[days.length - 1].label.padStart(2))}${t.mute('')}`);
    for (const l of cols) L.push(`  ${l}`);
    L.push(`  ${t.faint(monthRow(days.map((d) => d.key)))}`);
    const cost = week.reduce((s, d) => s + d.cost, 0);
    L.push(`  ${t.soft('aujourd\'hui')} ${t.ink(fmt(days[days.length - 1].total))}  ${t.soft('7 jours')} ${t.ink(fmt(sum(week)))}  ${t.soft('14 jours')} ${t.ink(fmt(sum(days)))}${cost ? `  ${t.soft('coût 7 j')} ${t.ink(dollars(cost))}` : ''}`);
    const conns = byConnection(v.days, v.now, 14);
    const top = conns[0]?.total ?? 0;
    L.push('');
    L.push(t.soft('Par connexion'));
    for (const c of conns.slice(0, 6)) L.push(`  ${t.ink(c.name.slice(0, 18).padEnd(18))} ${gauge(t, top ? c.total / top : 0, bar, t.soft)} ${t.ink(fmt(c.total).padStart(10))} ${t.mute(`${c.turns} tour${c.turns > 1 ? 's' : ''}${c.cost ? ` · ${dollars(c.cost)}` : ''}`)}`);
  }
  return L.join('\n');
}

