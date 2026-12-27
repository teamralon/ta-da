'use strict';
// A stand-in for IndexedDB, enough to run TadaStore under Node. In memory; values
// are copied with structuredClone, as the real one copies them. Not a test file
// (no test() calls): other tests require() it.
//
// Switches, readable and settable on the returned object at any time:
//   failOpen     - open answers with an error
//   silentOpen   - open never answers
//   refuseWrites - a read-write transaction aborts and changes nothing
// `stores(name)` answers the rows of a store as a Map, for a test to look at.

function later(fn) { setTimeout(fn, 0); }

function createFakeIndexedDB(options) {
  const idb = Object.assign({ failOpen: false, silentOpen: false, refuseWrites: false }, options);
  const databases = new Map(); // name -> { stores: Map(name -> { keyPath, indexes, rows }) }

  idb.stores = function (name) {
    const db = databases.get('tada');
    return db && db.stores.has(name) ? db.stores.get(name).rows : new Map();
  };

  function makeStoreHandle(data, tx) {
    return {
      put(value) {
        tx.ops.push(() => {
          const copy = structuredClone(value);
          data.rows.set(copy[data.keyPath], copy);
        });
        return {};
      },
      delete(key) {
        tx.ops.push(() => { data.rows.delete(key); });
        return {};
      },
      getAll() {
        const req = { result: undefined };
        later(() => {
          req.result = [...data.rows.values()].map((row) => structuredClone(row));
          if (req.onsuccess) req.onsuccess({ target: req });
        });
        return req;
      },
      createIndex(name, keyPath) { data.indexes[name] = keyPath; return {}; },
      index(name) {
        const keyPath = data.indexes[name];
        return {
          getAll(key) {
            const req = { result: undefined };
            later(() => {
              req.result = [...data.rows.values()]
                .filter((row) => row[keyPath] === key)
                .map((row) => structuredClone(row));
              if (req.onsuccess) req.onsuccess({ target: req });
            });
            return req;
          },
        };
      },
    };
  }

  function makeDb(dbData) {
    return {
      createObjectStore(name, opts) {
        const data = { keyPath: opts.keyPath, indexes: {}, rows: new Map() };
        dbData.stores.set(name, data);
        return makeStoreHandle(data, { ops: [] });
      },
      transaction(names, mode) {
        const list = [].concat(names);
        const tx = { ops: [] };
        tx.objectStore = (name) => {
          if (!list.includes(name)) throw new Error('not in this transaction: ' + name);
          return makeStoreHandle(dbData.stores.get(name), tx);
        };
        later(() => {
          if (mode === 'readwrite' && idb.refuseWrites) {
            if (tx.onabort) tx.onabort({ target: tx });
            return;
          }
          for (const op of tx.ops) op();
          if (tx.oncomplete) tx.oncomplete({ target: tx });
        });
        return tx;
      },
      close() {},
    };
  }

  idb.open = function (name, version) {
    const req = { result: null, error: null };
    if (idb.silentOpen) return req;
    later(() => {
      if (idb.failOpen) {
        req.error = new Error('open failed');
        if (req.onerror) req.onerror({ target: req });
        return;
      }
      let dbData = databases.get(name);
      const fresh = !dbData;
      if (fresh) {
        dbData = { version, stores: new Map() };
        databases.set(name, dbData);
      }
      req.result = makeDb(dbData);
      if (fresh && req.onupgradeneeded) req.onupgradeneeded({ target: req });
      if (req.onsuccess) req.onsuccess({ target: req });
    });
    return req;
  };

  return idb;
}

module.exports = createFakeIndexedDB;
