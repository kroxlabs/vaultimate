/** Qui a écrit dans une note, d'après le journal de Vaultimate : seules les écritures passées par l'application sont connues. Pur. */
import type { JournalEntry } from '../../src/core/journal';
export interface Writer { who: string; how: 'proposition' | 'libre' | 'vous'; title: string }
const AI = /^(Proposition|Écriture libre) de (.+?) : /;
/** Dernière écriture appliquée (et non annulée) sur `path`. `journal` va du plus récent au plus ancien. */
export function lastWriter(journal: JournalEntry[], path: string): Writer | null {
  for (const e of journal) {
    if (e.status !== 'applied' && e.status !== 'partial') continue;
    for (const st of e.steps) {
      if (st.state !== 'done' && st.state !== 'conflict') continue;
      const c = st.change as { path?: string; to?: string; title?: string; id?: string };
      if (c.path !== path && c.to !== path) continue;
      const m = AI.exec(c.title ?? '');
      if (m) return { who: m[2].trim() || 'l\'IA', how: m[1] === 'Proposition' ? 'proposition' : 'libre', title: c.title ?? '' };
      return { who: 'Vous', how: 'vous', title: c.title ?? '' };
    }
  }
  return null;
}
export function provenanceText(w: Writer | null): string {
  if (!w) return 'écrit hors de Vaultimate (toi, Obsidian ou un agent direct)';
  return w.how === 'vous' ? 'dernière écriture par toi, via Vaultimate' : w.how === 'proposition' ? `dernière écriture : l'agent ${w.who}, proposition validée par toi` : `dernière écriture : l'agent ${w.who}, en écriture libre`;
}
