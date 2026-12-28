/** Vue en direct : un mur d'écrans dessiné sur un canvas, alimenté par les vraies données de l'espace.
 *  Noir, blanc et gris ; l'orange ne montre qu'un problème. Rien n'est inventé : pas de donnée, pas de point. */
import { locale } from './i18n';
export interface MurData {
  kpis: { label: string; n: number; alert?: boolean }[];
  /** Une valeur écrite : d'où elle vient (dossier), son rang, et si elle contredit une autre. */
  values: { from: string; to: string; alert: boolean }[];
  targets: string[];
  /** Événements par minute, le plus ancien d'abord. */
  series: number[];
  journal: { t: number; text: string; alert: boolean }[];
  /** Valeurs datées : une ligne par dossier, une colonne par mois (les 12 derniers écrits). */
  matrix: { rows: string[]; cols: string[]; v: number[][]; alert: boolean[][] };
  /** Les choses les plus documentées. */
  top: { label: string; n: number; alert: boolean }[];
  /** Exemples réels « chose · valeur » qui voyagent le long des lignes. */
  tags: { text: string; from: string; to: string; alert: boolean }[];
  fromTitle: string;
}

const MAX_LINES = 700;
const GAP = 12;
type Box = [number, number, number, number];
interface Path { p: number[]; alert: boolean; seed: number }

const bez = (p: number[], u: number): [number, number] => {
  const v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
  return [a * p[0]! + b * p[2]! + c * p[4]! + d * p[6]!, a * p[1]! + b * p[3]! + c * p[5]! + d * p[7]!];
};
/** Pseudo-hasard stable : le même point reste au même endroit d'un dessin à l'autre. */
const rnd = (i: number): number => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };

export class Mur {
  readonly element = document.createElement('div');
  private canvas = document.createElement('canvas');
  private back = document.createElement('canvas');
  private data: MurData | null = null;
  private paths: Path[] = [];
  private raf = 0;
  private born = 0;
  private w = 0;
  private h = 0;
  private c = { ink: '#f4f4f5', soft: '#8a8a93', line: 'rgba(255,255,255,.1)', alert: '#e8912d', bg: '#0b0b0e' };

  constructor() {
    this.element.className = 'mur';
    this.canvas.setAttribute('role', 'img');
    this.element.append(this.canvas);
    new ResizeObserver(() => this.layout()).observe(this.element);
  }

  mount(slot: HTMLElement, data: MurData): void {
    const fresh = !this.data;
    this.data = data;
    slot.append(this.element);
    this.canvas.setAttribute('aria-label', `Vue en direct : ${data.kpis.map((k) => `${k.n} ${k.label.toLowerCase()}`).join(', ')}`);
    if (fresh) this.born = performance.now();
    this.layout();
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number): void => {
    if (!this.element.isConnected) { this.raf = 0; return; }
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.paint(still ? 0 : now / 1000, still ? 1 : Math.min(1, (now - this.born) / 900));
    this.raf = still ? 0 : requestAnimationFrame(this.frame);
  };

  private nodes: { x: number; y: number; label: string; n: number; bad: boolean; side: -1 | 1 }[] = [];
  private tagPaths: { p: number[]; text: string; alert: boolean }[] = [];

  private boxes(): { kpi: Box; flux: Box; cloud: Box; mat: Box; top: Box; act: Box; log: Box } {
    const w = this.w, narrow = w < 640;
    const kpiH = narrow ? Math.ceil((this.data?.kpis.length ?? 4) / 2) * 92 - GAP : 104, fluxH = 380, H = 300, half = narrow ? w : (w - GAP) / 2;
    const right = narrow ? 0 : half + GAP;
    const y1 = kpiH + GAP, y2 = y1 + fluxH + GAP;
    const m = narrow ? y2 + H + GAP : y2, y3 = m + H + GAP, a = narrow ? y3 + H + GAP : y3, y4 = a + H + GAP;
    return { kpi: [0, 0, w, kpiH], flux: [0, y1, w, fluxH], cloud: [0, y2, half, H], mat: [right, m, half, H], top: [0, y3, half, H], act: [right, a, half, H], log: [0, y4, w, 210] };
  }

