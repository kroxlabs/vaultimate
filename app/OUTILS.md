# Ajouter ses outils et ses trieurs à Vaultimate

## Le plus simple : demandez à Claude

- « Ajoute à Vaultimate un outil qui convertit mes factures en tableau. »
- « Modifie mon outil météo pour qu'il annonce aussi le vent. »
- « Branche Notion à Vaultimate. »
- « Lis cet outil sur GitHub et ajoute-le à mon Vaultimate : <lien>. »

Claude prépare un **brouillon**. Une carte arrive sur l'accueil : ce que fait l'outil, ce que son code semble toucher, ce qui change, et une case pour coller une clé si besoin. Rien ne se lance avant votre clic. Ensuite Claude essaie l'outil et le corrige s'il échoue.

- Pendant une modification, la version en service continue de marcher. « Version précédente » revient en arrière.
- La clé collée est chiffrée sous Windows et cachée dans les réponses des outils. Un outil malveillant pourrait la détourner : n'acceptez que ce que vous avez demandé.
- L'IA qui a préparé l'outil peut s'en servir dès l'accord. Les autres suivent leurs droits.
- « Ce que le code semble toucher » est un repère automatique, pas une garantie.
- Les outils intégrés à Vaultimate ne se modifient pas ainsi : Claude en crée un autre à côté.

Pour partager un outil, partagez son dossier (sans `data/`) : le Claude d'une autre personne le lit et le propose chez elle.

La suite décrit ce que Claude écrit pour vous, si vous préférez le faire à la main.

Tout se trouve dans `~/.vaultimate/` (sous Windows : `C:\Users\<vous>\.vaultimate\`). L'écran **Outils › Tes propres outils** montre ce qui y est, crée des exemples et donne les accords. Rien ne se lance sans votre accord.

## 1. Un outil en dossier

```
~/.vaultimate/tools/meteo/
  tool.json
  main.py
```

```json
{
  "title": "Météo",
  "description": "Donne la météo d'une ville. À utiliser quand on demande le temps qu'il fait.",
  "command": ["python", "main.py"],
  "inputSchema": { "type": "object", "properties": { "ville": { "type": "string" } }, "required": ["ville"] },
  "readOnly": true
}
```

```python
import json, sys
args = json.load(sys.stdin)           # les arguments de l'IA
print(f"Il fait beau à {args['ville']}")  # la réponse
```

| Champ | Rôle |
|---|---|
| `description` | Obligatoire. L'IA la lit pour savoir quand s'en servir. |
| `command` | Obligatoire, en liste. Lancé depuis le dossier de l'outil, sans terminal intermédiaire. |
| `inputSchema` | Les arguments, en JSON Schema. |
| `readOnly` | `true` : ouvert aussi aux IA limitées à la lecture. Sinon, réservé à celles qui ont le droit d'écriture. |
| `env` | Noms des clés à transmettre (`METEO_KEY`). La valeur se colle dans Vaultimate, ou vient d'une variable d'environnement. Les autres ne passent pas. |
| `timeout` | Secondes, 60 par défaut, 3600 au plus. |

Un code de sortie autre que 0 est une erreur : l'IA reçoit la sortie d'erreur. Les IA voient l'outil sous le nom `user_meteo`.

## 2. Un serveur MCP

`~/.vaultimate/mcp.json`, au format habituel :

```json
{ "mcpServers": {
  "fichiers": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/Docs"] },
  "distant": { "url": "https://exemple.com/mcp", "headers": { "Authorization": "Bearer ${MON_JETON}" } }
} }
```

`${NOM}` est remplacé par la clé collée dans Vaultimate, sinon par la variable d'environnement. Vous autorisez d'abord le serveur, puis ses outils un par un. La connexion par navigateur (OAuth) n'est pas prise en charge : il faut un jeton.

## 3. Un trieur

La recherche (`search_notes`) trouve des passages par mots exacts et par sens. Un trieur les reclasse. Un fichier `~/.vaultimate/sorters/juridique.md` :

```markdown
---
name: Juridique
description: Préfère les contrats signés
when: [contrat, clause, résiliation]
folders: [Contrats]
tags: [signé]
keep: 10
---
Garde les clauses en vigueur. Écarte les brouillons.
```

- `when` : les mots d'une question qui le déclenchent. Une IA peut aussi l'appeler par son nom.
- `folders`, `tags`, `words` : règles fixes, gratuites et hors ligne.
- `ai: <connexion>` : une IA de « Mes IA » (par clé, ou un modèle local) lit les passages trouvés et choisit selon le texte écrit sous l'en-tête. Elle reçoit donc ces extraits, et chaque recherche concernée lui coûte un appel.
- `enabled: non` le coupe. Un trieur en panne laisse l'ordre de la recherche et le dit.

## Sécurité

- L'accord vaut pour une empreinte. Si le script, la commande ou la description change, l'outil se bloque jusqu'à un nouvel accord.
- L'empreinte ne couvre pas `data/`, `node_modules/`, `.venv/`, `__pycache__/` et `.git/`.
- **Il n'y a pas de bac à sable** : un outil autorisé peut faire tout ce que vous pouvez faire sur ce PC. N'autorisez que ce que vous avez lu ou dont vous connaissez l'auteur.
- Les IA que Vaultimate réveille seul ne reçoivent pas vos outils.
