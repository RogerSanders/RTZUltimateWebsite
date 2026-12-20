/* Small, bounded save ZIPs only. Never used for disc images or emulator states.
 * Exports use ZIP STORE (portable, no dependency); imports also accept DEFLATE.
 * All entries, lengths, paths and CRCs are checked before any storage changes. */
(() => {
  'use strict';
  const MAX_FILE = 16 * 1024 * 1024, MAX_TOTAL = 64 * 1024 * 1024;
  const MAX_ZIP = MAX_TOTAL + 1024 * 1024, MAX_ENTRIES = 512;
  const MANIFEST = 'rtz-saves.json', FORMAT = 'return-to-zork-saves';
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', {fatal: true});
  const crcTable = Uint32Array.from({length: 256}, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function safePath(path) {
    if (typeof path !== 'string' || path.length > 512 || /[\\:\x00-\x1f\x7f<>"|?*]/.test(path)) throw new Error('Unsafe ZIP path');
    const parts = path.split('/');
    if (parts.some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p))) throw new Error(`Unsafe ZIP path: ${path}`);
    return path;
  }
  function checked(files) {
    if (!Array.isArray(files) || files.length > MAX_ENTRIES) throw new Error('Too many save files');
    const seen = new Set();
    let total = 0;
    return files.map(file => {
      const path = safePath(file.path), contents = file.contents;
      if (!(contents instanceof Uint8Array)) throw new Error('Invalid save bytes');
      if (seen.has(path.toLowerCase())) throw new Error(`Duplicate ZIP entry: ${path}`);
      seen.add(path.toLowerCase());
      total += contents.length;
      if (contents.length > MAX_FILE || total > MAX_TOTAL) throw new Error('Save ZIP exceeds the 16 MiB/file or 64 MiB total safety limit');
      return {path, contents};
    });
  }
  function encode(files) {
    files = checked(files);
    const entries = files.map(f => ({...f, name: encoder.encode(f.path), crc: crc32(f.contents)}));
    const localSize = entries.reduce((n, f) => n + 30 + f.name.length + f.contents.length, 0);
    const centralSize = entries.reduce((n, f) => n + 46 + f.name.length, 0);
    const bytes = new Uint8Array(localSize + centralSize + 22), view = new DataView(bytes.buffer);
    let offset = 0, central = localSize;
    for (const f of entries) {
      view.setUint32(offset, 0x04034b50, true);
      view.setUint16(offset + 4, 20, true);
      view.setUint16(offset + 6, 0x800, true);
      view.setUint16(offset + 12, 0x21, true); // valid DOS date: 1980-01-01
      view.setUint32(offset + 14, f.crc, true);
      view.setUint32(offset + 18, f.contents.length, true);
      view.setUint32(offset + 22, f.contents.length, true);
      view.setUint16(offset + 26, f.name.length, true);
      bytes.set(f.name, offset + 30); bytes.set(f.contents, offset + 30 + f.name.length);
      view.setUint32(central, 0x02014b50, true);
      view.setUint16(central + 4, 20, true); view.setUint16(central + 6, 20, true);
      view.setUint16(central + 8, 0x800, true);
      view.setUint16(central + 14, 0x21, true);
      view.setUint32(central + 16, f.crc, true);
      view.setUint32(central + 20, f.contents.length, true);
      view.setUint32(central + 24, f.contents.length, true);
      view.setUint16(central + 28, f.name.length, true);
      view.setUint32(central + 42, offset, true);
      bytes.set(f.name, central + 46);
      offset += 30 + f.name.length + f.contents.length;
      central += 46 + f.name.length;
    }
    view.setUint32(central, 0x06054b50, true);
    view.setUint16(central + 8, entries.length, true); view.setUint16(central + 10, entries.length, true);
    view.setUint32(central + 12, centralSize, true); view.setUint32(central + 16, localSize, true);
    return bytes;
  }
  async function inflate(data, size) {
    let stream;
    try { stream = new DecompressionStream('deflate-raw'); }
    catch { throw new Error('This browser cannot open compressed ZIPs. Use a current browser or an uncompressed ZIP.'); }
    const reader = new Blob([data]).stream().pipeThrough(stream).getReader();
    const output = new Uint8Array(size);
    let count = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (count + value.length > size) throw new Error('ZIP data exceeds its declared size');
        output.set(value, count); count += value.length;
      }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; }
    if (count !== size) throw new Error('Truncated ZIP entry');
    return output;
  }
  async function decode(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 22 || bytes.length > MAX_ZIP) throw new Error('Invalid or oversized save ZIP');
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557)) {
      if (v.getUint32(end, true) === 0x06054b50 && end + 22 + v.getUint16(end + 20, true) === bytes.length) break;
      end--;
    }
    if (end < Math.max(0, bytes.length - 65557)) throw new Error('ZIP directory not found');
    const count = v.getUint16(end + 10, true), centralSize = v.getUint32(end + 12, true), start = v.getUint32(end + 16, true);
    if (v.getUint16(end + 4, true) || v.getUint16(end + 6, true) || v.getUint16(end + 8, true) !== count || count > MAX_ENTRIES || start + centralSize !== end) throw new Error('Split, ZIP64 or invalid ZIP directory');
    const files = [], names = new Set(), regions = [];
    let pos = start, total = 0;
    for (let n = 0; n < count; n++) {
      if (pos + 46 > end || v.getUint32(pos, true) !== 0x02014b50) throw new Error('Invalid ZIP directory entry');
      const flags = v.getUint16(pos + 8, true), method = v.getUint16(pos + 10, true);
      const crc = v.getUint32(pos + 16, true), packed = v.getUint32(pos + 20, true), size = v.getUint32(pos + 24, true);
      const length = v.getUint16(pos + 28, true), extra = v.getUint16(pos + 30, true), comment = v.getUint16(pos + 32, true);
      const local = v.getUint32(pos + 42, true), mode = v.getUint32(pos + 38, true) >>> 16;
      if (pos + 46 + length + extra + comment > end || v.getUint16(pos + 34, true) || flags & ~0x80e || ![0, 8].includes(method) || (mode & 0xf000) === 0xa000) throw new Error('Unsupported, encrypted or unsafe ZIP entry');
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + length));
      const directory = name.endsWith('/'), path = safePath(directory ? name.slice(0, -1) : name);
      if (names.has(path.toLowerCase())) throw new Error(`Duplicate ZIP entry: ${path}`);
      names.add(path.toLowerCase());
      total += size;
      if (size > MAX_FILE || total > MAX_TOTAL || packed > MAX_ZIP || (directory && size)) throw new Error('Save ZIP exceeds its safety limit');
      if (local + 30 > start || v.getUint32(local, true) !== 0x04034b50 || v.getUint16(local + 6, true) !== flags || v.getUint16(local + 8, true) !== method) throw new Error('Invalid ZIP local header');
      const localLength = v.getUint16(local + 26, true), localExtra = v.getUint16(local + 28, true);
      const dataStart = local + 30 + localLength + localExtra, dataEnd = dataStart + packed;
      if (dataEnd > start || decoder.decode(bytes.subarray(local + 30, local + 30 + localLength)) !== name) throw new Error('ZIP header mismatch');
      if (!(flags & 8) && (v.getUint32(local + 14, true) !== crc || v.getUint32(local + 18, true) !== packed || v.getUint32(local + 22, true) !== size)) throw new Error('ZIP length/CRC header mismatch');
      regions.push([local, dataEnd]);
      files.push({path, directory, method, crc, size, dataStart, dataEnd});
      pos += 46 + length + extra + comment;
    }
    if (pos !== end) throw new Error('Invalid ZIP directory length');
    regions.sort((a, b) => a[0] - b[0]);
    if (regions.some((r, i) => i && r[0] < regions[i - 1][1])) throw new Error('Overlapping ZIP entries');
    const result = [];
    for (const f of files) {
      const data = bytes.subarray(f.dataStart, f.dataEnd);
      const contents = f.method === 8 ? await inflate(data, f.size) : data.slice();
      if (contents.length !== f.size || crc32(contents) !== f.crc) throw new Error(`Corrupt ZIP entry: ${f.path}`);
      if (!f.directory) result.push({path: f.path, contents});
    }
    return checked(result);
  }
  function pack(edition, title, kind, files) {
    const manifest = {format: FORMAT, version: 1, edition, title, kind, exportedAt: new Date().toISOString()};
    return encode([{path: MANIFEST, contents: encoder.encode(JSON.stringify(manifest, null, 2))},
      ...files.map(f => ({path: `saves/${f.path}`, contents: f.contents}))]);
  }
  async function unpack(bytes, edition, kind) {
    const entries = await decode(bytes), metadata = entries.find(f => f.path.toLowerCase() === MANIFEST);
    if (metadata) {
      if (metadata.contents.length > 16384) throw new Error('Save manifest is too large');
      let m;
      try { m = JSON.parse(decoder.decode(metadata.contents)); } catch { throw new Error('Invalid save manifest'); }
      if (m?.format !== FORMAT || m.version !== 1 || m.kind !== kind) throw new Error('Unsupported save archive format');
      if (m.edition !== edition) throw new Error(`These saves belong to ${m.title || m.edition}, not this edition`);
    }
    // No manifest: user explicitly requested treating the ZIP as this edition.
    const files = entries.filter(f => f !== metadata).map(f => ({
      path: f.path.startsWith('saves/') ? f.path.slice(6) : f.path, contents: f.contents
    }));
    checked(files);
    if (kind === 'dos') return window.RTZ_SAVES.validate(files);
    if (kind !== 'console') throw new Error('Unknown save type');
    // Cores expose one native save container, including their memory cards/RAM.
    // The child additionally requires its exact native filename before writing.
    if (files.length !== 1 || files[0].path.includes('/') || /\.state$/i.test(files[0].path)) throw new Error('Expected one native console memory-card / backup-RAM file, not save states');
    return files;
  }
  window.RTZ_SaveTransfer = Object.freeze({pack, unpack, encode, decode, checked, MAX_ZIP});
})();
