#!/usr/bin/env bash
# Compile ffmpeg et ffprobe en GPL (sans x264, sans nonfree) pour les livrer avec Vaultimate.
# GPL : les filtres eq, perspective et cropdetect, utilisés par le Studio, n'existent pas en LGPL. La licence et les sources exactes sont livrées avec.
# (Le nom du script date de la version LGPL.)
# Usage : scripts/build-ffmpeg-lgpl.sh <macos|windows> <dossier de sortie>
# Windows : à lancer dans MSYS2 MINGW64 (paquets : base-devel, mingw-w64-x86_64-toolchain, nasm, mingw-w64-x86_64-zlib, mingw-w64-x86_64-dav1d, mingw-w64-x86_64-pkgconf, diffutils, make).
# Variables : FFMPEG_VERSION (défaut 7.1.1), FFMPEG_SHA256 (si définie, l'archive des sources doit avoir cette empreinte).
set -euo pipefail
OS="${1:?macos ou windows}"; OUT="$(mkdir -p "${2:?dossier de sortie}" && cd "$2" && pwd)"
V="${FFMPEG_VERSION:-7.1.1}"
W="$(mktemp -d)"; cd "$W"
curl -fsSL -o "ffmpeg-$V.tar.xz" "https://ffmpeg.org/releases/ffmpeg-$V.tar.xz"
SUM="$( (sha256sum "ffmpeg-$V.tar.xz" 2>/dev/null || shasum -a 256 "ffmpeg-$V.tar.xz") | cut -d' ' -f1)"
echo "empreinte des sources : $SUM"
if [ -n "${FFMPEG_SHA256:-}" ] && [ "$SUM" != "$FFMPEG_SHA256" ]; then echo "ERREUR : empreinte attendue $FFMPEG_SHA256" >&2; exit 1; fi
tar xf "ffmpeg-$V.tar.xz"; cd "ffmpeg-$V"
# Ce que Vaultimate utilise : filtres natifs (xfade, sidechaincompress, ebur128, showwavespic, tile…), décodeurs natifs, aac natif, png (zlib).
# L'encodage H.264 est confié au système (VideoToolbox, Media Foundation) : jamais x264.
COMMON=(--enable-gpl --disable-nonfree --disable-autodetect --disable-doc --disable-debug --disable-ffplay --disable-network --enable-static --disable-shared --enable-zlib)
case "$OS" in
  macos) ./configure "${COMMON[@]}" --enable-videotoolbox --enable-audiotoolbox ;;
  windows) ./configure "${COMMON[@]}" --target-os=mingw32 --arch=x86_64 --enable-mediafoundation --enable-libdav1d --pkg-config=pkg-config --pkg-config-flags=--static --extra-ldflags="-static" ;;
  *) echo "système inconnu : $OS" >&2; exit 2 ;;
esac
make -j"$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)"
EXE=""; [ "$OS" = windows ] && EXE=".exe"
cp "ffmpeg$EXE" "ffprobe$EXE" "$OUT/"
mkdir -p "$OUT/LICENSE"
# dav1d (BSD 2 clauses) : décodeur AV1, lié à la version Windows
if [ "$OS" = windows ]; then mkdir -p "$OUT/LICENSE/dav1d"; cp -r "$MINGW_PREFIX"/share/licenses/dav1d/. "$OUT/LICENSE/dav1d/"
  cp "$MINGW_PREFIX"/share/licenses/zlib/LICENSE "$OUT/LICENSE/zlib-LICENSE.txt"
  cp "$(find "$MINGW_PREFIX/share/licenses" -name COPYING.RUNTIME | head -1)" "$OUT/LICENSE/gcc-COPYING.RUNTIME.txt"
  cp "$(find "$MINGW_PREFIX/share/licenses" -path '*winpthread*' -name 'COPYING*' | head -1)" "$OUT/LICENSE/winpthreads-COPYING.txt"
fi
cp COPYING.GPLv2 COPYING.LGPLv2.1 "$OUT/LICENSE/"; cp LICENSE.md "$OUT/LICENSE/FFmpeg-LICENSE.md" 2>/dev/null || true
cp "../ffmpeg-$V.tar.xz" "$OUT/LICENSE/ffmpeg-$V-source.tar.xz"
{ echo "FFmpeg $V, sha256 des sources $SUM"; "$OUT/ffmpeg$EXE" -hide_banner -buildconf 2>/dev/null || true; } > "$OUT/LICENSE/BUILD-INFO.txt"
echo "ok : $OUT"
