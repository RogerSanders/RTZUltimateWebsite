# Website maintenance

- This is a standalone static website. Do not introduce dependencies on a
  parent game/research repository or copy proprietary media into Git/dist.
- Preserve the thirteen edition IDs and browser save keys. Game downloads
  happen only after Play; saved games and the 3 GiB download cache are separate.
- Build: `python tools/build.py` with RTZ_ASSET_BASE_URL set. Local preview:
  `python tools/serve.py`. Check: `python tools/check.py`.
- Pages deploys dist/ from main through native Git integration. Upload new
  content-hashed R2 media before pushing a changed media/catalog.json.
- Preserve bundled emulator notices and corresponding source/build materials.
  Do not replace the tested runtimes with stock npm/CDN versions during a site
  build. Runtime maintenance is documented separately in docs/RUNTIMES.md.
- Keep this repository focused: current implementation, build/deploy helpers
  and concise maintenance docs, not historical investigations or test archives.
