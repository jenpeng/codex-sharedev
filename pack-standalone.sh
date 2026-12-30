#!/bin/bash
# Build the Agent Plugins 1.0 standalone package (create_plugin upload / public submission).
# Usage: ./pack-standalone.sh   → ../sharedev-<version>.zip
#
# Why a second artifact: pack.sh ships the MARKETPLACE repo (marketplace.json + plugins/sharedev),
# which is what `codex plugin marketplace add` consumes. An account upload wants ONE plugin, so
# the archive root is the plugin directory itself, named exactly like the manifest's `name`
# (`sharedev`) with no marketplace or wrapper siblings — see the plugin-creator archive layout.
#
# Same stale-content guard as pack.sh: strip junk, then run both suites against the EXTRACTED
# copy, so a green zip is a tested zip.
set -euo pipefail
cd "$(dirname "$0")"
SRC=plugins/sharedev
V=$(python3 -c "import json;print(json.load(open('$SRC/plugin.json'))['version'])")
OUT="../sharedev-$V.zip"
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT

# Root dir name must equal the manifest name.
mkdir "$STAGE/sharedev"
ditto "$SRC" "$STAGE/sharedev"
cp PRIVACY.md TERMS.md "$STAGE/sharedev/"
find "$STAGE" \( -name .DS_Store -o -name node_modules \) -exec rm -rf {} + 2>/dev/null || true

# Fail fast on the two things that silently produce a non-conforming package.
python3 - "$STAGE/sharedev" <<'PY'
import json, os, sys
root = sys.argv[1]
m = json.load(open(os.path.join(root, 'plugin.json')))
assert m['$schema'] == 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', 'bad $schema'
assert m['name'] == os.path.basename(root), 'dir name must match manifest name'
skills = sorted(d for d in os.listdir(os.path.join(root, 'skills'))
                if os.path.isfile(os.path.join(root, 'skills', d, 'SKILL.md')))
assert skills, 'no portable skills found'
for d in os.path.join(root, 'skills'), os.path.join(root, 'assets'):
    for dirpath, dirnames, filenames in os.walk(d):
        for n in filenames + dirnames:
            assert not os.path.islink(os.path.join(dirpath, n)), f'symlink in package: {n}'
for key in ('logo', 'composerIcon'):
    ref = m['extensions']['com.openai']['interface'].get(key)
    if ref:
        assert os.path.isfile(os.path.join(root, ref.lstrip('./'))), f'missing icon asset {ref}'
print(f"  manifest ok · {len(skills)} skills: {', '.join(skills)}")
PY

rm -f "$OUT"
(cd "$STAGE" && zip -qr "$OLDPWD/$OUT" sharedev)

CHK=$(mktemp -d); trap 'rm -rf "$STAGE" "$CHK"' EXIT
ditto -x -k "$OUT" "$CHK"
(cd "$CHK/sharedev" && node test-capabilities.mjs 2>&1 | tail -1 && node test.mjs >/dev/null)
echo "✓ $OUT ($(du -h "$OUT" | cut -f1 | tr -d ' ') KB) — extracted copy passed all tests + protocol"
