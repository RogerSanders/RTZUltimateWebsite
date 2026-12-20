# Return to Zork - Play and Compare

A static browser launcher for thirteen editions of Return to Zork: Ultimate,
the three Macintosh-to-DOS ports, the historical DOS/Japanese PC releases,
and the PC-FX, PlayStation and Saturn releases.

Cloudflare Pages serves the website and bundled emulators. Cloudflare R2 serves
the much larger game downloads. Native saved games stay in browser storage,
with ZIP export/import for transfer between computers. Nothing uploads player
saves to Cloudflare.

## Run locally

Requirements: Python 3.10 or newer. No pip packages, npm install, parent game
repository, Cloudflare account or emulator compilation is needed for the
ordinary website build.

With the private media supplied in `private-assets/`, double-click `run.cmd`,
or run:

```text
python tools/serve.py
```

Open http://127.0.0.1:8768/. Stop with Ctrl+C. Use `--port 8769` for another
port, or `--no-browser` to prevent opening a tab. A fresh Git clone does not
contain game media: see [media/README.md](media/README.md). To preview against
your already-uploaded R2 assets instead, set `RTZ_ASSET_BASE_URL` and run:

```text
python tools/serve.py --remote-assets
```

Existing saves belong to their exact browser origin (scheme, hostname and port).
Use Download saves / Upload saves to transfer from another local port or the
eventual public domain. Choose the public hostname before inviting players.

## Build for Cloudflare Pages

Set `RTZ_ASSET_BASE_URL` to your R2 custom domain, for example
`https://assets.example.com/rtz`, or set `assetBaseUrl` in
`config/deployment.json`. This is a public URL, not a credential.

```text
python tools/build.py
python tools/check.py
```

The output is `dist/`. It contains website/emulator files and small JSON
manifests, never game images, BIOS files, MT-32 ROMs or private credentials.
Production builds do not read private game bytes: the checked-in
`media/catalog.json` supplies their immutable URLs, sizes and SHA-256 hashes.

Create a **Git-integrated Cloudflare Pages** project linked to your GitHub
repository, using:

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Framework preset | None |
| Root directory | Repository root / leave blank |
| Build command | `python3 tools/build.py && python3 tools/check.py` |
| Build output directory | `dist` |
| Environment variable | `RTZ_ASSET_BASE_URL=https://your-r2-custom-domain[/prefix]` |

Every push to `main` then builds and deploys automatically. Other branches can
have isolated preview deployments. There is no GitHub Actions deployment job,
Cloudflare secret in Git, Pages Function, Worker, database or application server
to configure. [Deployment guide](docs/DEPLOYMENT.md) covers the exact setup,
CORS, media updates, rollbacks and preview origins.

## Repository layout

```text
site/                  Website and pinned, ready-to-serve emulator runtimes
config/                Edition launch profiles and deployment settings
media/catalog.json     Public download metadata only; no game bytes
private-assets/        Ignored local game/firmware inputs
tools/                 Build, preview, asset and runtime maintenance helpers
runtime-port/          Modified emulator source, source pins and build patches
docs/                  Deployment and runtime documentation
dist/                  Ignored generated Pages output
```

`python tools/check.py` is a small current-build sanity check, not an accumulated
historical regression suite or a claim of a complete gameplay test. Runtime
rebuilding is optional maintenance; see [docs/RUNTIMES.md](docs/RUNTIMES.md).
Normal Pages deployments use the checked-in emulator binaries and do not build
C++/WebAssembly or install the emulator SDK.

For DOS games, a short touch taps the left mouse button; holding still for
half a second clicks the right button instead. Physical mouse input is
unchanged. Moving away or using multiple fingers cancels the touch gesture.
The optional input-logic check is `node tools/test-mouse-input.cjs` (Node.js is
only needed for this check, not for building or running the website).

## Media and licences

Only host game media/firmware you are authorised to distribute. This repository
does not grant rights to the game, console BIOS or MT-32 ROMs. The favicon is
original game artwork and is separately attributed.

Third-party emulators retain their own GPL/LGPL and other notices. The source
pins, local modifications, rebuild steps and distribution checklist are in
[docs/RUNTIMES.md](docs/RUNTIMES.md). Do not remove their notices or omit any
corresponding source required when publishing their binaries. No blanket
licence is applied to the original website code here.