  /** Taille, couleurs du thème, et le fond fixe (cadres et lignes) dessiné une seule fois. */
  private layout(): void {
    const d = this.data, w = this.element.clientWidth;
    if (!d || !w) return;
    const css = getComputedStyle(this.element), v = (n: string, f: string): string => css.getPropertyValue(n).trim() || f;
    this.c = { ink: v('--ink', this.c.ink), soft: v('--soft', this.c.soft), line: v('--line', this.c.line), alert: v('--amber', this.c.alert), bg: v('--bg', this.c.bg) };
    this.w = w;
    const b = this.boxes();
    this.h = b.log[1] + b.log[3];
    const k = window.devicePixelRatio || 1;
    for (const cv of [this.canvas, this.back]) { cv.width = Math.round(w * k); cv.height = Math.round(this.h * k); }
    this.canvas.style.height = `${this.h}px`;
    const x = this.back.getContext('2d')!;
    x.setTransform(k, 0, 0, k, 0, 0);
    for (const box of [b.flux, b.cloud, b.mat, b.top, b.act, b.log]) this.frameBox(x, box);
    this.title(x, b.flux, 'D’où viennent tes valeurs', d.fromTitle);
    this.title(x, b.mat, 'Quand elles ont été écrites', d.matrix.cols.length ? `${d.matrix.cols[0]} → ${d.matrix.cols[d.matrix.cols.length - 1]}` : '');
    this.title(x, b.top, 'Ce qui est le plus documenté', 'valeurs écrites');
    this.title(x, b.cloud, 'Chaque point est une valeur écrite', '');
    this.title(x, b.act, 'Activité des IA', '30 dernières minutes');
    this.title(x, b.log, 'En direct', '');

    const [fx, fy, fw, fh] = b.flux;
    const count = new Map<string, number>();
    for (const val of d.values) count.set(val.from, (count.get(val.from) ?? 0) + 1);
    const froms = [...count].sort((p, q) => q[1] - p[1]).slice(0, 8).map(([f]) => f);
    const pad = fw < 560 ? 128 : 150, top = fy + 44, height = fh - 58;
    const at = (i: number, n: number): number => top + ((i + 0.5) * height) / Math.max(1, n);
    const step = Math.max(1, d.values.length / MAX_LINES);
    this.paths = [];
    const picked = d.values.filter((val, i) => val.alert || Math.floor(i / step) !== Math.floor((i - 1) / step));
    for (const [i, val] of picked.entries()) {
      const a = froms.indexOf(val.from), z = d.targets.indexOf(val.to);
      if (a < 0 || z < 0) continue;
      const x0 = fx + pad, x1 = fx + fw - pad, y0 = at(a, froms.length) + (rnd(i) - 0.5) * 18, y1 = at(z, d.targets.length) + (rnd(i + 9) - 0.5) * 18;
      this.paths.push({ p: [x0, y0, x0 + (x1 - x0) * 0.45, y0, x0 + (x1 - x0) * 0.55, y1, x1, y1], alert: val.alert, seed: rnd(i + 3) });
    }
    const alpha = Math.max(0.05, Math.min(0.5, 24 / Math.max(1, this.paths.length)));
    for (const q of [...this.paths].sort((p, r) => Number(p.alert) - Number(r.alert))) {
      x.beginPath(); x.moveTo(q.p[0]!, q.p[1]!); x.bezierCurveTo(q.p[2]!, q.p[3]!, q.p[4]!, q.p[5]!, q.p[6]!, q.p[7]!);
      x.strokeStyle = q.alert ? this.c.alert : this.c.ink; x.globalAlpha = q.alert ? 0.6 : alpha; x.lineWidth = q.alert ? 1.4 : 1; x.stroke();
    }
    x.globalAlpha = 1;
    const bad = (side: 'from' | 'to', label: string): boolean => d.values.some((v) => v.alert && v[side] === label);
    this.nodes = [
      ...froms.map((f, i) => ({ x: fx + 14, y: at(i, froms.length), label: f, n: count.get(f) ?? 0, bad: bad('from', f), side: -1 as const })),
      ...d.targets.map((t, i) => ({ x: fx + fw - pad + 6, y: at(i, d.targets.length), label: t, n: d.values.filter((v) => v.to === t).length, bad: bad('to', t), side: 1 as const })),
    ];
    this.tagPaths = [];
    for (const g of d.tags) {
      const i = froms.indexOf(g.from), j = d.targets.indexOf(g.to);
      if (i < 0 || j < 0) continue;
      const x0 = fx + pad, x1 = fx + fw - pad, y0 = at(i, froms.length), y1 = at(j, d.targets.length);
      this.tagPaths.push({ p: [x0, y0, x0 + (x1 - x0) * 0.45, y0, x0 + (x1 - x0) * 0.55, y1, x1, y1], text: g.text, alert: g.alert });
    }
    x.textBaseline = 'middle'; x.textAlign = 'left';
    for (const node of this.nodes) {
      const nw = pad - 20, nh = 26;
      x.beginPath(); x.roundRect(node.x, node.y - nh / 2, nw, nh, 7); x.fillStyle = this.c.bg; x.fill();
      x.strokeStyle = node.bad ? this.c.alert : this.c.line; x.stroke();
      x.font = '400 11px "VA Mono", monospace'; x.fillStyle = this.c.soft; x.textAlign = 'right';
      const num = node.n.toLocaleString(locale()); x.fillText(num, node.x + nw - 8, node.y);
      x.font = '500 12px "VA Sans", sans-serif'; x.fillStyle = node.bad ? this.c.alert : this.c.ink; x.textAlign = 'left';
      x.fillText(this.clip(x, node.label, nw - x.measureText(num).width - 26), node.x + 9, node.y);
    }
  }

