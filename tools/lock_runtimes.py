#!/usr/bin/env python3
"""Record the intentionally selected emulator files, after runtime verification."""
import argparse
from common import ROOT, digest, write_json


def lock():
    files = {}
    for folder in ('vendor', 'emulators-reelmagic'):
        for path in sorted((ROOT / 'site' / folder).rglob('*')):
            if path.is_file():
                files[path.relative_to(ROOT / 'site').as_posix()] = {
                    'bytes': path.stat().st_size, 'sha256': digest(path)}
    write_json(ROOT / 'runtimes.lock.json', {
        'version': 1,
        'features': ['DOSBox classic and DOSBox-X', 'Munt MT-32', 'ReelMagic MPEG',
                     'MADE absolute mouse', 'PC-FX, PlayStation and Saturn'],
        'files': files})
    print(f'Locked {len(files)} runtime files. Review the diff before committing.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true', required=True,
                        help='Explicitly accept the currently verified runtime binaries')
    parser.parse_args()
    lock()
