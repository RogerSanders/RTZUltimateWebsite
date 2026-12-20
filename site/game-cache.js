/* Verified, bounded game downloads ONLY. Never opens save/state databases.
 * Cache API is deliberately managed independently of HTTP cache headers.
 * One origin-wide Web Lock serializes fills, eviction and clearing across tabs.
 */
(() => {
  'use strict';
  const DATA = 'rtz-game-downloads-v1', INDEX = 'rtz-game-download-index-v1';
  const LOCK = 'rtz-game-download-cache-v1', GIB = 1024 ** 3;
  const DEFAULT_BUDGET = 3 * GIB, RESERVE = 256 * 1024 ** 2;
  const PREFIX = new URL('./__game-cache-v1/', location.href).href;
  const preference = 'rtz-cache-game-downloads';
  const abort = signal => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); };
  class IntegrityError extends Error {}
  const validSize = n => Number.isSafeInteger(n) && n > 0 && n <= 4 * GIB;
  const digestPattern = /^[0-9a-f]{64}$/;
  const changed = () => window.dispatchEvent(new Event('rtz:game-cache-change'));
  const supported = () => Boolean(window.isSecureContext && window.caches && navigator.locks?.request);
  function sourceUrl(value, base) {
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid game asset URL');
    url.searchParams.delete('rtz-sha256'); url.hash = '';
    return url.href;
  }
  function validateManifest(manifest, id, p, base) {
    if (manifest?.version !== 1) throw new Error('Unsupported game release manifest');
    const required = p.engine === 'dosbox'
      ? [['cDrive', !p.requiresInstall && p.cDriveUrl], ['disc', p.discFormat !== 'none' && p.discUrl]]
      : [['game', p.gameUrl], ['bios', p.biosUrl]];
    const result = {};
    for (const [role, source] of required) {
      if (!source) continue;
      const asset = manifest.editions?.[id]?.assets?.[role];
      if (!asset || !validSize(asset.bytes) || !digestPattern.test(asset.sha256 || '')) {
        throw new Error(`Missing or invalid release information for ${id}/${role}`);
      }
      const url = new URL(asset.url, base);
      const original = sourceUrl(source, location.href);
      if (!['http:', 'https:'].includes(url.protocol) ||
          sourceUrl(asset.source || asset.url, base) !== original) {
        throw new Error(`Release manifest does not match ${id}/${role}`);
      }
      result[role] = Object.freeze({edition:id, role, url:url.href, source:original,
        bytes:asset.bytes, sha256:asset.sha256});
    }
    return Object.freeze(result);
  }
  async function prepare(manifestUrl, id, p, signal) {
    abort(signal);
    const url = new URL(manifestUrl, location.href);
    // Fresh on EVERY launch/switch/restart, not just initial page load. A failed
    // check must never silently launch an older cached release.
    const response = await fetch(url, {cache:'no-store', signal});
    if (!response.ok) throw new Error(`Cannot check game updates: HTTP ${response.status}`);
    const reader = response.body.getReader();
    const chunks = []; let size = 0;
    try {
      for (;;) {
        const {done,value} = await reader.read(); if (done) break;
        size += value.length;
        if (size > 1024 ** 2) { await reader.cancel(); throw new Error('Game manifest is too large'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const manifest = JSON.parse(await new Blob(chunks).text());
    abort(signal);
    return validateManifest(manifest, id, p, url);
  }
  async function verifiedResponse(response, asset, options, state) {
    if (!response.ok || !response.body) throw new Error(`Game download: HTTP ${response.status}`);
    const length = response.headers.get('Content-Length');
    if (length && !response.headers.has('Content-Encoding') && Number(length) !== asset.bytes) {
      throw new IntegrityError('Game download size differs from release manifest');
    }
    if (!window.hashwasm?.createSHA256) throw new Error('Game download verifier is unavailable');
    const hasher = await window.hashwasm.createSHA256();
    const reader = response.body.getReader();
    let received = 0, lastReport = 0;
    options.onProgress?.(0, asset.bytes, options.phase);
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          abort(options.signal);
          const {done,value} = await reader.read();
          if (done) {
            if (received !== asset.bytes || hasher.digest() !== asset.sha256) {
              throw new IntegrityError('Game download integrity check failed; retry the latest build');
            }
            state.complete = true;
            options.onProgress?.(received, asset.bytes, options.phase);
            controller.close(); reader.releaseLock(); return;
          }
          received += value.byteLength;
          if (received > asset.bytes) throw new IntegrityError('Game download exceeds its expected size');
          // Incremental WASM hashing uses a fixed small workspace, never a
          // second whole-disc ArrayBuffer or a response.clone() tee backlog.
          hasher.update(value);
          if (performance.now() - lastReport > 100) {
            options.onProgress?.(received, asset.bytes, options.phase); lastReport = performance.now();
          }
          controller.enqueue(value);
        } catch (error) {
          state.error = error;
          controller.error(error);
          void reader.cancel(error).catch(() => {});
        }
      },
      cancel(reason) { return reader.cancel(reason); }
    });
    return new Response(stream, {headers:{'Content-Length':String(asset.bytes),
      'Content-Type':response.headers.get('Content-Type') || 'application/octet-stream'}});
  }
  async function verifiedBlob(response,asset,options) {
    const state = {};
    try { return await (await verifiedResponse(response,asset,options,state)).blob(); }
    catch (error) { throw state.error || error; }
  }
  const keyFor = asset => `${PREFIX}${asset.edition}/${asset.role}/${asset.sha256}`;
  function create({budgetBytes = DEFAULT_BUDGET, enabled, onStatus = () => {}} = {}) {
    const budget = Number.isSafeInteger(budgetBytes) && budgetBytes > 0
      ? Math.min(budgetBytes, DEFAULT_BUDGET) : DEFAULT_BUDGET;
    let keep = enabled ?? true, persistenceRequested = false;
    if (enabled === undefined) { try { keep = localStorage.getItem(preference) !== 'false'; } catch {} }
    const report = text => onStatus(text);
    const exclusive = (fn, signal) => navigator.locks.request(LOCK, {mode:'exclusive', ...(signal ? {signal} : {})}, fn);
    async function stores() { return {data:await caches.open(DATA), index:await caches.open(INDEX)}; }
    async function inventory({data,index}) {
      const entries = [];
      const keys = await data.keys();
      const live = new Set(keys.map(key => key.url));
      const referenced = new Set();
      for (const key of await index.keys()) {
        const info = await index.match(key);
        let meta;
        try { meta = info && await info.json(); } catch {}
        if (!key.url.startsWith(PREFIX) || !meta || meta.key !== key.url ||
            !validSize(meta.bytes) || !Number.isFinite(meta.lastUsed) ||
            !digestPattern.test(meta.sha256 || '') || keyFor(meta) !== key.url ||
            !live.has(key.url)) {
          await index.delete(key); continue;
        }
        referenced.add(key.url);
        entries.push(meta);
      }
      // Remove writes that were interrupted before their metadata was committed.
      for (const key of keys) if (!referenced.has(key.url)) await data.delete(key);
      return entries;
    }
    async function limit(entries) {
      try {
        const estimate = await navigator.storage?.estimate?.();
        if (Number.isFinite(estimate?.quota) && Number.isFinite(estimate?.usage)) {
          const ours = entries.reduce((n,e) => n + e.bytes, 0);
          return Math.max(0, Math.min(budget, estimate.quota - Math.max(0, estimate.usage - ours) - RESERVE));
        }
      } catch {}
      return budget;
    }
    async function remove(store, entry) {
      await store.data.delete(entry.key); await store.index.delete(entry.key);
    }
    async function makeRoom(store, entries, amount, capacity) {
      let used = entries.reduce((n,e) => n + e.bytes, 0);
      for (const entry of [...entries].sort((a,b) => a.lastUsed - b.lastUsed)) {
        if (used + amount <= capacity) break;
        await remove(store, entry); used -= entry.bytes;
      }
      return used + amount <= capacity;
    }
    async function network(asset, options) {
      const response = await fetch(asset.url, {cache:'no-store', signal:options.signal});
      return verifiedBlob(response,asset,{...options,phase:'Downloading'});
    }
    async function readCached(store, meta, asset, options) {
      const response = await store.data.match(meta.key);
      if (!response) throw new IntegrityError('Cached game download is missing');
      return verifiedBlob(response,asset,{...options,phase:'Reading cached'});
    }
    async function read(asset, options = {}) {
      abort(options.signal);
      if (!keep || !supported()) {
        report('');
        return network(asset, options);
      }
      if (!persistenceRequested) {
        persistenceRequested = true;
        // Browser-managed permission, best effort. Never block launch on it.
        void navigator.storage?.persist?.().catch(() => {});
      }
      let downloaded, downloadStarted = false;
      const downloadOnce = async () => {
        downloadStarted = true;
        downloaded = await network(asset,options);
        return downloaded;
      };
      try {
        return await exclusive(async () => {
          abort(options.signal);
          const store = await stores(), entries = await inventory(store);
          const key = keyFor(asset), capacity = await limit(entries);
          const existing = entries.find(e => e.key === key);
          if (existing) {
            let cached;
            try {
              cached = await readCached(store,existing,asset,options);
            } catch (error) {
              abort(options.signal);
              await remove(store, existing);
              report('');
            }
            if (cached) {
              abort(options.signal);
              try {
                const updated = {...existing,lastUsed:Date.now()};
                await store.index.put(key,new Response(JSON.stringify(updated)));
                await makeRoom(store,entries.map(e=>e.key===key?updated:e),0,capacity);
                report('Using a verified cached game download.');
              } catch { report(''); }
              return cached;
            }
          }
          if (asset.bytes > capacity) {
            report('');
            return downloadOnce();
          }
          const remaining = entries.filter(e => e.key !== key);
          await makeRoom(store, remaining, asset.bytes, capacity);
          const blob = await downloadOnce();
          abort(options.signal);
          // One ordinary entry for the complete verified file. If the browser
          // refuses it, launch the same Blob without storing or re-downloading.
          await store.data.put(key,new Response(blob,{headers:{
            'Content-Length':String(asset.bytes),'Content-Type':blob.type || 'application/octet-stream'}}));
          abort(options.signal);
          const meta = {key,edition:asset.edition,role:asset.role,sha256:asset.sha256,
            bytes:asset.bytes,lastUsed:Date.now()};
          try { await store.index.put(key, new Response(JSON.stringify(meta))); }
          catch {
            await remove(store,meta);
            report('');
            return blob;
          }
          // Only discard an older revision after its replacement is verified.
          for (const entry of await inventory(store)) {
            if (entry.edition === asset.edition && entry.role === asset.role && entry.key !== key) await remove(store,entry);
          }
          report('Verified game download stored locally.');
          return blob;
        }, options.signal);
      } catch (error) {
        abort(options.signal);
        if (downloaded) {
          report('');
          return downloaded;
        }
        if (downloadStarted) throw error;
        if (error instanceof IntegrityError || /HTTP |integrity|expected size|verifier/.test(error.message)) throw error;
        report('');
        return network(asset,options);
      } finally { changed(); }
    }
    async function stats() {
      if (!supported()) return {supported:false,bytes:0,budget,limit:0,count:0};
      return exclusive(async () => {
        const store = await stores(); let entries = await inventory(store);
        const capacity = await limit(entries);
        await makeRoom(store,entries,0,capacity);
        entries = await inventory(store);
        return {supported:true,bytes:entries.reduce((n,e)=>n+e.bytes,0),budget,limit:capacity,count:entries.length};
      });
    }
    return Object.freeze({read,prepare,stats,get enabled(){return keep;},
      setEnabled(value) {keep=Boolean(value); try {localStorage.setItem(preference,String(keep));} catch {} changed();},
      async clear() {
        if (!supported()) return;
        await exclusive(async () => {await caches.delete(DATA); await caches.delete(INDEX);});
        report('Downloaded game data cleared. Saved games were not removed.'); changed();
      }
    });
  }
  window.RTZ_GameCache = Object.freeze({create,prepare,validateManifest,DATA,INDEX,DEFAULT_BUDGET});
})();
