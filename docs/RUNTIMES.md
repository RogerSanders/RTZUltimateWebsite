# Bundled emulator runtimes and corresponding source

Routine website builds use the checked-in browser runtimes. They do not fetch
unversioned CDNs, reinstall npm packages or recompile the emulators. The
`runtimes.lock.json` file records every shipped runtime's size and SHA-256;
the normal build refuses unexpected or modified runtime files.

## Components

- js-dos UI 8.5.4: GPL-2.0, caiiiycuk and contributors.
  https://github.com/caiiiycuk/js-dos
- emulators 8.5.3: GPL-2.0, caiiiycuk and contributors.
  Parent: e6f4e5449a5b17ae3ea0fdccfd453c8d299e9ea5
  https://github.com/caiiiycuk/emulators/tree/e6f4e5449a5b17ae3ea0fdccfd453c8d299e9ea5
- Classic DOSBox submodule: 528578d5a6f76afd4d5ef4e722b5670826f1183a.
- DOSBox-X submodule: 788fde99d3d451eab3621009186e5abe516f2b9c.
  DOSBox Team, DOSBox-X contributors, GPL-2.0.
- ReelMagic device: Jon Dennis and contributors, GPL-2.0.
  https://github.com/jrdennisoss/dosboxrm/tree/ecde5ad459e2773b50a780fa0a667b250f4c89db
- Munt/mt32emu: Dean Beeler, Jerome Fisher, Sergey V. Mikayev and contributors,
  LGPL-2.1-or-later. Included in the pinned DOSBox-X src/libs/mt32 subtree.
- EmulatorJS UI 4.2.3: GPL-3.0, EmulatorJS contributors.
  https://github.com/EmulatorJS/EmulatorJS
- EmulatorJS 4.2.3 cores: Mednafen PC-FX, Mednafen PSX HW and Yabause, with their
  respective upstream licences. Package metadata, build reports and original
  source repositories are listed below. No modifications to core binaries.
- hash-wasm 4.12.0: MIT; its complete licence is in site/vendor/hash-wasm/.
- The scanline shader attribution is in site/licenses/DOSBox-Staging-shader-MIT.txt.
- The favicon is original Macintosh game artwork, not emulator-licensed art;
  see site/licenses/favicon.txt.

The pinned npm inputs and their integrity records are in
runtime-packages.json and runtime-packages-lock.json. The modified source and
applicable patches are in runtime-port/. Original notices inside those files
are retained. GPL-2.0 and LGPL-2.1 texts are in runtime-port/licenses/, and
EmulatorJS's GPL-3.0 text is in site/vendor/emulatorjs/LICENSE.

Console core source repositories, as declared by the pinned npm packages:
https://github.com/EmulatorJS/beetle-pcfx-libretro
https://github.com/EmulatorJS/beetle-psx-libretro
https://github.com/EmulatorJS/yabause
Their shipped build reports are in site/vendor/emulatorjs/data/cores/reports/.
Before public redistribution, retain/provide the complete corresponding source
required by each applicable licence. The npm binary packages and timestamp-only
build reports are not themselves complete corresponding source. Do not assume
a link to an upstream moving branch establishes the precise original build.
Confirm the release-matched core source/build materials with the upstream
release before public launch, or host a verified corresponding-source bundle
beside the binaries. This project does not make a blanket legal-compliance claim.

## Optional runtime rebuilding

Only needed when changing emulator code. Ordinary Pages deployments must NOT
perform these operations (they are much slower than a static website build).

Frontend preparation requires Node/npm and Python:

1. Create .vendor-build/ and copy runtime-packages.json to
   .vendor-build/package.json and runtime-packages-lock.json to
   .vendor-build/package-lock.json.
2. Run `npm ci --omit=optional --prefix .vendor-build`.
3. Run `python tools/vendor_runtimes.py`. It applies the current UI patches,
   keeps both custom DOS cores and vendors only the three selected console cores.

The shared DOS frontend resumes Web Audio on capture-phase mouse, touch-release
and keyboard gestures, before canvas input handlers consume them. Activation can
retry after a blocked attempt or Safari interruption; listeners are removed when
the session ends. The readable source change is
`runtime-port/patches/js-dos-audio-unlock.patch`. No DOS core or audio data changes
are needed. The generated runtime URL includes its content hash so a new frontend
is fetched after deployment rather than reusing an older cached script.

The volume slider controls the mixed DOS output, including music and movies, in
both engines and both worker/direct modes. It defaults to 1.0 (100%) and remembers
the browser's `jsdos.8.volume` preference. The UI applies the saved level on startup
and every subsequent adjustment; the native AudioWorklet output has a master gain
with a short 10 ms ramp to avoid clicks. Source changes are recorded in
`runtime-port/patches/emulators-volume.patch` and the js-dos audio patch. The helper
`python tools/patch_emulators_volume.py` reproduces the JavaScript bundle edits
against the pinned original; neither WASM core nor the audio samples change.

The console player uses `site/console-wake-lock.js` to redirect only the pinned
cores' JavaScript wake-lock function before loading their script. This optional
keep-screen-awake request handles asynchronous denials, retries on later input
or visibility changes, and releases locks when disabled or the session ends.
All twelve bundled console core variants use the same guarded function match;
their archives and WASM remain unchanged. Other unhandled errors still reach
the normal emulator-failure handler. The core-script loader hook is reproduced
by `tools/vendor_runtimes.py`; generated `EJS_paths` URLs use the frontend hashes
so browsers fetch the corrected loader code after deployment.

Custom DOS core rebuilding additionally needs Linux/WSL, Git, CMake 3.21+,
Ninja and the pinned Emscripten SDK. No game/firmware input is used:

```text
bash runtime-port/classic/prepare-sources.sh
bash runtime-port/build.sh
python tools/install_dos_runtime.py
bash runtime-port/classic/build.sh
python tools/install_dos_runtime.py --classic
```

The prepare helper fetches exact upstream revisions, applies the included
patches, and installs Emscripten 5.0.2. It refuses an unexpected existing source
revision and never resets a developer's tree. The native Wasm exception ABI
for classic must remain consistent across its C++ objects and final link.

Verify actual startup, MPEG skip/completion, audio, input, engine switching and
save compatibility after an emulator change. Only then run
`python tools/lock_runtimes.py --write` and commit the new runtime, code and lock.
This repo intentionally has a small current-build check rather than the
historical research/regression harnesses used during development.

## Publication checklist

Do not strip third-party notices, claim these emulators as original website
code, or assume their licences cover game media, console BIOS or MT-32 ROMs.
Provide the corresponding source/build modifications required by their
licences together with the emulator distribution. The generated site exposes
these notices at /licenses/. Hosting permission for the original game/favicon
and firmware is a separate responsibility of the site owner.
