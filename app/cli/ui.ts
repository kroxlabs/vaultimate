/** L'affichage du CLI : la composition de Claude Code (puces ●, retours ⎿, bandeau encadré, indicateur de travail) avec la direction
 *  artistique de Vaultimate : noir #050507, encre #F4F4F5, gris en trois degrés, ambre #F5B14C pour l'accent et l'alerte, menthe #9AD8BE pour
 *  le code et ce qui va bien. Rien d'autre : pas d'arc-en-ciel. Pur : les écritures sont fournies, donc testable sans terminal. */
import { fmt } from './context';
import type { LoopEvent } from './loop';
import { parseFacts, proofLine } from './proofs';
import { classify, contextUse, dollars, pct, resetText, type LimitInfo } from './limits';
import { logoRows, LOGO_COLS, LOGO_ROWS, STILL, type LogoState } from './logo';

export interface Theme {
  color: boolean;
  /** Le terminal sait-il les 24 bits ? (logo et reflets en nuances fines, sinon 256 couleurs) */
  truecolor: boolean;
  ink: (s: string) => string; soft: (s: string) => string; mute: (s: string) => string; faint: (s: string) => string;
  amber: (s: string) => string; mint: (s: string) => string; bold: (s: string) => string;
  /** Le fond d'un message de l'utilisateur dans l'historique (le « verre » de l'application, sur le noir). */
  surface: (s: string) => string;
}

/** Les teintes de l'application (style.css, jetons `.app`) et leur plus proche voisine en 256 couleurs. */
const PALETTE = { ink: ['F4F4F5', 255], soft: ['A1A1AA', 248], mute: ['71717A', 244], faint: ['52525B', 240], amber: ['F5B14C', 215], mint: ['9AD8BE', 115] } as const;

export function makeTheme(color: boolean, truecolor: boolean, over: Record<string, string> = {}): Theme {
  const paint = (k: keyof typeof PALETTE) => (s: string): string => {
    if (!color) return s;
    const [base, n] = PALETTE[k];
    const hex = /^[0-9A-Fa-f]{6}$/.test(over[k] ?? '') ? over[k] : base;
    const code = truecolor ? `38;2;${parseInt(hex.slice(0, 2), 16)};${parseInt(hex.slice(2, 4), 16)};${parseInt(hex.slice(4, 6), 16)}` : `38;5;${n}`;
    return `\x1b[${code}m${s}\x1b[39m`;
  };
  return { color, truecolor, ink: paint('ink'), soft: paint('soft'), mute: paint('mute'), faint: paint('faint'), amber: paint('amber'), mint: paint('mint'), bold: (s) => (color ? `\x1b[1m${s}\x1b[22m` : s), surface: (s) => (color ? `\x1b[48;${truecolor ? '2;22;22;27' : '5;234'}m${s}\x1b[49m` : s) };
}

/** Détecte ce que le terminal sait faire. NO_COLOR et une sortie redirigée coupent toutes les couleurs. */
export function detectTheme(env: Record<string, string | undefined>, isTTY: boolean, over: Record<string, string> = {}): Theme {
  const color = isTTY && !env.NO_COLOR && env.TERM !== 'dumb';
  const truecolor = /truecolor|24bit/i.test(env.COLORTERM ?? '') || !!env.WT_SESSION || env.TERM_PROGRAM === 'vscode';
  return makeTheme(color, truecolor, over);
}

