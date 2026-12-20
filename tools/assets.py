#!/usr/bin/env python3
"""Register private media, package an installed port's ISO, or upload immutable R2 objects."""
from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import urlsplit

from common import CATALOG, PRIVATE, ROLES, asset_path, digest, editions, object_key, read_json, validate_catalog, write_json


def inspect_zip(path, profile, role, crc=False):
    with zipfile.ZipFile(path) as archive:
        names = [e.filename.replace('\\', '/') for e in archive.infolist() if not e.is_dir()]
        if not names or len(names) != len(set(n.lower() for n in names)):
            raise ValueError('Empty/duplicate-entry archive: ' + str(path))
        for name in names:
            if name.startswith('/') or '..' in name.split('/') or ':' in name:
                raise ValueError('Unsafe archive entry: ' + name)
            if re.fullmatch(r'(?:GAME\.\d{3}|SAVE.*\.SAV)', name.rsplit('/', 1)[-1], re.I):
                raise ValueError('Player save found in initial game payload: ' + name)
        if role == 'disc':
            if profile.get('discFormat') == 'directory':
                if not all(n.startswith(profile['discDirectory'] + '/') or n.startswith('MT32/') for n in names):
                    raise ValueError('Directory-disc mount does not match archive')
            elif profile.get('discFormat') == 'cue':
                cues = [n for n in names if n.lower().endswith('.cue')]
                if len(cues) != 1:
                    raise ValueError('Expected exactly one CUE')
                text = archive.read(cues[0]).decode('utf-8-sig')
                prefix = cues[0].rsplit('/', 1)[0] + '/' if '/' in cues[0] else ''
                tracks = re.findall(r'^\s*FILE\s+"([^"]+)"', text, re.I | re.M)
                if not tracks or any((prefix + n).lower() not in {s.lower() for s in names} for n in tracks):
                    raise ValueError('CUE references missing track data')
            elif not any(n.lower().endswith('.iso') for n in names):
                raise ValueError('No ISO in disc archive')
        if crc and archive.testzip() is not None:
            raise ValueError('ZIP CRC verification failed: ' + str(path))


def register(selected, crc=False):
    catalog = read_json(CATALOG) if CATALOG.is_file() else {'version': 1, 'editions': {}}
    profiles = editions()
    for name in selected or profiles:
        p = profiles[name]
        roles = (['game', 'bios'] if p['engine'] == 'emulatorjs' else
                 (['disc'] if p.get('requiresInstall') else ['cDrive'] + (['disc'] if p['discFormat'] != 'none' else [])))
        assets = {}
        for role in roles:
            filename = p['biosFile'] if role == 'bios' else ROLES[role]
            item = {'file': filename}
            path = asset_path(name, item)
            if role != 'bios':
                inspect_zip(path, p, role, crc)
            item.update(bytes=path.stat().st_size, sha256=digest(path))
            assets[role] = item
        catalog['editions'][name] = {'assets': assets}
        print('Registered:', name, flush=True)
    write_json(CATALOG, validate_catalog(catalog))
    print('Updated media/catalog.json. Upload changed objects before deploying this catalog.')


def pack_port(name, iso, roms):
    if not editions()[name].get('requiresInstall'):
        raise ValueError('pack-port is for the four installer-driven DOS ports only')
    iso, roms = iso.resolve(), roms.resolve()
    files = [(iso, 'DISC.ISO')]
    # Match Munt's existing MT32 ROM directory. No emulator profiles/saves included.
    files += [(p, 'MT32/' + p.name) for p in sorted(roms.iterdir()) if p.is_file() and p.suffix.lower() == '.rom']
    if not iso.is_file() or len(files) < 3:
        raise ValueError('Need the published ISO plus control and PCM MT-32 ROM files')
    folder = PRIVATE / name
    folder.mkdir(parents=True, exist_ok=True)
    if folder.resolve() != PRIVATE.resolve() / name:
        raise ValueError('Unsafe private media output')
    fd, temporary = tempfile.mkstemp(prefix='disc-', suffix='.tmp', dir=folder)
    os.close(fd)
    temp = Path(temporary)
    try:
        with zipfile.ZipFile(temp, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=False) as archive:
            for source, entry in files:
                print('Packing:', entry, flush=True)
                archive.write(source, entry)
        inspect_zip(temp, editions()[name], 'disc', crc=True)
        temp.replace(folder / 'disc.zip')
    finally:
        temp.unlink(missing_ok=True)
    register([name])


def upload(bucket, endpoint, execute, selected, prefix=''):
    if not re.fullmatch(r'[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]', bucket):
        raise ValueError('Invalid R2 bucket name')
    parsed = urlsplit(endpoint)
    if (parsed.scheme != 'https' or not parsed.netloc.endswith('.r2.cloudflarestorage.com') or
            parsed.path not in ('', '/') or parsed.query or parsed.fragment or parsed.username is not None):
        raise ValueError('Use the HTTPS R2 S3 API endpoint, not the public download domain')
    if prefix and not re.fullmatch(r'[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*', prefix):
        raise ValueError('Prefix must be plain path components without leading/trailing slashes')
    catalog = validate_catalog(read_json(CATALOG))
    if execute and not shutil.which('aws'):
        raise ValueError('Install AWS CLI v2 for multipart-capable R2 uploads')
    for name, entry in catalog['editions'].items():
        if selected and name not in selected:
            continue
        for item in entry['assets'].values():
            path = asset_path(name, item)
            key = (prefix + '/' if prefix else '') + object_key(name, item)
            if path.stat().st_size != item['bytes'] or digest(path) != item['sha256']:
                raise ValueError('Private media differs from registered catalog: ' + str(path))
            print(('Uploading: ' if execute else 'Would upload: ') + key, flush=True)
            if execute:
                # AWS credentials stay in its normal profile/environment, never in the repo or arguments.
                subprocess.run(['aws', 's3', 'cp', str(path), f's3://{bucket}/{key}', '--endpoint-url', endpoint,
                                '--content-type', 'application/zip' if path.suffix == '.zip' else 'application/octet-stream',
                                '--cache-control', 'public, max-age=31536000, immutable', '--only-show-errors'], check=True)
    if not execute:
        print('Dry run only. Add --execute to upload. No remote objects were changed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    reg = commands.add_parser('register', help='Hash supplied media and update the checked-in catalog')
    reg.add_argument('--edition', action='append', choices=list(editions()))
    reg.add_argument('--crc', action='store_true', help='Also fully decompress/CRC-check archives')
    pack = commands.add_parser('pack-port', help='Package a published port ISO and private Munt ROMs')
    pack.add_argument('edition', choices=[name for name, p in editions().items() if p.get('requiresInstall')])
    pack.add_argument('--iso', type=Path, required=True)
    pack.add_argument('--roms', type=Path, required=True)
    put = commands.add_parser('upload', help='Dry-run or perform R2 uploads using AWS CLI v2')
    put.add_argument('--bucket', required=True)
    put.add_argument('--endpoint', required=True)
    put.add_argument('--edition', action='append', choices=list(editions()))
    put.add_argument('--execute', action='store_true')
    put.add_argument('--prefix', default='', help='Optional bucket prefix matching the public asset URL')
    args = parser.parse_args()
    try:
        if args.command == 'register':
            register(args.edition, args.crc)
        elif args.command == 'pack-port':
            pack_port(args.edition, args.iso, args.roms)
        else:
            upload(args.bucket, args.endpoint, args.execute, args.edition, args.prefix)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f'Asset preparation failed: {error}\n')
