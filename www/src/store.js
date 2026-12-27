'use strict';

// Ta-da's photo keeping. Photos live in IndexedDB as bytes (Safari has refused
// Blobs there, in private browsing), with a mirror in memory that answers every
// read. If the database is missing, fails, stays silent or refuses a write, the
// mirror carries on alone: photos taken still show, and `kept` turns false so the
// page can say they won't outlast it.
//
// `chart` is Tada.key(chart), `slot` is the chore's index, `now` is ms from the page.

const TadaStore = (() => {
  const DB_NAME = 'tada';
  const DB_VERSION = 1;
  const WAIT = 3000;
  const HOUR_MS = 3600000;
  const SKEW_MS = 60000;
  const DAY_MS = 86400000;

  // Repeats Tada.expired: this file cannot see Tada.
  function expired(changedAt, now) {
    return now - changedAt >= HOUR_MS || now < changedAt - SKEW_MS;
  }

  // The open, as a promise of a database or null. It never rejects: iOS can leave
  // `open` unanswered, and silence after `wait` ms counts as no database.
  function openDb(idb, wait) {
    return new Promise((resolve) => {
      if (!idb || typeof idb.open !== 'function') { resolve(null); return; }
      let settled = false;
      let timer = 0;
      function settle(db) {
        if (settled) {
          if (db && typeof db.close === 'function') { try { db.close(); } catch (err) { /* nothing to do */ } }
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(db);
      }
      timer = setTimeout(() => settle(null), wait);
      let req;
      try {
        req = idb.open(DB_NAME, DB_VERSION);
      } catch (err) {
        settle(null);
        return;
      }
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          const photos = db.createObjectStore('photos', { keyPath: 'id' });
          photos.createIndex('chart', 'chart', { unique: false });
          db.createObjectStore('charts', { keyPath: 'chart' });
        } catch (err) {
          settle(null);
        }
      };
      req.onsuccess = () => settle(req.result);
      req.onerror = () => settle(null);
    });
  }

  function make(initialDb) {
    let db = initialDb;
    // chart -> { slots: Map(slot -> record or null), loaded: Promise or null,
    // meta: { changedAt } or { clearedAt } or null, this instance's own view
    // of the charts row, newer than whatever the database last answered }
    const charts = new Map();

    const store = { kept: !!db, put, remove, photos, sweep, status };

    function giveUp() {
      store.kept = false;
      if (db && typeof db.close === 'function') { try { db.close(); } catch (err) { /* nothing to do */ } }
      db = null;
    }

    function entry(chart) {
      let e = charts.get(chart);
      if (!e) { e = { slots: new Map(), loaded: null, meta: null }; charts.set(chart, e); }
      return e;
    }

    // Runs one write transaction; always resolves.
    function write(names, fill) {
      return new Promise((resolve) => {
        if (!db) { resolve(); return; }
        try {
          const tx = db.transaction(names, 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onerror = () => { giveUp(); resolve(); };
          tx.onabort = () => { giveUp(); resolve(); };
          fill(tx);
        } catch (err) {
          giveUp();
          resolve();
        }
      });
    }

    function put(chart, slot, photo, now) {
      const record = {
        id: chart + ':' + slot,
        chart,
        slot,
        at: now,
        type: photo.type,
        bytes: photo.bytes,
        w: photo.w,
        h: photo.h,
      };
      const e = entry(chart);
      e.slots.set(slot, record);
      e.meta = { changedAt: now };
      return write(['photos', 'charts'], (tx) => {
        tx.objectStore('photos').put(record);
        tx.objectStore('charts').put({ chart, changedAt: now });
      });
    }

    function remove(chart, slot, now) {
      const e = entry(chart);
      e.slots.set(slot, null);
      e.meta = { changedAt: now };
      return write(['photos', 'charts'], (tx) => {
        tx.objectStore('photos').delete(chart + ':' + slot);
        tx.objectStore('charts').put({ chart, changedAt: now });
      });
    }

    // Fills the mirror from the index, once. Slots already touched in this page win.
    function load(chart, e) {
      if (e.loaded) return e.loaded;
      e.loaded = new Promise((resolve) => {
        if (!db) { resolve(); return; }
        try {
          const tx = db.transaction('photos', 'readonly');
          const req = tx.objectStore('photos').index('chart').getAll(chart);
          req.onsuccess = () => {
            for (const record of req.result || []) {
              if (!e.slots.has(record.slot)) e.slots.set(record.slot, record);
            }
            resolve();
          };
          req.onerror = () => { giveUp(); resolve(); };
          tx.onabort = () => { giveUp(); resolve(); };
        } catch (err) {
          giveUp();
          resolve();
        }
      });
      return e.loaded;
    }

    function photos(chart) {
      const e = entry(chart);
      return load(chart, e).then(() => {
        const list = [];
        for (const record of e.slots.values()) if (record) list.push(record);
        return list.sort((a, b) => a.slot - b.slot);
      });
    }

    // Every row the charts store holds, fresh; none if there is no database.
    function allChartRows() {
      return new Promise((resolve) => {
        if (!db) { resolve([]); return; }
        try {
          const tx = db.transaction('charts', 'readonly');
          const req = tx.objectStore('charts').getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => { giveUp(); resolve([]); };
          tx.onabort = () => { giveUp(); resolve([]); };
        } catch (err) {
          giveUp();
          resolve([]);
        }
      });
    }

    // Every chart's { changedAt, clearedAt }, numbers or null. A chart this
    // instance has already touched answers from its own, newer, memory.
    function allMeta() {
      return allChartRows().then((rows) => {
        const map = new Map();
        for (const row of rows) {
          map.set(row.chart, {
            changedAt: typeof row.changedAt === 'number' ? row.changedAt : null,
            clearedAt: typeof row.clearedAt === 'number' ? row.clearedAt : null,
          });
        }
        for (const [chart, e] of charts) {
          if (e.meta) {
            map.set(chart, {
              changedAt: typeof e.meta.changedAt === 'number' ? e.meta.changedAt : null,
              clearedAt: typeof e.meta.clearedAt === 'number' ? e.meta.clearedAt : null,
            });
          }
        }
        return map;
      });
    }

    function status(chart) {
      return allMeta().then((map) => map.get(chart) || { changedAt: null, clearedAt: null });
    }

    // A chart's photo ids: the database's own index, plus any slot this
    // instance holds that a write has not reached the database with yet.
    function idsFor(chart) {
      const e = entry(chart);
      const local = [];
      for (const record of e.slots.values()) if (record) local.push(record.id);
      if (!db) return Promise.resolve(local);
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('photos', 'readonly');
          const req = tx.objectStore('photos').index('chart').getAll(chart);
          req.onsuccess = () => {
            const ids = new Set(local);
            for (const record of req.result || []) ids.add(record.id);
            resolve([...ids]);
          };
          req.onerror = () => { giveUp(); resolve(local); };
          tx.onabort = () => { giveUp(); resolve(local); };
        } catch (err) {
          giveUp();
          resolve(local);
        }
      });
    }

    // Clears every chart whose photos have expired by `now`, not only the one
    // open here, and drops any clearedAt row over a day old. Answers the keys
    // of the charts whose photos it actually deleted.
    function sweep(now) {
      return allMeta().then((map) => {
        const due = [];
        for (const [chart, meta] of map) {
          if (typeof meta.changedAt === 'number' && expired(meta.changedAt, now)) due.push([chart, meta.changedAt]);
        }
        return Promise.all(
          due.map(([chart, decidedAt]) => idsFor(chart).then((ids) => ({ chart, decidedAt, ids })))
        ).then((plans) => {
          const clearedKeys = [];
          const ops = [];
          for (const { chart, decidedAt, ids } of plans) {
            const e = entry(chart);
            if (e.meta && e.meta.changedAt !== decidedAt) continue; // a put moved it since the decision
            e.slots.clear();
            if (ids.length) {
              e.meta = { clearedAt: now };
              clearedKeys.push(chart);
              ops.push({ chart, ids, drop: false });
            } else {
              e.meta = null;
              ops.push({ chart, ids, drop: true });
            }
          }
          for (const [chart, meta] of map) {
            if (typeof meta.clearedAt !== 'number' || now - meta.clearedAt <= DAY_MS) continue;
            if (ops.some((op) => op.chart === chart)) continue;
            entry(chart).meta = null;
            ops.push({ chart, ids: [], drop: true });
          }
          if (!ops.length) return clearedKeys;
          return write(['photos', 'charts'], (tx) => {
            for (const op of ops) {
              for (const id of op.ids) tx.objectStore('photos').delete(id);
              if (op.drop) tx.objectStore('charts').delete(op.chart);
              else tx.objectStore('charts').put({ chart: op.chart, clearedAt: now });
            }
          }).then(() => clearedKeys);
        });
      });
    }

    return store;
  }

  function open(indexedDB, wait) {
    const ms = typeof wait === 'number' ? wait : WAIT;
    return openDb(indexedDB, ms).then(make, () => make(null));
  }

  return { open };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TadaStore;
}

if (typeof window !== 'undefined') { window.TadaStore = TadaStore; }
