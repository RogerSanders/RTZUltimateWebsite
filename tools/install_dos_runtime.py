#!/usr/bin/env python3
"""Install a rebuilt custom DOS core and its browser worker footer."""
import argparse
from common import ROOT


def install(classic):
    core = 'wdosbox' if classic else 'wdosbox-x'
    build = ROOT / ('.work/classic-build/emulators' if classic else '.work/wasm-build/emulators')
    stock = (ROOT / '.vendor-build/node_modules/emulators/dist' / (core + '.js')).read_text(encoding='utf-8')
    end = stock.index('\nvar worker =')
    start = stock.find('\n!function ')
    sockdrive = stock[start:end] if 0 <= start < end else ''
    template = (ROOT / '.vendor-src/emulators/src/dos/dosbox/ts/worker-server.js').read_text(encoding='utf-8')
    footer = template.replace('@SOCKDRIVE@', sockdrive).replace(
        '@MODULE_NAME@', 'WDOSBOX' if classic else 'WDOSBOXX')
    target = ROOT / 'site/emulators-reelmagic'
    (target / (core + '.js')).write_text((build / (core + '.js')).read_text(encoding='utf-8') + '\n' + footer,
                                      encoding='utf-8', newline='')
    import shutil
    shutil.copy2(build / (core + '.wasm'), target / (core + '.wasm'))
    print('Installed', core, 'only. Verify playback/input/audio and lock the new files before publishing.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--classic', action='store_true', help='Install classic; default installs X')
    install(parser.parse_args().classic)
