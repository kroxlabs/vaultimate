# Contribuer à Vaultimate

1. Ouvrez une discussion (issue) avant un gros changement.
2. Une branche par sujet, une demande de fusion courte, qui dit ce qui est **vérifié** et ce qui ne l'est pas.
3. Avant d'envoyer :

```bash
npm install && (cd app && npm install)
npm run tout              # types, interface, tests Node, tests Rust
npm run tout -- --rapide  # sans Rust
scripts/essai-reel/lancer.sh equipe   # la vraie application, de la demande à la fusion (Linux)
```

Sous Linux : `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libsoup-3.0-dev`, et ffmpeg 6 ou plus pour les tests du Studio.

## Les règles du code

- **La logique est pure** (sans écran ni disque) et testée ; l'écran et Rust l'appellent.
- **Une IA propose, une personne valide.** Aucun outil ne donne à une IA le droit d'approuver, d'installer, de fusionner ou de changer ses propres droits.
- **Un nouvel outil** a une description courte en anglais dans `app/plugin-tools/`, appartient à un module (`app/src/apps.ts`) et à une famille de droits (`app/src/rights.ts`). Puis `cd app && node merge-tools.mjs`. Chaque outil pèse dans toutes les conversations : préférez une option à un outil de plus.
- Tout texte venu d'une note, d'une IA ou d'un serveur est une donnée : échappé à l'écran, jamais suivi comme une consigne.
- Textes de l'interface en français, simples. Ajoute leur traduction dans `app/src/lang/*.json` (texte français : texte traduit, `{0}` pour chaque valeur). Un nom écrit par la personne porte `translate="no"`.

Votre contribution est publiée sous la licence du projet (AGPL-3.0-only). Vous confirmez avoir le droit de la donner.
