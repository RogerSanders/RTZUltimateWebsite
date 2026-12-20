/* Feed verified media to EmulatorJS through its existing download API.
 * Retain original URL/file names and game IDs: native save paths must not move.
 * Core/BIOS install/decompression and IDBFS are otherwise untouched.
 */
(() => {
  'use strict';
  window.RTZ_ConsoleMediaCache = (emulator, assets, options) => {
    const cache = window.RTZ_GameCache.create(options);
    const original = emulator.downloadFile.bind(emulator);
    emulator.downloadFile = (path, progress, notWithPath, opts = {}) => {
      const asset = Object.values(assets).find(item => item.source === path);
      if (!asset || !notWithPath) return original(path,progress,notWithPath,opts);
      if (opts.method === 'HEAD') return Promise.resolve({headers:{'content-length':String(asset.bytes)}});
      return cache.read(asset, {
        onProgress(bytes,total,phase) { progress?.(" " + Math.floor(bytes / total * 100) + "% (" + phase.toLowerCase() + ")"); }
      }).then(async blob => ({headers:{'content-length':String(asset.bytes)},data:await blob.arrayBuffer()}))
        .catch(error => {emulator.startGameError(error.message); return -1;});
    };
  };
})();