  private clip(x: CanvasRenderingContext2D, s: string, max: number): string {
    let t = s;
    while (t.length > 1 && x.measureText(t).width > max) t = t.slice(0, -2) + '…';
    return t;
  }

  private frameBox(x: CanvasRenderingContext2D, [bx, by, bw, bh]: Box): void {
    x.beginPath(); x.roundRect(bx + 0.5, by + 0.5, bw - 1, bh - 1, 14); x.strokeStyle = this.c.line; x.lineWidth = 1; x.stroke();
  }
  private title(x: CanvasRenderingContext2D, [bx, by, bw]: Box, left: string, right: string): void {
    x.textBaseline = 'alphabetic'; x.textAlign = 'left'; x.fillStyle = this.c.ink; x.font = '600 13px "VA Sans", sans-serif'; x.fillText(left, bx + 16, by + 26);
    if (right) { x.textAlign = 'right'; x.fillStyle = this.c.soft; x.font = '400 11px "VA Mono", monospace'; x.fillText(right, bx + bw - 16, by + 26); }
  }

  private paint(t: number, born: number): void {
    const d = this.data, x = this.canvas.getContext('2d')!;
    if (!d || !this.w) return;
    const k = window.devicePixelRatio || 1, ease = 1 - (1 - born) ** 3, b = this.boxes();
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, this.canvas.width, this.canvas.height);
    x.globalAlpha = ease; x.drawImage(this.back, 0, 0); x.globalAlpha = 1;
    x.setTransform(k, 0, 0, k, 0, 0);

