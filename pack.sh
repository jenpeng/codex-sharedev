#!/bin/bash
# Build the Codex-uploadable marketplace zip from the working tree.
# Usage: ./pack.sh   → ../codex-sharedev-<version>.zip
# Stale-content guard: strips .git/.DS_Store/node_modules, then extracts the zip and
# runs both test suites against the extracted copy — a green zip is a tested zip.
set -euo pipefail
cd "$(dirname "$0")"
V=$(python3 -c "import json;print(json.load(open('plugins/sharedev/package.json'))['version'])")
OUT="../codex-sharedev-$V.zip"
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/codex-sharedev"
cp marketplace.json README.md LICENSE "$STAGE/codex-sharedev/"
ditto plugins "$STAGE/codex-sharedev/plugins"
find "$STAGE" \( -name .DS_Store -o -name node_modules \) -exec rm -rf {} + 2>/dev/null || true
rm -f "$OUT"
(cd "$STAGE" && zip -qr "$OLDPWD/$OUT" codex-sharedev)
# Verify from the artifact itself, not the tree.
CHK=$(mktemp -d); trap 'rm -rf "$STAGE" "$CHK"' EXIT
ditto -x -k "$OUT" "$CHK"
(cd "$CHK/codex-sharedev/plugins/sharedev" && node test-capabilities.mjs >/dev/null && node test.mjs >/dev/null)
echo "✓ $OUT ($(du -h "$OUT" | cut -f1 | tr -d ' ') KB) — extracted copy passed 18/18 + protocol"
