#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCHEDULER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$SCHEDULER_DIR/.." && pwd)"
BINARIES_DIR="$REPO_ROOT/screenshot-perfect/src-tauri/binaries"

TARGET_TRIPLE="${1:-$(rustc -vV | awk '/^host:/ { print $2 }')}"
if [[ -z "$TARGET_TRIPLE" ]]; then
  echo "Error: Could not determine Rust target triple. Pass it as the first argument." >&2
  exit 1
fi

mkdir -p "$SCHEDULER_DIR/build" "$BINARIES_DIR"
cmake -S "$SCHEDULER_DIR" -B "$SCHEDULER_DIR/build" -DCMAKE_BUILD_TYPE=Release
cmake --build "$SCHEDULER_DIR/build" --target timetable_cli -j

SRC_BIN="$SCHEDULER_DIR/build/timetable_cli"
if [[ "$TARGET_TRIPLE" == *"windows"* ]]; then
  SRC_BIN="$SCHEDULER_DIR/build/timetable_cli.exe"
  DST_BIN="$BINARIES_DIR/timetable_cli-${TARGET_TRIPLE}.exe"
else
  DST_BIN="$BINARIES_DIR/timetable_cli-${TARGET_TRIPLE}"
fi

cp "$SRC_BIN" "$DST_BIN"
chmod +x "$DST_BIN" || true
echo "Prepared Tauri sidecar: $DST_BIN"
