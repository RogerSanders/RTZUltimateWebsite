#!/usr/bin/env python3
"""Recreate the pinned browser frontend/console runtime; leaves both custom DOS cores intact."""
import json
import runpy
import shutil
from common import ROOT


def copy(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)


def main():
    modules = ROOT / '.vendor-build/node_modules'
    packages = json.loads((ROOT / 'runtime-packages.json').read_text())['dependencies']
    for name, version in packages.items():
        if json.loads((modules / name / 'package.json').read_text())['version'] != version:
            raise ValueError('Unexpected npm package version: ' + name)
    jsdos = ROOT / 'site/vendor/js-dos'
    jsdos.mkdir(parents=True, exist_ok=True)
    for name in ('js-dos.js', 'js-dos.css'):
        copy(modules / 'js-dos/dist' / name, jsdos / name)
    runpy.run_path(str(ROOT / 'tools/patch_jsdos_display.py'), run_name='__main__')
    runpy.run_path(str(ROOT / 'tools/patch_jsdos_audio.py'), run_name='__main__')
    runpy.run_path(str(ROOT / 'tools/patch_emulators_volume.py'), run_name='__main__')
    runpy.run_path(str(ROOT / 'tools/vendor_hash.py'), run_name='__main__')
    target = ROOT / 'site/vendor/emulatorjs'
    shutil.copytree(modules / '@emulatorjs/emulatorjs/data', target / 'data', dirs_exist_ok=True)
    copy(modules / '@emulatorjs/emulatorjs/LICENSE', target / 'LICENSE')
    source = target / 'data/src/emulator.js'
    text = source.read_text(encoding='utf-8')
    before = '            this.checkSupportedOpts();\n            this.setupDisksMenu();'
    after = '            this.checkSupportedOpts();\n            this.setupSettingsMenu();\n            this.setupDisksMenu();'
    if text.count(before) != 1:
        raise ValueError('Pinned EmulatorJS source changed')
    text = text.replace(before, after).replace(
        '            this.setupSettingsMenu();\n            this.loadSettings();', '            this.loadSettings();')
    before = '    initGameCore(js, wasm, thread) {\n'
    after = (before + '        if (window.RTZ_ConsoleWakeLock) {\n'
             '            js = window.RTZ_ConsoleWakeLock.prepareCore(js);\n'
             '        }\n')
    if text.count(before) != 1:
        raise ValueError('Pinned EmulatorJS core-script loader changed')
    text = text.replace(before, after)
    source.write_text(text, encoding='utf-8')
    scripts = ('emulator.js', 'nipplejs.js', 'shaders.js', 'storage.js', 'gamepad.js',
               'GameManager.js', 'socket.io.min.js', 'compression.js')
    (target / 'data/emulator.min.js').write_text('\n;\n'.join(
        (target / 'data/src' / name).read_text(encoding='utf-8') for name in scripts), encoding='utf-8')
    copy(target / 'data/emulator.css', target / 'data/emulator.min.css')
    for core in ('mednafen_pcfx', 'mednafen_psx_hw', 'yabause'):
        package = modules / ('@emulatorjs/core-' + core)
        for path in package.glob('*.data'):
            copy(path, target / 'data/cores' / path.name)
        for path in (package / 'reports').glob('*.json'):
            copy(path, target / 'data/cores/reports' / path.name)
    print('Vendored pinned frontends and three console cores. Custom DOS cores were not overwritten.')
    print('Test the resulting runtime, then use tools/lock_runtimes.py --write.')


if __name__ == '__main__':
    main()
