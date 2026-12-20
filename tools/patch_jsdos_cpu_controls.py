"""Apply the small RTZ speed-control patch to pinned js-dos 8.5.4.

All ten RTZ DOS launch profiles explicitly use fixed 25000 cycles. Keep the
frontend's initial state aligned, and restore that budget on leaving auto mode.
The emulator configuration and initial backend events remain unchanged.
"""
import difflib
import hashlib
import json
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
ORIGINAL = BASE / '.vendor-build/node_modules/js-dos/dist'
DEST = BASE / 'site/vendor/js-dos'
PRISTINE_SHA256 = '418dd5851377aa336af3abede5d57d68599a820fca34a50d8763fe87b39c9670'


def replace_once(text, before, after):
    assert text.count(before) == 1, f'Pinned js-dos fragment changed: {before}'
    return text.replace(before, after)


def patch():
    data = (ORIGINAL / 'js-dos.js').read_bytes()
    assert hashlib.sha256(data).hexdigest() == PRISTINE_SHA256
    text = data.decode('utf-8')
    text = replace_once(text, 'cpuAuto:!0,cycles:"3000"', 'cpuAuto:!1,cycles:"25000"')
    text = replace_once(text,
        'e.canSetCycles&&a>0?e.sendBackendEvent({type:"wc-trigger-event",event:"cycles:"+a}):e.canSetCycles=!0}),[e,a])',
        'e.canSetCycles&&a>0&&!o?e.sendBackendEvent({type:"wc-trigger-event",event:"cycles:"+a}):e.canSetCycles=!0}),[e,a,o])')
    # Generated columns changed: don't advertise the now-inaccurate npm map.
    text = replace_once(text, '//# sourceMappingURL=js-dos.js.map',
        '// RTZ UI patch: readable source diff is runtime-port/patches/js-dos-cpu-controls.patch')
    (DEST / 'js-dos.js').write_text(text, encoding='utf-8', newline='')

    # Keep a readable, applicable source-level equivalent from npm's own map.
    source_map = json.loads((ORIGINAL / 'js-dos.js.map').read_text(encoding='utf-8'))
    changes = {
        '../src/store/dos.ts': [('cpuAuto: true,', 'cpuAuto: false,'),
                               ('cycles: "3000",', 'cycles: "25000",')],
        '../src/window/dos/dos-runtime.tsx': [
            ('if ((ci as any).canSetCycles && cycles > 0)',
             'if ((ci as any).canSetCycles && cycles > 0 && !cpuAuto)'),
            ('}, [ci, cycles]);', '}, [ci, cycles, cpuAuto]);')],
    }
    diffs = []
    for name, edits in changes.items():
        before = source_map['sourcesContent'][source_map['sources'].index(name)]
        after = before
        for old, new in edits:
            after = replace_once(after, old, new)
        relative = name.removeprefix('../')
        diffs.extend(difflib.unified_diff(before.splitlines(True), after.splitlines(True),
                     fromfile='a/' + relative, tofile='b/' + relative))
    (BASE / 'runtime-port/patches/js-dos-cpu-controls.patch').write_text(
        ''.join(diffs), encoding='utf-8', newline='')
    print('Patched js-dos speed UI: Auto Adjust off, fixed 25000, restore fixed cycles on toggle-off')


if __name__ == '__main__':
    patch()
