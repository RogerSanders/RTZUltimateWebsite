"""Wire master volume through the pinned emulators 8.5.3 AudioWorklet output."""
import argparse
import difflib
import hashlib
from pathlib import Path

from common import ROOT
from patch_jsdos_cpu_controls import replace_once


SOURCE_EDITS = {
    'src/dos/dosbox/ts/audio-worklet.ts': [
        ('dispose: () => void }', 'dispose: () => void, setVolume: (volume: number) => void }'),
        ('    let node: AudioWorkletNode | undefined;',
         '    let node: AudioWorkletNode | undefined;\n    let gain: GainNode | undefined;'),
        ('        node = undefined;', '        node = undefined;\n        gain?.disconnect();\n        gain = undefined;'),
        ('        node.connect(context.destination);',
         '        gain = context.createGain();\n        node.connect(gain);\n        gain.connect(context.destination);'),
        ('        return { port: node.port, dispose };', '''        return { port: node.port, dispose, setVolume: (volume: number) => {
            if (gain && context) {
                const value = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1;
                const now = context.currentTime;
                gain.gain.cancelScheduledValues(now);
                gain.gain.setValueAtTime(gain.gain.value, now);
                gain.gain.linearRampToValueAtTime(value, now + 0.01);
            }
        } };'''),
    ],
    'src/dos/dosbox/ts/direct.ts': [
        ('        exit: () => {', '        setSoundVolume: (volume: number) => audio?.setVolume(volume),\n        exit: () => {'),
    ],
    'src/dos/dosbox/ts/worker.ts': [
        ('        exit: () => {', '        setSoundVolume: (volume: number) => audio?.setVolume(volume),\n        exit: () => {'),
    ],
    'src/protocol/protocol.ts': [
        ('    exit?: () => void;', '    setSoundVolume?: (volume: number) => void;\n    exit?: () => void;'),
        ('    public soundFrequency() {', '''    public setSoundVolume(volume: number) {
        this.transport.setSoundVolume?.(volume);
    }

    public soundFrequency() {'''),
    ],
    'src/emulators.ts': [
        ('    soundFrequency: () => number;',
         '    soundFrequency: () => number;\n    setSoundVolume?: (volume: number) => void;'),
    ],
}


def patch(source_root=None):
    target = ROOT / 'site/emulators-reelmagic/emulators.js'
    original = target.read_bytes()
    if b'setSoundVolume(e){this.transport.setSoundVolume?.(e)}' in original:
        print('AudioWorklet master volume is already installed')
        return
    assert hashlib.sha256(original).hexdigest() == '52598b412977a892fa81c5613c653ed233e06732972c02897d8eac115b941075'
    text = original.decode('utf-8')
    for before, after in [
        ('n.createAudioPort=async function(){let e,t,s;', 'n.createAudioPort=async function(){let e,t,s,a;'),
        ('s?.disconnect(),s=void 0,void 0!==t', 's?.disconnect(),s=void 0,a?.disconnect(),a=void 0,void 0!==t'),
        ('s.connect(t.destination),', 'a=t.createGain(),s.connect(a),a.connect(t.destination),'),
        ('{port:s.port,dispose:o}}catch', '{port:s.port,dispose:o,setVolume:e=>{if(a&&t){const n=Number.isFinite(e)?Math.max(0,Math.min(1,e)):1,s=t.currentTime;a.gain.cancelScheduledValues(s),a.gain.setValueAtTime(a.gain.value,s),a.gain.linearRampToValueAtTime(n,s+.01)}}}}catch'),
        ('exit:()=>{u?.dispose(),', 'setSoundVolume:e=>u?.setVolume(e),exit:()=>{u?.dispose(),'),
        ('exit:()=>{f?.dispose(),', 'setSoundVolume:e=>f?.setVolume(e),exit:()=>{f?.dispose(),'),
        ('soundFrequency(){return this.freq}', 'soundFrequency(){return this.freq}setSoundVolume(e){this.transport.setSoundVolume?.(e)}'),
    ]:
        text = replace_once(text, before, after)
    if source_root:
        diffs = []
        for name, edits in SOURCE_EDITS.items():
            before = (source_root / name).read_text(encoding='utf-8')
            after = before
            for old, new in edits:
                after = replace_once(after, old, new)
            diffs.extend(difflib.unified_diff(before.splitlines(True), after.splitlines(True),
                                             fromfile='a/' + name, tofile='b/' + name))
        (ROOT / 'runtime-port/patches/emulators-volume.patch').write_text(''.join(diffs), encoding='utf-8', newline='')
    target.write_text(text, encoding='utf-8', newline='')
    print('Patched AudioWorklet master gain, both transports, and per-session volume API')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-root', type=Path, help='Optionally regenerate the readable diff from pinned source')
    patch(parser.parse_args().source_root)
