/* Use EmulatorJS's existing state namespace, but acknowledge transaction
 * completion and surface storage errors (its generic cache wrapper does not). */
(() => {
  'use strict';
  window.RTZ_ConsoleStateStore = (action,key,value) => new Promise((resolve,reject) => {
    if (!window.indexedDB) return reject(new Error('Browser storage is unavailable'));
    const request = indexedDB.open('EmulatorJS-states',1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('states')) request.result.createObjectStore('states');
    };
    request.onerror = () => reject(request.error || new Error('Cannot open state storage'));
    request.onblocked = () => reject(new Error('State storage is blocked by another tab'));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('states', action === 'save' ? 'readwrite' : 'readonly');
      let result;
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('State transaction failed')); };
      const store = tx.objectStore('states');
      const operation = action === 'save' ? store.put(value,key) : store.get(key);
      operation.onsuccess = () => {result=operation.result;};
    };
  });
})();
