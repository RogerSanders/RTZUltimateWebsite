"""Reproducible audio activation and volume fixes for js-dos 8.5.4."""
import difflib
import json

import patch_jsdos_cpu_controls as cpu


OLD_START = (
    'const u=()=>{null!==r&&"suspended"===r.state&&r.resume()};'
    'return document.addEventListener("pointerdown",u,{once:!0}),'
    'document.addEventListener("keydown",u,{once:!0}),'
)
NEW_START = (
    'const u=e=>{if("pointerdown"!==e.type||"mouse"===e.pointerType)'
    'null!==r&&("suspended"===r.state||"interrupted"===r.state)&&r.resume().catch((()=>{}))};'
    'const d=["pointerdown","pointerup","touchend","keydown"];'
    'd.forEach((e=>document.addEventListener(e,u,{capture:!0,passive:!0})));return '
)
OLD_END = 'document.removeEventListener("pointerdown",u),document.removeEventListener("keydown",u)'
NEW_END = 'd.forEach((e=>document.removeEventListener(e,u,!0)))'


def main():
    target = cpu.DEST / 'js-dos.js'
    text = target.read_text(encoding='utf-8')
    text = cpu.replace_once(text, OLD_START, NEW_START)
    text = cpu.replace_once(text, OLD_END, NEW_END)
    text = cpu.replace_once(text,
        'if(0===o)return null==n||n("backend-managed"),()=>{};',
        'if(0===o){null==n||n("backend-managed");const o=t((t=>e.setSoundVolume?.(t)));return()=>{o(),null==n||n("closed")}}')
    text = cpu.replace_once(text,
        '(e=>{let n=1;const o=()=>{const o=Ti(t).dos.volume;Math.abs(n-o)>=.05&&(e(o),n=o)};return t.subscribe(o)})',
        '(e=>{let n=NaN;const o=()=>{const o=Ti(t).dos.volume;n!==o&&(e(o),n=o)};o();return t.subscribe(o)})')
    text = cpu.replace_once(text,
        '// RTZ UI patches: runtime-port/patches/js-dos-cpu-controls.patch and js-dos-display.patch',
        '// RTZ UI patches: runtime-port/patches/js-dos-cpu-controls.patch, js-dos-display.patch and js-dos-audio-unlock.patch')

    source_map = json.loads((cpu.ORIGINAL / 'js-dos.js.map').read_text(encoding='utf-8'))
    source_name = '../src/window/dos/sound/audio-node.ts'
    before = source_map['sourcesContent'][source_map['sources'].index(source_name)]
    old = '''    const resumeWebAudio = () => {
        if (audioContext !== null && audioContext.state === "suspended") {
            audioContext.resume();
        }
    };

    document.addEventListener("pointerdown", resumeWebAudio, { once: true });
    document.addEventListener("keydown", resumeWebAudio, { once: true });'''
    new = '''    // Observe gestures before custom canvas handlers stop propagation.
    // Touch activation happens on release; keep listeners for failed attempts
    // and for Safari interruptions later in the same emulator session.
    const resumeWebAudio = (event: Event) => {
        if (event.type === "pointerdown" && (event as PointerEvent).pointerType !== "mouse") {
            return;
        }
        if (audioContext !== null &&
            (audioContext.state === "suspended" || (audioContext.state as string) === "interrupted")) {
            audioContext.resume().catch(() => {});
        }
    };

    const audioGestures = ["pointerdown", "pointerup", "touchend", "keydown"];
    for (const type of audioGestures) {
        document.addEventListener(type, resumeWebAudio, { capture: true, passive: true });
    }'''
    after = cpu.replace_once(before, old, new)
    after = cpu.replace_once(after,
        '        stateChanged?.("backend-managed");\n        return () => {};',
        '''        stateChanged?.("backend-managed");
        const unbind = bindVolumeFn?.((volume) => ci.setSoundVolume?.(volume));
        return () => { unbind?.(); stateChanged?.("closed"); };''')
    after = cpu.replace_once(after,
        '        document.removeEventListener("pointerdown", resumeWebAudio);\n'
        '        document.removeEventListener("keydown", resumeWebAudio);',
        '        for (const type of audioGestures) {\n'
        '            document.removeEventListener(type, resumeWebAudio, true);\n'
        '        }')
    relative = source_name.removeprefix('../')
    diffs = list(difflib.unified_diff(before.splitlines(True), after.splitlines(True),
                                    fromfile='a/' + relative, tofile='b/' + relative))
    name = '../src/window/dos/dos-runtime.tsx'
    before = source_map['sourcesContent'][source_map['sources'].index(name)]
    after = cpu.replace_once(before, '            let volume = 1;', '            let volume = Number.NaN;')
    after = cpu.replace_once(after, 'if (Math.abs(volume - newVolume) >= 0.05)', 'if (volume !== newVolume)')
    after = cpu.replace_once(after, '            const unsubscribe = store.subscribe(updateVolumeIfNeeded);',
                             '            updateVolumeIfNeeded();\n            const unsubscribe = store.subscribe(updateVolumeIfNeeded);')
    # The optional method is supplied by the companion emulators-volume source patch.
    relative = name.removeprefix('../')
    diffs.extend(difflib.unified_diff(before.splitlines(True), after.splitlines(True),
                                    fromfile='a/' + relative, tofile='b/' + relative))
    diff = ''.join(diffs)
    (cpu.BASE / 'runtime-port/patches/js-dos-audio-unlock.patch').write_text(diff, encoding='utf-8', newline='')
    target.write_text(text, encoding='utf-8', newline='')
    print('Patched js-dos audio activation, native-worklet master volume, initial settings and session cleanup')


if __name__ == '__main__':
    main()
