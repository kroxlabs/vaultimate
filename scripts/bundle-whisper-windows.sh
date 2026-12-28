#!/usr/bin/env bash
# Compile whisper.cpp (MIT) pour Windows en un seul programme, sans DLL, et joint sa licence et son modèle.
# À lancer dans MSYS2 MINGW64 (paquets : git, cmake, ninja, mingw-w64-x86_64-toolchain, curl).
# Usage : scripts/bundle-whisper-windows.sh <dossier de sortie> [modèle ggml-*.bin déjà téléchargé]
set -euo pipefail
OUT="$(mkdir -p "${1:?dossier de sortie}" && cd "$1" && pwd)"; MODEL="${2:-}"
TAG="${WHISPER_TAG:-v1.9.6}"; NAME=ggml-small-q5_1.bin; SUM=ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb
W="$(mktemp -d)"
git clone --depth 1 --branch "$TAG" https://github.com/ggml-org/whisper.cpp.git "$W/src"
cmake -S "$W/src" -B "$W/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DCMAKE_EXE_LINKER_FLAGS=-static -DCMAKE_SYSTEM_NAME=Windows -DCMAKE_SYSTEM_PROCESSOR=AMD64 -DGGML_NATIVE=OFF -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_OPENMP=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON
cmake --build "$W/build" --target whisper-cli whisper-vad-speech-segments -j "$(nproc)"
mkdir -p "$OUT/whisper" "$OUT/whisper-licences"
for p in whisper-cli whisper-vad-speech-segments; do cp "$W/build/bin/$p.exe" "$OUT/whisper/"; strip "$OUT/whisper/$p.exe"; done
# Détecteur de voix Silero, déjà converti dans le dépôt de whisper.cpp. Son nom ne commence pas par « ggml- » : l'app ne doit pas le prendre pour un modèle de transcription.
cp "$W/src/models/for-tests-silero-v6.2.0-ggml.bin" "$OUT/whisper/silero-vad.bin"; echo "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987  $OUT/whisper/silero-vad.bin" | sha256sum -c -
if ldd "$OUT/whisper/whisper-cli.exe" "$OUT/whisper/whisper-vad-speech-segments.exe" | grep -iE '/(mingw64|ucrt64|clang64)/'; then echo "ERREUR : une bibliothèque de MSYS2 reste liée" >&2; exit 1; fi
if [ -n "$MODEL" ]; then cp "$MODEL" "$OUT/whisper/$NAME"; else curl -fsSL --retry 3 "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$NAME" -o "$OUT/whisper/$NAME"; fi
echo "$SUM  $OUT/whisper/$NAME" | sha256sum -c -
cp "$W/src/LICENSE" "$OUT/whisper-licences/whisper.cpp-LICENSE.txt"
curl -fsSL --retry 3 "https://raw.githubusercontent.com/snakers4/silero-vad/v6.2/LICENSE" -o "$OUT/whisper-licences/silero-vad-LICENSE.txt"
cp "$(find "$MINGW_PREFIX/share/licenses" -name COPYING.RUNTIME | head -1)" "$OUT/whisper-licences/gcc-COPYING.RUNTIME.txt"
cp "$(find "$MINGW_PREFIX/share/licenses" -path '*winpthread*' -name 'COPYING*' | head -1)" "$OUT/whisper-licences/winpthreads-COPYING.txt"
echo "whisper.cpp $TAG ($(git -C "$W/src" rev-parse HEAD))" > "$OUT/whisper-licences/VERSION.txt"
printf 'Modèle %s : poids Whisper d’OpenAI (MIT), convertis au format ggml.\nSource : https://huggingface.co/ggerganov/whisper.cpp\nSHA256 : %s\n' "$NAME" "$SUM" > "$OUT/whisper-licences/MODELE.txt"
"$OUT/whisper/whisper-cli.exe" --help 2>&1 | head -3 || true
rm -rf "$W"; echo "ok : $OUT/whisper"
