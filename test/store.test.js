'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const TadaStore = require('../www/src/store.js');
const fakeIdb = require('./fake-idb.js');

const photo = (n) => ({ type: 'image/jpeg', bytes: new Uint8Array([n, n + 1, n + 2]).buffer, w: 4, h: 3 });
const bytesOf = (record) => Array.from(new Uint8Array(record.bytes));

// Each check runs against the database store and against the memory store.
const kinds = {
  database: () => TadaStore.open(fakeIdb(), 1000),
  memory: () => TadaStore.open(undefined),
};

for (const [kind, make] of Object.entries(kinds)) {
  test(kind + ': put then photos returns the bytes', async () => {
    const store = await make();
    await store.put('aaaa', 2, photo(7), 1000);
    const list = await store.photos('aaaa');
    assert.equal(list.length, 1);
    assert.equal(list[0].slot, 2);
    assert.equal(list[0].at, 1000);
    assert.equal(list[0].type, 'image/jpeg');
    assert.equal(list[0].w, 4);
    assert.deepEqual(bytesOf(list[0]), [7, 8, 9]);
  });

  test(kind + ': the same slot replaces, and photos come back by slot', async () => {
    const store = await make();
    await store.put('aaaa', 3, photo(1), 1);
    await store.put('aaaa', 0, photo(10), 2);
    await store.put('aaaa', 3, photo(20), 3);
    const list = await store.photos('aaaa');
    assert.deepEqual(list.map((r) => r.slot), [0, 3]);
    assert.deepEqual(bytesOf(list[1]), [20, 21, 22]);
  });

  test(kind + ': remove removes', async () => {
    const store = await make();
    await store.put('aaaa', 0, photo(1), 1);
    await store.put('aaaa', 1, photo(2), 2);
    await store.remove('aaaa', 0, 3);
    const list = await store.photos('aaaa');
    assert.deepEqual(list.map((r) => r.slot), [1]);
  });

  test(kind + ': two charts do not mix', async () => {
    const store = await make();
    await store.put('aaaa', 0, photo(1), 1);
    await store.put('bbbb', 0, photo(5), 2);
    assert.deepEqual(bytesOf((await store.photos('aaaa'))[0]), [1, 2, 3]);
    assert.deepEqual(bytesOf((await store.photos('bbbb'))[0]), [5, 6, 7]);
    assert.deepEqual(await store.photos('cccc'), []);
  });

  test(kind + ': a sweep at 59 minutes keeps the photos, one at 60 minutes deletes them and answers the key', async () => {
    const store = await make();
    await store.put('aaaa', 0, photo(1), 0);
    const early = await store.sweep(59 * 60 * 1000);
    assert.deepEqual(early, []);
    assert.equal((await store.photos('aaaa')).length, 1);
    const late = await store.sweep(60 * 60 * 1000);
    assert.deepEqual(late, ['aaaa']);
    assert.deepEqual(await store.photos('aaaa'), []);
  });

  test(kind + ': clearedAt is set when photos were deleted, and the row is deleted when there were none', async () => {
    const store = await make();
    await store.put('aaaa', 0, photo(1), 0);
    await store.sweep(60 * 60 * 1000);
    const withPhotos = await store.status('aaaa');
    assert.equal(withPhotos.changedAt, null);
    assert.equal(withPhotos.clearedAt, 60 * 60 * 1000);

    await store.put('bbbb', 0, photo(2), 0);
    await store.remove('bbbb', 0, 100);
    await store.sweep(60 * 60 * 1000 + 100);
    const withNone = await store.status('bbbb');
    assert.equal(withNone.changedAt, null);
    assert.equal(withNone.clearedAt, null);
  });

  test(kind + ': photos and status do not move changedAt, so a chart read at 59 minutes is still cleared at 60', async () => {
    const store = await make();
    await store.put('aaaa', 0, photo(1), 0);
    await store.photos('aaaa');
    await store.status('aaaa');
    const cleared = await store.sweep(60 * 60 * 1000);
    assert.deepEqual(cleared, ['aaaa']);
  });

  test(kind + ': a remove at 30 minutes moves the clear to 90 minutes', async () => {
    const store = await make();
    await store.put('aaaa', 0, photo(1), 0);
    await store.remove('aaaa', 0, 30 * 60 * 1000);
    await store.sweep(89 * 60 * 1000);
    assert.equal((await store.status('aaaa')).changedAt, 30 * 60 * 1000);
    await store.sweep(90 * 60 * 1000);
    assert.equal((await store.status('aaaa')).changedAt, null);
  });

  test(kind + ': a put after a clear drops clearedAt', async () => {
    const store = await make();
    await store.put('aaaa', 0, photo(1), 0);
    await store.sweep(60 * 60 * 1000);
    assert.equal((await store.status('aaaa')).clearedAt, 60 * 60 * 1000);
    await store.put('aaaa', 0, photo(2), 60 * 60 * 1000 + 1);
    const status = await store.status('aaaa');
    assert.equal(status.clearedAt, null);
    assert.equal(status.changedAt, 60 * 60 * 1000 + 1);
  });

  test(kind + ': a cleared row over a day old is deleted', async () => {
    const store = await make();
    const DAY = 24 * 60 * 60 * 1000;
    await store.put('aaaa', 0, photo(1), 0);
    await store.sweep(60 * 60 * 1000);
    assert.equal((await store.status('aaaa')).clearedAt, 60 * 60 * 1000);
    await store.sweep(60 * 60 * 1000 + DAY);
    assert.equal((await store.status('aaaa')).clearedAt, 60 * 60 * 1000);
    await store.sweep(60 * 60 * 1000 + DAY + 1);
    assert.equal((await store.status('aaaa')).clearedAt, null);
  });
}

