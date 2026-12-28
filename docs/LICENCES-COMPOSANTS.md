# Licences des composants livrés avec Vaultimate

Règle : aucun programme, modèle ou média n'est livré sans licence claire consignée ici (code, modèles, pistes). **Statut « à confirmer »** = licence connue de mémoire, pas relue dans le dépôt d'origine pendant ce travail (hors ligne) : à vérifier avant toute diffusion.

| Composant | Rôle | Licence | Source | Statut |
|---|---|---|---|---|
| ffmpeg / ffprobe 7.1.1 (build GPL, sans x264 ni nonfree ; décision du 19/12 : eq, perspective et cropdetect n'existent pas en LGPL) | montage, export | GPL 2+ (programme séparé ; sources livrées) | https://ffmpeg.org/releases/ | vérifié par `scripts/check-ffmpeg-lgpl.sh` ; textes dans `ffmpeg-licence/` |
| dav1d (décodeur AV1, lié à ffmpeg sous Windows) | lecture des vidéos AV1 | BSD 2 clauses | https://code.videolan.org/videolan/dav1d | texte copié dans `ffmpeg-licence/dav1d/` |
| Tesseract 5.5.6 + eng/fra (`tessdata_fast`) | lecture du texte à l'écran | Apache 2.0 | https://github.com/tesseract-ocr, compilé par `scripts/build-tesseract-windows.sh` | licences copiées dans `tesseract-licences/` |
| Leptonica 1.87.0, libpng 1.6.59, zlib (liés à Tesseract) | lecture des images PNG | BSD 2 clauses, libpng, zlib | dépôts officiels | textes copiés dans `tesseract-licences/` |
| Démarrage de gcc et winpthreads (liés à ffmpeg, Tesseract, whisper) | exécution sous Windows | GPL 3 avec exception d'exécution ; MIT | MSYS2 | textes copiés à côté de chaque programme |
| Node.js 22 (dans `vaultimate.exe`) | commande `vaultimate` | MIT et licences de ses composants | https://github.com/nodejs/node | `licenses/NODE-LICENSE.txt` |
| Crates Rust | l'application | permissives et MPL 2.0 | crates.io | `licenses/RUST-CRATES.txt`, refait par `scripts/crates-licences.mjs` |
| whisper.cpp v1.9.6 | transcription locale | MIT | https://github.com/ggml-org/whisper.cpp | licence du dépôt copiée dans `whisper-licences/` |
| Modèles Whisper `ggml-*.bin` (OpenAI Whisper, conversion ggml) | transcription locale | MIT (poids publiés par OpenAI) | https://huggingface.co/ggerganov/whisper.cpp | licence MIT affichée par le dépôt ; livré : `ggml-small-q5_1.bin` |
| Détecteur de voix Silero v6.2.0 (`silero-vad.bin`, 0,9 Mo) et son programme `whisper-vad-speech-segments.exe` | retirer les mots inventés dans un silence | MIT (Silero) ; MIT (whisper.cpp) | https://github.com/snakers4/silero-vad ; modèle converti fourni dans le dépôt de whisper.cpp v1.9.6 | licence copiée dans `whisper-licences/` |

## Transcription locale (lot 3)

- **Programme** : `whisper-cli.exe`, sans DLL, dans `whisper/` à côté de l'exécutable (`tauri.installateur.conf.json`), compilé par `scripts/bundle-whisper-windows.sh`.
- **Modèle** : un fichier `ggml-*.bin` dans `whisper/` (livré) ou `packs/whisper/` du dossier du Studio. Préférence : large > medium > small > base > tiny. Conseil : `ggml-small` (environ 470 Mo ; versions quantifiées plus petites), `ggml-base` (environ 140 Mo) en repli.
- L'app ne télécharge jamais de modèle. Sans programme ou modèle, `video_transcribe` le dit et l'IA transcrit à la place (`audio_inspect`).

## Voix off locale (lot 5)

- **Voix** : celles que Windows fournit déjà (SAPI, par exemple Microsoft Hortense en français). Vaultimate ne les redistribue pas et n'en télécharge aucune ; la licence est celle de Windows. Le fichier produit (`sons/voix/*.wav`) est du son de synthèse que l'utilisateur peut publier comme tout son qu'il produit avec sa machine ; en cas de doute sur un usage commercial, vérifier les conditions de la voix installée.
- Limite : qualité de synthèse de base. Kokoro ou Piper (voix neuronales) demanderaient un moteur ONNX et un modèle à licence relue : non fait.
- Windows seulement (PowerShell et `System.Speech`).

## Musique (lot 6)

- **Musique synthétisée** par Vaultimate (`musique.rs`, outil `music_make`) : calculée note par note, sans échantillon ni piste de tiers. Aucune licence à consigner ; le résultat appartient à l'utilisateur.
- **Aucune piste libre de droits n'est livrée** : choix délibéré (licences douteuses évitées, comme demandé).
- Limite : sons de synthèse simples ; la qualité musicale n'a pas été écoutée par une personne, seulement mesurée (durée, niveau, format).

## Couvertures et réseaux (lot 8)

- Aucune police ni image livrée : la couverture est dessinée avec la police système (Segoe UI) sur une image de l'utilisateur.
- Zones de sécurité et durées maximales de TikTok, Shorts et Reels : repères usuels de créateurs, **non lus à la source officielle** ; à reconfirmer.

## Lot 7 — personnages 2D

Aucun fichier image, modèle ni police n'est livré : les personnages, poses, expressions et décors sont dessinés par le code (`app/src/charArt.ts`, canevas 2D), la bouche suit l'enveloppe de volume de la voix (`charclip.rs`). Rien à créditer. Limites : style dessin animé simple, rendu **jamais regardé par un humain** à ce jour (seulement testé par appels de dessin et assemblage ffmpeg réel).
