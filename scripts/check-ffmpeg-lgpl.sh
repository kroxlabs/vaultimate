#!/usr/bin/env bash
# Vérifie qu'un ffmpeg livré est redistribuable (GPL, sans x264 ni nonfree), qu'il a un encodeur H.264 du système, et qu'il sait faire ce que Vaultimate lui demande.
# Usage : scripts/check-ffmpeg-lgpl.sh <chemin du ffmpeg> [macos|windows]
set -euo pipefail
F="${1:?chemin de ffmpeg}"; OS="${2:-}"
V="$("$F" -hide_banner -version)"; echo "$V" | head -3
if echo "$V" | grep -Eq -- '--enable-(nonfree|version3|libx264|libx265)'; then echo "ERREUR : cette build n'est pas redistribuable comme prévu" >&2; echo "$V" >&2; exit 1; fi
if "$F" -hide_banner -encoders | awk '{print $2}' | grep -qx libx264; then echo "ERREUR : x264 est présent" >&2; exit 1; fi
case "$OS" in macos) ENC=h264_videotoolbox ;; windows) ENC=h264_mf ;; *) ENC="" ;; esac
if [ -n "$ENC" ] && ! "$F" -hide_banner -encoders | awk '{print $2}' | grep -qx "$ENC"; then echo "ERREUR : l'encodeur $ENC manque" >&2; exit 1; fi
for f in eq perspective cropdetect; do "$F" -hide_banner -filters | awk '{print $2}' | grep -qx "$f" || { echo "ERREUR : le filtre $f manque" >&2; exit 1; }; done
T="$(mktemp -d)"
# les filtres de Vaultimate : fondu entre plans, musique sous la voix, niveau sonore, courbe, planche, calque PNG
"$F" -v error -y -f lavfi -i color=c=red:s=160x90:d=2:r=10 -f lavfi -i color=c=blue:s=160x90:d=2:r=10 -f lavfi -i "sine=f=300:d=3" -f lavfi -i "sine=f=500:d=3" \
  -filter_complex "[0][1]xfade=transition=fade:duration=0.5:offset=1.5,tile=1x1[v];[2][3]sidechaincompress[a];[a]asplit=2[a1][a2];[a1]silencedetect=noise=-40dB:d=0.3,ebur128=peak=true:framelog=quiet[o1];[a2]showwavespic=s=400x100[w]" \
  -map "[v]" -frames:v 1 "$T/f.png" -map "[w]" -frames:v 1 "$T/w.png" -map "[o1]" -f null - 
test -s "$T/f.png" && test -s "$T/w.png"
"$F" -v error -y -i "$T/f.png" -f lavfi -i "sine=d=1" -c:a aac -t 1 "$T/a.m4a"
echo "filtres, png et aac : ok"
if [ -n "$ENC" ]; then
  if "$F" -v error -y -f lavfi -i color=c=green:s=320x180:d=1:r=10 -c:v "$ENC" -b:v 1M -pix_fmt yuv420p "$T/h.mp4"; then echo "encodage $ENC : ok"; else echo "AVERTISSEMENT : $ENC listé mais l'encodage a échoué ici (machine sans le composant ?)"; fi
fi
echo "build conforme"
