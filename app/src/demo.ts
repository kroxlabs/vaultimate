/** Vault de démonstration : une petite exploitation, avec des valeurs qui se contredisent et des décisions datées. */
export function demoVault(): Map<string, string> {
  const f = new Map<string, string>();
  f.set('Parcelles/Nord.md', `---\ntype: parcelle\n---\n# Nord\n\nSurface : 6,4 ha\nCulture : blé tendre\nRotation : 4 ans\nRécolte 2026 : 134 kg\nStatut : actif\n`);
  f.set('Parcelles/Sud.md', `---\ntype: parcelle\n---\n# Sud\n\nSurface : 3,1 ha\nCulture : orge\nRotation : 3 ans\nRécolte 2026 : 88 kg\nStatut : actif\n`);
  f.set('Parcelles/Est.md', `---\ntype: parcelle\n---\n# Est\n\nSurface : 2,2 ha\nCulture : colza\nRotation : 5 ans\nStatut : suspendu\n`);
  f.set('Bilans/Bilan 2026.md', `---\ntype: bilan\n---\n# Bilan 2026\n\nRécoltes de la saison, en kilos.\n\n| Parcelle | Récolte 2026 |\n|---|---|\n| [[Nord]] | 143 kg |\n| [[Sud]] | 88 kg |\n`);
  f.set('Fournisseurs/Semences Delmas.md', `---\ntype: fournisseur\n---\n# Semences Delmas\n\nContact : Marie Delmas\nDélai : 12 jours\nStatut : actif\n`);
  f.set('Fournisseurs/Agri Sud.md', `---\ntype: fournisseur\n---\n# Agri Sud\n\nContact : Paul Roche\nDélai : 5 jours\nStatut : actif\n`);
  f.set('Décisions/2026-10-02 Rotation Nord.md', `---\ntype: décision\ndate: 2026-10-02\n---\n# Rotation Nord\n\nParcelle : [[Nord]]\nRotation : 5 ans\nDécidé le 02/10/2026 par l'équipe.\n`);
  f.set('Journal/2026-09-18.md', `---\ntype: journal\n---\n# 18 septembre 2026\n\nRécolte du blé sur Nord : 134 kilos pesés ce soir.\nSemis du colza sur Est le 12/09/2026.\n`);
  f.set('Journal/2026-09-02.md', `---\ntype: journal\n---\n# 2 septembre 2026\n\nPremière estimation de la récolte de Nord : 143 kilos.\n`);
  f.set('Notes/Matériel.md', `# Matériel\n\nTracteur : John Deere 5075E\nMoissonneuse : en panne, réparation prévue\n`);
  return f;
}
