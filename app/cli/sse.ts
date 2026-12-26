/** Lecture d'un flux d'événements serveur (SSE) : des blocs séparés par une ligne vide, avec « event: » et « data: ». Pur. */
export interface SseEvent { event: string; data: string }

/** Découpe un flux de morceaux (texte ou octets) en événements. Un événement incomplet en fin de flux est ignoré. */
export async function* sseEvents(chunks: AsyncIterable<Uint8Array | string>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder();
  let buf = '';
  let event = '';
  let data: string[] = [];
  const flush = (): SseEvent | null => {
    if (!data.length) { event = ''; return null; }
    const out = { event: event || 'message', data: data.join('\n') };
    event = ''; data = [];
    return out;
  };
  for await (const chunk of chunks) {
    buf += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.search(/\r\n|\n|\r/)) >= 0) {
      const line = buf.slice(0, nl);
      const eol = buf.slice(nl).startsWith('\r\n') ? 2 : 1;
      // Un « \r » seul en bout de morceau peut annoncer un « \r\n » : on attend la suite.
      if (buf[nl] === '\r' && nl + 1 === buf.length) break;
      buf = buf.slice(nl + eol);
      if (line === '') { const e = flush(); if (e) yield e; continue; }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
  }
  const last = flush();
  // Un dernier bloc sans ligne vide finale n'est gardé que si le flux s'est terminé proprement sur une ligne.
  if (last && buf === '') yield last;
}
