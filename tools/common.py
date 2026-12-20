"""Shared paths and validation for the standalone website build."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / 'private-assets'
CATALOG = ROOT / 'media/catalog.json'
ROLES = {'cDrive': 'c-drive.zip', 'disc': 'disc.zip', 'game': 'game.zip'}
DIGEST = re.compile(r'^[0-9a-f]{64}$')


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=True) + '\n', encoding='utf-8')


def digest(path):
    value = hashlib.sha256()
    with path.open('rb') as stream:
        while chunk := stream.read(1024 * 1024):
            value.update(chunk)
    return value.hexdigest()


def editions():
    source = read_json(ROOT / 'config/editions.json')
    return {name: {**(source['dosDefaults'] if item['engine'] == 'dosbox' else {}), **item}
            for name, item in source['editions'].items()}


def asset_path(edition, asset):
    name = asset['file']
    if edition not in editions() or PurePosixPath(name).name != name or '\\' in name:
        raise ValueError('Invalid private asset name')
    path = PRIVATE / edition / name
    if not path.resolve().is_relative_to(PRIVATE.resolve()):
        raise ValueError('Private asset escapes its directory')
    return path


def object_key(edition, asset):
    return f"games/{edition}/{asset['sha256']}/{asset['file']}"


def validate_catalog(catalog):
    if catalog.get('version') != 1 or set(catalog['editions']) != set(editions()):
        raise ValueError('Media catalog must describe all thirteen editions')
    for name, p in editions().items():
        assets = catalog['editions'][name]['assets']
        required = ({'game', 'bios'} if p['engine'] == 'emulatorjs' else
                    ({'disc'} if p.get('requiresInstall') else
                     {'cDrive'} | ({'disc'} if p['discFormat'] != 'none' else set())))
        if set(assets) != required:
            raise ValueError(f'Unexpected/missing media roles for {name}: {set(assets)}')
        for role, asset in assets.items():
            expected = p['biosFile'] if role == 'bios' else ROLES[role]
            if asset.get('file') != expected or not DIGEST.fullmatch(asset.get('sha256', '')):
                raise ValueError(f'Invalid media record: {name}/{role}')
            if type(asset.get('bytes')) is not int or not 0 < asset['bytes'] <= 4 * 1024**3:
                raise ValueError(f'Invalid media size: {name}/{role}')
            asset_path(name, asset)
    return catalog


def runtime_files():
    lock = read_json(ROOT / 'runtimes.lock.json')
    actual = {p.relative_to(ROOT / 'site').as_posix() for folder in ('vendor', 'emulators-reelmagic')
              for p in (ROOT / 'site' / folder).rglob('*') if p.is_file()}
    if actual != set(lock['files']):
        raise ValueError('Bundled runtime files differ from runtimes.lock.json')
    for name, info in lock['files'].items():
        path = ROOT / 'site' / name
        if path.stat().st_size != info['bytes'] or digest(path) != info['sha256']:
            raise ValueError('Bundled runtime has changed: ' + name)
    return lock
