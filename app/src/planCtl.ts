/** Les gestes du planning : déplacer un créneau, tirer sa fin, poser une tâche, dessiner un créneau vide. Tout existe aussi en boutons et en champs. */
import { hm, HOUR, said, STEP } from './plan';

export interface PlanMoves {
  place(key: string, day: string, begin: string, end: string): void;
  draw(day: string, begin: string, end: string): void;
  select(key: string): void;
  /** Le geste est fini sans rien changer. */
  idle(): void;
}
interface Drag { kind: 'move' | 'end' | 'todo' | 'draw'; key: string; len: number; grab: number; from: number; x: number; y: number; ghost: HTMLElement | null; at: { day: string; begin: number; end: number } | null; label: string; moved: boolean }

export class PlanDrag {
  private drag: Drag | null = null;
  get active(): boolean { return !!this.drag; }
  constructor(root: HTMLElement, private cb: PlanMoves) {
    root.addEventListener('pointerdown', (ev) => this.down(ev));
    window.addEventListener('pointermove', (ev) => this.move(ev));
    window.addEventListener('pointerup', () => this.up(true));
    window.addEventListener('pointercancel', () => this.up(false));
    window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') this.up(false); });
    root.addEventListener('keydown', (ev) => { const b = (ev.target as Element).closest<HTMLElement>('[data-pl-id]'); if (b && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); this.cb.select(b.dataset.plId!); } });
  }
  private minute(col: Element, y: number): number { return (y - col.getBoundingClientRect().top) / HOUR * 60; }
  private down(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    const t = ev.target as Element, base = { x: ev.clientX, y: ev.clientY, ghost: null, at: null, moved: false };
    const todo = t.closest<HTMLElement>('[data-pl-todo]'), b = t.closest<HTMLElement>('[data-pl-id]'), col = t.closest<HTMLElement>('[data-pl-day]');
    if (todo && !t.closest('button')) this.drag = { ...base, kind: 'todo', key: todo.dataset.plTodo!, len: 60, grab: 0, from: 0, label: todo.querySelector('span')?.firstChild?.textContent ?? '' };
    else if (b && col) {
      const from = Number(b.dataset.from), len = Number(b.dataset.to) - from;
      this.drag = { ...base, kind: t.closest('.pl-end') ? 'end' : 'move', key: b.dataset.plId!, len, grab: this.minute(col, ev.clientY) - from, from, label: b.querySelector('b')?.textContent ?? '' };
    } else if (t.closest('button')) return;
    else if (col) this.drag = { ...base, kind: 'draw', key: '', len: 60, grab: 0, from: Math.floor(this.minute(col, ev.clientY) / 30) * 30, label: '', at: { day: col.dataset.plDay!, begin: 0, end: 0 } };
    else return;
    ev.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.();
  }
  private move(ev: PointerEvent): void {
    const d = this.drag; if (!d) return;
    if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 4) return;
    d.moved = true;
    // Près d'un bord, la grille défile sous le geste.
    const box = document.querySelector<HTMLElement>('.pl-scroll'), r = box?.getBoundingClientRect();
    if (box && r && ev.clientX > r.left) { if (ev.clientY < r.top + 30) box.scrollTop -= 12; else if (ev.clientY > r.bottom - 30) box.scrollTop += 12; }
    const under = document.elementsFromPoint(ev.clientX, ev.clientY).map((e) => e.closest<HTMLElement>('[data-pl-day]')).find(Boolean);
    const col = d.kind === 'draw' || d.kind === 'end' ? document.querySelector<HTMLElement>(`[data-pl-day="${d.at?.day ?? this.dayOf(d.key)}"]`) : under;
    if (!col) { if (d.kind === 'todo' || d.kind === 'move') { d.at = null; d.ghost?.remove(); d.ghost = null; } return; }
    const m = this.minute(col, ev.clientY), snap = (x: number): number => Math.round(x / STEP) * STEP;
    let begin = d.from, end: number;
    if (d.kind === 'end') end = Math.max(begin + STEP, snap(m));
    else if (d.kind === 'draw') { const to = snap(m); begin = Math.min(d.from, to); end = Math.max(d.from, to); if (end - begin < STEP) end = begin + STEP; }
    else { begin = Math.max(0, Math.min(1440 - d.len, snap(m - d.grab))); end = begin + d.len; }
    end = Math.min(1440, end); begin = Math.max(0, begin);
    d.at = { day: col.dataset.plDay!, begin, end };
    d.ghost ??= Object.assign(document.createElement('div'), { className: 'pl-b draft drag' });
    if (d.ghost.parentElement !== col) col.append(d.ghost);
    d.ghost.style.cssText = `top:${begin * HOUR / 60}px;height:${(end - begin) * HOUR / 60 - 2}px;left:2px;width:calc(100% - 5px)`;
    const b = document.createElement('b'), h = document.createElement('span'); b.textContent = d.label; h.className = 'pl-h'; h.textContent = `${said(hm(begin))} – ${said(hm(end))}`; d.ghost.replaceChildren(...(d.label ? [b] : []), h);
  }
  private dayOf(key: string): string { return document.querySelector(`[data-pl-id="${CSS.escape(key)}"]`)?.closest<HTMLElement>('[data-pl-day]')?.dataset.plDay ?? ''; }
  private up(keep: boolean): void {
    const d = this.drag; if (!d) return; this.drag = null; d.ghost?.remove();
    if (!keep) { this.cb.idle(); return; }
    if (!d.moved) {
      if (d.kind === 'move' || d.kind === 'end') this.cb.select(d.key);
      else if (d.kind === 'draw' && d.at) this.cb.draw(d.at.day, hm(Math.min(1380, d.from)), hm(Math.min(1380, d.from) + 60));
      else this.cb.idle();
      return;
    }
    if (!d.at) { this.cb.idle(); return; }
    if (d.kind === 'draw') this.cb.draw(d.at.day, hm(d.at.begin), hm(d.at.end)); else this.cb.place(d.key, d.at.day, hm(d.at.begin), hm(d.at.end));
  }
}
