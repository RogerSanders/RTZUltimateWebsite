/* Screen wake locks are optional. A browser denial must not stop a console.
 * Redirect only the pinned cores' wake-lock glue; leave their WASM untouched.
 */
(() => {
  'use strict';
  let wanted = false, disposed = false, generation = 0;
  let held = null, pending = null;
  const gestures = ['pointerdown', 'pointerup', 'touchend', 'keydown'];

  async function release(lock) {
    try { await lock?.release(); } catch {}
  }
  function request() {
    if (disposed || !wanted || held || pending || document.hidden || !navigator.wakeLock?.request) return;
    const current = generation;
    let task;
    try { task = Promise.resolve(navigator.wakeLock.request('screen')); }
    catch { return; }
    pending = task;
    void task.then(lock => {
      if (pending === task) pending = null;
      if (disposed || !wanted || current !== generation) {
        void release(lock);
        return;
      }
      held = lock;
      lock.addEventListener('release', () => {
        if (held === lock) held = null;
      }, {once: true});
    }).catch(() => {
      if (pending === task) pending = null;
      // Safari may require a fresh gesture. Retry on input, not in a loop.
    });
  }
  function set(state) {
    wanted = Boolean(state) && !disposed;
    if (wanted) request();
    else {
      generation++;
      pending = null;
      const previous = held;
      held = null;
      void release(previous);
    }
  }
  function gesture(event) {
    if (event.type !== 'pointerdown' || event.pointerType === 'mouse') request();
  }
  function visible() {
    if (!document.hidden) request();
  }
  function dispose() {
    disposed = true;
    set(false);
    for (const type of gestures) document.removeEventListener(type, gesture, true);
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('pagehide', dispose);
  }
  for (const type of gestures) {
    document.addEventListener(type, gesture, {capture: true, passive: true});
  }
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('pagehide', dispose);

  // All twelve pinned PC-FX, PSX and Saturn core variants have this exact glue.
  // Intercept it before EmulatorJS creates its script Blob; no archive is rebuilt.
  const originalWakeLock = 'async function PlatformEmscriptenDoSetWakeLock(state){' +
    'if(state&&!RPE.sentinelPromise&&navigator?.wakeLock?.request){' +
    'try{RPE.sentinelPromise=navigator.wakeLock.request("screen")}catch(e){}}' +
    'else if(!state&&RPE.sentinelPromise){try{var sentinel=await RPE.sentinelPromise;' +
    'sentinel.release()}catch(e){}RPE.sentinelPromise=null}}';
  const safeWakeLock = 'async function PlatformEmscriptenDoSetWakeLock(state){' +
    'window.RTZ_ConsoleWakeLock.set(state)}';
  function prepareCore(js) {
    const source = typeof js === 'string' ? js : new TextDecoder().decode(js);
    if (source.split(originalWakeLock).length !== 2) {
      throw new Error('Unexpected console core wake-lock code; check the pinned runtime');
    }
    return source.replace(originalWakeLock, safeWakeLock);
  }
  window.RTZ_ConsoleWakeLock = {prepareCore, set};
})();
