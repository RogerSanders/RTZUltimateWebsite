/* Reads ZIP directory metadata without inflating an ISO/BIN in the browser.
 * js-dos initFs unpacks the ZIP into its own virtual filesystem on startup.
 */
(function(root) {
  'use strict';
  function archiveEntries(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const min = Math.max(0, bytes.length - 65557);
    let end = -1;
    for (let i = bytes.length - 22; i >= min; i--) {
      if (dv.getUint32(i, true) === 0x06054b50 && i + 22 + dv.getUint16(i + 20, true) <= bytes.length) {
        end = i;
        break;
      }
    }
    if (end < 0) throw new Error('Archive is not a readable ZIP file');
    const count = dv.getUint16(end + 10, true);
    const size = dv.getUint32(end + 12, true);
    const offset = dv.getUint32(end + 16, true);
    if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff)
      throw new Error('ZIP64 not supported; use standard ZIP for this disc');
    if (offset + size > end) throw new Error('Invalid ZIP central directory');
    const decoder = new TextDecoder('utf-8');
    const names = [];
    let pos = offset;
    for (let i = 0; i < count; ++i) {
      if (pos + 46 > bytes.length || dv.getUint32(pos, true) !== 0x02014b50)
        throw new Error('Invalid ZIP central directory entry');
      const len = dv.getUint16(pos + 28, true);
      const extra = dv.getUint16(pos + 30, true);
      const comment = dv.getUint16(pos + 32, true);
      if (pos + 46 + len + extra + comment > bytes.length)
        throw new Error('Truncated ZIP entry');
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + len)).replaceAll('/', '\\');
      if (name && !name.endsWith('\\')) names.push(name);
      pos += 46 + len + extra + comment;
    }
    return names;
  }
  function pickDiscImage(data) {
    const names = archiveEntries(data);
    const cue = names.find((n) => /\.cue$/i.test(n));
    const iso = names.find((n) => /\.iso$/i.test(n));
    const chosen = cue || iso;
    if (!chosen) throw new Error('Disc ZIP needs a .iso or .cue file; CUE archives must also include all referenced BIN files');
    if (chosen.split('\\').some((n) => n === '..' || n === '.' || !n))
      throw new Error('Unsafe path inside disc ZIP');
    return { entry: chosen, format: cue ? 'cue' : 'iso' };
  }
  root.RTZ_DiscArchive = { archiveEntries, pickDiscImage };
})(typeof window !== 'undefined' ? window : globalThis);
