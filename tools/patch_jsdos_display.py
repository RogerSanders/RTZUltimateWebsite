"""Guarded, reproducible js-dos 8.5.4 renderer hook, after the CPU UI patch.

The readable implementation lives in site/dos-render.js. No WASM is modified.
"""
import difflib
import hashlib
import json
from pathlib import Path
import patch_jsdos_cpu_controls as cpu

BASE = Path(__file__).resolve().parents[1]


def main():
    cpu.patch()
    target = BASE/'site/vendor/js-dos/js-dos.js'
    text = target.read_text(encoding='utf-8')
    edits = [
        ('["pixelated","smooth"]', '["pixelated","smooth","scanlines"]'),
        ('e.style.imageRendering="smooth"===t?"auto":t',
         'globalThis.RTZ_DOSRender?globalThis.RTZ_DOSRender.setMode(e,t):e.style.imageRendering="smooth"===t?"auto":"pixelated"'),
        ('function ic(e,t,n,o){const r=n.gl??e.getContext("webgl");',
         'function ic(e,t,n,o){if(globalThis.RTZ_DOSRender)return globalThis.RTZ_DOSRender.webGl(e,t,n,o);const r=n.gl??e.getContext("webgl");'),
    ]
    for old, new in edits:
        text = cpu.replace_once(text, old, new)
    # Both explicit Canvas and offscreen rendering retain the ordinary image,
    # with a clear message when a WebGL-only filter cannot be applied.
    old = 'const o=e.getContext("2d");'
    # This exact fragment occurs only in the js-dos Canvas renderer.
    text = cpu.replace_once(text, old,
        'globalThis.RTZ_DOSRender?.fallback(e);'+old)
    text = cpu.replace_once(text,
        'r=function(e,t,n){let o=0,r=0;const i=()=>{rc(e,o,r,n)}',
        'r=function(e,t,n){globalThis.RTZ_DOSRender?.fallback(e);let o=0,r=0;const i=()=>{rc(e,o,r,n)}')
    text = cpu.replace_once(text,
        '// RTZ UI patch: readable source diff is runtime-port/patches/js-dos-cpu-controls.patch',
        '// RTZ UI patches: runtime-port/patches/js-dos-cpu-controls.patch and js-dos-display.patch')
    target.write_text(text, encoding='utf-8', newline='')
    source_map = json.loads((cpu.ORIGINAL/'js-dos.js.map').read_text())
    source_edits = {
        '../src/store/dos.ts': [('["pixelated", "smooth"]', '["pixelated", "smooth", "scanlines"]')],
        '../src/window/dos/dos-runtime.tsx': [
            ('canvas.style.imageRendering = rendering === "smooth" ? "auto" : rendering;',
             'if ((globalThis as any).RTZ_DOSRender) {\n'
             '            (globalThis as any).RTZ_DOSRender.setMode(canvas, rendering);\n'
             '        } else {\n'
             '            canvas.style.imageRendering = rendering === "smooth" ? "auto" : "pixelated";\n'
             '        }')],
        '../src/window/dos/render/webgl.ts': [
            ('    const gl = nonSerializableStore.gl ?? canvas.getContext("webgl");',
             '    if ((globalThis as any).RTZ_DOSRender) {\n'
             '        return (globalThis as any).RTZ_DOSRender.webGl(canvas, ci, nonSerializableStore, forceAspect);\n'
             '    }\n    const gl = nonSerializableStore.gl ?? canvas.getContext("webgl");')],
        '../src/window/dos/render/canvas.ts': [
            ('    const context = canvas.getContext("2d");',
             '    (globalThis as any).RTZ_DOSRender?.fallback(canvas);\n    const context = canvas.getContext("2d");')],
        '../src/window/dos/render/offscreen.ts': [
            ('    let frameWidth = 0;',
             '    (globalThis as any).RTZ_DOSRender?.fallback(canvas);\n    let frameWidth = 0;')],
    }
    diffs=[]
    for name, changes in source_edits.items():
        before=source_map['sourcesContent'][source_map['sources'].index(name)]
        after=before
        for old,new in changes:
            after=cpu.replace_once(after,old,new)
        name=name.removeprefix('../')
        diffs.extend(difflib.unified_diff(before.splitlines(True),after.splitlines(True),
                     fromfile='a/'+name,tofile='b/'+name))
    (BASE/'runtime-port/patches/js-dos-display.patch').write_text(''.join(diffs),encoding='utf-8',newline='')
    manifest_file=BASE/'site/vendor/manifest.json'
    if manifest_file.is_file():
        manifest=json.loads(manifest_file.read_text())
        for entry in manifest['files']:
            if entry['path']=='js-dos/js-dos.js':
                data=target.read_bytes()
                entry.update(bytes=len(data),sha256=hashlib.sha256(data).hexdigest())
        manifest_file.write_text(json.dumps(manifest,indent=2)+'\n')
    print('Patched js-dos display: pixelated / smooth / scanlines, shared WebGL renderer')


if __name__ == '__main__':
    main()
