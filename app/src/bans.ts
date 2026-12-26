/** Effets que l'humain ne veut pas : écrits dans ses directions artistiques (rien n'est interdit par défaut).
 *  Ne vaut que pour les IA ; à la main, tout reste possible. */
export const BANS = [
  { id: 'rebond', label: 'Texte qui rebondit', re: /rebond|bounce|jaillit/i },
  { id: 'pulsation', label: 'Pulsation', re: /pulse|pulsation/i },
  { id: 'flash', label: 'Flash', re: /flash/i },
  { id: 'secousse', label: 'Secousse', re: /secousse|shake/i },
  { id: 'glitch', label: 'Glitch', re: /glitch/i },
  { id: 'whoosh', label: 'Son « whoosh »', re: /whoosh/i },
] as const;
export type BanId = (typeof BANS)[number]['id'];
const FX_BAN: Record<string, BanId> = { pulse: 'pulsation', flash: 'flash', shake: 'secousse' };

let active: BanId[] = [];
export const activeBans = (): BanId[] => active;
export const isBanned = (id: BanId): boolean => active.includes(id);
export function setBans(ids: unknown): BanId[] {
  const list = Array.isArray(ids) ? ids : [];
  active = BANS.map((b) => b.id).filter((id) => list.includes(id));
  return active;
}
export const banLabel = (id: BanId): string => BANS.find((b) => b.id === id)?.label ?? id;

/** Premier interdit actif trouvé dans un texte (nom, étiquette, chemin de son). */
export const bannedWord = (s: string): BanId | null => BANS.find((b) => active.includes(b.id) && b.re.test(s))?.id ?? null;
/** Refus d'une opération de montage demandée par une IA : effets sur le rythme (`fx`) et entrée « jaillit » (`pop`). */
export function bannedOp(o: Record<string, unknown>): string | null {
  for (const f of Array.isArray(o.fx) ? o.fx : []) { const id = FX_BAN[String(f)]; if (id && isBanned(id)) return refusal(id); }
  if (isBanned('rebond') && (o.in === 'pop' || o.out === 'pop')) return refusal('rebond');
  return null;
}
export const refusal = (id: BanId): string => `refused: the art direction says no "${banLabel(id)}". Use something else.`;
