#!/bin/bash
# Essai réel de l'application, sous Linux : vraie fenêtre, vrai git, vrai ffmpeg, vrai serveur MCP. Les IA sont jouées par un programme (fausse-ia.mjs) :
# rien n'est dépensé. `scripts/essai-reel/lancer.sh equipe|studio|outils|chat|ecrans|fabrique`
# Il faut : xvfb, webkit2gtk-driver, dbus, ffmpeg, imagemagick, et l'app : (cd app && npx tauri build --debug --no-bundle)
set -e
ICI="$(cd "$(dirname "$0")" && pwd)"; export ESSAI_APP="$ICI/../../app/src-tauri/target/debug/vaultimate-harness" ESSAI="$(mktemp -d)"
[ -x "$ESSAI_APP" ] || { echo "Construisez d'abord l'application (voir l'en-tête de ce fichier)."; exit 2; }
BIN="$ESSAI/home/.local/bin"; mkdir -p "$BIN" "$ESSAI/projet/src" "$ESSAI/projet/Notes"; echo '{"type":"module"}' > "$BIN/package.json"
for n in claude codex; do { echo "#!$(command -v node)"; tail -n +2 "$ICI/fausse-ia.mjs"; } > "$BIN/$n"; chmod +x "$BIN/$n"; done
cd "$ESSAI/projet"
printf 'export function calculerTotal(panier) {\n  return panier.reduce((s, x) => s + x.prix, 0);\n}\n' > src/panier.mjs
cat > test.mjs <<'T'
import { calculerTotal } from './src/panier.mjs';
const t = calculerTotal([{ prix: 10, quantite: 2 }, { prix: 5, quantite: 1 }]);
if (t !== 25) { console.error(`total attendu 25, reçu ${t}`); process.exit(1); }
console.log('1 test, 1 réussi');
T
printf '# Panier\nLe total du panier doit tenir compte de la **quantité** de chaque article.\n' > Notes/Panier.md
git init -q -b main && git add -A && git -c user.name=t -c user.email=t@t commit -q -m init
if [ "$1" = outils ]; then mkdir "$ESSAI/mcp" && (cd "$ESSAI/mcp" && npm init -y >/dev/null && npm i --no-audit --no-fund @modelcontextprotocol/server-filesystem >/dev/null); fi
echo "Dossier et captures : $ESSAI"
code=0; timeout -k 3 110 xvfb-run -a -s "-screen 0 1440x900x24" dbus-run-session node "$ICI/${1:-equipe}.mjs" > "$ESSAI/bruit.txt" 2>&1 || code=$?
cat "$ESSAI/journal.txt" 2>/dev/null || tail -20 "$ESSAI/bruit.txt"; exit $code
