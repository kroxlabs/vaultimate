# Compiler l'installeur complet

Le workflow [`installeur.yml`](../.github/workflows/installeur.yml) fait ces étapes sur une machine de GitHub. Pour les faire sur ton PC :

1. **Programmes livrés à côté.** Dans [MSYS2](https://www.msys2.org), terminal « MINGW64 » :
   ```bash
   pacman -S --needed base-devel git curl tar diffutils make nasm mingw-w64-x86_64-{toolchain,cmake,ninja,zlib,dav1d,pkgconf}
   scripts/build-ffmpeg-lgpl.sh windows sortie/ffmpeg
   scripts/build-tesseract-windows.sh sortie
   scripts/bundle-whisper-windows.sh sortie
   scripts/ranger-binaires.sh sortie
   ```
   `ranger-binaires.sh` les place dans `app/src-tauri/binaries/`, avec leurs licences.
2. **Commande `vaultimate`** : `node scripts/build-cli-exe.mjs`
3. **Installeur** :
   ```bash
   cd app
   npm run build -- --config src-tauri/tauri.installateur.conf.json
   ```
   Ne passe qu'un seul fichier `--config` : avec deux, la liste de programmes du second remplace celle du premier.
4. **Contrôle** : `node scripts/verifier-installeur.mjs` dit ce que l'installeur contient et refuse un oubli.

## Publier une mise à jour
L'application n'accepte qu'une mise à jour signée par la clé privée des mises à jour, gardée hors du dépôt. Signe l'installeur final avec `npx tauri signer sign`, après la signature Windows s'il y en a une, puis prépare `latest.json` :

```bash
node scripts/latest-json.mjs kroxlabs/vaultimate chemin/installeur.exe > latest.json
```

Joins l'installeur et `latest.json` à la publication GitHub, avec l'étiquette `v` suivie du numéro de version.
