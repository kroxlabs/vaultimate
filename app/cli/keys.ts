/** Les touches : traduit ce que le terminal envoie (octets, séquences d'échappement, texte collé) en événements lisibles. Pur. */
export interface Key { name: string; sequence: string; ctrl?: boolean; meta?: boolean; shift?: boolean; /** Pour `paste` : le texte collé, retours à la ligne ramenés à « \n ». */ text?: string }

const CSI_FINAL: Record<string, string> = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', Z: 'tab' };
const CSI_TILDE: Record<string, string> = { '1': 'home', '7': 'home', '4': 'end', '8': 'end', '3': 'delete', '5': 'pageup', '6': 'pagedown', '2': 'insert' };
const PASTE_ON = '\x1b[200~';
const PASTE_OFF = '\x1b[201~';

/** Un décodeur à mémoire : une séquence coupée entre deux morceaux est reprise au suivant, un collage est rendu en un seul événement. */
export function createDecoder(): (chunk: string) => Key[] {
  let buf = '';
  let paste: string | null = null;
  return (chunk: string): Key[] => {
    buf += chunk;
    const out: Key[] = [];
    for (;;) {
      if (paste !== null) {
        const i = buf.indexOf(PASTE_OFF);
        if (i < 0) { paste += buf; buf = ''; break; }
        paste += buf.slice(0, i); buf = buf.slice(i + PASTE_OFF.length);
        out.push({ name: 'paste', sequence: '', text: paste.replace(/\r\n?/g, '\n') });
        paste = null; continue;
      }
      if (!buf) break;
      if (buf.startsWith(PASTE_ON)) { paste = ''; buf = buf.slice(PASTE_ON.length); continue; }
      if (buf[0] === '\x1b') {
        if (buf.length === 1) { out.push({ name: 'escape', sequence: '\x1b' }); buf = ''; break; }
        const m = /^\x1b\[([0-9;]*)([A-Za-z~])/.exec(buf);
        if (m) {
          const [seq, params, fin] = m;
          const mod = Number((params.split(';')[1] ?? '1')) - 1;
          const flags = { shift: !!(mod & 1), meta: !!(mod & 2), ctrl: !!(mod & 4) };
          let name = fin === '~' ? CSI_TILDE[params.split(';')[0]] : CSI_FINAL[fin];
          // Maj+Entrée, tel que l'envoient les terminaux qui le savent (kitty, modifyOtherKeys).
          if (fin === 'u' && params.split(';')[0] === '13') name = flags.shift || flags.meta || flags.ctrl ? 'newline' : 'return';
          if (name) out.push({ name, sequence: seq, ...(flags.shift || fin === 'Z' ? { shift: true } : {}), ...(flags.meta ? { meta: true } : {}), ...(flags.ctrl ? { ctrl: true } : {}) });
          buf = buf.slice(seq.length); continue;
        }
        const o = /^\x1bO([A-Za-z])/.exec(buf);
        if (o) { const name = CSI_FINAL[o[1]]; if (name) out.push({ name, sequence: o[0] }); buf = buf.slice(o[0].length); continue; }
        if (buf[1] !== '[' && buf[1] !== 'O') {
          // Alt + une touche (Alt+Entrée donne une nouvelle ligne).
          const ch = buf[1];
          out.push(ch === '\r' || ch === '\n' ? { name: 'newline', sequence: buf.slice(0, 2), meta: true } : { name: ch.toLowerCase(), sequence: buf.slice(0, 2), meta: true });
          buf = buf.slice(2); continue;
        }
        if (buf.length < 16) break; // séquence pas finie : on attend la suite
        buf = buf.slice(1); continue;
      }
      const ch = [...buf][0];
      buf = buf.slice(ch.length);
      out.push(plain(ch));
    }
    return out;
  };
}

function plain(ch: string): Key {
  const c = ch.charCodeAt(0);
  if (ch === '\r') return { name: 'return', sequence: ch };
  if (ch === '\n') return { name: 'newline', sequence: ch, ctrl: true };
  if (ch === '\t') return { name: 'tab', sequence: ch };
  if (ch === '\x7f' || ch === '\b') return { name: 'backspace', sequence: ch };
  if (c > 0 && c < 27) return { name: String.fromCharCode(c + 96), sequence: ch, ctrl: true };
  return { name: ch.toLowerCase(), sequence: ch };
}
