#!/usr/bin/env bash
# Fresh/idempotent source preparation. Never resets or cleans existing worktrees.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
mkdir -p "$ROOT/.vendor-src"
pin_repo() {
    local name="$1" url="$2" revision="$3" folder="$ROOT/.vendor-src/$1"
    if [[ ! -d "$folder/.git" ]]; then
        if [[ -e "$folder" ]]; then echo "Refusing existing non-repository: $folder" >&2; exit 1; fi
        git clone --no-checkout "$url" "$folder"
        git -C "$folder" checkout --detach "$revision"
    fi
    if [[ "$(git -C "$folder" rev-parse HEAD)" != "$revision" ]]; then
        echo "Wrong source revision in $folder; resolve it manually. No reset performed." >&2
        exit 1
    fi
    echo "Verified $name at $revision"
}
pin_repo emulators https://github.com/caiiiycuk/emulators.git e6f4e5449a5b17ae3ea0fdccfd453c8d299e9ea5
EMU="$ROOT/.vendor-src/emulators"
# Upstream's gitmodules uses SSH URLs. Use HTTPS for this process only.
git -c url.https://github.com/.insteadOf=git@github.com: -C "$EMU" submodule update --init \
    native/dosbox native/dosbox-x native/sokol-lib native/sokol-tools-bin
[[ "$(git -C "$EMU/native/dosbox-x" rev-parse HEAD)" == 788fde99d3d451eab3621009186e5abe516f2b9c ]]
apply_once() {
    local folder="$1" patch="$2"
    if git -C "$folder" apply --reverse --check "$patch" >/dev/null 2>&1; then
        echo "Already applied: $(basename "$patch")"
    else
        git -C "$folder" apply --check "$patch"
        git -C "$folder" apply "$patch"
    fi
}
apply_once "$EMU" "$HERE/patches/emulators.patch"
apply_once "$EMU" "$HERE/patches/emulators-volume.patch"
apply_once "$EMU/native/dosbox-x" "$HERE/patches/dosbox-x.patch"
pin_repo dosboxrm https://github.com/jrdennisoss/dosboxrm.git ecde5ad459e2773b50a780fa0a667b250f4c89db
pin_repo emsdk https://github.com/emscripten-core/emsdk.git 8a318c8b9a41a21936328f0fdff3498d46b7b518
"$ROOT/.vendor-src/emsdk/emsdk" install 5.0.2
"$ROOT/.vendor-src/emsdk/emsdk" activate 5.0.2
echo 'Pinned sources prepared. Existing worktree changes were preserved.'
