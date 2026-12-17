#!/usr/bin/env bash
# Package the android-arm64 (Termux) release archive.
#
# The public snapshot does not contain the release workflow
# (freebuff-release.yml lives in the private repo), so this script is the
# piece that workflow needs to call for the android-arm64 target:
#
#   1. Build the musl binary (NEXT_PUBLIC_* baked as for other targets):
#        OVERRIDE_TARGET=bun-linux-arm64-musl \
#        OVERRIDE_PLATFORM=linux OVERRIDE_ARCH=arm64 \
#        bun cli/scripts/build-binary.ts freebuff <version>
#   2. Pack it with the musl loader/libraries it needs on Termux:
#        cli/scripts/package-android-arm64.sh cli/bin/freebuff \
#          cli/bin/tree-sitter.wasm freebuff-android-arm64.tar.gz
#   3. Stamp its sha256 into binaryChecksums like every other target
#      (write-binary-checksums.js already lists android-arm64).
#
# Why bundled libraries: Termux is bionic, so the glibc linux-arm64 binary
# cannot exec there at all, and the musl binary needs its loader plus
# libstdc++/libgcc. OpenTUI's native library also needs getcontext, which
# musl does not provide, hence libucontext (the launcher preloads it).
# Libraries come from Alpine aarch64 packages, pinned and sha256-verified:
# musl (MIT), libstdc++/libgcc (GPL-3.0 with GCC Runtime Library Exception),
# libucontext (MIT).
set -euo pipefail

BINARY=${1:?usage: package-android-arm64.sh <freebuff-binary> <tree-sitter.wasm> <output.tar.gz>}
WASM=${2:?usage: package-android-arm64.sh <freebuff-binary> <tree-sitter.wasm> <output.tar.gz>}
OUTPUT=${3:?usage: package-android-arm64.sh <freebuff-binary> <tree-sitter.wasm> <output.tar.gz>}

ALPINE_BASE=https://dl-cdn.alpinelinux.org/alpine/v3.21/main/aarch64
# name sha256
APKS=(
  "musl-1.2.5-r12.apk f37e73d41880bbc653b771c7d8962c8739bff773503f5155c14fab1bd7c4d52f"
  "libstdc++-14.2.0-r4.apk 93dded5af4e42ca59a2e981ffc5acc59c5d7110cec4adaeb15b84dc224526b63"
  "libgcc-14.2.0-r4.apk 7cfdc00f102d3b98fe563b31e7a59a7b7ab61850c1751915f34e419e83ef2653"
  "libucontext-1.3.2-r0.apk 55e63604cb0d3819e94b122bdec6277e8ad1900554ee1f84a69eaa0b0733f94c"
)

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bundle" "$WORK/apks"

for entry in "${APKS[@]}"; do
  read -r name sha <<<"$entry"
  curl -fsSL -o "$WORK/apks/$name" "$ALPINE_BASE/$name"
  echo "$sha  $WORK/apks/$name" | sha256sum -c - >/dev/null
  # .apk is a gzipped tar; signature/control entries are ignored on extract.
  tar xzf "$WORK/apks/$name" -C "$WORK/apks" 2>/dev/null || true
done

cp "$BINARY" "$WORK/bundle/freebuff"
cp "$WASM" "$WORK/bundle/tree-sitter.wasm"
cp "$WORK/apks/lib/ld-musl-aarch64.so.1" "$WORK/bundle/"
cp "$WORK/apks/usr/lib/libstdc++.so.6.0.33" "$WORK/bundle/"
# Real file copy, never a symlink: the launcher's archive allowlist admits
# plain root files only.
cp "$WORK/apks/usr/lib/libstdc++.so.6.0.33" "$WORK/bundle/libstdc++.so.6"
cp "$WORK/apks/usr/lib/libgcc_s.so.1" "$WORK/bundle/"
cp "$WORK/apks/usr/lib/libucontext.so.1" "$WORK/bundle/"
# Static musl ripgrep (MIT/Unlicense): embedded glibc rg cannot exec
# on Termux. Pinned + sha256-verified like the Alpine libraries.
RG_TARBALL=ripgrep-16.0.0-aarch64-unknown-linux-musl.tar.gz
curl -fsSL -o "$WORK/$RG_TARBALL" \
  "https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/$RG_TARBALL"
echo "374f1886be881e8e8683d7107278f7af1b6017fda75eb97de71f5783f42b0110  $WORK/$RG_TARBALL" \
  | sha256sum -c - >/dev/null
tar xzf "$WORK/$RG_TARBALL" -C "$WORK"
cp "$WORK/ripgrep-16.0.0-aarch64-unknown-linux-musl/rg" "$WORK/bundle/rg"

chmod 755 "$WORK/bundle"/*

tar czf "$OUTPUT" -C "$WORK/bundle" \
  freebuff tree-sitter.wasm ld-musl-aarch64.so.1 \
  libstdc++.so.6 libstdc++.so.6.0.33 libgcc_s.so.1 libucontext.so.1 rg
echo "Wrote $OUTPUT"
tar tzf "$OUTPUT"
