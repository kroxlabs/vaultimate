#!/usr/bin/env bash
# Compile Tesseract (Apache 2.0) pour Windows en un seul programme, sans aucune bibliothèque GPL ou LGPL.
# Vaultimate ne lui donne que des images PNG : Leptonica est donc compilée avec libpng et zlib seulement (ni TIFF, ni JBIG, ni curl, ni libarchive).
# À lancer dans MSYS2 MINGW64 (paquets : mingw-w64-x86_64-toolchain, cmake, ninja, mingw-w64-x86_64-zlib, curl, tar).
# Usage : scripts/build-tesseract-windows.sh <dossier de sortie>
set -euo pipefail
OUT="$(mkdir -p "${1:?dossier de sortie}" && cd "$1" && pwd)"
PNG=v1.6.59; LEPT=1.87.0; TESS=5.5.6; DATA=87416418657359cb625c412a48b6e1d6d41c29bd # tessdata_fast
W="$(mktemp -d)"; cd "$W"; P="$W/prefix"
get() { curl -fsSL --retry 3 "https://codeload.github.com/$1/tar.gz/$2" -o "$3.tar.gz"; mkdir "$3"; tar xf "$3.tar.gz" -C "$3" --strip-components=1; echo "$3 $2 $(sha256sum "$3.tar.gz" | cut -d' ' -f1)" >> versions.txt; }
get pnggroup/libpng "refs/tags/$PNG" png; get DanBloomberg/leptonica "refs/tags/$LEPT" lept; get tesseract-ocr/tesseract "refs/tags/$TESS" tess
COMMON=(-G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DSW_BUILD=OFF "-DCMAKE_INSTALL_PREFIX=$P" "-DCMAKE_PREFIX_PATH=$P" "-DCMAKE_EXE_LINKER_FLAGS=-static")
ZLIB=("-DZLIB_LIBRARY=$MINGW_PREFIX/lib/libz.a" "-DZLIB_INCLUDE_DIR=$MINGW_PREFIX/include")
cmake -S png -B b-png "${COMMON[@]}" "${ZLIB[@]}" -DPNG_SHARED=OFF -DPNG_TESTS=OFF -DPNG_TOOLS=OFF; cmake --build b-png; cmake --install b-png
cmake -S lept -B b-lept "${COMMON[@]}" "${ZLIB[@]}" "-DPNG_LIBRARY=$P/lib/libpng16.a" "-DPNG_PNG_INCLUDE_DIR=$P/include" -DENABLE_ZLIB=ON -DENABLE_PNG=ON -DENABLE_GIF=OFF -DENABLE_JPEG=OFF -DENABLE_TIFF=OFF -DENABLE_WEBP=OFF -DENABLE_OPENJPEG=OFF -DBUILD_PROG=OFF; cmake --build b-lept; cmake --install b-lept
# Le même programme sert sur tous les PC : pas d'optimisation propre à celui qui compile (Tesseract choisit SSE ou AVX au lancement).
cmake -S tess -B b-tess "${COMMON[@]}" "${ZLIB[@]}" "-DLeptonica_DIR=$(find "$P" -name 'LeptonicaConfig.cmake' -printf '%h' -quit)" -DBUILD_TRAINING_TOOLS=OFF -DDISABLE_CURL=ON -DDISABLE_ARCHIVE=ON -DDISABLE_TIFF=ON -DOPENMP_BUILD=OFF -DENABLE_NATIVE=OFF -DGRAPHICS_DISABLED=ON; cmake --build b-tess --target tesseract
mkdir -p "$OUT/tesseract/tessdata" "$OUT/tesseract-licences"
cp "$(find b-tess -name tesseract.exe | head -1)" "$OUT/tesseract/"; strip "$OUT/tesseract/tesseract.exe"
for l in eng fra; do curl -fsSL --retry 3 "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/$DATA/$l.traineddata" -o "$OUT/tesseract/tessdata/$l.traineddata"; done
curl -fsSL "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/$DATA/LICENSE" -o "$OUT/tesseract-licences/tessdata_fast-LICENSE.txt"
cp tess/LICENSE "$OUT/tesseract-licences/tesseract-LICENSE.txt"; cp lept/leptonica-license.txt "$OUT/tesseract-licences/leptonica-LICENSE.txt"; cp png/LICENSE "$OUT/tesseract-licences/libpng-LICENSE.txt"
cp "$MINGW_PREFIX"/share/licenses/zlib/LICENSE "$OUT/tesseract-licences/zlib-LICENSE.txt"
# Le code de démarrage de gcc et de mingw-w64 est lié au programme : GPL avec exception d'exécution, et licences permissives.
cp "$MINGW_PREFIX"/share/licenses/gcc-libs/COPYING.RUNTIME "$OUT/tesseract-licences/gcc-COPYING.RUNTIME.txt" 2>/dev/null || cp "$(find "$MINGW_PREFIX/share/licenses" -name COPYING.RUNTIME | head -1)" "$OUT/tesseract-licences/gcc-COPYING.RUNTIME.txt"
cp "$(find "$MINGW_PREFIX/share/licenses" -path '*winpthread*' -name 'COPYING*' | head -1)" "$OUT/tesseract-licences/winpthreads-COPYING.txt"
{ cat versions.txt; echo "tessdata_fast $DATA (eng, fra)"; gcc --version | head -1; } > "$OUT/tesseract-licences/VERSIONS.txt"
# Aucune DLL autre que celles de Windows.
if ldd "$OUT/tesseract/tesseract.exe" | grep -iE '/(mingw64|ucrt64|clang64)/'; then echo "ERREUR : une bibliothèque de MSYS2 reste liée" >&2; exit 1; fi
"$OUT/tesseract/tesseract.exe" --version 2>&1 | head -4
echo "ok : $OUT"; rm -rf "$W"
