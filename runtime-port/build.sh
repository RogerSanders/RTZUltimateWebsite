#!/usr/bin/env bash
# Optional DOSBox-X rebuild in Linux/WSL; not part of a Pages deployment.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
SDK="$ROOT/.vendor-src/emsdk"
source "$SDK/emsdk_env.sh" >/dev/null 2>&1
mkdir -p "$ROOT/.work"
if [[ -f "$ROOT/.work/emscripten-cache.txt" ]]; then
    read -r RTZ_BUILD_CACHE < "$ROOT/.work/emscripten-cache.txt"
fi
if [[ "${RTZ_BUILD_CACHE:-}" != /var/tmp/rtz-web-emcache.* || ! -d "${RTZ_BUILD_CACHE:-}" ]]; then
    RTZ_BUILD_CACHE="$(mktemp -d /var/tmp/rtz-web-emcache.XXXXXXXX)"
    cp -a "$SDK/upstream/emscripten/cache/sysroot" "$RTZ_BUILD_CACHE/"
    cp "$SDK/upstream/emscripten/cache/sysroot_install.stamp" "$RTZ_BUILD_CACHE/"
    printf '%s\n' "$RTZ_BUILD_CACHE" > "$ROOT/.work/emscripten-cache.txt"
fi
export EM_CACHE="$RTZ_BUILD_CACHE"
emcc --check
if [[ ! -f "$EM_CACHE/sysroot/lib/wasm32-emscripten/libz.a" ]]; then embuilder build zlib; fi
if [[ ! -f "$EM_CACHE/sysroot/lib/wasm32-emscripten/libSDL2.a" ]]; then embuilder build sdl2; fi
if [[ ! -f "$ROOT/.work/wasm-build/build.ninja" ]]; then
    emcmake cmake -S "$HERE" -B "$ROOT/.work/wasm-build" -G Ninja \
        -DCMAKE_BUILD_TYPE=Release -DDOSBOX_DEBUG=OFF
fi
cmake --build "$ROOT/.work/wasm-build" --target wdosbox-x -j "${RTZ_WEB_JOBS:-8}"
