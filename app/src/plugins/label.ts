/** Coupe un libellé trop long en ajoutant « … » (n caractères au plus, « … » compris). */
export const clipLabel = (s: string, n = 26): string => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
