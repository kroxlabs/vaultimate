/** Le travail lourd, hors du fil de l'interface : construire le registre des faits, et tenir l'index de recherche. */
import { buildRegistry, snapshotRegistry } from '../../src/core/facts/registry';
import { RagEngine } from '../../src/core/rag/engine';
import type { RagAsk, RagReply } from './ragClient';

const post = (m: unknown): void => (self as unknown as Worker).postMessage(m);
const engines = new Map<string, RagEngine>();
self.onmessage = (ev: MessageEvent<{ id: number; files: [string, string][] } | RagAsk>) => {
  const m = ev.data;
  if ('rag' in m) {
    const engine = engines.get(m.rag) ?? new RagEngine();
    engines.set(m.rag, engine);
    engine.update(m.changes);
    void engine.search(m.query).then((result) => post({ id: m.id, result } satisfies RagReply), (e) => post({ id: m.id, error: String(e) } satisfies RagReply));
    return;
  }
  try {
    const reg = buildRegistry(m.files);
    post({ id: m.id, snap: snapshotRegistry(reg, 'w') });
  } catch (e) { post({ id: m.id, error: String(e) }); }
};
