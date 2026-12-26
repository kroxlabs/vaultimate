# Sécurité · Security

## Signaler une faille
N'ouvre pas de ticket public. Utilise le signalement privé de GitHub : onglet **Security** du dépôt, puis **Report a vulnerability**. Donne la version, les étapes pour reproduire et ce qu'un attaquant pourrait faire. N'envoie ni clé, ni mot de passe, ni notes personnelles.

Le projet est tenu par une petite équipe : aucun délai de réponse n'est garanti. Seule la dernière version publiée est corrigée.

## Ce que Vaultimate protège, et ce qu'il ne protège pas
- Le serveur local n'écoute que sur `127.0.0.1`. Il n'est pas prévu pour être ouvert sur un réseau.
- Les clés d'IA sont chiffrées par Windows pour ton utilisateur. Un programme lancé sous ta session peut les déchiffrer, comme pour toute application.
- Les accords s'appliquent aux outils de Vaultimate. Ils ne limitent pas les autres accès que tu donnes à une IA (terminal, navigateur, autres serveurs).
- Les outils et serveurs que tu ajoutes tournent avec tes droits, sans bac à sable.
- Une note ou une page lue par une IA peut contenir des instructions trompeuses. Garde un accord sur ce qui publie, envoie, dépense ou supprime.
- Les mises à jour sont vérifiées par une clé publique inscrite dans l'application : une mise à jour mal signée est refusée.

## English
Please do not open a public issue. Use GitHub private reporting (**Security** tab, **Report a vulnerability**) with the version, steps to reproduce and impact. Never send keys, passwords or personal notes. The team is small: no response time is guaranteed, and only the latest release gets fixes.

The local server listens on `127.0.0.1` only. API keys are encrypted by Windows for the current user. Approvals cover Vaultimate's own tools only. Tools you add run with your rights, without a sandbox. Updates are checked against a public key built into the application.
