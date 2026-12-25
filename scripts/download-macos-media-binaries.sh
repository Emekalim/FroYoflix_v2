#!/bin/bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="$ROOT_DIR/electron/resources/mac"
TMP_DIR="$(mktemp -d)"

trap 'rm -rf "$TMP_DIR"' EXIT

mkdir -p "$TARGET_DIR"

download() {
  local url="$1"
  local output="$2"
  curl -fsSL --retry 3 --retry-delay 2 -o "$output" "$url"
}

verify_sha256() {
  local expected="$1"
  local file="$2"
  local actual
  actual="$(shasum -a 256 "$file" | awk '{print $1}')"

  if [[ "$actual" != "$expected" ]]; then
    echo "SHA256 mismatch for $file" >&2
    echo "Expected: $expected" >&2
    echo "Actual:   $actual" >&2
    exit 1
  fi
}

extract_binary() {
  local archive="$1"
  local output="$2"
  gzip -dc "$archive" > "$output"
  chmod +x "$output"
}

# Pinned macOS ffmpeg/ffprobe binaries from eugeneware/ffmpeg-static (b6.1.1).
# Intel and Apple Silicon slices are downloaded separately and combined with lipo.
RELEASE_BASE_URL="https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1"
FFMPEG_X64_URL="$RELEASE_BASE_URL/ffmpeg-darwin-x64.gz"
FFMPEG_ARM64_URL="$RELEASE_BASE_URL/ffmpeg-darwin-arm64.gz"
FFPROBE_X64_URL="$RELEASE_BASE_URL/ffprobe-darwin-x64.gz"
FFPROBE_ARM64_URL="$RELEASE_BASE_URL/ffprobe-darwin-arm64.gz"

FFMPEG_X64_SHA256="ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894"
FFMPEG_ARM64_SHA256="a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584"
FFPROBE_X64_SHA256="fa3add0ce901f7241abe0dfc0155d958fc834aca3f8ce61f87cc712ae669c1e0"
FFPROBE_ARM64_SHA256="bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64"

echo "Downloading macOS ffmpeg/ffprobe binaries..."

download "$FFMPEG_X64_URL" "$TMP_DIR/ffmpeg-x64.gz"
download "$FFMPEG_ARM64_URL" "$TMP_DIR/ffmpeg-arm64.gz"
download "$FFPROBE_X64_URL" "$TMP_DIR/ffprobe-x64.gz"
download "$FFPROBE_ARM64_URL" "$TMP_DIR/ffprobe-arm64.gz"

extract_binary "$TMP_DIR/ffmpeg-x64.gz" "$TMP_DIR/ffmpeg-x64"
extract_binary "$TMP_DIR/ffmpeg-arm64.gz" "$TMP_DIR/ffmpeg-arm64"
extract_binary "$TMP_DIR/ffprobe-x64.gz" "$TMP_DIR/ffprobe-x64"
extract_binary "$TMP_DIR/ffprobe-arm64.gz" "$TMP_DIR/ffprobe-arm64"

verify_sha256 "$FFMPEG_X64_SHA256" "$TMP_DIR/ffmpeg-x64"
verify_sha256 "$FFMPEG_ARM64_SHA256" "$TMP_DIR/ffmpeg-arm64"
verify_sha256 "$FFPROBE_X64_SHA256" "$TMP_DIR/ffprobe-x64"
verify_sha256 "$FFPROBE_ARM64_SHA256" "$TMP_DIR/ffprobe-arm64"

lipo -create -output "$TARGET_DIR/ffmpeg" "$TMP_DIR/ffmpeg-x64" "$TMP_DIR/ffmpeg-arm64"
lipo -create -output "$TARGET_DIR/ffprobe" "$TMP_DIR/ffprobe-x64" "$TMP_DIR/ffprobe-arm64"

chmod +x "$TARGET_DIR/ffmpeg" "$TARGET_DIR/ffprobe"
xattr -cr "$TARGET_DIR/ffmpeg" "$TARGET_DIR/ffprobe" || true

echo "Bundled macOS media binaries:"
file "$TARGET_DIR/ffmpeg"
file "$TARGET_DIR/ffprobe"