    const [, , kw] = b.kpi, cols = this.w < 640 ? 2 : d.kpis.length, cw = (kw - GAP * (cols - 1)) / cols;
    d.kpis.forEach((item, i) => {
      const box: Box = [(i % cols) * (cw + GAP), Math.floor(i / cols) * 92, cw, this.w < 640 ? 92 - GAP : 104];
      this.frameBox(x, box);
      x.textAlign = 'left'; x.textBaseline = 'alphabetic';
      x.fillStyle = item.alert ? this.c.alert : this.c.ink; x.font = `600 ${this.w < 560 ? 26 : 34}px "VA Sans", sans-serif`;
      x.fillText(Math.round(item.n * ease).toLocaleString(locale()), box[0] + 16, box[1] + (this.w < 560 ? 38 : 50));
      x.fillStyle = this.c.soft; x.font = '400 12px "VA Sans", sans-serif'; x.fillText(item.label, box[0] + 16, box[1] + (this.w < 560 ? 62 : 74));
      // Sous le chiffre, la répartition des valeurs par dossier, en petites barres.
      const parts = this.data!.matrix.v.map((r) => r.reduce((p, q) => p + q, 0)), top = Math.max(1, ...parts);
      if (cw > 190) parts.slice(0, 10).forEach((v, j) => {
        const hh = 3 + (v / top) * 18 * ease * (0.85 + 0.15 * Math.sin(t * 2 + i + j));
        x.globalAlpha = 0.22; x.fillStyle = item.alert ? this.c.alert : this.c.ink; x.fillRect(box[0] + box[2] - 16 - (10 - j) * 6, box[1] + 36 - hh, 4, hh);
      });
      x.globalAlpha = 1;
    });

    // Une lumière parcourt les lignes.
    const movers = this.paths.filter((q, i) => q.alert || i % Math.max(1, Math.floor(this.paths.length / 140)) === 0);
    for (const q of movers) {
      const u = (t * (0.12 + q.seed * 0.1) + q.seed) % 1;
      for (let j = 0; j < 5; j++) {
        const [px, py] = bez(q.p, Math.max(0, u - j * 0.012));
        x.globalAlpha = (1 - j / 5) * 0.9 * ease; x.fillStyle = q.alert ? this.c.alert : this.c.ink; x.fillRect(px - 1.2, py - 1.2, 2.4, 2.4);
      }
    }

