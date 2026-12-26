# Code signing policy

**Status: not signed yet.** Vaultimate intends to apply to SignPath Foundation. Until the project is accepted, the published installers are not signed with a Windows certificate, and Windows may show a warning. This page will state the date and the first signed version once that changes.

Once the project is accepted, the following applies:

> Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## What is signed
- Only files built from this repository by its public workflow, [`installeur.yml`](.github/workflows/installeur.yml), on machines hosted by GitHub.
- The application (`vaultimate-harness.exe`) and the installer.
- ffmpeg, ffprobe, Tesseract and whisper.cpp are other projects' programs. The workflow builds them from their official sources; they are shipped inside the installer without an individual signature. The `vaultimate` command contains the Node.js program and is not signed individually either.

## Roles
- Committers and reviewers: [members of the Krox Labs organization](https://github.com/orgs/kroxlabs/people)
- Approvers: [owners of the Krox Labs organization](https://github.com/orgs/kroxlabs/people?query=role%3Aowner)

Changes proposed by anyone else are reviewed by a member before they are merged. Every signing request is approved by hand. All members must use multi-factor authentication on GitHub and SignPath.

## Privacy
See the [privacy policy](PRIVACY.md#english). It lists every connection the application can make.

## Updates
In-app updates carry a second, separate signature, checked against the public key in `app/src-tauri/tauri.conf.json`. Its private key is not in this repository and is not used by the workflow.

## En français
**Les installeurs ne sont pas encore signés.** Vaultimate compte demander la signature gratuite de SignPath Foundation. D'ici là, Windows peut afficher un avertissement. Une fois le projet accepté, seuls les fichiers compilés par le workflow public de ce dépôt seront signés, après un accord donné à la main pour chaque version.
