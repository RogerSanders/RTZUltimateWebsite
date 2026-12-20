/* Return to Zork saves. IndexedDB contains saved games only, never game images. */
(() => {
  "use strict";

  const DATABASE = "return-to-zork-ultimate-local-saves";
  const STORE = "save-sets";
  // Preserve the existing Ultimate key so previous website users keep their saves.
  const GAME_KEYS = Object.freeze({
    "ultimate": "return-to-zork-ultimate-v1", // preserve existing users' saves
    "dos-floppy": "return-to-zork-dos-floppy-v1",
    "dos-cd": "return-to-zork-dos-cd-v1", // preserve existing users' saves
    "dos-reelmagic": "return-to-zork-dos-reelmagic-v1",
    "macintosh": "return-to-zork-macintosh-v1", // preserve existing users' saves
    "macintosh-ppc": "return-to-zork-macintosh-ppc-v1",
    "macintosh-mpeg": "return-to-zork-macintosh-mpeg-v1",
    "ibm-japan": "return-to-zork-ibm-japan-v1",
    "fm-towns": "return-to-zork-fm-towns-v1",
    "pc-98": "return-to-zork-pc-98-v1"
  });
  function gameKey(edition) {
    const key = GAME_KEYS[edition];
    if (!key) throw new Error(`Unknown game edition: ${edition}`);
    return key;
  }
  const MAX_FILE_BYTES = 16 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 64 * 1024 * 1024;

  function normalizedPath(path) {
    if (typeof path !== "string") return null;
    const parts = path.replaceAll("\\", "/").replace(/^\/+/, "").split("/");
    if (!parts.length || parts.some((part) => !part || part === "." || part === ".." || part.includes(":"))) return null;
    if (parts.some((part) => !/^[a-zA-Z0-9_~.\-]+$/.test(part))) return null;
    // RTZ's own save screen writes GAME.001 through GAME.012. Retain the
    // handoff's SAVE*.SAV spelling as well so existing browser saves survive.
    if (!/^(?:GAME\.\d{3}|SAVE[^/\\]*\.SAV)$/i.test(parts[parts.length - 1])) return null;
    if (parts.join("/").length > 512) return null;
    return parts.join("/");
  }

  function validate(files) {
    if (!Array.isArray(files)) throw new Error("Invalid save file collection");
    let total = 0;
    const used = new Set();
    return files.map((file) => {
      const path = normalizedPath(file?.path);
      const bytes = file?.contents;
      if (!path || !(bytes instanceof Uint8Array)) throw new Error("Invalid saved game file");
      const canonical = path.toUpperCase();
      if (used.has(canonical)) throw new Error(`Duplicate save file: ${path}`);
      used.add(canonical);
      total += bytes.byteLength;
      if (bytes.byteLength > MAX_FILE_BYTES || total > MAX_TOTAL_BYTES) {
        throw new Error("Save files exceed the local save storage safety limit");
      }
      return { path, contents: bytes };
    }).sort((a, b) => a.path.localeCompare(b.path));
  }

  function requestAsPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Browser storage request failed"));
    });
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error("IndexedDB is unavailable in this browser")); return; }
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open local save storage"));
      request.onblocked = () => reject(new Error("Local save database is blocked by another tab"));
    });
  }

  async function withStore(mode, action) {
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error || new Error("Local save storage failed"));
        tx.onabort = () => reject(tx.error || new Error("Local save storage transaction was cancelled"));
        try {
          const request = action(tx.objectStore(STORE));
          if (request) request.onsuccess = () => { result = request.result; };
        } catch (error) {
          tx.abort();
          reject(error);
        }
      });
    } finally { db.close(); }
  }

  async function load(edition = "ultimate") {
    const key = gameKey(edition);
    const data = await withStore("readonly", (store) => store.get(key));
    return validate(data?.files || []);
  }

  async function save(files, edition = "ultimate") {
    const key = gameKey(edition);
    const safe = validate(files);
    // One atomic transaction protects a complete group of save files.
    await withStore("readwrite", (store) => store.put({ files: safe, updatedAt: Date.now() }, key));
    return safe;
  }

  // The js-dos CI exposes the emulator filesystem as a tree. Traverse without
  // opening unrelated installed files, and never read the 700 MB DISC.ISO.
  function savePaths(tree) {
    const result = [];
    function walk(node, parent, isRoot) {
      if (!node || typeof node.name !== "string") return;
      const segment = isRoot && (node.name === "/" || node.name === "." || node.name === "") ? "" : node.name;
      const path = segment ? (parent ? `${parent}/${segment}` : segment) : parent;
      if (Array.isArray(node.nodes)) {
        for (const child of node.nodes) walk(child, path, false);
      } else {
        const valid = normalizedPath(path);
        if (valid) result.push(valid);
      }
    }
    if (Array.isArray(tree)) {
      for (const node of tree) walk(node, "", false);
    } else {
      walk(tree, "", true);
    }
    return [...new Set(result)].sort();
  }

  async function snapshot(ci) {
    const paths = savePaths(await ci.fsTree());
    const files = [];
    for (const path of paths) {
      // The CI documentation requires sequential filesystem operations.
      const contents = await ci.fsReadFile(path);
      files.push({ path, contents });
    }
    return validate(files);
  }

  function equal(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].path !== b[i].path || a[i].contents.byteLength !== b[i].contents.byteLength) return false;
      const x = a[i].contents, y = b[i].contents;
      for (let j = 0; j < x.byteLength; j++) if (x[j] !== y[j]) return false;
    }
    return true;
  }

  function createWatcher(ci, initialFiles, onStatus, intervalMs, edition = "ultimate") {
    gameKey(edition);
    let stored = validate(initialFiles);
    let candidate = null;
    let timer = null;
    let chain = Promise.resolve();
    let stopped = false;
    let pollPending = false;

    async function perform(force) {
      if (!force) {
        const current = await snapshot(ci);
        // Never wipe a previously good collection solely because a running
        // emulator temporarily reports no saves (e.g. while rebuilding files).
        if (current.length === 0 && stored.length > 0) return;
        if (equal(current, stored)) { candidate = null; return; }
        if (!equal(current, candidate)) { candidate = current; return; }
        stored = await save(current, edition);
        candidate = null;
        onStatus("saved", stored.length);
        return;
      }

      // For an explicit flush, read twice to avoid persisting a partial write.
      const first = await snapshot(ci);
      await new Promise((resolve) => setTimeout(resolve, 350));
      const second = await snapshot(ci);
      if (!equal(first, second)) {
        throw new Error("Game files are still changing. Finish saving in-game and try again.");
      }
      if (second.length === 0 && stored.length > 0) {
        // Prevent accidental loss if filesystem enumeration was unsuccessful.
        throw new Error("No saved games visible on C:. Existing browser saves were preserved.");
      }
      if (!equal(second, stored)) {
        stored = await save(second, edition);
      }
      candidate = null;
      onStatus("saved", stored.length);
    }

    function sync(force = false) {
      if (stopped) return chain;
      const result = chain.then(() => perform(force));
      chain = result.catch((error) => {
        onStatus("error", stored.length, error);
      });
      return result;
    }

    function start() {
      if (timer) return;
      stopped = false;
      timer = setInterval(() => {
        // A slow worker/storage operation must not accumulate a queue of
        // obsolete one-second polls. Explicit final captures still serialize.
        if (pollPending || stopped) return;
        pollPending = true;
        void sync(false).catch(() => {}).finally(() => { pollPending = false; });
      }, intervalMs);
    }

    function stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      // Import must await already-queued writes before replacing the save set.
      return chain;
    }

    return { start, stop, sync };
  }

  window.RTZ_SAVES = Object.freeze({ load, save, snapshot, savePaths, equal, createWatcher, validate });
})();
