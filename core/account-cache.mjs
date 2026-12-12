// Device-only copy of the last confirmed account snapshot. No cookies or passwords.
export function createAccountCache(idb = globalThis.indexedDB) {
  let database;
  function connect() {
    if (!idb) return Promise.reject(new Error('设备不支持离线账号缓存'));
    return database ??= new Promise((resolve, reject) => {
      const request = idb.open('doudang-account-cache-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('account');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('离线缓存被占用'));
    });
  }
  async function transaction(mode, action) {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('account', mode);
      const store = tx.objectStore('account');
      let value;
      tx.oncomplete = () => resolve(value);
      tx.onabort = tx.onerror = () => reject(tx.error);
      action(store, result => { value = result; });
    });
  }
  return {
    read: () => transaction('readonly', (store, set) => {
      const req = store.get('active');
      req.onsuccess = () => set(req.result);
    }),
    save: (value, stillCurrent) => transaction('readwrite', store => {
      const req = store.get('active');
      req.onsuccess = () => {
        if (!stillCurrent()) return;
        const old = req.result;
        if (old?.generation === value.generation && old.user.id === value.user.id && old.snapshot.revision > value.snapshot.revision) return;
        store.put(value,'active');
      };
    }),
    clear: () => transaction('readwrite', store => { store.delete('active'); }),
  };
}
