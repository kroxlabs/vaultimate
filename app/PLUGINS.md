# Écrire un plugin Vaultimate

Un plugin = un fichier `src/plugins/<id>.ts` qui appelle `registerPlugin(...)` (voir `src/kit.ts`), une ligne dans `src/plugins/index.ts`, et ses outils MCP dans `plugin-tools/<id>.json`.

Règles du produit :
- **Simple d'abord** : la vue 2D est la vue par défaut, lisible en 5 secondes, une action principale évidente. Pas de menus profonds.
- **3D en option** (`view3d` + `mount3d`, bouton 2D/3D automatique) : une vraie visualisation qui aide à comprendre (pas décorative). Utiliser `src/kit3d.ts` (`mount3`) ou three.js directement. CSP stricte : pas de CDN, pas d'eval.
- **Données** : un fichier JSON par espace dans `.vaultimate/store/<store>`, `parse` tolérant, `serialize` stable.
- **Agents** : outils MCP en anglais, noms `snake_case` préfixés par le plugin, descriptions courtes. Un agent propose, l'humain valide : les entrées faites par un agent sont marquées de son nom (`client`), celles de l'humain `Vous` (`HUMAN` dans `project.ts`). Un agent ne peut jamais marquer quelque chose « validé ».
- **Clics** : boutons `data-pk="<plugin>|<action>|<arg>"` (helper `pk()`), formulaires `data-pk-form` avec champs `name=…` (reçus en JSON dans `action`).
- Texte de l'interface en français, tout échappé (`esc`). Noir et blanc, orange/rouge pour les alertes.
- Tests node:test dans `test/<id>.test.ts` (parse, handle, logique pure, vue qui échappe le HTML). Capture d'écran Chromium des vues 2D et 3D à vérifier.
- Fusion des outils dans `tools.json` : `cd app && node merge-tools.mjs` (le parent la lance à la fin).

## Ce qui est du cœur, ce qui est un plugin
Cœur : le moteur (serveur MCP, faits, requêtes, droits), le vault, la gestion des agents (messages, tâches, réservations, worktrees, présence) et les schémas. Tout le reste est un plugin : Marketing, Brief, Décisions, Rapports, Revue — et aussi l'IDE (tableau de bord, Spec, fichiers, git) et le Studio (montage, scènes, sous-titres, templates). L'IDE et le Studio ne sont pas encore écrits avec le kit ci-dessus ; ils sont rangés comme plugins dans la doc, leur code n'a pas été migré.
