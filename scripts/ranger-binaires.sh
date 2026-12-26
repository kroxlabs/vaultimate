#!/usr/bin/env bash
# Place ffmpeg, Tesseract et whisper, compilés par les trois recettes, là où Tauri les attend, avec leurs licences.
# Usage : scripts/ranger-binaires.sh <dossier de sortie des recettes>   (attend <dossier>/ffmpeg, tesseract, whisper)
set -euo pipefail
IN="${1:?dossier de sortie des recettes}"; T=x86_64-pc-windows-msvc
B="$(cd "$(dirname "$0")/.." && pwd)/app/src-tauri/binaries"; mkdir -p "$B"
for n in ffmpeg ffprobe; do cp "$IN/ffmpeg/$n.exe" "$B/$n-$T.exe"; done
for d in ffmpeg-licence tesseract tesseract-licences whisper whisper-licences; do rm -rf "${B:?}/$d"; done
cp -r "$IN/ffmpeg/LICENSE" "$B/ffmpeg-licence"
for d in tesseract tesseract-licences whisper whisper-licences; do cp -r "$IN/$d" "$B/$d"; done
echo "ok : $B"