test('a sweep clears a chart this store never opened, on a shared database', async () => {
  const idb = fakeIdb();
  const first = await TadaStore.open(idb, 1000);
  await first.put('aaaa', 0, photo(1), 0);
  const second = await TadaStore.open(idb, 1000);
  const cleared = await second.sweep(60 * 60 * 1000);
  assert.deepEqual(cleared, ['aaaa']);
  assert.deepEqual(await second.photos('aaaa'), []);
  const third = await TadaStore.open(idb, 1000);
  assert.deepEqual(await third.photos('aaaa'), []);
});

test('a database store keeps what it was given across a reopen', async () => {
  const idb = fakeIdb();
  const first = await TadaStore.open(idb, 1000);
  assert.equal(first.kept, true);
  await first.put('aaaa', 4, photo(9), 5);
  await first.put('bbbb', 1, photo(3), 6);
  await first.remove('bbbb', 1, 7);
  const second = await TadaStore.open(idb, 1000);
  const list = await second.photos('aaaa');
  assert.deepEqual(list.map((r) => r.slot), [4]);
  assert.deepEqual(bytesOf(list[0]), [9, 10, 11]);
  assert.deepEqual(await second.photos('bbbb'), []);
});

test('put and remove set changedAt, and photos does not', async () => {
  const idb = fakeIdb();
  const store = await TadaStore.open(idb, 1000);
  await store.photos('aaaa');
  assert.equal(idb.stores('charts').size, 0);
  await store.put('aaaa', 0, photo(1), 111);
  assert.equal(idb.stores('charts').get('aaaa').changedAt, 111);
  await store.photos('aaaa');
  assert.equal(idb.stores('charts').get('aaaa').changedAt, 111);
  await store.remove('aaaa', 0, 222);
  assert.equal(idb.stores('charts').get('aaaa').changedAt, 222);
  assert.equal(idb.stores('photos').size, 0);
});

test('the database holds the documented shape', async () => {
  const idb = fakeIdb();
  const store = await TadaStore.open(idb, 1000);
  await store.put('aaaa', 2, photo(1), 50);
  const row = idb.stores('photos').get('aaaa:2');
  assert.deepEqual(Object.keys(row).sort(), ['at', 'bytes', 'chart', 'h', 'id', 'slot', 'type', 'w']);
  assert.equal(row.id, 'aaaa:2');
  assert.ok(row.bytes instanceof ArrayBuffer);
});

test('no indexedDB gives the memory store', async () => {
  const store = await TadaStore.open(undefined);
  assert.equal(store.kept, false);
});

test('a failed open gives the memory store', async () => {
  const store = await TadaStore.open(fakeIdb({ failOpen: true }), 1000);
  assert.equal(store.kept, false);
  await store.put('aaaa', 0, photo(1), 1);
  assert.equal((await store.photos('aaaa')).length, 1);
});

test('a silent open gives the memory store after the wait', async () => {
  const store = await TadaStore.open(fakeIdb({ silentOpen: true }), 10);
  assert.equal(store.kept, false);
  await store.put('aaaa', 0, photo(1), 1);
  assert.equal((await store.photos('aaaa')).length, 1);
});

test('an open that throws gives the memory store', async () => {
  const store = await TadaStore.open({ open() { throw new Error('no'); } }, 1000);
  assert.equal(store.kept, false);
});

test('a refused write turns kept off and the photo still reads back', async () => {
  const idb = fakeIdb();
  const store = await TadaStore.open(idb, 1000);
  assert.equal(store.kept, true);
  idb.refuseWrites = true;
  await store.put('aaaa', 0, photo(1), 1);
  assert.equal(store.kept, false);
  await store.put('aaaa', 1, photo(2), 2);
  assert.deepEqual((await store.photos('aaaa')).map((r) => r.slot), [0, 1]);
  await store.remove('aaaa', 0, 3);
  assert.deepEqual((await store.photos('aaaa')).map((r) => r.slot), [1]);
});
