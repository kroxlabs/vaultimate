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

/** Le même exemple en anglais, pour les interfaces qui ne sont pas en français. */
export function demoVaultEn(): Map<string, string> {
  const f = new Map<string, string>();
  f.set('Fields/North.md', `---\ntype: field\n---\n# North\n\nArea: 6.4 ha\nCrop: soft wheat\nRotation: 4 years\nHarvest 2026: 134 kg\nStatus: active\n`);
  f.set('Fields/South.md', `---\ntype: field\n---\n# South\n\nArea: 3.1 ha\nCrop: barley\nRotation: 3 years\nHarvest 2026: 88 kg\nStatus: active\n`);
  f.set('Fields/East.md', `---\ntype: field\n---\n# East\n\nArea: 2.2 ha\nCrop: rapeseed\nRotation: 5 years\nStatus: paused\n`);
  f.set('Reports/Report 2026.md', `---\ntype: report\n---\n# Report 2026\n\nHarvest of the season, in kilos.\n\n| Plot | Harvest 2026 |\n|---|---|\n| [[North]] | 143 kg |\n| [[South]] | 88 kg |\n`);
  f.set('Suppliers/Delmas Seeds.md', `---\ntype: supplier\n---\n# Delmas Seeds\n\nContact: Marie Delmas\nLead time: 12 days\nStatus: active\n`);
  f.set('Suppliers/Agri South.md', `---\ntype: supplier\n---\n# Agri South\n\nContact: Paul Roche\nLead time: 5 days\nStatus: active\n`);
  f.set('Decisions/2026-10-02 North rotation.md', `---\ntype: decision\ndate: 2026-10-02\n---\n# North rotation\n\nField: [[North]]\nRotation: 5 years\nDecided on 2026-10-02 by the team.\n`);
  f.set('Journal/2026-09-18.md', `---\ntype: journal\n---\n# September 18, 2026\n\nWheat harvest on North: 134 kilos weighed tonight.\nRapeseed sown on East on 2026-09-12.\n`);
  f.set('Journal/2026-09-02.md', `---\ntype: journal\n---\n# September 2, 2026\n\nFirst estimate for the North harvest: 143 kilos.\n`);
  f.set('Notes/Equipment.md', `# Equipment\n\nTractor: John Deere 5075E\nHarvester: broken down, repair planned\n`);
  return f;
}
