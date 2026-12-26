# Politique de confidentialité

[English below](#english) · Version du 26 décembre 2026

Vaultimate n'a pas de compte et n'envoie aucune statistique. Krox Labs ne reçoit ni tes notes, ni tes fichiers, ni tes réglages.

## Ce qui reste sur ton PC
- Tes notes et tes projets, là où ils sont déjà.
- Les réglages, tâches et méthodes d'un projet : dossier `.vaultimate` de ce projet.
- Les réglages communs, la mémoire et tes outils : dossier `.vaultimate` de ton dossier personnel, et dossier de données de l'application.
- Tes clés d'IA, chiffrées par Windows pour ton utilisateur.
- La transcription et la lecture de texte à l'image, faites par des programmes livrés avec l'application.

Désinstaller l'application ne supprime pas les dossiers `.vaultimate`. Tu peux les effacer toi-même.

## Les connexions possibles
| Quand | Vers | Ce qui part |
|---|---|---|
| Au démarrage, toutes les six heures et au retour d'Internet | GitHub | Une demande de la dernière version. GitHub voit ton adresse IP. Pas de réglage pour l'arrêter aujourd'hui |
| Si tu acceptes une mise à jour | GitHub | Le téléchargement |
| Si tu branches Claude, Codex ou une autre IA | L'éditeur de cette IA | Ce que tu écris, et ce que l'IA lit avec les outils de Vaultimate : notes, code, images selon ta demande et ses droits |
| Si tu ajoutes une clé | Le service choisi : Anthropic, OpenAI, Google, Mistral, DeepSeek, xAI, OpenRouter, ou l'adresse que tu donnes | La conversation et ce que l'IA lit |
| Si tu connectes TikTok | TikTok | La vidéo et le texte que tu publies |
| Si tu ajoutes un outil ou un serveur | L'adresse de ce service | Ce que l'outil reçoit |
| Si tu acceptes un ajout du Studio, ou demandes la copie d'un dépôt | Le site indiqué | Le téléchargement |
| Si tu cliques sur un lien | Le site du lien | Ouvert dans ton navigateur |
| Pendant l'installation, si Windows n'a pas WebView2 | Microsoft | Le téléchargement de ce composant |

Une fois reçues par un service, tes données suivent les règles de ce service. Lis sa politique avant de lui confier des informations sensibles ou celles d'autres personnes.

Les IA branchées parlent à Vaultimate par une adresse locale (`127.0.0.1`), qui n'est pas joignable depuis un autre appareil.

## Ce que l'application change ailleurs
« Tout brancher » et les écrans de connexion ajoutent Vaultimate dans les réglages de Claude ou de Codex, quand tu le demandes. L'installeur ajoute la commande `vaultimate` à ton utilisateur, et la retire à la désinstallation.

## English
Vaultimate has no account and sends no telemetry. Krox Labs receives none of your notes, files or settings.

Everything is stored on your PC: in the `.vaultimate` folder of each project, the `.vaultimate` folder of your home directory, and the application's data folder. API keys are encrypted by Windows for your user. Uninstalling does not delete the `.vaultimate` folders.

The application connects to other systems only in these cases:
- **GitHub**, at startup, every six hours and when the connection comes back, to look for a new version. GitHub sees your IP address. There is no setting to turn this off yet. The update itself is downloaded only if you accept it.
- **The AI you connect** (for example Claude or Codex) or **the service whose key you add** (Anthropic, OpenAI, Google, Mistral, DeepSeek, xAI, OpenRouter, or an address you enter): your messages and whatever the assistant reads through Vaultimate's tools.
- **TikTok**, if you connect it: the video and text you publish.
- **Tools and servers you add**, Studio add-ons you accept, repositories you ask to copy, links you click.
- **Microsoft**, during installation, if the WebView2 component is missing.

Those services apply their own privacy policies.
