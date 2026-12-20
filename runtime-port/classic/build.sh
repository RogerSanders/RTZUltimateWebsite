#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SDK="$ROOT/.vendor-src/emsdk"
source "$SDK/emsdk_env.sh" >/dev/null 2>&1
mkdir -p "$ROOT/.work"
if [[ -f "$ROOT/.work/emscripten-cache-persistent.txt" ]]; then
    read -r RTZ_CLASSIC_CACHE < "$ROOT/.work/emscripten-cache-persistent.txt"
fi
if [[ "${RTZ_CLASSIC_CACHE:-}" != /var/tmp/rtz-web-emcache.* || ! -d "${RTZ_CLASSIC_CACHE:-}" ]]; then
    RTZ_CLASSIC_CACHE="$(mktemp -d /var/tmp/rtz-web-emcache.XXXXXXXX)"
    cp -a "$SDK/upstream/emscripten/cache/sysroot" "$RTZ_CLASSIC_CACHE/"
    cp "$SDK/upstream/emscripten/cache/sysroot_install.stamp" "$RTZ_CLASSIC_CACHE/"
    printf '%s\n' "$RTZ_CLASSIC_CACHE" > "$ROOT/.work/emscripten-cache-persistent.txt"
fi
export EM_CACHE="$RTZ_CLASSIC_CACHE"
emcc --check
if [[ ! -f "$EM_CACHE/sysroot/lib/wasm32-emscripten/libz.a" ]]; then embuilder build zlib; fi
if [[ ! -f "$ROOT/.work/classic-build/build.ninja" ]]; then
    emcmake cmake -S "$HERE" -B "$ROOT/.work/classic-build" -G Ninja \
        -DCMAKE_BUILD_TYPE=Release -DDOSBOX_DEBUG=OFF
fi
cmake --build "$ROOT/.work/classic-build" --target wdosbox -j "${RTZ_WEB_JOBS:-8}"
