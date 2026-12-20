# Private game inputs and public catalog

`catalog.json` contains filenames, byte counts and SHA-256 hashes only. It is
safe to put in Git. The game/firmware files themselves go in ignored
`private-assets/<edition>/` directories and must not be committed.

| Edition | Private files |
| --- | --- |
| ultimate, macintosh, macintosh-ppc, macintosh-mpeg | `disc.zip` |
| dos-floppy | `c-drive.zip` |
| dos-cd, dos-reelmagic, fm-towns, pc-98, ibm-japan | `c-drive.zip`, `disc.zip` |
| pc-fx | `game.zip`, `pcfx.rom` |
| playstation | `game.zip`, `scph5500.bin` |
| saturn | `game.zip`, `saturn_bios.bin` |

The four port archives contain `DISC.ISO` plus the private `MT32/` ROM files.
They run their own installer afresh on each launch; no preinstalled C: tree is
needed. Original DOS C: archives contain the executable/drivers and `MT32/`,
but no user saves. The DOS CD edition uses the Redump media, with short CUE
track filenames but otherwise unchanged sectors/audio. Original ReelMagic
uses its directory-disc layout under `CD/`. Console archives contain their
complete CUE/BIN/CHD media; PlayStation contains both discs and the M3U entry.

Supply the prepared payloads, then run:

```text
python tools/assets.py register --crc
```

To replace a published port ISO without depending on any parent directory:

```text
python tools/assets.py pack-port ultimate --iso "X:/YourBuild/Ultimate.iso" --roms "X:/YourPrivate/mt32-roms"
```

The same command supports `macintosh`, `macintosh-ppc` and `macintosh-mpeg`.
All paths are explicit owner inputs, not hard-coded dependencies. It packages
and verifies the ZIP before replacing the old private archive and catalog entry.
For an existing prepared payload, replace its file and run
`register --edition EDITION --crc` instead. This hashes real data, not timestamps.

Publishing is a separate step: upload changed hashed objects to R2, then commit
the catalog and let Pages rebuild. See `docs/DEPLOYMENT.md`. Source archives,
BIOS dumps and ROMs are not obtained or licensed by the website build.