    // Une à une, des valeurs réelles voyagent le long de leur ligne.
    if (this.tagPaths.length && t) {
      for (let lane = 0; lane < Math.min(this.w < 640 ? 1 : 2, this.tagPaths.length); lane++) {
        const beat = t / 5 + lane / 2, turn = Math.floor(beat), u = beat - turn;
        const tag = this.tagPaths[(turn * 3 + lane) % this.tagPaths.length]!;
        const [px, py] = bez(tag.p, 0.08 + u * 0.84);
        x.font = '400 11px "VA Mono", monospace';
        const text = this.clip(x, tag.text, 150), tw = x.measureText(text).width + 16;
        x.globalAlpha = Math.min(1, Math.min(u, 1 - u) * 6) * ease;
        x.beginPath(); x.roundRect(px - tw / 2, py - 11, tw, 22, 6); x.fillStyle = this.c.bg; x.fill(); x.strokeStyle = tag.alert ? this.c.alert : this.c.ink; x.stroke();
        x.fillStyle = tag.alert ? this.c.alert : this.c.ink; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, px, py + 0.5);
      }
      x.globalAlpha = 1;
    }

    // La matrice : plus la case est claire, plus on a écrit ce mois-là ; orange quand une valeur s'y contredit.
    const [mx, my, mw, mh] = b.mat, m = d.matrix;
    if (!m.cols.length) this.empty(x, b.mat, 'Date tes notes pour voir leur rythme.');
    else {
      const left = 96, cellW = (mw - left - 16) / m.cols.length, cellH = Math.min(30, (mh - 70) / Math.max(1, m.rows.length));
      const max = Math.max(1, ...m.v.flat()), scan = (t * 2) % (m.cols.length + 4);
      m.rows.forEach((row, i) => {
        const y = my + 42 + i * cellH;
        x.globalAlpha = ease; x.font = '400 11px "VA Sans", sans-serif'; x.fillStyle = this.c.soft; x.textAlign = 'right'; x.textBaseline = 'middle';
        x.fillText(this.clip(x, row, left - 26), mx + left - 8, y + cellH / 2);
        m.cols.forEach((_, j) => {
          const v = m.v[i]![j]!, warm = m.alert[i]![j]!, seen = born * (m.cols.length + 2) - j;
          x.globalAlpha = Math.max(0, Math.min(1, seen)) * (warm ? 0.95 : v ? 0.16 + 0.74 * (v / max) : 0.05) + (Math.abs(scan - j) < 0.5 && v ? 0.1 : 0);
          x.fillStyle = warm ? this.c.alert : this.c.ink;
          x.beginPath(); x.roundRect(mx + left + j * cellW + 1.5, y + 1.5, cellW - 3, cellH - 3, 3); x.fill();
        });
      });
      x.globalAlpha = 1;
    }

    const [tx, ty, tw0] = b.top, most = Math.max(1, ...d.top.map((r) => r.n));
    d.top.slice(0, 8).forEach((r, i) => {
      const y = ty + 52 + i * 30, label = tw0 * 0.42;
      x.globalAlpha = ease; x.font = '500 12px "VA Sans", sans-serif'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillStyle = r.alert ? this.c.alert : this.c.ink;
      x.fillText(this.clip(x, r.label, label - 8), tx + 16, y);
      const room = tw0 - label - 70, len = room * (r.n / most) * Math.max(0, Math.min(1, born * 1.6 - i * 0.07));
      x.globalAlpha = 0.12 * ease; x.fillRect(tx + 16 + label, y - 3, room, 6);
      x.globalAlpha = 0.85 * ease; x.fillRect(tx + 16 + label, y - 3, len, 6);
      x.globalAlpha = ease; x.fillStyle = this.c.soft; x.font = '400 11px "VA Mono", monospace'; x.textAlign = 'right'; x.fillText(r.n.toLocaleString(locale()), tx + tw0 - 16, y);
    });
    x.globalAlpha = 1;
    if (!d.top.length) this.empty(x, b.top, 'Aucune valeur écrite pour l’instant.');

    // Le nuage : une orbite par rang, une valeur par point ; les valeurs d'un même dossier sont reliées.
    const [cx0, cy0, cw0, ch0] = b.cloud, ox = cx0 + cw0 / 2, oy = cy0 + ch0 / 2 + 12, R = Math.min(cw0, ch0) * 0.4, tilt = 0.95;
    const orbit = (ring: number): number => R * (0.42 + ring * 0.19);
    x.strokeStyle = this.c.ink; x.lineWidth = 1;
    d.targets.forEach((_, ring) => { x.globalAlpha = 0.1 * ease; x.beginPath(); x.ellipse(ox, oy, orbit(ring), orbit(ring) * Math.sin(tilt), 0, 0, Math.PI * 2); x.stroke(); });
    const n = Math.min(1400, d.values.length), skip = Math.max(1, d.values.length / Math.max(1, n)), last = new Map<string, [number, number]>();
    for (let i = 0; i < n; i++) {
      const val = d.values[Math.floor(i * skip)]!, ring = Math.max(0, d.targets.indexOf(val.to));
      const a = rnd(i) * Math.PI * 2 + t * (0.12 + ring * 0.025), r = orbit(ring) + (rnd(i + 5) - 0.5) * 14;
      const X = Math.cos(a) * r, Z = Math.sin(a) * r, Y = (rnd(i + 8) - 0.5) * 34 + Math.sin(a * 2 + t * 0.6) * 7;
      const y2 = Y * Math.cos(tilt) + Z * Math.sin(tilt), z2 = Z * Math.cos(tilt) - Y * Math.sin(tilt), s = 1 + z2 / (R * 5);
      const px = ox + X * s, py = oy + y2 * s, color = val.alert ? this.c.alert : this.c.ink;
      const near = Math.max(0, Math.min(1, (z2 + R) / (2 * R))), prev = last.get(val.from);
      if (prev && Math.hypot(px - prev[0], py - prev[1]) < R) { x.globalAlpha = 0.18 * ease; x.strokeStyle = color; x.beginPath(); x.moveTo(prev[0], prev[1]); x.lineTo(px, py); x.stroke(); }
      last.set(val.from, [px, py]);
      const size = (val.alert ? 4.6 : 2.8) * s;
      x.fillStyle = color; x.globalAlpha = 0.14 * ease; x.beginPath(); x.arc(px, py, size * 2.2, 0, Math.PI * 2); x.fill();
      x.globalAlpha = (val.alert ? 1 : 0.45 + 0.55 * near) * ease; x.beginPath(); x.arc(px, py, size / 2 + 0.4, 0, Math.PI * 2); x.fill();
    }
    x.globalAlpha = 1;
    if (!n) this.empty(x, b.cloud, 'Aucune valeur écrite pour l’instant.');

    const [ax, ay, aw, ah] = b.act, max = Math.max(1, ...d.series), bw = (aw - 32) / Math.max(1, d.series.length);
    d.series.forEach((v, i) => {
      const hh = v ? Math.max(4, (v / max) * (ah - 90)) * ease : 2;
      x.globalAlpha = v ? 0.55 + 0.45 * (i / d.series.length) : 0.2; x.fillStyle = this.c.ink;
      x.fillRect(ax + 16 + i * bw + 1, ay + ah - 20 - hh, Math.max(1, bw - 3), hh);
    });
    const sweep = (t * 0.25) % 1;
    x.globalAlpha = 0.25 * ease; x.fillStyle = this.c.ink; x.fillRect(ax + 16 + sweep * (aw - 32), ay + 40, 1, ah - 60);
    x.globalAlpha = 1; x.textAlign = 'left'; x.font = '600 26px "VA Sans", sans-serif';
    x.fillText(d.series.reduce((p, q) => p + q, 0).toLocaleString(locale()), ax + 16, ay + 60);

    const [lx, ly, lw, lh] = b.log, rows = d.journal.slice(0, 40), row = 22, room = lh - 44;
    if (!rows.length) { this.empty(x, b.log, 'Dès qu’une IA travaille, ce qu’elle fait défile ici.'); return; }
    const roll = rows.length * row > room ? (t * 12) % (rows.length * row) : 0;
    x.save(); x.beginPath(); x.rect(lx, ly + 36, lw, room); x.clip();
    x.font = '400 12px "VA Mono", monospace'; x.textBaseline = 'middle'; x.textAlign = 'left';
    for (let i = 0; i < rows.length * 2; i++) {
      const y = ly + 48 + i * row - roll;
      if (y < ly + 24 || y > ly + lh + row || (!roll && i >= rows.length)) continue;
      const e = rows[i % rows.length]!;
      x.globalAlpha = ease; x.fillStyle = this.c.soft; x.fillText(new Date(e.t).toLocaleTimeString(locale()), lx + 16, y);
      x.fillStyle = e.alert ? this.c.alert : this.c.ink; x.fillText(e.text.slice(0, Math.floor((lw - 120) / 7.3)), lx + 100, y);
    }
    x.restore(); x.globalAlpha = 1;
  }

  private empty(x: CanvasRenderingContext2D, [bx, by, bw, bh]: Box, text: string): void {
    x.globalAlpha = 1; x.fillStyle = this.c.soft; x.font = '400 12px "VA Sans", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, bx + bw / 2, by + bh / 2);
  }
}