const ANSI = /\x1b\[[0-9;]*m/g;
export const visible = (s: string): number => s.replace(ANSI, '').length;
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pad = (s: string, n: number): string => s + ' '.repeat(Math.max(0, n - visible(s)));

export interface BannerOpts { version: string; connection: string; width: number; cwd?: string; /** L'état du logo (animation) ; STILL par défaut. */ logo?: LogoState }

/** Le bandeau d'ouverture : un cadre arrondi avec le logo du coffre à gauche, le nom, la connexion et les premières commandes à droite.
 *  Sur un terminal étroit (moins de 64 colonnes), le logo laisse la place à une version compacte. */
export function banner(t: Theme, o: BannerOpts): string {
  const inner = Math.min(Math.max(o.width, 44), 84) - 4;
  const row = (s: string): string => `${t.faint('│')} ${pad(s, inner)} ${t.faint('│')}`;
  const top = t.faint(`╭${'─'.repeat(inner + 2)}╮`);
  const bottom = t.faint(`╰${'─'.repeat(inner + 2)}╯`);
  const conn = o.connection ? `${t.mint('●')} ${t.soft(o.connection)}` : `${t.amber('●')} ${t.amber('aucune connexion : /modele')}`;
  if (inner < 60) {
    const left = `${t.amber('◆')} ${t.bold(t.ink('Vaultimate'))}`;
    const sign = t.faint(`${o.version} · K by Krox Labs`);
    const room = inner - visible(left) - visible(sign);
    const lines = [top, row(room >= 1 ? `${left}${' '.repeat(room)}${sign}` : left), row(''), row(`  ${t.soft(clip('/aide · /status · / pour les commandes', inner - 2))}`), row(`  ${clip(conn, inner - 2)}`)];
    if (o.cwd) lines.push(row(`  ${t.mute(clip(`dossier : ${o.cwd}`, inner - 2))}`));
    return [...lines, bottom].join('\n');
  }
  const mode = !t.color ? 'plain' : t.truecolor ? 'truecolor' : '256';
  const art = logoRows(o.logo ?? STILL, mode);
  const room = inner - LOGO_COLS - 4;
  const text: string[] = [];
  text[2] = `${t.bold(t.ink('Vaultimate'))}  ${t.faint(o.version)}`;
  text[3] = t.soft('le coffre de tes notes, de tes agents et de tes IA');
  text[5] = conn;
  text[6] = o.cwd ? t.mute(`dossier : ${o.cwd}`) : '';
  text[8] = `${t.ink('/aide')} ${t.mute('l\'aide')}  ${t.ink('/status')} ${t.mute('la configuration')}`;
  text[9] = `${t.ink('/')} ${t.mute('les commandes')}  ${t.ink('@agent')} ${t.mute('écrire à un agent')}`;
  text[11] = t.faint('K by Krox Labs');
  const lines = [top];
  for (let i = 0; i < LOGO_ROWS; i++) {
    const t0 = text[i] ?? '';
    lines.push(row(`${art[i]}    ${t0 && visible(t0) > room ? clip(t0.replace(ANSI, ''), room) : t0}`));
  }
  return [...lines, bottom].join('\n');
}

/** Le message de l'utilisateur, tel qu'il reste dans l'historique : « > texte » sur le fond de l'application, pleine largeur. */
export function userEcho(t: Theme, text: string, width: number): string {
  const w = Math.max(20, width - 1);
  return text.split('\n').flatMap((l, i) => {
    const out: string[] = [];
    const first = i === 0 ? '> ' : '  ';
    for (let k = 0; k < Math.max(1, Math.ceil(l.length / (w - 2))); k++) out.push(`${out.length || i ? '  ' : first}${l.slice(k * (w - 2), (k + 1) * (w - 2))}`);
    return out;
  }).map((l) => t.surface(t.ink(pad(l, w)))).join('\n');
}

/** Un filet fin avec l'état au milieu : il sépare les tours et tient lieu de barre d'état. */
export function rule(t: Theme, label: string, width: number): string {
  const w = Math.min(Math.max(width, 40), 100);
  const head = `── ${label} `;
  return t.faint(head + '─'.repeat(Math.max(2, w - head.length)));
}

/** Les commandes en encre, leur description en gris. */
export function helpText(t: Theme, text: string): string {
  return text.split('\n').map((l, i) => {
    if (i === 0) return t.bold(t.ink(l));
    const m = /^(\s+)(\S(?:.*?\S)?)(\s{2,})(.*)$/.exec(l);
    return m ? `${m[1]}${t.ink(m[2])}${m[3]}${t.soft(m[4])}` : t.ink(l);
  }).join('\n');
}

const dur = (ms: number): string => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const val = (v: unknown): string => { const x = typeof v === 'string' ? JSON.stringify(v.length > 40 ? `${v.slice(0, 39)}…` : v) : (JSON.stringify(v) ?? String(v)); return x.length > 48 ? `${x.slice(0, 47)}…` : x; };
/** « ask(question: "Nord") » : l'appel d'outil d'un coup d'œil. */
export const briefCall = (name: string, args: Record<string, unknown>): string => {
  const a = Object.entries(args).map(([k, v]) => `${k}: ${val(v)}`).join(', ');
  return `${name}(${a.length > 90 ? `${a.slice(0, 89)}…` : a})`;
};

/** L'indicateur de Vaultimate : un losange qui se remplit comme le coffre (◇ ◈ ◆), pas l'étoile de Claude Code. */
const FRAMES = ['◇', '◇', '◈', '◈', '◆', '◆', '◈', '◈'];
/** Le texte avec un reflet ambre qui le traverse (trois lettres), le reste en gris clair. */
export function shimmer(t: Theme, text: string, pos: number): string {
  const n = [...text].length;
  if (!t.color || n === 0) return t.soft(text);
  const at = pos % (n + 6) - 3;
  return [...text].map((ch, i) => (Math.abs(i - at) <= 1 ? t.amber(ch) : t.soft(ch))).join('');
}
const kilo = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} k` : String(n));

/** Met en forme une ligne de réponse : titres en gras, puces, `code` en menthe, **gras**. Le bloc de code garde son fond de ligne. */
export function markdownLine(t: Theme, line: string, inCode: boolean): { text: string; inCode: boolean } {
  if (/^\s*```/.test(line)) return { text: t.faint(line.trim().length > 3 ? `  ┌ ${line.trim().slice(3)}` : '  └'), inCode: !inCode };
  if (inCode) return { text: `${t.faint('  │ ')}${t.mint(line)}`, inCode };
  let s = line;
  const h = /^#{1,6}\s+(.*)$/.exec(s);
  if (h) return { text: t.bold(t.ink(h[1])), inCode };
  s = s.replace(/^(\s*)[-*]\s+/, (_m, sp: string) => `${sp}${t.mute('•')} `);
  s = s.replace(/`([^`\n]+)`/g, (_m, c: string) => t.mint(c)).replace(/\*\*([^*\n]+)\*\*/g, (_m, b: string) => t.bold(b));
  return { text: s, inCode };
}

/** Affiche les événements d'un tour : la réponse ligne à ligne, chaque outil avec son retour, un indicateur pendant l'attente, un bilan à la fin. */
/** `think` : comment montrer la réflexion (court : quelques lignes, complet : tout, masque : rien). `window` : la mémoire du modèle estimée, en jetons. */
export interface RenderOpts { think?: 'court' | 'complet' | 'masque'; window?: number }

export class Renderer {
  private pending = '';
  private block = false;
  private code = false;
  private label = 'Réflexion';
  private since = 0;
  private tokens = { in: 0, out: 0 };
  private tools = 0;
  private chars = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private frame = 0;
  private thought = '';
  private lastIn = 0;
  private cost = 0;
  private window = 0;
  /** Ce que le tour a appris sur la mémoire du modèle (si le compte la donne), sinon l'estimation de départ. */
  private win: number;

  constructor(private readonly t: Theme, private readonly write: (s: string) => void, private readonly live: boolean, private readonly now: () => number = Date.now, private readonly opts: RenderOpts = {}) { this.win = opts.window ?? 0; }

  /** Début d'un message : remet les compteurs à zéro et lance l'indicateur. */
  begin(): void {
    this.pending = ''; this.block = false; this.code = false; this.label = 'Réflexion'; this.since = this.now(); this.tokens = { in: 0, out: 0 }; this.tools = 0; this.chars = 0; this.thought = ''; this.lastIn = 0; this.cost = 0;
    if (this.live) { this.timer = setInterval(() => this.draw(), 90); (this.timer as unknown as { unref?: () => void }).unref?.(); this.draw(); }
  }
  /** Arrête l'indicateur quoi qu'il arrive (sortie anticipée, erreur). */
  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; this.clear(); }
  }

  private draw(): void {
    if (!this.timer) return;
    const s = Math.round((this.now() - this.since) / 1000);
    const tok = this.tokens.out || Math.round(this.chars / 4);
    const info = [`${s} s`, tok ? `↓ ${kilo(tok)} jetons` : '', 'Échap pour interrompre'].filter(Boolean).join(' · ');
    this.write(`\r\x1b[2K${this.t.amber(FRAMES[this.frame % FRAMES.length])} ${shimmer(this.t, `${this.label}…`, this.frame++)} ${this.t.mute(`(${info})`)}`);
  }
  private clear(): void { if (this.live) this.write('\r\x1b[2K'); }
  /** Écrit des lignes entières par-dessus l'indicateur, qui revient en dessous. */
  private emit(text: string): void {
    const spin = !!this.timer;
    if (spin) this.clear();
    this.write(text.endsWith('\n') ? text : `${text}\n`);
    if (spin) this.draw();
  }

  private line(raw: string): void {
    if (!raw.trim() && !this.code) { if (this.block) this.emit(''); return; }
    const r = markdownLine(this.t, raw, this.code);
    this.code = r.inCode;
    const first = !this.block; this.block = true;
    this.emit(first ? `${this.t.ink('●')} ${r.text}` : `  ${r.text}`);
  }
  private flushText(final: boolean): void {
    let nl: number;
    while ((nl = this.pending.indexOf('\n')) >= 0) { this.line(this.pending.slice(0, nl)); this.pending = this.pending.slice(nl + 1); }
    if (final && this.pending) { this.line(this.pending); this.pending = ''; }
  }

  /** Montre la réflexion accumulée, avant ce qui vient après elle. */
  private flushThought(): void {
    const raw = this.thought.trim(); this.thought = '';
    const mode = this.opts.think ?? 'court';
    if (!raw || mode === 'masque') return;
    const rows = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    this.emit(`${this.t.mute('∴')} ${this.t.mute('Réflexion')} ${this.t.faint(`· ${rows.length} ligne${rows.length > 1 ? 's' : ''}`)}`);
    const shown = mode === 'complet' ? rows : rows.slice(0, 4);
    for (const l of shown) this.emit(`  ${this.t.faint('│')} ${this.t.mute(mode === 'complet' ? l : clip(l, 110))}`);
    if (shown.length < rows.length) this.emit(`  ${this.t.faint('│')} ${this.t.faint(`… +${rows.length - shown.length} ligne${rows.length - shown.length > 1 ? 's' : ''} (/reflexion complet)`)}`);
  }

  private limitLine(i: LimitInfo): void {
    const when = i.resetsAt ? ` · reprise ${resetText(i.resetsAt, this.now())}` : '';
    if (i.status === 'blocked') this.emit(`${this.t.amber('◆')} ${this.t.amber(`Limite atteinte · ${i.window}`)}${this.t.mute(when)}`);
    else if (i.status === 'warning') this.emit(`${this.t.amber('◆')} ${this.t.soft(`Limite ${i.window} bientôt atteinte${i.used !== null ? ` (${pct(i.used)} utilisés)` : ''}`)}${this.t.mute(when)}`);
  }

  event(e: LoopEvent): void {
    if (e.t === 'think') { this.label = 'Réflexion'; this.thought += e.s; return; }
    if (e.t === 'meta') { this.cost = e.costUsd; if (e.window) this.win = e.window; return; }
    if (e.t === 'limits') { if (e.info.status !== 'ok') this.limitLine(e.info); return; }
    if (this.thought && (e.t === 'text' || e.t === 'tool' || e.t === 'end')) this.flushThought();
    if (e.t === 'text') { this.label = 'Rédaction'; this.chars += e.s.length; this.pending += e.s; this.flushText(false); }
    else if (e.t === 'tool') {
      this.flushText(true); this.block = false; this.tools++; this.label = e.name;
      this.emit(`${this.t.mute('●')} ${this.t.ink(this.t.bold(e.name))}${this.t.soft(briefCall('', e.args))}`);
    } else if (e.t === 'result') {
      this.label = 'Réflexion';
      const body = e.isError ? `${this.t.amber('✗')} ${this.t.amber(e.text.slice(0, 160).replace(/\s+/g, ' '))}` : this.t.mute(`${fmt(e.text.length)} car. · ${e.ms} ms${e.cut ? ' (coupé)' : ''}`);
      this.emit(`  ${this.t.faint('⎿')} ${body}`);
      // Un aperçu des premières lignes du retour, comme Claude Code : on voit ce que l'outil a répondu sans tout dérouler.
      const facts = !e.isError && ['fact', 'explain', 'ask'].includes(e.name) ? parseFacts(e.text, e.name) : [];
      if (facts.length) {
        for (const f of facts.slice(0, 4)) this.emit(`    ${proofLine(this.t, f)}`);
        if (facts.length > 4) this.emit(`     ${this.t.faint(`… +${facts.length - 4} fait${facts.length - 4 > 1 ? 's' : ''} (/preuves)`)}`);
      } else if (!e.isError) {
        const rows = e.text.split('\n').map((l) => l.trim()).filter(Boolean);
        for (const l of rows.slice(0, 3)) this.emit(`     ${this.t.mute(clip(l, 100))}`);
        if (rows.length > 3) this.emit(`     ${this.t.faint(`… +${rows.length - 3} ligne${rows.length - 3 > 1 ? 's' : ''}`)}`);
      }
    } else if (e.t === 'usage') { this.tokens.in += e.turn.input + e.turn.cacheRead + e.turn.cacheWrite; this.tokens.out += e.turn.output; this.lastIn = e.turn.input + e.turn.cacheRead + e.turn.cacheWrite; }
    else if (e.t === 'end') {
      this.flushText(true); this.block = false; this.code = false;
      this.stop();
      const took = dur(this.now() - this.since);
      if (e.reason === 'done') {
        const use = this.win && this.lastIn ? contextUse(this.lastIn, this.win) : 0;
        const bits = [took, this.tokens.in || this.tokens.out ? `${fmt(this.tokens.in)} ↑ ${fmt(this.tokens.out)} ↓` : '', this.tools ? `${this.tools} outil${this.tools > 1 ? 's' : ''}` : '', use ? `mémoire ${pct(use)}` : '', this.cost ? dollars(this.cost) : ''].filter(Boolean);
        this.emit(this.t.faint(`◆ ${bits.join(' · ')}`));
        if (use >= 0.8) this.emit(`${this.t.amber('◆')} ${this.t.amber(`Mémoire du modèle à ${pct(use)}`)} ${this.t.mute('· /compact la résume, /nouveau repart de zéro')}`);
      }
      else if (e.reason === 'stopped') this.emit(`  ${this.t.faint('⎿')} ${this.t.mute('Interrompu')}`);
      else {
        const lim = e.reason === 'error' ? classify(e.detail) : null;
        if (!lim) this.emit(`${this.t.amber('✗')} ${this.t.amber(e.detail)}`);
        else {
          const when = lim.resetsAt ? `Reprise ${resetText(lim.resetsAt, this.now())}.` : lim.resetsText ? `Reprise : ${lim.resetsText}.` : '';
          this.emit(`${this.t.amber('◆')} ${this.t.amber(lim.title)}`);
          if (when) this.emit(`  ${this.t.faint('⎿')} ${this.t.soft(when)}`);
          this.emit(`  ${this.t.faint('⎿')} ${this.t.mute(lim.hint)}`);
          this.emit(`  ${this.t.faint('⎿')} ${this.t.faint(clip(e.detail.replace(/\s+/g, ' '), 120))}`);
        }
      }
    }
  }
}
