"""Vendor only the pinned streaming SHA-256 helper, never rebuild emulators."""
import json
import shutil
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]


def main():
    source = BASE / '.vendor-build/node_modules/hash-wasm'
    assert json.loads((source / 'package.json').read_text())['version'] == '4.12.0'
    dest = BASE / 'site/vendor/hash-wasm'
    dest.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source / 'dist/sha256.umd.min.js', dest / 'sha256.umd.min.js')
    shutil.copy2(source / 'LICENSE', dest / 'LICENSE')
    print('Vendored hash-wasm 4.12.0 streaming SHA-256 + MIT licence')


if __name__ == '__main__':
    main()
