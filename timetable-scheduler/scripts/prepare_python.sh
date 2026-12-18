#!/usr/bin/env bash
# Downloads the pinned, checksum-verified standalone CPython runtime that ships inside the
# desktop app, so end users do not need to install Python. Output (git-ignored):
#   screenshot-perfect/src-tauri/python-runtime/
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
DEST="$REPO_ROOT/screenshot-perfect/src-tauri/python-runtime"

RELEASE="20261215"
ASSET="cpython-3.12.16+${RELEASE}-aarch64-apple-darwin-install_only_stripped.tar.gz"
SHA256="608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255"
URL="https://github.com/astral-sh/python-build-standalone/releases/download/${RELEASE}/${ASSET//+/%2B}"

if [[ -x "$DEST/bin/python3" ]]; then
  echo "Python runtime already prepared at $DEST"
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
echo "Downloading $ASSET ..."
curl -fL --retry 3 -o "$WORK/py.tar.gz" "$URL"
echo "${SHA256}  $WORK/py.tar.gz" | shasum -a 256 -c -

tar -xzf "$WORK/py.tar.gz" -C "$WORK"
rm -rf "$DEST"
mkdir -p "$DEST"
cp -R "$WORK/python/." "$DEST/"

# Trim everything the importer scripts do not need (they use only the standard library).
PYLIB="$DEST/lib/python3.12"
rm -rf "$DEST/include" "$DEST/share" \
       "$PYLIB/idlelib" "$PYLIB/ensurepip" "$PYLIB/lib2to3" "$PYLIB/turtledemo" "$PYLIB/tkinter" \
       "$PYLIB/test" "$PYLIB/pydoc_data" "$PYLIB/site-packages"/* "$PYLIB"/config-3.12-darwin
find "$DEST" -name "__pycache__" -type d -prune -exec rm -rf {} +
find "$DEST" -name "*.a" -delete
rm -f "$DEST"/bin/pip* "$DEST"/bin/idle* "$DEST"/bin/pydoc* "$DEST"/bin/python3-config "$DEST"/bin/python3.12-config

"$DEST/bin/python3" -c "import sys, zlib, zipfile, xml.etree.ElementTree, json, csv, re, unicodedata; print('Bundled Python', sys.version.split()[0], 'OK')"
