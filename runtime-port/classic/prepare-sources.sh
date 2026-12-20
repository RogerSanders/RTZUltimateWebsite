#!/usr/bin/env bash
# Optional classic additions; never reset or clean a developer's worktree.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../prepare-sources.sh"
EMU="$HERE/../../.vendor-src/emulators"
[[ "$(git -C "$EMU/native/dosbox" rev-parse HEAD)" == 528578d5a6f76afd4d5ef4e722b5670826f1183a ]]
apply_once() {
    if git -C "$1" apply --reverse --check "$2" >/dev/null 2>&1; then
        echo "Already applied: $(basename "$2")"
    else
        git -C "$1" apply --check "$2"
        git -C "$1" apply "$2"
    fi
}
for name in mixer-clock mouse-main mouse-core; do apply_once "$EMU" "$HERE/$name.patch"; done
apply_once "$EMU/native/dosbox" "$HERE/media-core.patch"
