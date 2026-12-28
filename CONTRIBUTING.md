# Contribuer à Vaultimate

[English below](#english)

**Le code venu de l'extérieur n'est pas encore accepté.** Les demandes de fusion seront fermées, même bonnes : il manque un accord de contribution relu par un juriste, qui dira clairement à qui appartient quoi. Cette page changera quand il sera prêt.

Ce qui aide dès maintenant :
- signaler un problème dans une discussion (issue), avec la version, ce que vous avez fait et ce qui s'est passé ;
- proposer une idée, ou dire ce qui vous manque ;
- corriger une phrase peu claire de la documentation : indiquez-la dans une discussion.

Une faille de sécurité ne se signale pas en public : voir [SECURITY.md](SECURITY.md).

Vous pouvez bien sûr copier et modifier Vaultimate pour vous, ou publier votre version, selon la [licence](LICENSE).

## Travailler sur votre copie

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

## English

**Outside code is not accepted yet.** Pull requests will be closed, even good ones, until a contributor agreement has been reviewed by a lawyer. Bug reports and ideas are welcome as issues, in English or French. Report security problems privately: see [SECURITY.md](SECURITY.md). You are free to copy, modify and publish your own version under the [licence](LICENSE).
