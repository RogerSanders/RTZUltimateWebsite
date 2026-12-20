/* Adapter for the pinned EmulatorJS cores' native save containers (not states).
 * Uses their own export path and IDBFS, never guesses or edits IndexedDB schema. */
(() => {
  'use strict';
  window.RTZ_ConsoleSaves = (emulator) => {
    const manager = emulator.gameManager, fs = manager.FS;
    let chain = Promise.resolve(), retired = false;
    const run = (fn) => {
      const result = chain.then(() => {
        if (retired) throw new Error('This session has ended for save replacement');
        return fn();
      });
      chain = result.catch(() => {});
      return result;
    };
    function pathInfo() {
      const path = manager.getSaveFilePath();
      if (typeof path !== 'string' || !path.startsWith('/data/saves/') || path.includes('/../')) throw new Error('Unexpected console save path');
      const name = path.split('/').pop();
      window.RTZ_SaveTransfer.checked([{path: name, contents: new Uint8Array()}]);
      return {path, name};
    }
    async function flush() {
      // Drain IDBFS autoPersist's queued/running pass as well as explicit sync.
      const mount = fs.lookupPath?.('/data/saves')?.node?.mount;
      const deadline = Date.now() + 15000;
      while (mount?.idbPersistState) {
        if (Date.now() > deadline) throw new Error('Console save writes have not finished');
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      await new Promise((resolve, reject) => fs.syncfs(false, error => error ? reject(error) : resolve()));
    }
    async function sync() { manager.saveSaveFiles(); await flush(); }
    return Object.freeze({
      sync: () => run(sync),
      snapshot: () => run(async () => {
        await sync();
        const {path, name} = pathInfo();
        if (!fs.analyzePath(path).exists) throw new Error('No native console save file is available yet');
        return window.RTZ_SaveTransfer.checked([{path: name, contents: new Uint8Array(fs.readFile(path))}]);
      }),
      replace: (files) => run(async () => {
        const {path, name} = pathInfo();
        const safe = window.RTZ_SaveTransfer.checked(files);
        if (safe.length !== 1 || safe[0].path !== name) throw new Error(`This console requires the native save file named ${name}`);
        const wasPaused = emulator.paused;
        const save = manager.saveSaveFiles;
        // Stop every producer before changing IDBFS: emulation, interval saves,
        // explicit save requests, and EmulatorJS's unload/exit restart callback.
        emulator.pause(true);
        emulator.started = false;
        clearInterval(emulator.saveSaveInterval);
        emulator.saveSaveInterval = null;
        manager.saveSaveFiles = () => {};
        let previous, existed = false, changed = false;
        try {
          await flush();
          existed = fs.analyzePath(path).exists;
          previous = existed ? new Uint8Array(fs.readFile(path)) : null;
          manager.mkdir(path.slice(0, path.lastIndexOf('/')));
          changed = true;
          fs.writeFile(path, safe[0].contents);
          await flush();
          // Parent destroys this frozen iframe before launching a fresh core.
          // Do not load the imported RAM into an old running game.
          retired = true;
        } catch (error) {
          try {
            if (changed) {
              if (previous) fs.writeFile(path, previous);
              else if (!existed && fs.analyzePath(path).exists) fs.unlink(path);
              await flush();
            }
          } finally {
            manager.saveSaveFiles = save;
            emulator.started = true;
            emulator.handleSpecialOptions('save-save-interval', emulator.getSettingValue('save-save-interval') || '30');
            if (!wasPaused) emulator.play(true);
          }
          throw error;
        }
      })
    });
  };
})();
