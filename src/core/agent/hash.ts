/**
 * Empreinte courte et synchrone d'un texte (64 bits, hexadécimal). Ce n'est pas une protection : elle sert à
 * constater qu'une note a changé depuis sa lecture (`baseHash`). Calculée sur le contenu réel, secrets
 * compris, sans marque d'ordre des octets ; elle ne permet pas de retrouver le texte. Pur.
 */
export function shortHash(text: string): string {
  let h1 = 0x9e3779b9 ^ text.length;
  let h2 = 0x85ebca6b;
  let h3 = 0xc2b2ae35;
  let h4 = 0x27d4eb2f;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return hex(h1 ^ h2 ^ h3) + hex(h4 ^ h1 ^ h2);
}

export const HASH_PATTERN = /^[0-9a-f]{16}$/;
