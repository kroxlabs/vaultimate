# Vaultimate

[English below](#english)

Vaultimate est une application Windows qui donne à tes IA (Claude, ChatGPT avec Codex, ou un modèle par clé) un seul endroit pour travailler avec toi : tes notes, tes projets, ton code et tes vidéos. Tu vois ce qu'elles font, et ce qui compte attend ton accord.

Pas de compte, pas d'abonnement, pas de statistiques envoyées. Tes fichiers restent sur ton PC, sauf ce que les IA que tu branches lisent pour te répondre : voir la [politique de confidentialité](PRIVACY.md).

## Ce que fait l'application
- **Accueil** : ce qui t'attend, ce que font tes IA maintenant, tes créneaux du jour.
- **Planning** : ta journée et ta semaine, avec des heures. Une IA peut proposer un créneau, tu l'acceptes ou non.
- **Méthodes** : la façon de travailler d'une IA, dessinée en blocs. Tu déplaces, relies et corriges ; une étape « Ton accord » arrête l'IA tant que tu n'as pas répondu.
- **Accords** : trois niveaux, « Me demander tout », « Seulement l’important » et « Laisser faire ». Par défaut, seules les actions importantes attendent.
- **Notes** : lecture d'un dossier de notes Markdown (Obsidian ou autre), faits avec leur ligne de preuve, contradictions, corrections proposées et annulables.
- **Studio** : planche des plans d'un film, montage, sous-titres, affiches, musiques calculées, export.
- **Code** : fichiers, branches, schémas, et le travail de plusieurs IA suivi en même temps.

Les IA passent par un serveur local (protocole MCP) qui n'écoute que sur ton PC.

## Installer
Windows 10 ou 11, 64 bits. Télécharge l'installeur dans les [publications](https://github.com/kroxlabs/vaultimate/releases), puis lance-le. Il s'installe pour ton seul utilisateur et se retire depuis les paramètres de Windows.

Si l'installeur n'est pas encore signé, Windows affiche un avertissement. Où en est la signature : [Code signing policy](CODE_SIGNING_POLICY.md).

## Limites à connaître
- Windows seulement. Le code prévoit macOS, mais aucune version n'est publiée ni suivie.
- L'application ne contient pas d'IA de discussion : il te faut Claude, ChatGPT avec Codex, une clé, ou un modèle local. Leurs prix et leurs limites sont ceux de leur éditeur.
- Une IA peut se tromper. Les accords passent par les outils de Vaultimate : si tu donnes à une IA un autre accès à ton PC, Vaultimate ne voit pas ce qu'elle y fait.
- Les outils que tu ajoutes toi-même tournent avec tes droits, sans bac à sable. N'ajoute que ce que tu connais.
- La transcription est faite sur ton PC : elle est lente sur une machine modeste. Lecture de texte à l'image en français et en anglais seulement.
- L'interface existe en français, anglais, espagnol, allemand et portugais (Outils › Langue). Les traductions sont récentes : un texte oublié reste en français.
- Le projet est jeune et tenu par une petite équipe. Garde une sauvegarde de tes notes.

## Compiler
Il faut Node.js 22, Rust (stable) et les outils C++ de Visual Studio.

```bash
npm ci
npm --prefix app ci
npm test                  # tests de l'interface et des outils
npm run check:rust        # tests de la partie Windows
npm run app               # l'application seule, sans installeur
```

L'installeur complet embarque aussi ffmpeg, Tesseract et whisper.cpp, compilés depuis leurs sources : [docs/COMPILER.md](docs/COMPILER.md).

## Licence
[AGPL-3.0](LICENSE). Tu peux utiliser, modifier et redistribuer Vaultimate, y compris contre paiement, à condition de donner le code source de ta version sous la même licence, même si tu la proposes comme service en ligne. Le nom et le logo « Vaultimate » ne sont pas couverts par cette licence.

Composants d'autres auteurs : [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Signaler un problème ou proposer une idée : [CONTRIBUTING.md](CONTRIBUTING.md). Signaler une faille : [SECURITY.md](SECURITY.md).

---

## English

Vaultimate is a Windows application that gives your AI assistants (Claude, ChatGPT through Codex, or any model you have a key for) one place to work with you: your notes, projects, code and videos. You see what they do, and what matters waits for your approval.

No account, no subscription, no telemetry. Your files stay on your PC, except what the assistants you connect read in order to answer you: see the [privacy policy](PRIVACY.md#english).

### What it does
- **Home**: what is waiting for you, what your assistants are doing now, today's time slots.
- **Planning**: your day and week, with hours. An assistant can suggest a slot; you accept it or not.
- **Methods**: how an assistant works, drawn as blocks you can move, link and correct. A "Your approval" step stops it until you answer.
- **Approvals**: three levels. By default only important actions wait for you.
- **Notes**: reads a folder of Markdown notes, extracts facts with the line that proves them, finds contradictions, proposes edits you can undo.
- **Studio**: storyboard, video editing, subtitles, posters, generated music, export.
- **Code**: files, branches, diagrams, and several assistants followed at once.

Assistants talk to a local server (MCP) that only listens on your own machine.

### Install
Windows 10 or 11, 64-bit. Download the installer from the [releases](https://github.com/kroxlabs/vaultimate/releases). It installs for the current user only and is removed from Windows settings. While the installer is unsigned, Windows shows a warning; see the [Code signing policy](CODE_SIGNING_POLICY.md).

### Limits
- Windows only. The interface comes in English, French, Spanish, German and Portuguese (Tools › Language). Translations are new: a missed text stays in French.
- No chat model is included: bring Claude, ChatGPT with Codex, an API key or a local model.
- Assistants make mistakes. Approvals cover Vaultimate's own tools, not any other access you give an assistant to your PC.
- Tools you add yourself run with your own rights, without a sandbox.
- Local transcription is slow on modest hardware. On-screen text reading supports French and English.
- The project is young and maintained by a small team. Keep a backup of your notes.

### Build and license
See the commands above and [docs/COMPILER.md](docs/COMPILER.md). Licensed under [AGPL-3.0](LICENSE): you may use, modify and redistribute it, even for a fee, as long as you provide the source of your version under the same license, including when you offer it as an online service. The "Vaultimate" name and logo are not covered by that license.
